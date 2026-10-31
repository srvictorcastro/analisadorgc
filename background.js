const GC_ORIGIN = "https://gamersclub.com.br";
const watchCache = new Map();
const repCache = new Map();
let historyQueue = Promise.resolve();
// When the GC answers 429 (too many requests), every GC request waits until this time.
let gcPausedUntil = 0;
// One storage key per player, so reading one player doesn't load the whole history. Versions up to 1.7 kept every
// player in a single "playerHistory" object; it is split once.
const historyKey = id => `player:${String(id || "").toLowerCase()}`;
const historyReady = chrome.storage.local.get("playerHistory").then(async ({ playerHistory }) => {
  if (!playerHistory || typeof playerHistory !== "object") return;
  await chrome.storage.local.set(Object.fromEntries(Object.entries(playerHistory).map(([id, entry]) => [historyKey(id), entry])));
  await chrome.storage.local.remove("playerHistory");
}).catch(() => {});
// Players not seen for 30 days are dropped (checked at most once an hour), so the history doesn't grow forever.
const HISTORY_DAYS = 30;
let prunedAt = 0;
async function pruneHistory() {
  if (Date.now() - prunedAt < 3_600_000) return;
  prunedAt = Date.now();
  const cutoff = Date.now() - HISTORY_DAYS * 86_400_000;
  const all = await chrome.storage.local.get(null);
  // match:{id} entries are scoreboard line-ups kept by the content script for "already played against them".
  const old = Object.entries(all).filter(([key, entry]) => (key.startsWith("player:") && !(Date.parse(entry?.analyzedAt) > cutoff)) ||
    (key.startsWith("match:") && !(entry?.at > cutoff))).map(([key]) => key);
  if (old.length) await chrome.storage.local.remove(old);
}
// Stored snapshots keep only plain data: finite numbers, booleans, short strings, small arrays and objects.
function plain(value, depth = 0) {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value.slice(0, 80);
  if (depth > 3 || typeof value !== "object") return undefined;
  if (Array.isArray(value)) return value.slice(0, 20).map(item => plain(item, depth + 1));
  return Object.fromEntries(Object.entries(value).filter(([key]) => /^[a-z]\w{0,40}$/i.test(key)).slice(0, 40)
    .map(([key, item]) => [key, plain(item, depth + 1)]).filter(([, item]) => item !== undefined));
}
// CSRep's player response schema couldn't be read from its docs (they refuse automated reads), so gameplay stats
// are matched by field name: every key is normalised to lowercase letters and digits, and a metric is filled only
// when a field with one of its names exists. The diagnostic lists the field names actually returned.
const REP_FIELDS = {
  timeToDamage: ["timetodamage", "ttd", "avgtimetodamage"], reactionTime: ["reactiontime", "avgreactiontime"],
  crosshair: ["crosshairplacement", "crosshairangle"], preaim: ["preaim", "preaimangle"],
  hltv: ["hltvrating", "hltvrating2", "hltv2rating", "rating2", "hltv"], kd: ["kdratio", "kd", "kdr"], adr: ["adr"], kast: ["kast"],
  aimAccuracy: ["aimaccuracy", "accuracy"], headAccuracy: ["headaccuracy", "headshotaccuracy"],
  wallbang: ["wallbangkill", "wallbangkillpercent", "wallbangkillpct", "wallbangkills"],
  smoke: ["smokekill", "smokekillpercent", "smokekillpct", "smokekills"],
  winrate: ["winrate", "winratio"], opening: ["openingsuccess", "openingduelsuccess"], clutch: ["clutchsuccess", "clutchrate"],
  trade: ["tradekills", "tradekill", "tradekillpercent"], survival: ["survivalrate", "survival"],
  matches: ["matches", "matchcount", "totalmatches", "matchesanalyzed"]
};
const REP_PERCENT = new Set(["aimAccuracy", "headAccuracy", "wallbang", "smoke", "kast", "winrate", "opening", "clutch", "trade", "survival"]);
function repLeaves(result) {
  const leaves = new Map();
  const visit = (value, path, depth) => {
    if (!value || typeof value !== "object" || Array.isArray(value) || depth > 4) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "bans") continue;
      const name = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      const raw = child && typeof child === "object" && !Array.isArray(child) ? child.value ?? child.avg ?? child.average ?? child.mean : child;
      const number = typeof raw === "number" ? raw : typeof raw === "string" && /^-?\d+(?:[.,]\d+)?\s*%?$/.test(raw.trim())
        ? Number(raw.trim().replace(",", ".").replace(/\s*%$/, "")) : NaN;
      if (Number.isFinite(number) && !leaves.has(name)) leaves.set(name, { path: [...path, key].join("."), value: number });
      if (child && typeof child === "object") visit(child, [...path, key], depth + 1);
    }
  };
  visit(result, [], 0);
  return leaves;
}
function repStats(leaves) {
  const stats = {};
  for (const [field, names] of Object.entries(REP_FIELDS)) {
    const name = names.find(candidate => leaves.has(candidate));
    if (!name) continue;
    let value = leaves.get(name).value;
    if (REP_PERCENT.has(field) && value > 0 && value <= 1) value *= 100;
    stats[field] = Math.round(value * 100) / 100;
  }
  return Object.keys(stats).length ? stats : null;
}
chrome.notifications?.onClicked.addListener(id => {
  const [prefix, tab, ...room] = id.split("|");
  if (prefix !== "gc") return;
  const tabId = Number(tab);
  chrome.notifications.clear(id);
  chrome.tabs.update(tabId, { active: true }, updated => {
    if (chrome.runtime.lastError || !updated) return;
    chrome.windows.update(updated.windowId, { focused: true });
    chrome.tabs.sendMessage(tabId, { type: "FOCUS_LOBBY", roomId: room.join("|") }, () => { void chrome.runtime.lastError; });
  });
});
const STORED_FIELDS = ["level", "steamId", "statsMonths", "stats", "steam", "watch", "rep", "lastMatch", "lastMatchCheckedAt", "monthStats",
  "monthDetail", "maps", "card", "form", "rating", "slowCheckedAt", "dataVersion", "prevMonth"];
