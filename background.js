const GC_ORIGIN = "https://gamersclub.com.br";
const watchCache = new Map();
let watchCalls = [];
const repCache = new Map();
const leetifyCache = new Map();
const LEETIFY_API = "https://api-public.cs-prod.leetify.com/v3/profile";
let historyQueue = Promise.resolve();
// One storage key per player, so reading one player doesn't load the whole history. Versions up to 1.7 kept every
// player in a single "playerHistory" object; it is split once.
const historyKey = id => `player:${String(id || "").toLowerCase()}`;
const historyReady = chrome.storage.local.get("playerHistory").then(async ({ playerHistory }) => {
  if (!playerHistory || typeof playerHistory !== "object") return;
  await chrome.storage.local.set(Object.fromEntries(Object.entries(playerHistory).map(([id, entry]) => [historyKey(id), entry])));
  await chrome.storage.local.remove("playerHistory");
}).catch(() => {});
// Up to v1.26.5 a false room (the whole page, titled after the "Ranked Rise" / "Ranked Pro" banner) entered the hit
// rate: its results and sightings are taken out.
const falseRoom = entry => /^RANKED (?:Rise|Pro)$/i.test(String(entry?.title || "").trim());
chrome.storage.local.get(["verdictResults", "verdictLog"]).then(async stored => {
  const update = {};
  for (const key of ["verdictResults", "verdictLog"]) {
    if (Array.isArray(stored?.[key]) && stored[key].some(falseRoom)) update[key] = stored[key].filter(entry => !falseRoom(entry));
  }
  if (Object.keys(update).length) await chrome.storage.local.set(update);
}).catch(() => {});
// Players not seen for 30 days are dropped, at most once every 12 hours. The time of the last pass is kept in
// storage: the service worker restarts after every idle half minute, and a pass used to read the whole storage
// (10,000+ players, ~30 MB) in one go at each restart, holding up every GC request meanwhile. Now the keys are
// listed first and the entries read 300 at a time.
const HISTORY_DAYS = 30;
const PRUNE_EVERY = 12 * 3_600_000;
let pruning = null;
function pruneHistory() {
  pruning ||= (async () => {
    const { historyPrunedAt } = await chrome.storage.local.get("historyPrunedAt");
    if (Date.now() - (Number(historyPrunedAt) || 0) < PRUNE_EVERY) return;
    await chrome.storage.local.set({ historyPrunedAt: Date.now() });
    const cutoff = Date.now() - HISTORY_DAYS * 86_400_000;
    const keys = typeof chrome.storage.local.getKeys === "function" ? await chrome.storage.local.getKeys()
      : Object.keys(await chrome.storage.local.get(null));
    const tracked = keys.filter(key => key.startsWith("player:") || key.startsWith("match:"));
    // match:{id} entries are scoreboard line-ups kept by the content script for "already played against them".
    const old = [];
    for (let i = 0; i < tracked.length; i += 300) {
      const chunk = await chrome.storage.local.get(tracked.slice(i, i + 300));
      for (const key of tracked.slice(i, i + 300)) {
        const entry = chunk[key];
        if (key.startsWith("player:") ? !(Date.parse(entry?.analyzedAt) > cutoff) : !(entry?.at > cutoff)) old.push(key);
      }
    }
    if (old.length) await chrome.storage.local.remove(old);
  })().finally(() => { pruning = null; });
  return pruning;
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
const REP_PERCENT = new Set(["aimAccuracy", "headAccuracy", "kast", "winrate", "opening", "clutch", "trade", "survival"]);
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
  "monthDetail", "maps", "card", "form", "rating", "slowCheckedAt", "dataVersion", "prevMonth", "steamLookedAt", "leetify"];
// GC requests go in lanes across every tab; the rest wait in line. The JSON API (/api/…) takes 8 at a time. Profile
// pages (/player/…, only read for the Steam id) are what the GC rate-limits hard: live, ~12 pages in a row and then
// a 429 for a minute, while 180 API calls went through. So they go 2 at a time, 200 ms apart, at most 10 in a row
// and then one every 6 s. Other pages (/lobby/partida/…) go 2 at a time. A 429 pauses only its own lane, and that
// lane then goes one request every 300 ms for 5 more minutes.
const GENTLE_GAP = 300;
const LANES = { api: { slots: 8, gap: 0 }, profile: { slots: 2, gap: 200, burst: 10, refill: 6000 }, page: { slots: 2, gap: 200 } };
for (const lane of Object.values(LANES)) Object.assign(lane, { active: 0, waiting: [], pausedUntil: 0, gentleUntil: 0, nextStart: 0,
  tokens: lane.burst ?? 0, refilledAt: Date.now() });
