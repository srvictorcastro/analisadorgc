(() => {
  "use strict";
  const GC = globalThis.GCAnalyzer;
  const cache = new Map();
  const lobbyPath = /\/(?:lobby|lobbies|ranked|hub)(?:\/|$)/i;
  const profilePath = /^\/(?:player|jogador)\/([^/?#]+)/i;
  const roomSelector = '[id^="roomCardWrapper-"], [id^="room-card-"], [id^="lobby-card-"], [id^="lobby-"], .sala-card-wrapper, [class*="RoomCardWrapper"], [class*="LobbyCard"]';
  const playerSelector = 'a[href*="/player/"], a[href*="/jogador/"], .LobbyPlayerVertical, .sala-lineup-imagem a, .sala-lineup-player a, [data-player-id], [data-playerid], [data-gcid], [id^="trigger-"], img[src*="/avatar/"], img[src*="/players/"]';
  const mineSelector = ".MyRoom, [data-my-room='true'], [data-is-my-room='true']";
  const titleSelector = '.LobbyRoom__title,h1,h2,h3,h4,[class*="RoomName"],[class*="room-name"],[class*="RoomTitle"],[class*="room-title"],[class*="LobbyName"],[class*="lobby-name"]';
  const ownSelector = `${mineSelector}, #lobbyContent, [class*="MyRoom"], [class*="my-room"], [class*="OwnRoom"]`;
  const selfLinkSelector = ["header", "nav", '[class*="Header"]', '[class*="Navbar"]', '[class*="navbar"]']
    .flatMap(area => [`${area} a[href*="/player/"]`, `${area} a[href*="/jogador/"]`]).join(", ");
  const RECENT_TTL = 10 * 60_000;
  const SLOW_TTL = 6 * 60 * 60_000;
  const STEAM_TTL = 24 * 60 * 60_000;
  const DATA_VERSION = 4;
  let roomKey = 0;
  let progress = { total: 0, completed: 0 };
  let latest = null;
  let latestSignature = "";
  let latestRun = 0;
  let runId = 0;
  let updatedAt = null;
  let refreshTimer;
  let chosenRoomId = null;
  let detectedOwnId = null;
  let manualPlayers = [];


  // Same order as GC Booster's getPlayersIds: profile link (own or a child <a>), data attributes, tooltip trigger
  // id, then the avatar image (own or a child <img>), whose file can be "/avatar/{id}_full.jpg".
  function playerFrom(element) {
    const href = element.getAttribute("href") || element.querySelector?.('a[href*="/jogador/"], a[href*="/player/"]')?.getAttribute("href");
    let id = element.getAttribute("data-player-id") || element.getAttribute("data-playerid") || element.getAttribute("data-gcid");
    if (!id && href) {
      try { id = new URL(href, location.href).pathname.match(profilePath)?.[1]; } catch { /* invalid link */ }
    }
    if (!id) id = element.id?.match(/^trigger-(\d+)$/)?.[1];
    if (!id) {
      const src = element.getAttribute("src") || element.querySelector?.("img[src]")?.getAttribute("src") || "";
      id = src.match(/\/(?:players\/)?avatar\/(\d{3,})/i)?.[1] || src.match(/\/(?:players|jogador|player)\/(\d{3,})/i)?.[1];
    }
    if (!id) return null;
    try { id = decodeURIComponent(id); } catch { return null; }
    if (id === "0" || ["history", "matches", "settings"].includes(id.toLowerCase())) return null;
    // A player box's own text is mostly its level badge, so names come from the link, nickname or avatar first;
    // a bare 1–3 digit text is a level, never a name.
    const link = element.matches?.("a") ? null : element.querySelector?.('a[href*="/jogador/"], a[href*="/player/"]');
    const image = element.matches?.("img") ? element : element.querySelector?.("img[alt]");
    const nick = element.querySelector?.('[class*="nickname" i]');
    const name = [element.getAttribute("data-player-name"), element.getAttribute("title"), element.getAttribute("aria-label"),
      link?.getAttribute("title"), link?.getAttribute("aria-label"), nick?.textContent, image?.getAttribute("alt"), element.textContent]
      .map(value => value?.trim()).find(value => value && !/^\d{1,3}$/.test(value)) || id;
    const playerBox = element.closest(".LobbyPlayerVertical, .sala-lineup-player");
    const levelText = playerBox?.querySelector(".badge-level-value, .new-badge-level, [data-level]")?.getAttribute("data-level") ||
      playerBox?.querySelector(".badge-level-value")?.textContent;
    const level = Number(levelText);
    return { id, name: name.split(" | KDR:")[0].slice(0, 80), level: Number.isInteger(level) && level >= 1 && level <= 100 ? level : null };
  }
  function playersIn(element) {
    const players = new Map();
    for (const node of element.querySelectorAll(playerSelector)) {
      if (node.closest(".infos_lobby, .gcbooster_lupa, #gc-analyzer-panel, .PlayerPlaceholder")) continue;
      if (node.querySelector?.(".PlayerPlaceholder")) continue;
      const player = playerFrom(node);
      if (player && !players.has(player.id.toLowerCase())) players.set(player.id.toLowerCase(), player);
    }
    return [...players.values()];
  }
  function lobbyUrl(link) {
    try {
      const url = new URL(link.href, location.href);
      if (/(^|\.)gamersclub\.(?:com\.br|gg)$/.test(url.hostname) && lobbyPath.test(url.pathname)) return url.href;
    } catch { /* invalid link */ }
    return null;
  }
  function selfId() {
    for (const link of document.querySelectorAll(selfLinkSelector)) {
      if (link.closest(roomSelector)) continue;
      const id = playerFrom(link)?.id;
      if (id) return id.toLowerCase();
    }
    return null;
  }
  // One element per room. The GC list renders each room as #roomCardWrapper-{id} (the element GC Booster filters),
  // so those win. Otherwise the generic selectors apply, and an element holding other matches is a list or a
  // wrapper, never a room — taking the outermost match could select the whole list.
  function roomCards() {
    const wrappers = [...document.querySelectorAll('[id^="roomCardWrapper-"]')];
    if (wrappers.length) return wrappers.filter(card => !wrappers.some(other => other !== card && other.contains(card)));
    const candidates = [...document.querySelectorAll(roomSelector)].filter(card =>
      !card.id.startsWith("lobby-") || card.id.startsWith("lobby-card-") || /^lobby-\d+$/.test(card.id));
    return candidates.filter(card => !candidates.some(other => other !== card && card.contains(other)));
  }
  // A card's identity survives the GC re-rendering the list: its element id (roomCardWrapper-123) or its title.
  function cardIdentity(card, fallback = "") {
    const cardId = card.id.match(/(\d+)$/)?.[1] || card.getAttribute("data-room-id") || card.getAttribute("data-id");
    const title = (card.querySelector(titleSelector)?.textContent.trim() || card.getAttribute("data-room-name") ||
      card.getAttribute("aria-label") || card.getAttribute("title") || `Lobby ${cardId || fallback}`).slice(0, 100);
    return { title, roomId: `card:${card.id || card.getAttribute("data-room-id") || card.getAttribute("data-id") || title}` };
  }
  function isOwnCard(card, players, me) {
    return Boolean(card.matches?.(mineSelector) || card.querySelector?.(mineSelector) ||
      (me && players.some(player => player.id.toLowerCase() === me)));
  }
  function discover() {
    const found = new Map();
    const me = selfId();
    for (const card of roomCards()) {
      const players = playersIn(card);
      if (!players.length || players.length > 10) continue;
      if (!card.dataset.gcAnalyzerKey) card.dataset.gcAnalyzerKey = String(++roomKey);
      const link = [...card.querySelectorAll("a[href]")].map(lobbyUrl).find(Boolean);
      const key = card.dataset.gcAnalyzerKey;
      const { title, roomId } = cardIdentity(card, found.size + 1);
      found.set(`card:${key}`, { key, roomId, mine: isOwnCard(card, players, me), url: link || null, title, players });
    }
    const links = document.querySelectorAll('a[href*="lobby"], a[href*="ranked"], a[href*="hub"]');
    for (const link of links) {
      const url = lobbyUrl(link);
      if (!url) continue;
      if (link.closest(roomSelector)) continue;
      let container = link.parentElement;
      let candidate = null;
      for (let depth = 0; container && depth < 7; depth++, container = container.parentElement) {
        const players = playersIn(container);
        if (players.length >= 5 && players.length <= 10) { candidate = { container, players }; break; }
        if (players.length > 10) break;
      }
      if (!candidate) continue;
      const title = candidate.container.querySelector("h1,h2,h3,h4,[data-lobby-name]")?.textContent.trim() ||
        link.getAttribute("title") || link.textContent.trim() || `Lobby ${found.size + 1}`;
      if (found.has(url)) continue;
      candidate.container.dataset.gcAnalyzerKey ||= String(++roomKey);
      found.set(url, { key: candidate.container.dataset.gcAnalyzerKey, roomId: `url:${url}`, mine: false, url, title: title.slice(0, 100), players: candidate.players });
    }
    const ownNode = [...document.querySelectorAll(ownSelector)].find(node => {
      const count = playersIn(node).length;
      return count >= 1 && count <= 10;
    });
    if (ownNode && ![...found.values()].some(lobby => lobby.mine)) {
      const ownPlayers = playersIn(ownNode);
      const ids = ownPlayers.map(player => player.id.toLowerCase());
      const existing = [...found.values()].find(lobby => ids.every(id => lobby.players.some(player => player.id.toLowerCase() === id)));
      if (existing) existing.mine = true;
      else found.set("own", { key: null, roomId: `own:${ownNode.id || "current"}`, mine: true, url: null,
        title: ownNode.querySelector("h1,h2,h3,h4")?.textContent.trim() || "Minha lobby", players: ownPlayers });
    }
    if (lobbyPath.test(location.pathname) && !found.size) {
      const current = playersIn(document.querySelector("#lobbyContent, .MyRoom") || document);
      if (current.length && current.length <= 10) {
        found.set(location.href, { key: null, roomId: `url:${location.href}`, mine: true, url: location.href, title: document.querySelector("h1,h2")?.textContent.trim() || document.title || "Lobby atual", players: current });
      }
    }
    return [...found.values()].sort((a, b) => Number(b.mine) - Number(a.mine)).slice(0, 30);
  }
  function request(type, payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...payload }, response => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else if (response?.error) reject(new Error(response.error));
        else resolve(response);
      });
    });
  }
  async function resolveId(player) {
    const response = await request("GC_FETCH", { path: `/player/${encodeURIComponent(player.id)}`, format: "text" });
    const id = /^\d+$/.test(player.id) ? player.id : GC.extractPlayerId(response.body);
    if (!id) throw new Error("ID GC indisponível no perfil");
    return { id, steamId: GC.extractSteamId(response.body), level: GC.extractGcLevel(response.body) ?? player.level };
  }
  async function fetchMonth(id, month) {
    return (await request("GC_FETCH", { path: `/api/box/historyFilterDate/${id}/${month}`, format: "json" })).body;
  }
  async function gcJson(path) {
    return (await request("GC_FETCH", { path, format: "json" })).body;
  }
  // /api/box/init is the profile's Rating box: last match (id, map, stat list), recent form and GC rating.
  // The match scoreboard is the fallback for the last match's kills and deaths.
  async function boxData(id, previous) {
    const init = await gcJson(`/api/box/init/${id}`);
    const box = { form: GC.recentForm(init), rating: GC.playerRating(init), lastMatch: null };
    const ref = GC.latestMatchRef(init);
    if (!ref) return box;
    const inline = GC.lastMatchStats(init);
    if (inline) {
      box.lastMatch = { ...ref, ...inline, kills: null, deaths: null };
      return box;
    }
    let line = previous?.id === ref.id && Number.isFinite(previous.kd) ? previous : null;
    if (!line) {
      try { line = GC.matchPlayerStats(await gcJson(`/lobby/partida/${ref.id}/1`), id); } catch { /* scoreboard unavailable */ }
    }
    box.lastMatch = { ...ref, kd: line?.kd ?? null, kills: line?.kills ?? null, deaths: line?.deaths ?? null };
    return box;
  }
  // A month that has ended no longer changes: it is fetched once, a day after it closed, and kept in the snapshot
  // with its totals and its ADR/KAST (entries saved before the ADR/KAST were kept are fetched once more).
  function closedMonth(entry, month) {
    if (entry?.key !== month || !entry.value || !("detail" in entry)) return null;
    const [year, index] = month.split("-").map(Number);
    return entry.at > new Date(year, index, 1).getTime() + 86_400_000 ? entry : null;
  }
  // Monthly totals and the Rating box refresh every 10 minutes; verified/Prime and map history every 6 hours.
  // Every request goes out at once; the background caps how many reach the GC together.
  async function recentData(id, months, previous = {}) {
    const slow = previous.dataVersion !== DATA_VERSION || !(Date.now() - (previous.slowCheckedAt || 0) < SLOW_TTL);
    const kept = closedMonth(previous.prevMonth, months[0]);
    const [bodies, box, card, maps] = await Promise.allSettled([
      Promise.all(months.map((month, index) => index === 0 && kept ? null : fetchMonth(id, month))),
      boxData(id, previous.lastMatch),
      slow ? gcJson(`/api/player-card/${id}`) : null,
      slow ? gcJson(`/api/box/history/${id}/maps`) : null
    ]);
    if (bodies.status === "rejected") throw bodies.reason;
    const values = bodies.value.map((body, index) => index === 0 && kept ? kept.value : GC.parseMonth(body));
    if (values.some(value => !value)) throw new Error("Estatísticas mensais incompletas");
    const recent = { statsMonths: months, stats: GC.combineMonths(values), monthStats: GC.combineMonths(values.slice(-1)),
      monthDetail: GC.monthDetails(bodies.value.at(-1)), lastMatchCheckedAt: Date.now(), dataVersion: DATA_VERSION,
      prevMonth: { key: months[0], value: values[0], detail: kept ? kept.detail : GC.monthDetails(bodies.value[0]),
        at: kept ? kept.at : Date.now() } };
    Object.assign(recent, box.status === "fulfilled" ? box.value
      : { lastMatch: previous.lastMatch ?? null, form: previous.form ?? [], rating: previous.rating ?? null });
    if (slow) {
      recent.card = card.status === "fulfilled" ? GC.parsePlayerCard(card.value) : previous.card ?? null;
      recent.maps = maps.status === "fulfilled" ? GC.mapStats(maps.value) : previous.maps ?? null;
      recent.slowCheckedAt = Date.now();
    }
    return recent;
  }
  // Steam (hours, age, bans), CSWatch and CSRep for a player seen for the first time, all at once.
  async function accountChecks(steamId) {
    if (!steamId) return { steam: { hoursOk: null, ageOk: null, reason: "Steam não vinculada no perfil GC" }, watch: { unavailable: true }, rep: { unavailable: true } };
    const [steam, watch, rep] = await Promise.allSettled([
      request("STEAM_CHECK", { steamId }), request("CSWATCH_CHECK", { steamId }), request("CSREP_CHECK", { steamId })
    ]);
    return { steam: steam.status === "fulfilled" ? steam.value : { hoursOk: null, ageOk: null, reason: steam.reason?.message || "Steam indisponível" },
      watch: watch.status === "fulfilled" ? watch.value : { unavailable: true },
      rep: rep.status === "fulfilled" ? rep.value : { unavailable: true } };
  }
  // A new player: the profile page gives the Steam id and the level. When the id on the page is already the numeric
  // GC id, the GC stats are fetched alongside it; the Steam-side checks start as soon as the Steam id is known.
  async function firstLook(player, months) {
    const early = /^\d+$/.test(player.id) ? recentData(player.id, months) : null;
    early?.catch(() => {});
    const { id, steamId, level } = await resolveId(player);
    const [checks, recent] = await Promise.all([accountChecks(steamId), early || recentData(id, months)]);
    const result = { ...player, gcId: id, level, steamId, ...recent, ...checks };
    await request("HISTORY_SAVE", { player: result });
    return result;
  }
  // A saved player is shown at once and brought up to date here, every source in parallel: CSRep once a key exists
  // (or for snapshots without its gameplay stats, rep.v < 2); Steam and CSWatch daily, and at once for snapshots
  // taken before restricted playtime was told apart from 0 hours (steam.v < 2); the GC stats every 10 minutes.
  async function revalidate(player, saved, months) {
    const steamId = saved.steamId;
    const repDue = Boolean(steamId && (saved.rep?.unavailable || saved.rep?.v !== 2) &&
      (await chrome.storage.local.get("csrepApiKey"))?.csrepApiKey);
    const steamDue = Boolean(steamId && (saved.steam?.v !== 2 || !(Date.now() - (saved.steam?.checkedAt || 0) < STEAM_TTL)));
    const recentDue = saved.dataVersion !== DATA_VERSION || !(Date.now() - (saved.lastMatchCheckedAt || 0) < RECENT_TTL);
    if (!repDue && !steamDue && !recentDue) return saved;
    const [rep, steam, watch, recent] = await Promise.allSettled([
      repDue ? request("CSREP_CHECK", { steamId }) : null,
      steamDue ? request("STEAM_CHECK", { steamId }) : null,
      steamDue ? request("CSWATCH_CHECK", { steamId }) : null,
      recentDue ? (async () => {
        const gcId = saved.gcId || (/^\d+$/.test(saved.id) ? saved.id : (await resolveId(player)).id);
        return { gcId, ...await recentData(gcId, months, saved) };
      })() : null
    ]);
    const result = { ...saved };
    let changed = false;
    if (rep.value && !rep.value.unavailable) { result.rep = rep.value; changed = true; }
    // Only a complete Steam answer replaces the saved one.
    if (steam.value?.v === 2 || steam.value?.noKey) { result.steam = steam.value; changed ||= steam.value.v === 2; }
    if (watch.value && !watch.value.unavailable) result.watch = watch.value;
    if (recent.value) { Object.assign(result, recent.value); changed = true; }
    if (changed) {
      try { await request("HISTORY_SAVE", { player: result }); } catch { /* saved with the next refresh */ }
    }
    return result;
  }
  async function runPlayer(player, months) {
    try {
      const saved = await request("HISTORY_GET", { playerId: player.id });
      if (!saved?.player?.stats) return await firstLook(player, months);
      const stale = { ...saved.player, name: player.name || saved.player.name };
      remember(player, stale);
      return await revalidate(player, stale, months).catch(() => stale);
    } catch (error) { return { ...player, error: error.message || "Falha na consulta" }; }
  }
  // Up to 8 jobs run at once, most important first: hover (4), the user's room (3), rooms on screen (2), other
  // complete rooms (1), rooms one player short and match scoreboards (0). Same priority keeps arrival order.
  const WORKERS = 8;
  const waiting = [];
  let running = 0;
  function pump() {
    waiting.sort((a, b) => b.priority - a.priority);
    while (running < WORKERS && waiting.length) {
      const job = waiting.shift();
      running++;
      job.task().then(job.resolve, job.reject).finally(() => { running--; pump(); });
    }
  }
  function schedule(task, priority) {
    const job = { task, priority };
    const promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
    waiting.push(job);
    pump();
    return { job, promise };
  }
  // Latest data per player, shown while newer data is fetched. A failed refresh never replaces good data.
  const known = new Map();
  function remember(player, data) {
    const key = player.id.toLowerCase();
    if (data.error && known.get(key)?.stats) return;
    known.set(key, data);
    scheduleRepublish();
  }
  function analyzePlayer(player, months, priority = 1) {
    const key = `${player.id.toLowerCase()}:${months.join(",")}`;
    const previous = cache.get(key);
    if (previous && previous.expires > Date.now()) {
      if (previous.job) previous.job.priority = Math.max(previous.job.priority, priority);
      return previous.promise;
    }
    const { job, promise } = schedule(() => runPlayer(player, months), priority);
    const entry = { promise, job, expires: Infinity };
    cache.set(key, entry);
    promise.then(result => {
      entry.job = null;
      entry.expires = Date.now() + (result.error ? 30_000 : RECENT_TTL);
      remember(player, result);
    });
    return promise;
  }
  // "Atualizar" drops the finished results; players still being fetched keep going.
  function clearFinished() {
    for (const [key, entry] of cache) if (entry.expires !== Infinity) cache.delete(key);
  }
  function priorityOf(lobby, cards) {
    if (lobby.mine || lobby.roomId === chosenRoomId) return 3;
    const rect = cardFor(lobby, cards)?.getBoundingClientRect?.();
    return rect && rect.bottom > 0 && rect.top < (globalThis.innerHeight ?? Infinity) ? 2 : 1;
  }
  async function analyze(lobbies, force = false) {
    if (force) clearFinished();
    const months = GC.monthKeys();
    const results = await Promise.all(lobbies.map(async lobby => {
      if (!isAnalyzable(lobby)) return { ...lobby, status: "unknown" };
      const players = await Promise.all(lobby.players.map(player => analyzePlayer(player, months, lobby.mine ? 3 : 1)));
      return { ...lobby, players, status: GC.assessLobby(players) };
    }));
    return { months, lobbies: results };
  }
  // Your own room is analyzed even before it fills up; other rooms only once they have five players.
  function isAnalyzable(lobby) {
    return lobby.players.length >= 5 || lobby.mine || lobby.roomId === chosenRoomId;
  }
  function visibleRooms() {
    const rooms = discover();
    if (manualPlayers.length >= 5) rooms.push({ key: null, roomId: "manual:mine", mine: true, url: null,
      title: "Minha equipe informada", players: manualPlayers });
    return rooms;
  }
  // A newly created room of yours becomes the reference automatically; a later manual choice still wins.
  function trackOwnRoom(rooms) {
    const own = rooms.find(room => room.mine && room.roomId !== "manual:mine");
    if (!own || own.roomId === detectedOwnId) return;
    detectedOwnId = own.roomId;
    chosenRoomId = own.roomId;
    chrome.storage?.local?.set?.({ ownLobbyId: chosenRoomId });
  }
  function snapshot() {
    const rooms = visibleRooms();
    trackOwnRoom(rooms);
    const lobbies = rooms.filter(isAnalyzable);
    return { rooms, lobbies, signature: signatureFor(lobbies, rooms) };
  }
  function signatureFor(lobbies, rooms) {
    return JSON.stringify([
      lobbies.map(lobby => [lobby.roomId, lobby.players.map(player => player.id.toLowerCase()).sort()]).sort((a, b) => a[0].localeCompare(b[0])),
      rooms.map(room => [room.roomId, room.title, room.mine])
    ]);
  }
  // The rooms on the page with whatever each player has so far: saved or fresh data, or nothing yet (no stats).
  function currentView() {
    const { rooms, lobbies } = snapshot();
    const ids = new Set();
    let done = 0;
    const merged = lobbies.map(lobby => {
      const players = lobby.players.map(player => {
        const id = player.id.toLowerCase();
        const data = known.get(id);
        if (!ids.has(id)) {
          ids.add(id);
          if (data) done++;
        }
        return data ? { ...data, name: player.name || data.name, level: player.level ?? data.level } : player;
      });
      return { ...lobby, players, status: GC.assessLobby(players) };
    });
    progress = { total: ids.size, completed: done };
    return { ...viewFor({ months: GC.monthKeys(), lobbies: merged, loading: done < ids.size }, rooms), progress, updatedAt };
  }
  // Each player that finishes repaints the page, at most every 300 ms, so rooms fill in one by one.
  let republishTimer = null;
  function scheduleRepublish() {
    if (republishTimer) return;
    republishTimer = setTimeout(() => {
      republishTimer = null;
      publish(currentView());
    }, 300);
  }
  function ownRoomIdFor(rooms) {
    return rooms.some(room => room.roomId === chosenRoomId) ? chosenRoomId : rooms.find(room => room.mine)?.roomId || null;
  }
  // Line-ups of the user's team's recent matches (match id → [team A ids, team B ids]) for "Já enfrentamos".
  // A scoreboard never changes, so each is fetched once and kept in storage as match:{id}; failures aren't retried
  // until the page reloads. They wait behind every player. Returns whether a new line-up arrived.
  const rosters = new Map();
  async function loadRosters(players) {
    const ids = [...new Set(players.flatMap(player => (player.form || []).map(match => String(match?.id ?? ""))))]
      .filter(id => /^\d+$/.test(id) && !rosters.has(id)).slice(0, 30);
    if (!ids.length) return false;
    for (const id of ids) rosters.set(id, null);
    const stored = await chrome.storage.local.get(ids.map(id => `match:${id}`));
    const found = await Promise.all(ids.map(async id => {
      let teams = stored?.[`match:${id}`]?.teams || null;
      if (!teams) {
        try { teams = GC.matchTeams(await schedule(() => gcJson(`/lobby/partida/${id}/1`), 0).promise); } catch { /* scoreboard unavailable */ }
        if (teams) chrome.storage.local.set({ [`match:${id}`]: { teams, at: Date.now() } });
      }
      rosters.set(id, teams);
      return Boolean(teams);
    }));
    return found.some(Boolean);
  }
  function viewFor(data, rooms) {
    const ownRoomId = ownRoomIdFor(rooms);
    const compared = GC.compareLobbies(data.lobbies, ownRoomId);
    const ownRoster = compared.own?.players.map(player => player.id.toLowerCase()).sort().join(",");
    const lobbies = compared.candidates.filter(lobby => lobby.roomId !== "manual:mine" &&
      (!ownRoster || lobby.players.map(player => player.id.toLowerCase()).sort().join(",") !== ownRoster)).map(lobby => {
      return { ...lobby, history: compared.own ? GC.rivalHistory(compared.own.players, lobby.players, rosters) : null,
        status: lobby.players.some(player => !player.stats) ? "unknown" : GC.assessRelativeLobby(lobby, compared.own) };
    });
    return { ...data, own: compared.own, ownRoomId, rooms: rooms.map(({ roomId, title, mine }) => ({ roomId, title, mine })), lobbies };
  }
  // Hit rate: each room's verdict is logged and later settled with the team's match against it (GC.logVerdicts,
  // GC.settleVerdicts). Read, merged and written back a few seconds after the view changes, so a second GC tab
  // can't overwrite the log for long.
  let trackTimer = null;
  function scheduleTracking() {
    if (trackTimer || !latest?.own) return;
    trackTimer = setTimeout(() => {
      trackTimer = null;
      track(latest).catch(() => {});
    }, 3000);
  }
  async function track(data) {
    if (!data?.own) return;
    const stored = await chrome.storage.local.get(["verdictLog", "verdictResults"]);
    const settled = GC.settleVerdicts(stored?.verdictLog, stored?.verdictResults, data.own.players, rosters);
    const update = { verdictLog: GC.logVerdicts(settled.log, verdictsFor(data), data.own) };
    if (settled.changed) update.verdictResults = settled.results;
    await chrome.storage.local.set(update);
  }
  function publish(data) {
    latest = data;
    decorate();
    notifyNewGood(data);
    renderPanel();
    scheduleTracking();
    chrome.runtime.sendMessage({ type: "LOBBIES_UPDATED", data }, () => { void chrome.runtime.lastError; });
  }
  // Verdict strip on each opponent room card, so the recommendation is visible without opening the popup.
  // It sits right under the room title (where GC Booster puts its "KDR Médio" line) and never changes the card's
  // layout rules; a card without a title gets an absolute overlay instead. Shadow root: the site's CSS can't reach it.
  const TONES = { good: "#3ddc84", warn: "#f5b942", bad: "#ff5c5c", neutral: "#8a94a6", loading: "#8a94a6" };
  const ICONS = { good: "✓", warn: "!", bad: "✕", neutral: "?", loading: "…" };
  const VERDICT_CSS = `:host { all: initial; display: block; }
    .s { display: grid; gap: 3px; padding: 5px 8px 6px; border-radius: 6px; background: rgba(13, 17, 24, .94);
      border: 1px solid color-mix(in srgb, var(--c) 40%, transparent); border-left: 3px solid var(--c);
      font: 500 11px/1.35 system-ui, "Segoe UI", sans-serif; color: #c9d1dc; font-variant-numeric: tabular-nums; }
    .v { display: flex; align-items: center; gap: 7px; min-width: 0; }
    .i { flex: none; display: grid; place-items: center; width: 16px; height: 16px; border-radius: 50%;
      background: var(--c); color: #0d1118; font-weight: 800; font-size: 10px; }
    .l { flex: none; color: var(--c); font-weight: 800; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; }
    .r { min-width: 0; color: #f5d48a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .loading .i { animation: p 1s ease-in-out infinite alternate; } @keyframes p { to { opacity: .35; } }
    .f { display: flex; flex-wrap: wrap; gap: 1px 10px; }
    .f span { white-space: nowrap; color: #e8edf5; font-weight: 700; }
    .f small { margin-right: 3px; color: #8a94a6; font-size: 10px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; }
    .f em { margin-left: 3px; font-style: normal; color: #8a94a6; }
    .f .good em, .f .good.flat { color: #3ddc84; } .f .bad em, .f .bad.flat { color: #ff5c5c; }
    .m { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: baseline; gap: 2px 8px; padding-top: 3px;
      border-top: 1px solid #1f2633; }
    .mr { display: contents; }
    .mr b { color: #5aa9ff; font-weight: 800; letter-spacing: .04em; font-size: 10px; }
    .mr .c { display: flex; flex-wrap: wrap; align-items: baseline; gap: 1px 9px; min-width: 0; }
    .mr span { white-space: nowrap; } .mr small { color: #8a94a6; font-weight: 600; }
    .m .play { color: #3ddc84; font-weight: 700; } .m .play small { color: #3ddc84; font-weight: 800; }
    .m .veto { color: #ff8a80; } .m .none { color: #8a94a6; }
    .ch { display: flex; align-items: center; gap: 7px; font-variant-numeric: tabular-nums; }
    .ch small { flex: none; color: #8a94a6; font-size: 10px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; }
    .ch .bar { position: relative; flex: 1; height: 6px; border-radius: 3px; background: #262e3b; overflow: hidden; }
    .ch .bar i { display: block; height: 100%; border-radius: 3px; background: var(--k); }
    .ch .bar::after { content: ""; position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: #0d1118; }
    .ch b { flex: none; min-width: 30px; text-align: right; color: var(--k); font-weight: 800; }`;
  const painted = new Set();
  function unpaint(card) {
    card.querySelector("[data-gc-verdict]")?.remove();
    delete card.dataset.gcTone;
    painted.delete(card);
  }
  function placeHost(card, host) {
    const title = card.querySelector(".LobbyRoom__title") || card.querySelector(titleSelector);
    if (title && title !== card) {
      host.style.cssText = "display:block;margin:4px 0;max-width:100%;box-sizing:border-box";
      title.insertAdjacentElement("afterend", host);
      return;
    }
    if (getComputedStyle(card).position === "static") card.style.position = "relative";
    host.style.cssText = "position:absolute;top:4px;left:4px;right:4px;z-index:2;pointer-events:none";
    card.append(host);
  }
  // The win chance bar (GC.winChance): green from 55%, red up to 45%; the tick marks 50%.
  function chanceBar(chance) {
    const row = el("span", "ch");
    row.style.setProperty("--k", TONES[chance.tone]);
    row.title = `Chance estimada de vitória da sua equipe: ${chance.value}%, pelo nível médio${chance.withStrength ? " e pela Força (dois meses)" : " (Força indisponível)"}. ` +
      "É uma estimativa: confira nos Acertos do painel se ela bate com os resultados.";
    const bar = el("span", "bar");
    const fill = el("i");
    fill.style.width = `${chance.value}%`;
    bar.append(fill);
    row.append(el("small", "", "Vitória"), bar, el("b", "", `${chance.value}%`));
    return row;
  }
  // The map lines: VANTAGEM, our 3 best maps against the room (edge in points, both win rates on hover); DELES, the
  // room's most played and worst maps, then the maps to veto.
  function mapLine(view) {
    const plan = view.plan;
    const block = el("div", "m");
    // Each row: the label, then its items wrapping under each other in the second column.
    const row = label => {
      const line = el("div", "mr");
      const items = el("div", "c");
      line.append(el("b", "", label), items);
      block.append(line);
      return items;
    };
    if (!plan) {
      row("MAPAS").append(el("span", "", view.maps.join(" · ")));
      return block;
    }
    const ours = row("VANTAGEM");
    for (const entry of plan.advantage) {
      const chip = el("span", "play", `${entry.map} `);
      chip.title = `${entry.map}: nós ${entry.ours.winRate}% em ${entry.ours.matches} jogos × eles ` +
        (entry.theirs ? `${entry.theirs.winRate}% em ${entry.theirs.matches} jogos` : "sem jogos");
      chip.append(el("small", "", `+${entry.edge}`));
      ours.append(chip);
    }
    if (!plan.advantage.length) ours.append(el("span", "none", plan.ownKnown ? "nenhum mapa" : "sem histórico de mapas da sua equipe"));
    if (plan.theirMost || plan.theirWorst || plan.veto.length) {
      const theirs = row("DELES");
      if (plan.theirMost) {
        const most = el("span", "", `Mais jogam ${plan.theirMost.map} `);
        most.title = `${plan.theirMost.matches} jogos somando os jogadores da sala`;
        most.append(el("small", "", `${plan.theirMost.winRate}%`));
        theirs.append(most);
      }
      if (plan.theirWorst && plan.theirWorst.map !== plan.theirMost?.map) {
        const worst = el("span", "", `Pior ${plan.theirWorst.map} `);
        worst.title = `${plan.theirWorst.matches} jogos somando os jogadores da sala`;
        worst.append(el("small", "", `${plan.theirWorst.winRate}%`));
        theirs.append(worst);
      }
      if (plan.veto.length) theirs.append(el("span", "veto", `Vetar ${plan.veto.join(", ")}`));
    }
    return block;
  }
  // view: the verdict plus the room's figures (GC.lobbyFacts) and map plan (GC.mapPlan).
  function paintCard(card, view) {
    const color = TONES[view.tone];
    const signature = JSON.stringify(view);
    let host = card.querySelector("[data-gc-verdict]");
    // Every write below is a DOM mutation that wakes the observer, so an unchanged card is left untouched.
    if (host?.dataset.gcVerdict === signature && card.dataset.gcTone === view.tone) return;
    if (!host) {
      host = document.createElement("div");
      host.dataset.gcVerdict = "";
      host.attachShadow({ mode: "open" });
      placeHost(card, host);
    }
    if (host.dataset.gcVerdict !== signature) {
      host.dataset.gcVerdict = signature;
      host.title = [view.label, ...view.reasons, ...view.maps].join(" · ");
      const strip = el("div", `s ${view.tone}`);
      strip.style.setProperty("--c", color);
      const line = el("div", "v");
      line.append(el("span", "i", ICONS[view.tone]), el("span", "l", view.label));
      if (view.notes.length) line.append(el("span", "r", view.notes.join(" · ")));
      strip.append(line);
      if (view.chance) strip.append(chanceBar(view.chance));
      if (view.facts.length) {
        const facts = el("div", "f");
        for (const fact of view.facts) {
          // The gap carries the colour; a figure without one (accounts, form…) colours its value.
          const chip = el("span", fact.delta ? fact.tone : `${fact.tone} flat`);
          chip.append(el("small", "", fact.label), fact.value);
          if (fact.delta) chip.append(el("em", "", fact.delta));
          facts.append(chip);
        }
        strip.append(facts);
      }
      if (view.maps.length) strip.append(mapLine(view));
      host.shadowRoot.replaceChildren(el("style", "", VERDICT_CSS), strip);
    }
    if (card.dataset.gcTone !== view.tone) card.dataset.gcTone = view.tone;
    painted.add(card);
  }
  // Only complete opponent rooms are marked; the user's own room is the reference, not a candidate.
  // Cards are looked up again on every pass, so a card the GC re-created still gets its strip.
  function verdictsFor(data) {
    return GC.rankLobbies(data?.lobbies, data?.own);
  }
  // The user's team's best maps, for the panel and the popup.
  function ownMapsText(own) {
    const ranked = own?.maps?.ranked.filter(entry => entry.matches >= 5).slice(0, 3) || [];
    return ranked.length ? ranked.map(entry => `${entry.map} ${entry.winRate}%`).join(" · ") : null;
  }
  function cardFor(lobby, cards = roomCards()) {
    if (lobby.roomId?.startsWith("card:")) {
      const card = cards.find(item => cardIdentity(item).roomId === lobby.roomId);
      if (card) return card;
    }
    return /^\d+$/.test(String(lobby.key)) ? document.querySelector(`[data-gc-analyzer-key="${lobby.key}"]`) : null;
  }
  function paintCards(cards) {
    const targets = new Map();
    for (const { lobby, verdict } of verdictsFor(latest)) {
      const card = cardFor(lobby, cards);
      if (!card) continue;
      targets.set(card, verdict.tone === "loading" ? { ...verdict, notes: [], facts: [], plan: null }
        : { ...verdict, facts: GC.lobbyFacts(lobby), plan: latest.own ? GC.mapPlan(lobby) : null });
    }
    for (const card of painted) if (!targets.has(card)) unpaint(card);
    for (const [card, view] of targets) {
      try { paintCard(card, view); } catch { /* the GC is replacing this card; the next pass retries */ }
    }
  }
  // The GC rewrites the cards' style attribute on its updates, which wiped inline styles. So cards only get data
  // markers (data-gc-tone, data-gc-hidden, data-gc-focus) and this page stylesheet draws the outline and hides rooms.
  const PAGE_CSS = [
    ...Object.entries(TONES).map(([tone, color]) =>
      `[data-gc-tone="${tone}"] { outline: 2px solid ${color} !important; outline-offset: -2px !important; }`),
    "[data-gc-focus] { outline: 3px solid #51d88a !important; outline-offset: -2px !important; }",
    "[data-gc-hidden] { display: none !important; }"
  ].join("\n");
  function ensurePageStyle() {
    if (!document.head || document.getElementById("gc-analyzer-style")) return;
    const style = document.createElement("style");
    style.id = "gc-analyzer-style";
    style.textContent = PAGE_CSS;
    document.head.append(style);
  }
  // "Só lobbies completas": hides opponent rooms with 1–4 players. A card where no player was recognised is never
  // hidden, so a GC layout change can't empty the list.
  let hiddenCount = 0;
  function applyFilter(cards) {
    const me = selfId();
    let hidden = 0;
    for (const card of cards) {
      const players = playersIn(card);
      const hide = onlyComplete && players.length > 0 && players.length < 5 && !isOwnCard(card, players, me) &&
        cardIdentity(card).roomId !== chosenRoomId;
      if (hide && card.dataset.gcHidden == null) card.dataset.gcHidden = "";
      else if (!hide && card.dataset.gcHidden != null) delete card.dataset.gcHidden;
      if (hide) hidden++;
    }
    return hidden;
  }
  function decorate() {
    ensurePageStyle();
    const cards = roomCards();
    paintCards(cards);
    const hidden = applyFilter(cards);
    if (hidden !== hiddenCount) {
      hiddenCount = hidden;
      renderPanel();
    }
  }
  let decorateQueued = false;
  function scheduleDecorate() {
    if (decorateQueued) return;
    decorateQueued = true;
    const run = () => { decorateQueued = false; decorate(); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run); else run();
  }

  // Floating panel: every complete room with its verdict and key figures, best first; clicking a room scrolls to
  // its card. Folded, it's only the header. The two switches sit in the footer.
  let onlyComplete = false;
  let panelOpen = true;
  let panelHost = null;
  const PANEL_CSS = `:host { all: initial; }
    .box { width: 320px; max-width: calc(100vw - 32px); background: #0f131b; border: 1px solid #2a3140; border-radius: 12px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, .55); font: 12px/1.35 system-ui, "Segoe UI", sans-serif; color: #c9d1dc; overflow: hidden; }
    .box.folded { width: auto; min-width: 220px; }
    button { font: inherit; color: inherit; }
    button:focus-visible { outline: 2px solid #5aa9ff; outline-offset: -2px; }
    .head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 9px 10px; background: none; border: 0; cursor: pointer; text-align: left; }
    .head:hover { background: #141a24; }
    .title { font-weight: 700; color: #fff; white-space: nowrap; }
    .count { flex: none; min-width: 18px; padding: 1px 6px; border-radius: 9px; background: #3ddc84; color: #0d1118; font-weight: 800; font-size: 11px; text-align: center; }
    .count.zero { background: #394150; color: #c9d1dc; }
    .sum { flex: 1; min-width: 0; color: #8a94a6; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .chev { flex: none; color: #8a94a6; font-size: 12px; }
    .prog { height: 2px; background: #1f2633; }
    .prog i { display: block; height: 100%; background: #3ddc84; transition: width .3s; }
    .ours { display: flex; align-items: baseline; gap: 8px; padding: 7px 10px; border-top: 1px solid #1f2633; }
    .ours b { flex: none; color: #5aa9ff; font-weight: 800; letter-spacing: .04em; font-size: 10px; }
    .ours span { min-width: 0; color: #e8edf5; font-size: 11px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .list { max-height: 45vh; overflow: auto; border-top: 1px solid #1f2633; scrollbar-width: thin; }
    .item { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 3px 8px; width: 100%; text-align: left; background: none; border: 0;
      border-left: 3px solid var(--c); padding: 8px 10px; cursor: pointer; }
    .item:hover { background: #161c27; }
    .item + .item { border-top: 1px solid #1a202b; }
    .item > :not(.dot) { grid-column: 2; }
    .dot { grid-row: 1; display: grid; place-items: center; width: 16px; height: 16px; border-radius: 50%;
      background: var(--c); color: #0d1118; font-weight: 800; font-size: 10px; }
    .name { display: flex; gap: 8px; min-width: 0; color: #e8edf5; font-weight: 600; }
    .name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name b { margin-left: auto; flex: none; color: var(--c); font-size: 10px; letter-spacing: .04em; text-transform: uppercase; }
    .facts { display: flex; flex-wrap: wrap; gap: 3px 10px; font-size: 11px; font-variant-numeric: tabular-nums; color: #aab4c3; }
    .facts .good { color: #3ddc84; } .facts .bad { color: #ff5c5c; }
    .why { color: #f5d48a; font-size: 11px; }
    .map { color: #9fc7f5; font-size: 11px; }
    .empty { margin: 0; padding: 10px; color: #8a94a6; border-top: 1px solid #1f2633; }
    .note { margin: 0; padding: 7px 10px; border-top: 1px solid #1f2633; border-left: 3px solid #f5b942; color: #f5d48a; font-size: 11px; }
    .foot { display: flex; gap: 6px; padding: 7px 8px; border-top: 1px solid #1f2633; background: #0c1017; }
    .opt { flex: 1; display: flex; align-items: center; gap: 6px; min-width: 0; padding: 4px 6px; border: 0; border-radius: 6px;
      background: none; color: #aab4c3; font-size: 11px; cursor: pointer; white-space: nowrap; }
    .opt:hover { background: #161c27; color: #e8edf5; }
    .opt span { overflow: hidden; text-overflow: ellipsis; }
    .sw { position: relative; flex: none; width: 26px; height: 15px; border-radius: 8px; background: #394150; transition: background .15s; }
    .sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 11px; height: 11px; border-radius: 50%; background: #fff; transition: transform .15s; }
    .opt[aria-checked="true"] .sw { background: #3ddc84; }
    .opt[aria-checked="true"] .sw::after { transform: translateX(11px); }
    .item .ch { margin: 1px 0; }
    .ch { display: flex; align-items: center; gap: 7px; font-variant-numeric: tabular-nums; }
    .ch small { flex: none; color: #8a94a6; font-size: 10px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; }
    .ch .bar { position: relative; flex: 1; height: 6px; border-radius: 3px; background: #262e3b; overflow: hidden; }
    .ch .bar i { display: block; height: 100%; border-radius: 3px; background: var(--k); }
    .ch .bar::after { content: ""; position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: #0d1118; }
    .ch b { flex: none; min-width: 30px; text-align: right; color: var(--k); font-weight: 800; }`;
  function el(tag, className, text) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text != null) item.textContent = text;
    return item;
  }
  function savePrefs() {
    chrome.storage?.local?.set?.({ onlyCompleteLobbies: onlyComplete, lobbyPanelOpen: panelOpen, notifyGoodLobby: notifyGood });
  }
  function option(text, ariaLabel, checked, onToggle) {
    const toggle = el("button", "opt");
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(checked));
    toggle.setAttribute("aria-label", ariaLabel);
    toggle.title = ariaLabel;
    toggle.addEventListener("click", () => { onToggle(); renderPanel(); });
    toggle.append(el("i", "sw"), el("span", "", text));
    return toggle;
  }
  // A room's main figures in one short line: the gap to the user's team where there is one, else the value.
  // Accounts only show up when one has an alert; form and best player stay on the room strip.
  const PANEL_FACTS = new Set(["level", "kd", "strength", "accounts", "history"]);
  function factLine(lobby) {
    const facts = GC.lobbyFacts(lobby).filter(fact => PANEL_FACTS.has(fact.key) && (fact.key !== "accounts" || fact.tone === "bad"));
    if (!facts.length) return null;
    const line = el("span", "facts");
    for (const fact of facts) line.append(el("span", fact.tone, `${fact.label} ${fact.delta ?? fact.value}`));
    return line;
  }
  function updatedText(time) {
    if (!Number.isFinite(time)) return null;
    const minutes = Math.floor((Date.now() - time) / 60_000);
    return minutes < 1 ? "agora" : `há ${minutes} min`;
  }
  // "Avisar sala boa": a notification the first time a room turns "Boa para desafiar". Rooms that are already good
  // when the page loads are only remembered, so opening the page doesn't fire a burst of notifications.
  let notifyGood = false;
  let notified = null;
  function notifyNewGood(data) {
    if (data?.loading) return;
    const good = verdictsFor(data).filter(({ verdict }) => verdict.tone === "good");
    if (notified && notifyGood) {
      for (const { lobby, verdict } of good.filter(({ lobby }) => !notified.has(lobby.roomId))) {
        chrome.runtime.sendMessage({ type: "NOTIFY", roomId: lobby.roomId, title: "Sala boa para desafiar",
          message: [lobby.title, ...verdict.reasons, ...verdict.maps.slice(0, 1)].join(" · ") }, () => { void chrome.runtime.lastError; });
      }
    }
    notified ||= new Set();
    for (const { lobby } of good) notified.add(lobby.roomId);
  }
  function renderPanel() {
    if (!document.body || typeof MutationObserver === "undefined") return;
    if (!panelHost?.isConnected) {
      panelHost = document.createElement("div");
      panelHost.id = "gc-analyzer-panel";
      panelHost.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483646";
      panelHost.attachShadow({ mode: "open" });
      document.body.append(panelHost);
    }
    const rooms = verdictsFor(latest);
    const good = rooms.filter(room => room.verdict.tone === "good").length;
    const box = el("section", panelOpen ? "box" : "box folded");
    box.setAttribute("aria-label", "Análise de lobbies");
    const head = el("button", "head");
    head.setAttribute("aria-expanded", String(panelOpen));
    head.setAttribute("aria-label", panelOpen ? "Recolher análise de lobbies" : "Mostrar análise de lobbies");
    head.addEventListener("click", () => { panelOpen = !panelOpen; savePrefs(); renderPanel(); });
    const counted = latest?.progress;
    const count = el("span", good ? "count" : "count zero", String(good));
    count.title = `${good} sala${good === 1 ? "" : "s"} boa${good === 1 ? "" : "s"} para desafiar`;
    head.append(el("span", "title", "Lobbies"), count,
      el("span", "sum", latest?.loading ? `Analisando${counted?.total ? ` ${counted.completed}/${counted.total}` : "…"}` :
        [`${rooms.length} completa${rooms.length === 1 ? "" : "s"}`, updatedText(latest?.updatedAt)].filter(Boolean).join(" · ")),
      el("span", "chev", panelOpen ? "▾" : "▴"));
    box.append(head);
    if (latest?.loading && counted?.total) {
      const bar = el("div", "prog");
      const fill = el("i");
      fill.style.width = `${Math.round(counted.completed / counted.total * 100)}%`;
      bar.append(fill);
      box.append(bar);
    }
    if (panelOpen) {
      const players = [latest?.own, ...(latest?.lobbies || [])].flatMap(lobby => lobby?.players || []);
      if (players.some(player => player.steam?.noKey)) {
        box.append(el("p", "note", "Sem chave Steam: horas, idade da conta e bans não são checados. Configure no ícone do plugin."));
      }
      const ownMaps = ownMapsText(latest?.own);
      if (ownMaps) {
        const ours = el("div", "ours");
        ours.title = `${ownMaps}\nVitórias por mapa somando o histórico de cada jogador da sua lobby`;
        ours.append(el("b", "", "NOSSOS MAPAS"), el("span", "", ownMaps));
        box.append(ours);
      }
      if (!rooms.length) box.append(el("p", "empty", latest ? "Nenhuma lobby completa na página." : "Procurando lobbies…"));
      else {
        const list = el("div", "list");
        for (const { lobby, verdict } of rooms) {
          const item = el("button", "item");
          item.style.setProperty("--c", TONES[verdict.tone]);
          item.title = [lobby.title, verdict.label, ...verdict.reasons, ...verdict.maps].join(" · ");
          const name = el("span", "name");
          name.append(el("span", "", lobby.title), el("b", "", verdict.label));
          item.append(el("span", "dot", ICONS[verdict.tone]), name);
          if (verdict.chance) item.append(chanceBar(verdict.chance));
          const facts = verdict.tone === "loading" ? null : factLine(lobby);
          if (facts) item.append(facts);
          if (verdict.notes?.length) item.append(el("span", "why", verdict.notes.join(" · ")));
          if (verdict.maps.length) item.append(el("span", "map", verdict.maps.join(" · ")));
          item.addEventListener("click", () => focusLobby(lobby));
          list.append(item);
        }
        box.append(list);
      }
      const foot = el("div", "foot");
      foot.append(
        option(onlyComplete && hiddenCount ? `Só completas (${hiddenCount} oculta${hiddenCount === 1 ? "" : "s"})` : "Só completas", "Mostrar só lobbies completas", onlyComplete, () => {
          onlyComplete = !onlyComplete;
          savePrefs();
          decorate();
        }),
        option("Avisar sala boa", "Notificar quando aparecer uma sala boa para desafiar", notifyGood, () => {
          notifyGood = !notifyGood;
          savePrefs();
        }));
      box.append(foot);
    }
    panelHost.shadowRoot.replaceChildren(el("style", "", PANEL_CSS), box);
  }

  // Queues every player of the analyzable rooms and repaints as they finish. The rooms can change meanwhile: the
  // next refresh only adds the new players, since finished and running ones are shared through the cache.
  function refresh(force = false) {
    const { rooms, lobbies, signature } = snapshot();
    // Unchanged rooms are analyzed again once the data is 10 minutes old; a hidden tab waits until it's shown.
    if (!force && signature === latestSignature && Date.now() - latestRun < RECENT_TTL) return;
    if (!force && document.hidden) return;
    if (force) clearFinished();
    latestSignature = signature;
    latestRun = Date.now();
    const run = ++runId;
    const months = GC.monthKeys();
    const cards = roomCards();
    const ownRoomId = ownRoomIdFor(rooms);
    let ownJobs = [];
    const jobs = lobbies.flatMap(lobby => {
      const priority = priorityOf(lobby, cards);
      const players = lobby.players.map(player => analyzePlayer(player, months, priority));
      if (lobby.roomId === ownRoomId) ownJobs = players;
      return players;
    });
    // Rooms one player short are fetched quietly, so their verdict is ready the moment they fill up.
    for (const room of rooms) {
      if (room.players.length === 4 && !isAnalyzable(room)) for (const player of room.players) analyzePlayer(player, months, 0);
    }
    publish(currentView());
    Promise.all(jobs).then(() => {
      if (run !== runId) return;
      updatedAt = Date.now();
      publish(currentView());
    });
    // The line-ups of the user's team's matches ("Já enfrentamos" and the hit rate) load as soon as the team is
    // known, so rooms that keep changing on the page can't hold them back.
    Promise.all(ownJobs).then(players => loadRosters(players)).then(found => { if (found) publish(currentView()); }).catch(() => {});
  }
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refresh(), 400);
  }
  function focusLobby(lobby) {
    const card = cardFor(lobby);
    if (!card) return false;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.dataset.gcFocus = "";
    setTimeout(() => { delete card.dataset.gcFocus; }, 5000);
    return true;
  }
  // Hover card shown over any player on the GC page; rendered in a shadow root so the site's CSS can't touch it.
  const strongPlayerSelector = 'a[href*="/player/"], a[href*="/jogador/"], [data-player-id], [data-playerid], [data-gcid], [id^="trigger-"]';
  let tipHost = null;
  let tipBox = null;
  let tipTarget = null;
  let hoverTimer;
  function hoveredPlayer(target) {
    const strong = target.closest?.(strongPlayerSelector);
    const strongPlayer = strong && playerFrom(strong);
    if (strongPlayer) return { element: strong, player: strongPlayer };
    for (let element = target, depth = 0; element && depth < 6; element = element.parentElement, depth++) {
      if (!element.matches?.(playerSelector)) continue;
      const player = playerFrom(element);
      if (player) return { element, player };
    }
    return null;
  }
  function placeTip(element) {
    const rect = element.getBoundingClientRect();
    const width = tipHost.offsetWidth || 330;
    const height = tipHost.offsetHeight || 220;
    let left = rect.right + 10;
    if (left + width > innerWidth - 8) left = Math.max(8, rect.left - width - 10);
    const top = Math.min(Math.max(8, rect.top), Math.max(8, innerHeight - height - 8));
    tipHost.style.left = `${left}px`;
    tipHost.style.top = `${top}px`;
  }
  function drawTip(element, base, data) {
    if (tipTarget !== element) return;
    const card = globalThis.GCCard;
    if (!card) return;
    if (!tipHost) {
      tipHost = document.createElement("div");
      tipHost.id = "gc-analyzer-tip";
      tipHost.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;left:0;top:0";
      const root = tipHost.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = `:host { all: initial; } ${card.css}`;
      tipBox = document.createElement("div");
      root.append(style, tipBox);
      document.body.append(tipHost);
    }
    const view = card.render(data ? { ...base, ...data } : { ...base, loading: true }, { floating: true });
    // Only the first paint animates; the loaded data replaces the skeleton in place.
    if (data && tipBox.firstChild) view.style.animation = "none";
    tipBox.replaceChildren(view);
    tipHost.hidden = false;
    placeTip(element);
  }
  function hideTip() {
    clearTimeout(hoverTimer);
    tipTarget = null;
    if (tipHost) tipHost.hidden = true;
  }
  function onHover(event) {
    if (event.target.closest?.("#gc-analyzer-panel")) return;
    const found = hoveredPlayer(event.target);
    if (!found || found.element === tipTarget) return;
    hideTip();
    tipTarget = found.element;
    hoverTimer = setTimeout(() => {
      // What's already known shows at once; the fresh data replaces it when it arrives.
      drawTip(found.element, found.player, known.get(found.player.id.toLowerCase()) || null);
      analyzePlayer(found.player, GC.monthKeys(), 4).then(data => drawTip(found.element, found.player, data));
    }, 250);
  }
  function onLeave(event) {
    if (!tipTarget || !tipTarget.contains(event.target)) return;
    if (event.relatedTarget && tipTarget.contains(event.relatedTarget)) return;
    hideTip();
  }
  // Field names only (no values), so the report shows the API format without exposing player data.
  function shapeOf(value, depth = 0) {
    if (Array.isArray(value)) return value.length ? [shapeOf(value[0], depth + 1)] : [];
    if (!value || typeof value !== "object") return typeof value;
    if (depth > 3) return "object";
    return Object.fromEntries(Object.keys(value).filter(key => /^[a-z_][\w-]*$/i.test(key)).slice(0, 25)
      .map(key => [key, shapeOf(value[key], depth + 1)]));
  }
  // Tag and class names of a card's first levels (no text, ids or links), to see where the strip lands.
  function layoutOf(element, depth = 0) {
    const style = getComputedStyle(element);
    const node = { tag: element.tagName.toLowerCase(), cls: String(element.className?.baseVal ?? element.className ?? "").slice(0, 80),
      display: style.display, overflow: style.overflow, height: Math.round(element.getBoundingClientRect().height) };
    if (depth < 3) node.children = [...element.children].slice(0, 6).map(child => layoutOf(child, depth + 1));
    return node;
  }
  function httpCode(error) {
    return /\b\d{3}\b/.exec(error?.message || "")?.[0] || "falha na consulta";
  }
  async function diagnose() {
    const lobbies = discover();
    const report = {
      version: chrome.runtime.getManifest().version,
      site: location.hostname,
      pageType: location.pathname.split("/")[1] || "inicio",
      roomCards: document.querySelectorAll(roomSelector).length,
      lobbiesFound: lobbies.length,
      playersFound: new Set(lobbies.flatMap(lobby => lobby.players.map(player => player.id))).size,
      fullLobbies: lobbies.filter(lobby => lobby.players.length >= 5).length,
      ownLobbyDetected: lobbies.some(lobby => lobby.mine),
      ownPlayerDetected: Boolean(selfId()),
      ownLobbyPlayers: lobbies.find(lobby => lobby.mine)?.players.length ?? 0,
      dom: {
        modernCards: document.querySelectorAll('[id^="roomCardWrapper-"], [id^="room-card-"], [id^="lobby-card-"]').length,
        legacyCards: document.querySelectorAll(".sala-card-wrapper").length,
        playerLinks: document.querySelectorAll('a[href*="/player/"]').length,
        jogadorLinks: document.querySelectorAll('a[href*="/jogador/"]').length,
        dataPlayerIds: document.querySelectorAll("[data-player-id], [data-playerid]").length,
        lobbiesWrapper: Boolean(document.querySelector("#lobbies-wrapper")),
        roomTitles: document.querySelectorAll(".LobbyRoom__title").length,
        challengeCards: document.querySelectorAll(".LobbyChallengeCard__item").length,
        roomCardsUsed: roomCards().length,
        playersPerCard: roomCards().slice(0, 20).map(card => playersIn(card).length),
        firstCardLayout: roomCards()[0] ? layoutOf(roomCards()[0]) : null
      },
      analyzedLobbies: latest?.lobbies?.length ?? 0,
      completeLobbies: verdictsFor(latest).length,
      cardsMatched: verdictsFor(latest).filter(({ lobby }) => cardFor(lobby)).length,
      strips: [...document.querySelectorAll("[data-gc-verdict]")].slice(0, 5).map(host => {
        const rect = host.getBoundingClientRect();
        return { width: Math.round(rect.width), height: Math.round(rect.height) };
      }),
      onlyComplete
    };
    try {
      const response = await fetch(`${location.origin}/lobby`, { credentials: "include", redirect: "follow" });
      report.lobbyPageStatus = response.status;
      report.loginRedirect = /\/(?:login|entrar)(?:\/|$)/i.test(new URL(response.url).pathname);
    } catch { report.lobbyPageError = "falha de rede"; }
    const sample = lobbies.flatMap(lobby => lobby.players)[0];
    try { Object.assign(report, await request("GC_HEALTH", { gcId: /^\d+$/.test(sample?.id || "") ? sample.id : sample?.gcId })); }
    catch { report.apiError = "falha na comunicação da extensão"; }
    try { Object.assign(report, await request("STEAM_HEALTH", {})); }
    catch { report.steamApiError = "falha na comunicação da extensão"; }
    try { report.csrepKeyConfigured = Boolean((await chrome.storage.local.get("csrepApiKey")).csrepApiKey); }
    catch { report.csrepKeyConfigured = false; }
    if (sample) {
      try {
        const profile = await request("GC_FETCH", { path: `/player/${encodeURIComponent(sample.id)}`, format: "text" });
        const steamId = GC.extractSteamId(profile.body);
        report.sampleProfileSteamLinked = Boolean(steamId);
        const gcId = /^\d+$/.test(sample.id) ? sample.id : GC.extractPlayerId(profile.body);
        if (gcId) {
          try {
            report.monthResponseShape = shapeOf(await fetchMonth(gcId, GC.monthKeys()[1]));
          } catch (error) { report.monthError = httpCode(error); }
          try {
            const init = await gcJson(`/api/box/init/${gcId}`);
            report.initResponseShape = shapeOf(init);
            const ref = GC.latestMatchRef(init);
            report.lastMatchFound = Boolean(ref);
            report.lastMatchKdInline = Boolean(GC.lastMatchStats(init));
            if (ref && !report.lastMatchKdInline) {
              try {
                const match = await gcJson(`/lobby/partida/${ref.id}/1`);
                report.matchResponseShape = shapeOf(match);
                report.lastMatchKdFromScoreboard = Boolean(GC.matchPlayerStats(match, gcId));
              } catch (error) { report.matchError = httpCode(error); }
            }
          } catch (error) { report.initError = httpCode(error); }
          try {
            const card = await gcJson(`/api/player-card/${gcId}`);
            report.playerCardShape = shapeOf(card);
            const parsed = GC.parsePlayerCard(card);
            report.verifiedFound = parsed?.verified !== null && parsed?.verified !== undefined;
            report.primeFound = parsed?.prime !== null && parsed?.prime !== undefined;
          } catch (error) { report.playerCardError = httpCode(error); }
          try {
            const maps = await gcJson(`/api/box/history/${gcId}/maps`);
            report.mapsResponseShape = shapeOf(maps);
            report.mapsFound = Boolean(GC.mapStats(maps));
          } catch (error) { report.mapsError = httpCode(error); }
        }
        if (steamId && report.csrepKeyConfigured) {
          try {
            const rep = await request("CSREP_CHECK", { steamId, diagnose: true });
            report.csrepAvailable = !rep.unavailable && rep.trust !== null;
            report.csrepFields = rep.fields || [];
            report.csrepStatsFound = Object.keys(rep.stats || {});
            if (rep.unavailable) report.csrepError = rep.reason || "Sem dados";
          } catch { report.csrepError = "Falha na consulta"; }
        }
      } catch { report.sampleProfileSteamLinked = null; }
    }
    return report;
  }
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_LATEST") { sendResponse({ data: latest }); return false; }
    if (message?.type === "SET_OWN_LOBBY") {
      if (!visibleRooms().some(room => room.roomId === message.roomId)) {
        sendResponse({ error: "Selecione uma lobby visível na página." });
        return false;
      }
      chosenRoomId = message.roomId;
      chrome.storage?.local?.set?.({ ownLobbyId: chosenRoomId });
      latestSignature = "";
      refresh();
      sendResponse({ selected: true });
      return false;
    }
    if (message?.type === "SET_OWN_PLAYERS") {
      const players = GC.parsePlayerInput(String(message.players || ""));
      if (players.length < 5 || players.length > 10) {
        sendResponse({ error: "Informe de 5 a 10 perfis GC para sua equipe." });
        return false;
      }
      manualPlayers = players;
      chosenRoomId = "manual:mine";
      chrome.storage?.local?.set?.({ ownLobbyId: chosenRoomId, ownLobbyPlayers: players });
      latestSignature = "";
      refresh();
      sendResponse({ selected: true });
      return false;
    }
    if (message?.type === "REFRESH") { refresh(true); sendResponse({ started: true }); return false; }
    if (message?.type === "PROGRESS") { sendResponse(progress); return false; }
    if (message?.type === "DISCOVER") { sendResponse({ lobbies: discover() }); return false; }
    if (message?.type === "FOCUS_LOBBY") { sendResponse({ found: focusLobby({ key: message.key, roomId: message.roomId }) }); return false; }
    if (message?.type === "DIAGNOSE") { diagnose().then(sendResponse).catch(() => sendResponse({ error: "Falha no diagnóstico." })); return true; }
    if (message?.type === "ANALYZE") {
      analyze(message.lobbies, message.force).then(sendResponse).catch(error => sendResponse({ error: error.message }));
      return true;
    }
    return false;
  });
  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(records => {
      if (tipHost && records?.length && records.every(record => record.target === tipHost || tipHost.contains(record.target))) return;
      scheduleDecorate();
      scheduleRefresh();
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    document.addEventListener?.("mouseover", onHover, true);
    document.addEventListener?.("mouseout", onLeave, true);
    document.addEventListener?.("focusin", onHover, true);
    document.addEventListener?.("focusout", onLeave, true);
    document.addEventListener?.("keydown", event => { if (event.key === "Escape") hideTip(); }, true);
    globalThis.addEventListener?.("scroll", hideTip, true);
    // Every minute: refresh (a no-op while the data is fresh) and the panel's "há X min".
    setInterval(() => { refresh(); renderPanel(); }, 60_000);
    document.addEventListener?.("visibilitychange", () => { if (!document.hidden) refresh(); });
    const stored = chrome.storage?.local?.get?.(["ownLobbyId", "ownLobbyPlayers", "onlyCompleteLobbies", "lobbyPanelOpen", "notifyGoodLobby"]);
    if (stored?.then) stored.then(value => {
      chosenRoomId = value.ownLobbyId || null;
      onlyComplete = value.onlyCompleteLobbies === true;
      panelOpen = value.lobbyPanelOpen !== false;
      notifyGood = value.notifyGoodLobby === true;
      detectedOwnId = null;
      manualPlayers = Array.isArray(value.ownLobbyPlayers) ? value.ownLobbyPlayers.filter(player =>
        typeof player?.id === "string" && /^[\w-]+$/.test(player.id)).slice(0, 10) : [];
    }).catch(() => {}).finally(() => { renderPanel(); refresh(); });
    else refresh();
  }
})();