// At most 6 GC requests at a time across every tab; the rest wait in line, so a burst of players can't trip the
// GC's rate limit.
const GC_SLOTS = 6;
let gcActive = 0;
const gcWaiting = [];
async function gcSlot() {
  if (gcActive < GC_SLOTS) { gcActive++; return; }
  await new Promise(resolve => gcWaiting.push(resolve));
}
function gcRelease() {
  const next = gcWaiting.shift();
  if (next) next(); else gcActive--;
}
// DM servers with a free slot, for the popup's "DM" view. WarmupServer: the public JSON its servers.php page loads,
// Brazilian cards only (its South America region is São Paulo). Bots don't take a slot (they leave when a human joins), so a server has room while its
// humans are under the shown slots; a card whose numbers are stale is left out.
const WARMUP_API = "https://www.warmupserver.net/api/servercards/query.php";
const ADDRESS = /\b(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})\b/;
const count = value => Number.isInteger(value) && value >= 0 ? value : null;
function warmupServers(data) {
  return (Array.isArray(data?.cards) ? data.cards : []).filter(card => card?.code === "BR" && ADDRESS.test(card.ip || ""))
    .map(card => {
      const live = card.live || {};
      return { source: "WarmupServer", address: card.ip.match(ADDRESS)[0],
        name: String((Array.isArray(card.lines) && card.lines[1]) || live.server_hostname || "Servidor").slice(0, 60),
        map: typeof card.map === "string" ? card.map.slice(0, 40) : null, humans: count(live.server_current_users),
        bots: count(live.server_current_bots), slots: count(live.server_total_shown_slots) ?? count(card.slots_configured),
        stale: live.freshness !== "fresh" };
    });
}
// GC: the /warmup-cs2 page, read with the user's session. Its markup is unconfirmed (the page refuses automated
// reads), so the reader looks first for JSON in the page's scripts — any object with an IP — and then for each IP
// written in the HTML with the "x/y" player count and map written next to it.
const normalKey = key => key.toLowerCase().replace(/[^a-z0-9]/g, "");
function pick(object, names) {
  for (const [key, value] of Object.entries(object)) if (names.includes(normalKey(key))) return value;
  return undefined;
}
const PLAYERS_KEYS = ["players", "playersonline", "onlineplayers", "online", "currentplayers", "numplayers", "playercount", "clients", "humans"];
const SLOTS_KEYS = ["maxplayers", "max", "slots", "maxslots", "capacity", "maxclients", "playerslimit"];
const MAP_PATTERN = /\b((?:de|cs|aim|awp|dm|fy|ar)_[a-z0-9_]{2,30})\b/i;
function gcWarmupServers(html) {
  const found = new Map();
  const add = server => { if (!found.has(server.address)) found.set(server.address, { source: "GC", stale: false, bots: null, ...server }); };
  const visit = (value, depth) => {
    if (!value || typeof value !== "object" || depth > 12) return;
    if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1)); return; }
    const host = pick(value, ["ip", "address", "host", "server", "serverip", "connect"]);
    const port = pick(value, ["port", "serverport"]);
    const text = typeof host === "string" ? (/:\d/.test(host) || port == null ? host : `${host}:${port}`) : "";
    const address = text.match(ADDRESS)?.[0];
    if (address) {
      const players = pick(value, PLAYERS_KEYS);
      const name = pick(value, ["name", "title", "hostname", "label", "servername"]);
      const map = pick(value, ["map", "mapname", "currentmap"]);
      add({ address, name: typeof name === "string" ? name.slice(0, 60) : "Servidor GC",
        map: String(typeof map === "object" && map ? map.name ?? "" : map ?? "").slice(0, 40) || null,
        humans: Array.isArray(players) ? players.length : count(Number(players)), slots: count(Number(pick(value, SLOTS_KEYS))) });
    }
    Object.values(value).forEach(item => visit(item, depth + 1));
  };
  for (const [, body] of String(html).matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    const text = body.trim();
    if (/^[[{]/.test(text)) try { visit(JSON.parse(text), 0); } catch { /* not JSON */ }
  }
  const page = String(html).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const hits = [...page.matchAll(new RegExp(ADDRESS, "g"))];
  hits.forEach((hit, i) => {
    const from = Math.max(i ? hits[i - 1].index + hits[i - 1][0].length : 0, hit.index - 1500);
    const to = Math.min(hits[i + 1]?.index ?? page.length, hit.index + 1500);
    const text = page.slice(from, to).replace(/<[^>]+>/g, " ").replace(ADDRESS, " ");
    const players = [...text.matchAll(/\b(\d{1,2})\s*\/\s*(\d{1,2})\b/g)].find(([, now, max]) => Number(max) >= 2 && Number(now) <= Number(max));
    add({ address: hit[0], name: "Servidor GC", map: text.match(MAP_PATTERN)?.[1] || null,
      humans: players ? Number(players[1]) : null, slots: players ? Number(players[2]) : null });
  });
  return [...found.values()];
}
let dmCache = null;
async function dmServers() {
  if (dmCache && dmCache.expires > Date.now()) return dmCache.value;
  const load = async (url, options, read, asJson = false) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (!response.ok) return { servers: [], error: `HTTP ${response.status}` };
      return { servers: read(await (asJson ? response.json() : response.text())) };
    } catch { return { servers: [], error: "sem resposta" }; }
    finally { clearTimeout(timeout); }
  };
  const [warmup, gc] = await Promise.all([
    load(WARMUP_API, {}, warmupServers, true),
    load(`${GC_ORIGIN}/warmup-cs2`, { credentials: "include", headers: { Accept: "text/html" } }, gcWarmupServers)
  ]);
  const open = server => !server.stale && server.humans !== null && server.slots !== null && server.humans < server.slots;
  const status = result => ({ total: result.servers.length, open: result.servers.filter(open).length, error: result.error || null });
  const value = { at: Date.now(), sources: { warmup: status(warmup), gc: status(gc) },
    servers: [...gc.servers, ...warmup.servers].filter(open).sort((a, b) => b.humans - a.humans) };
  dmCache = { value, expires: Date.now() + 20_000 };
  return value;
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "DM_SERVERS") {
    dmServers().then(sendResponse).catch(() => sendResponse({ error: "Falha ao buscar os servidores." }));
    return true;
  }
  if (!["GC_FETCH", "GC_HEALTH", "STEAM_CHECK", "STEAM_HEALTH", "CSWATCH_CHECK", "CSREP_CHECK", "HISTORY_GET", "HISTORY_SAVE", "NOTIFY"].includes(message?.type)) return false;
  if (!sender.tab?.url || !/^https:\/\/([\w-]+\.)*gamersclub\.(com\.br|gg)\//i.test(sender.tab.url)) {
    sendResponse({ error: "A consulta só funciona em uma aba da Gamers Club." });
    return false;
  }
  // "Avisar sala boa": a Chrome notification; clicking it brings back the GC tab and scrolls to the room.
  if (message.type === "NOTIFY") {
    const id = `gc|${sender.tab.id}|${String(message.roomId || "").slice(0, 200)}`;
    chrome.notifications?.create(id, { type: "basic", iconUrl: "icons/icon128.png", priority: 1,
      title: String(message.title || "Sala boa para desafiar").slice(0, 80), message: String(message.message || "").slice(0, 200) },
    () => { void chrome.runtime.lastError; });
    sendResponse({ sent: true });
    return false;
  }
  if (message.type === "HISTORY_GET") {
    const key = historyKey(message.playerId);
    historyReady.then(() => chrome.storage.local.get(key)).then(stored => sendResponse({ player: stored?.[key]?.player || null }))
      .catch(() => sendResponse({ player: null }));
    return true;
  }
  if (message.type === "HISTORY_SAVE") {
    const player = message.player;
    if (!player || typeof player.id !== "string" || !/^[\w-]{1,100}$/.test(player.id) || !player.stats) {
      sendResponse({ error: "Jogador inválido para o histórico." });
      return false;
    }
    historyQueue = historyQueue.catch(() => {}).then(async () => {
      await historyReady;
      const key = historyKey(player.id);
      const prior = (await chrome.storage.local.get(key))?.[key];
      const safePlayer = { id: player.id, name: String(player.name || player.id).slice(0, 80),
        gcId: /^\d+$/.test(String(player.gcId || "")) ? String(player.gcId) : undefined,
        ...Object.fromEntries(STORED_FIELDS.map(field => [field, plain(player[field])])) };
      await chrome.storage.local.set({ [key]: { player: safePlayer, firstSeen: prior?.firstSeen || new Date().toISOString(),
        analyzedAt: new Date().toISOString() } });
      pruneHistory().catch(() => {});
      return { saved: true };
    });
    historyQueue.then(sendResponse).catch(error => sendResponse({ error: error.message || "Falha ao salvar histórico." }));
    return true;
  }
  if (message.type === "CSREP_CHECK") {
    (async () => {
      if (!/^\d{17}$/.test(message.steamId || "")) return { unavailable: true, reason: "Steam ID indisponível" };
      const { csrepApiKey } = await chrome.storage.local.get("csrepApiKey");
      if (typeof csrepApiKey !== "string" || !csrepApiKey.trim()) return { unavailable: true, reason: "Chave API CSRep não configurada" };
      const cached = repCache.get(message.steamId);
      if (cached && cached.key === csrepApiKey && cached.expires > Date.now()) return message.diagnose ? { ...cached.value, fields: cached.fields } : cached.value;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://csrep.gg/api/players/${message.steamId}`, {
          headers: { "X-API-Key": csrepApiKey }, signal: controller.signal
        });
        if (!response.ok) return { unavailable: true, reason: `CSRep HTTP ${response.status}` };
        const data = await response.json();
        if (data?.status && data.status !== "OK") return { unavailable: true, reason: `CSRep: ${String(data.message || data.status).slice(0, 80)}` };
        const result = data?.result || data;
        const trust = result?.trust_rating == null ? NaN : Number(result.trust_rating);
        const leaves = repLeaves(result);
        const value = { v: 2, trust: Number.isFinite(trust) && trust >= 0 && trust <= 100 ? trust : null,
          vacBan: result?.bans?.vac === true, gameBan: result?.bans?.game === true,
          faceitBan: result?.bans?.faceit === true, stats: repStats(leaves) };
        // Field paths only (no values), for the diagnostic report.
        const fields = [...leaves.values()].map(leaf => leaf.path).slice(0, 80);
        repCache.set(message.steamId, { key: csrepApiKey, value, fields, expires: Date.now() + 300_000 });
        return message.diagnose ? { ...value, fields } : value;
      } catch { return { unavailable: true, reason: "Consulta CSRep indisponível" }; }
      finally { clearTimeout(timeout); }
    })().then(sendResponse);
    return true;
  }
  if (message.type === "CSWATCH_CHECK") {
    (async () => {
      if (!/^\d{17}$/.test(message.steamId || "")) return { unavailable: true };
      const cached = watchCache.get(message.steamId);
      if (cached && cached.expires > Date.now()) return cached.value;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://cswatch.gg/api/public/player/${message.steamId}`, { signal: controller.signal });
        if (!response.ok) return { unavailable: true };
        const data = await response.json();
        const value = {
          score: Number.isFinite(data.reputationScore) ? data.reputationScore : null,
          risk: typeof data.riskLevel === "string" ? data.riskLevel.slice(0, 25) : null,
          flagged: data.isCheater === true,
          convictions: Number.isInteger(data.convictionCount) ? data.convictionCount : null
        };
        watchCache.set(message.steamId, { value, expires: Date.now() + 300_000 });
        return value;
      } catch { return { unavailable: true }; }
      finally { clearTimeout(timeout); }
    })().then(sendResponse);
    return true;
  }
  if (message.type === "STEAM_HEALTH") {
    (async () => {
      const { steamApiKey } = await chrome.storage.local.get("steamApiKey");
      if (!/^[a-f0-9]{32}$/i.test(steamApiKey || "")) return { steamKeyConfigured: false };
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const url = new URL("https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/");
        url.searchParams.set("key", steamApiKey);
        url.searchParams.set("steamids", "76561197960287930"); // a public profile, only to see that the key is accepted
        const response = await fetch(url, { signal: controller.signal });
        return { steamKeyConfigured: true, steamApiStatus: response.status };
      } catch { return { steamKeyConfigured: true, steamApiError: "rede ou tempo esgotado" }; }
      finally { clearTimeout(timeout); }
    })().then(sendResponse).catch(() => sendResponse({ steamKeyConfigured: false, steamApiError: "falha interna" }));
    return true;
  }
  if (message.type === "STEAM_CHECK") {
    (async () => {
      if (!/^\d{17}$/.test(message.steamId || "")) return { hoursOk: null, ageOk: null, reason: "Steam ID indisponível" };
      const { steamApiKey } = await chrome.storage.local.get("steamApiKey");
      if (!/^[a-f0-9]{32}$/i.test(steamApiKey || "")) return { hoursOk: null, ageOk: null, noKey: true, reason: "Configure a chave Steam no popup" };
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const getJson = async (path, params, service = false) => {
        const url = new URL(`https://api.steampowered.com/${path}`);
        url.searchParams.set("key", steamApiKey);
        if (service) url.searchParams.set("input_json", JSON.stringify({ steamid: message.steamId, ...params }));
        else for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`Steam API: HTTP ${response.status}`);
        return response.json();
      };
      try {
        const [summary, games, bans] = await Promise.allSettled([
          getJson("ISteamUser/GetPlayerSummaries/v2/", { steamids: message.steamId }),
          getJson("IPlayerService/GetOwnedGames/v1/", { steamid: message.steamId, include_played_free_games: "1" }),
          getJson("ISteamUser/GetPlayerBans/v1/", { steamids: message.steamId })
        ]);
        const profile = summary.status === "fulfilled" ? summary.value?.response?.players?.[0] : null;
        const created = profile?.timecreated;
        // communityvisibilitystate 3 = public. A private profile hides its creation date and its games.
        const privateProfile = Number.isFinite(profile?.communityvisibilitystate) && profile.communityvisibilitystate !== 3;
        const owned = games.status === "fulfilled" ? games.value?.response : null;
        const game = Array.isArray(owned?.games) ? owned.games.find(item => item.appid === 730) : null;
        // Restricted playtime: private profile or game details (no games list), or Steam's "keep my total playtime
        // private" option, which reports CS2 with 0 minutes. Every GC match is played in CS2, so a real 0 can't happen.
        const hoursHidden = privateProfile || (games.status === "fulfilled" && !Array.isArray(owned?.games)) || game?.playtime_forever === 0;
        const hours = !hoursHidden && Number.isFinite(game?.playtime_forever) ? Math.round(game.playtime_forever / 60) : null;
        const ageDays = Number.isFinite(created) ? Math.floor((Date.now() / 1000 - created) / 86400) : null;
        const ban = bans.status === "fulfilled" ? bans.value?.players?.[0] : null;
        const problems = [];
        if (summary.status === "rejected") problems.push(`Perfil Steam: ${summary.reason?.message || "falha"}`);
        else if (privateProfile) problems.push("Perfil Steam privado: horas e idade da conta ocultas");
        else if (ageDays === null) problems.push("Data de criação da Steam indisponível");
        if (games.status === "rejected") problems.push(`Jogos Steam: ${games.reason?.message || "falha"}`);
        else if (hoursHidden && !privateProfile) problems.push("Horas de CS2 privadas na Steam");
        else if (hours === null && !privateProfile) problems.push("CS2 não encontrado na Steam");
        return { v: 2, checkedAt: Date.now(), hours, ageDays, hoursHidden, privateProfile,
          hoursOk: hours === null ? null : hours > 1000,
          ageOk: ageDays === null ? null : ageDays >= 365,
          vacBanned: typeof ban?.VACBanned === "boolean" ? ban.VACBanned : null,
          gameBans: Number.isInteger(ban?.NumberOfGameBans) ? ban.NumberOfGameBans : null,
          reason: problems.length ? problems.join(" · ") : null };
      } finally { clearTimeout(timeout); }
    })().then(sendResponse).catch(() => sendResponse({ hoursOk: null, ageOk: null, reason: "Consulta Steam indisponível" }));
    return true;
  }
  // The diagnostic checks the GC API with a player from the page (no fixed ID in the code).
  if (message.type === "GC_HEALTH") {
    (async () => {
      if (!/^\d{1,12}$/.test(String(message.gcId || ""))) return { apiStatus: null, apiSkipped: "nenhum jogador na página" };
      const now = new Date();
      const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetch(`${GC_ORIGIN}/api/box/historyFilterDate/${message.gcId}/${month}`, {
          credentials: "include", headers: { Accept: "application/json" }, signal: controller.signal
        });
        return { apiStatus: response.status };
      } catch (error) { return { apiError: error.name === "AbortError" ? "tempo esgotado" : "falha de rede" }; }
      finally { clearTimeout(timeout); }
    })().then(sendResponse);
    return true;
  }
  if (!/^\/(?:player\/[\w%-]+|api\/box\/historyFilterDate\/\d+\/\d{4}-\d{2}|api\/box\/init\/\d+|api\/box\/history\/\d+\/maps|api\/player-card\/\d+|lobby\/partida\/\d+\/1)$/.test(message.path || "")) {
    sendResponse({ error: "Endereço de consulta inválido." });
    return false;
  }
  (async () => {
    await gcSlot();
    try { return await gcFetch(message); } finally { gcRelease(); }
  })().then(sendResponse).catch(error => sendResponse({ error: error.message || "Falha na conexão com a GC." }));
  return true;
});
// One GC request, after it got a slot.
async function gcFetch(message) {
  if (Date.now() < gcPausedUntil) throw new Error(`A GC limitou as consultas. Nova tentativa em ${Math.ceil((gcPausedUntil - Date.now()) / 1000)} s.`);
  const isApi = message.path.startsWith("/api/");
  const wantsJson = message.format === "json";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  let response;
  try {
    response = await fetch(GC_ORIGIN + message.path, {
      credentials: "include",
      headers: isApi ? { Accept: "application/json" } : { Accept: wantsJson ? "application/json" : "text/html" },
      signal: controller.signal
    });
  } catch (error) {
    if (error.name === "AbortError") throw new Error("A consulta à GC demorou demais. Tente novamente.");
    throw error;
  } finally { clearTimeout(timeout); }
  if (response.status === 429) {
    const wait = Number(response.headers?.get?.("Retry-After"));
    gcPausedUntil = Date.now() + (Number.isFinite(wait) && wait > 0 ? Math.min(wait, 600) : 60) * 1000;
    throw new Error("A GC limitou as consultas (429). Pausando as consultas por um tempo.");
  }
  if (response.status === 401 || response.status === 403) throw new Error("A GC recusou a consulta (401/403). Confira a sessão; a API pode ter alterado o acesso.");
  if (!response.ok) throw new Error(`A GC respondeu com erro ${response.status}.`);
  const body = wantsJson ? await response.json() : await response.text();
  return { body };
}