const laneOf = path => path.startsWith("/api/") ? LANES.api : path.startsWith("/player/") ? LANES.profile : LANES.page;
async function gcSlot(lane) {
  if (lane.active < lane.slots) { lane.active++; return; }
  await new Promise(resolve => lane.waiting.push(resolve));
}
function gcRelease(lane) {
  const next = lane.waiting.shift();
  if (next) next(); else lane.active--;
}
async function gcPace(lane) {
  const now = Date.now();
  let start = now;
  // Token bucket: `burst` requests right away, then one more every `refill` ms.
  if (lane.refill) {
    lane.tokens = Math.min(lane.burst, lane.tokens + (now - lane.refilledAt) / lane.refill);
    lane.refilledAt = now;
    lane.tokens--;
    if (lane.tokens < 0) start += -lane.tokens * lane.refill;
  }
  const gap = now < lane.gentleUntil ? Math.max(lane.gap, GENTLE_GAP) : lane.gap;
  if (gap) {
    start = Math.max(start, lane.nextStart);
    lane.nextStart = start + gap;
  }
  if (start > now) await new Promise(resolve => setTimeout(resolve, start - now));
}
// The content script waits retryIn ms and asks again, so a pause never leaves a player without data.
function paused(message, lane) {
  return Object.assign(new Error(message), { retryIn: Math.max(1000, lane.pausedUntil - Date.now()) });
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
// GC: the JSON the /warmup-cs2 page loads (POST, body = the selected filters; [] = all, ~30 servers), public — no
// session needed. Its own buttons connect to mask:port. Deathmatch servers only (DM Rifle, DM Pistol HS, Multimod).
// `ac`: needs the GC anti-cheat open. The page offers a server at 80 % or fuller only to subscribers (reserved
// slots), so such a server is flagged.
const GC_SERVERS_API = `${GC_ORIGIN}/api/servers?server-type=CS2&page=1&items=90`;
function gcServers(data) {
  return (Array.isArray(data?.servers) ? data.servers : [])
    .filter(server => server?.mode_name === "Deathmatch" && ADDRESS.test(`${server.mask || server.ip}:${server.port}`))
    .map(server => {
      const humans = count(Number(server.slots_used));
      const slots = count(Number(server.slots));
      return { source: "GC", address: `${server.mask || server.ip}:${server.port}`.match(ADDRESS)[0], name: String(server.name || "Servidor GC").slice(0, 60),
        map: typeof server.map_name === "string" ? server.map_name.slice(0, 40) : null, humans, bots: null, slots,
        stale: false, ac: server.ac === true,
        reserved: server.has_reserved_slots === true && humans !== null && slots > 0 && humans / slots >= 0.8 };
    });
}
let dmCache = null;
async function dmServers() {
  if (dmCache && dmCache.expires > Date.now()) return dmCache.value;
  const load = async (url, options, read) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (!response.ok) return { servers: [], error: `HTTP ${response.status}` };
      return { servers: read(await response.json()) };
    } catch { return { servers: [], error: "sem resposta" }; }
    finally { clearTimeout(timeout); }
  };
  const [warmup, gc] = await Promise.all([
    load(WARMUP_API, {}, warmupServers),
    load(GC_SERVERS_API, { method: "POST", headers: { "Content-Type": "application/json;charset=UTF-8", Accept: "application/json" }, body: "[]" }, gcServers)
  ]);
  const open = server => !server.stale && server.humans !== null && server.slots !== null && server.humans < server.slots;
  const status = result => ({ total: result.servers.length, open: result.servers.filter(open).length, error: result.error || null });
  const value = { at: Date.now(), sources: { warmup: status(warmup), gc: status(gc) },
    servers: [...gc.servers, ...warmup.servers].filter(open).sort((a, b) => b.humans - a.humans) };
  dmCache = { value, expires: Date.now() + 20_000 };
  return value;
}
// Without a Steam key: the same facts from the player's public Steam profile, so everyone in a lobby gets the same
// verdict whether they set a key or not. The XML has the creation date, the VAC ban and the hours of the games played
// in the last two weeks; the game bans are only on the page. Cookies stay out (credentials: "omit"): signed in, Steam
// would show each user their own friends' private data. Steam answered 429 after some 35 profiles in 6 s, so: 5 at
// once, then one every 6 s (the pace of the GC profile pages, which give the Steam id); whoever would wait over 12 s is left for the next refresh, and a 429 stops it for 5 minutes.
const PUBLIC_STEAM_GAP = 6000;
const publicSteam = { next: 0, pausedUntil: 0 };
async function steamPage(url) {
  if (publicSteam.pausedUntil > Date.now()) throw new Error("Steam limitou as consultas");
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(8000) });
  if (response.status === 429) publicSteam.pausedUntil = Date.now() + 300_000;
  if (!response.ok) throw new Error(`Perfil Steam: HTTP ${response.status}`);
  return response.text();
}
function parsePublicSteam(xml, html, now = Date.now()) {
  const tag = (text, name) => text.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${name}>`))?.[1].trim();
  const visibility = Number(tag(xml, "visibilityState"));
  if (!visibility) return null;
  const privateProfile = visibility !== 3;
  // "February 10, 2017", or "December 4" for an account made this year.
  const since = tag(xml, "memberSince");
  const created = since ? Date.parse(`${since}${/\d{4}$/.test(since) ? "" : `, ${new Date(now).getFullYear()}`} UTC`) : NaN;
  const ageDays = Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / 86_400_000)) : null;
  const game = [...xml.matchAll(/<mostPlayedGame>([\s\S]*?)<\/mostPlayedGame>/g)].map(match => match[1]).find(text => /\/app\/730\b/.test(text));
  const played = Number(String((game && tag(game, "hoursOnRecord")) ?? "").replace(/,/g, "") || NaN);
  const hours = Number.isFinite(played) ? Math.round(played) : null;
  // Someone in a GC lobby plays CS2, so a public profile that doesn't list it is hiding its games.
  const hoursHidden = hours === null;
  const vacBanned = tag(xml, "vacBanned") === "1";
  // Already out by the XML alone: the page (html null = not fetched yet) would change nothing.
  const failed = vacBanned || (hours !== null && hours <= 1000) || (ageDays !== null && ageDays < 365);
  if (!failed && html === null) return { needsPage: true, custom: tag(xml, "customURL") };
  if (html !== null && !/class="[^"]*(?:profile_page|profile_header)/.test(html)) return null;
  const bans = (html || "").match(/class="profile_ban_status"[\s\S]{0,1500}/)?.[0] || "";
  const gameBans = html === null ? null : /multiple game bans/i.test(bans) ? 2 : Number(bans.match(/(\d+)\s+game bans? on record/i)?.[1] || 0);
  return { v: 2, source: "public", checkedAt: now, hours, ageDays, hoursHidden, privateProfile,
    hoursOk: hours === null ? null : hours > 1000, ageOk: ageDays === null ? null : ageDays >= 365,
    vacBanned: vacBanned || /VAC bans? on record/i.test(bans), gameBans,
    reason: privateProfile ? "Perfil Steam privado: horas e idade da conta ocultas" : hoursHidden ? "Horas de CS2 privadas na Steam" : null };
}
async function publicSteamCheck(steamId) {
  const now = Date.now();
  const at = Math.max(publicSteam.next, now - 4 * PUBLIC_STEAM_GAP);
  if (publicSteam.pausedUntil > now || at - now > 12_000) return null;
  publicSteam.next = at + PUBLIC_STEAM_GAP;
  if (at > now) await new Promise(resolve => setTimeout(resolve, at - now));
  try {
    const xml = await steamPage(`https://steamcommunity.com/profiles/${steamId}/?xml=1&l=english`);
    const first = parsePublicSteam(xml, null);
    if (!first?.needsPage) return first;
    // Straight to the custom address, when there is one: /profiles/ would only redirect to it.
    const path = /^[\w-]{2,64}$/.test(first.custom || "") ? `id/${first.custom}` : `profiles/${steamId}`;
    return parsePublicSteam(xml, await steamPage(`https://steamcommunity.com/${path}/?l=english`));
  } catch { return null; }
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "DM_SERVERS") {
    dmServers().then(sendResponse).catch(() => sendResponse({ error: "Falha ao buscar os servidores." }));
    return true;
  }
  if (!["GC_FETCH", "GC_HEALTH", "STEAM_CHECK", "STEAM_HEALTH", "CSWATCH_CHECK", "CSREP_CHECK", "LEETIFY_CHECK", "GC_MATCH", "HISTORY_GET", "HISTORY_SAVE", "NOTIFY"].includes(message?.type)) return false;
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
      // CSWatch allows 30 requests a minute: past 25 the answer is "unavailable" at once (no waiting), and the
      // player is asked again on its next revalidation.
      watchCalls = watchCalls.filter(at => Date.now() - at < 60_000);
      if (watchCalls.length >= 25) return { unavailable: true };
      watchCalls.push(Date.now());
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://cswatch.gg/api/public/player/${message.steamId}`, { signal: controller.signal });
        if (!response.ok) return { unavailable: true };
        const data = await response.json();
        // v2: the score's parts (0–100 each, 100 = clean: ban_record, account_legitimacy, community_reports,
        // skill_consistency, rank_trajectory, social_graph, behavioral_signals), the reasons and the last ban's age.
        const parts = Object.fromEntries((Array.isArray(data.breakdown) ? data.breakdown : [])
          .filter(part => /^[a-z_]{1,40}$/.test(part?.key || "") && Number.isFinite(part.score)).map(part => [part.key, part.score]));
        const value = {
          v: 2,
          score: Number.isFinite(data.reputationScore) ? data.reputationScore : null,
          risk: typeof data.riskLevel === "string" ? data.riskLevel.slice(0, 25) : null,
          flagged: data.isCheater === true,
          convictions: Number.isInteger(data.convictionCount) ? data.convictionCount : null,
          parts,
          factors: (Array.isArray(data.factors) ? data.factors : []).filter(item => typeof item === "string").slice(0, 8).map(item => item.slice(0, 60)),
          lastBanDays: Number.isInteger(data.bans?.lastBanDays) && data.bans.lastBanDays > 0 ? data.bans.lastBanDays : null,
          // CSWatch answers from its stored snapshot: "stale" = old, recomputed when someone opens the profile on
          // the site. Kept so a stale score is asked again within hours instead of the next day.
          stale: data.stale === true,
          storedAt: Number.isFinite(Date.parse(data.storedAt)) ? Date.parse(data.storedAt) : null,
          checkedAt: Date.now()
        };
        watchCache.set(message.steamId, { value, expires: Date.now() + (value.stale ? 60_000 : 300_000) });
        return value;
      } catch { return { unavailable: true }; }
      finally { clearTimeout(timeout); }
    })().then(sendResponse);
    return true;
  }
  // Leetify's public API (no key). 404 = the player has no Leetify account, which is most GC players; those who
  // have one usually import their GC matches, so the figures are GC-based. Kept: the Leetify rating, the sub-ratings
  // (aim and positioning 0–100), FACEIT level/ELO, win rate, matches, and the players they queue with most
  // (recent_teammates with 5+ matches together), for spotting a premade room.
  if (message.type === "LEETIFY_CHECK") {
    (async () => {
      if (!/^\d{17}$/.test(message.steamId || "")) return { unavailable: true };
      const cached = leetifyCache.get(message.steamId);
      if (cached && cached.expires > Date.now()) return cached.value;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`${LEETIFY_API}?steam64_id=${message.steamId}`, { signal: controller.signal });
        if (response.status === 404) return remember({ v: 1, missing: true });
        if (!response.ok) return { unavailable: true };
        const data = await response.json();
        const finite = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
        const recent = Array.isArray(data.recent_matches) ? data.recent_matches : [];
        return remember({ v: 1, rating: finite(data.ranks?.leetify), aim: finite(data.rating?.aim), positioning: finite(data.rating?.positioning),
          utility: finite(data.rating?.utility), faceit: Number.isInteger(data.ranks?.faceit) ? data.ranks.faceit : null,
          faceitElo: Number.isInteger(data.ranks?.faceit_elo) ? data.ranks.faceit_elo : null,
          winrate: Number.isFinite(data.winrate) ? Math.round(data.winrate * 100) : null,
          matches: Number.isInteger(data.total_matches) ? data.total_matches : null,
          gcShare: recent.length ? Math.round(recent.filter(match => match?.data_source === "gamers_club").length / recent.length * 100) : null,
          mates: (Array.isArray(data.recent_teammates) ? data.recent_teammates : [])
            .filter(mate => /^\d{17}$/.test(mate?.steam64_id || "") && mate.recent_matches_count >= 5).map(mate => mate.steam64_id).slice(0, 20) });
      } catch { return { unavailable: true }; }
      finally { clearTimeout(timeout); }
      function remember(value) {
        leetifyCache.set(message.steamId, { value, expires: Date.now() + 300_000 });
        return value;
      }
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
      if (!/^[a-f0-9]{32}$/i.test(steamApiKey || "")) return await publicSteamCheck(message.steamId) ||
        { hoursOk: null, ageOk: null, noKey: true, reason: "Perfil público da Steam indisponível agora; com a chave Steam a checagem é direta" };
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
  // The user's current match. The GC's answer also carries the server's IP, password and a token: only the line-ups
  // leave this worker.
  if (message.type === "GC_MATCH") {
    (async () => {
      await gcSlot(LANES.api);
      try {
        const { body } = await gcFetch({ path: "/api/lobby/match", format: "json" }, LANES.api);
        return gcMatch(body);
      } finally { gcRelease(LANES.api); }
    })().then(sendResponse).catch(error => sendResponse({ error: error.message || "Falha na conexão com a GC.", retryIn: error.retryIn }));
    return true;
  }
  if (!/^\/(?:player\/[\w%-]+|api\/box\/historyFilterDate\/\d+\/\d{4}-\d{2}|api\/box\/init\/\d+|api\/box\/history\/\d+\/maps|api\/player-card\/\d+|lobby\/partida\/\d+\/1)$/.test(message.path || "")) {
    sendResponse({ error: "Endereço de consulta inválido." });
    return false;
  }
  (async () => {
    const lane = laneOf(message.path);
    await gcSlot(lane);
    try { return await gcFetch(message, lane); } finally { gcRelease(lane); }
  })().then(sendResponse).catch(error => sendResponse({ error: error.message || "Falha na conexão com a GC.", retryIn: error.retryIn }));
  return true;
});
function gcMatch(body) {
  const match = body?.data || body || {};
  const players = team => (Array.isArray(team?.players) ? team.players : []).filter(player => /^\d{1,12}$/.test(String(player?.id ?? "")))
    .map(player => ({ id: String(player.id), name: String(player.nick || "").trim().slice(0, 80) || null,
      level: Number.isInteger(player.level) ? player.level : null }));
  return { playerId: /^\d{1,12}$/.test(String(match.playerId ?? "")) ? String(match.playerId) : null,
    teams: [players(match.teamA), players(match.teamB)] };
}
// One GC request, after it got a slot.
async function gcFetch(message, lane) {
  await gcPace(lane);
  if (Date.now() < lane.pausedUntil) throw paused(`A GC limitou as consultas. Nova tentativa em ${Math.ceil((lane.pausedUntil - Date.now()) / 1000)} s.`, lane);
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
    lane.pausedUntil = Date.now() + (Number.isFinite(wait) && wait > 0 ? Math.min(wait, 600) : 60) * 1000;
    lane.gentleUntil = lane.pausedUntil + 300_000;
    throw paused("A GC limitou as consultas (429). Pausando as consultas por um tempo.", lane);
  }
  if (response.status === 401 || response.status === 403) throw new Error("A GC recusou a consulta (401/403). Confira a sessão; a API pode ter alterado o acesso.");
  if (!response.ok) throw new Error(`A GC respondeu com erro ${response.status}.`);
  const body = wantsJson ? await response.json() : await response.text();
  return { body };
}
