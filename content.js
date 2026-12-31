(() => {
  "use strict";
  // The match veto screen has player columns that resemble lobby cards.
  // Its dedicated match-veto.js handles that page.
  if (/^\/match(?:\/|$)/i.test(location.pathname)) return;
  const GC = globalThis.GCAnalyzer;
  const cache = new Map();
  const lobbyPath = /\/(?:lobby|lobbies|ranked|hub)(?:\/|$)/i;
  const profilePath = /^\/(?:player|jogador)\/([^/?#]+)/i;
  const roomSelector = '[id^="roomCardWrapper-"], [data-testid="article:lobbyRoomCard"], .LobbyRoom, [id^="room-card-"], [id^="lobby-card-"], [id^="lobby-"], .sala-card-wrapper, [class*="RoomCardWrapper"], [class*="LobbyCard"]';
  const playerSelector = 'a[href*="/player/"], a[href*="/jogador/"], .LobbyPlayerVertical, .sala-lineup-imagem a, .sala-lineup-player a, [data-player-id], [data-playerid], [data-gcid], [id^="trigger-"], img[src*="/avatar/"], img[src*="/players/"]';
  const mineSelector = ".MyRoom, [data-my-room='true'], [data-is-my-room='true']";
  const titleSelector = '.CardHeader__title,.LobbyRoom__title,h1,h2,h3,h4,[class*="RoomName"],[class*="room-name"],[class*="RoomTitle"],[class*="room-title"],[class*="LobbyName"],[class*="lobby-name"]';
  const ownSelector = `${mineSelector}, #lobbyContent, [class*="MyRoom"], [class*="my-room"], [class*="OwnRoom"]`;
  // The GC header has no profile link any more: the user is found by the avatar in .MainHeader__player.
  const selfLinkSelector = [...["header", "nav", '[class*="Header"]', '[class*="Navbar"]', '[class*="navbar"]']
    .flatMap(area => [`${area} a[href*="/player/"]`, `${area} a[href*="/jogador/"]`]), '[class*="MainHeader__player"] img[src*="/avatar/"]'].join(", ");
  const SELF_ROOM = "self";
  const RECENT_TTL = 10 * 60_000;
  const SLOW_TTL = 6 * 60 * 60_000;
  const STEAM_TTL = 24 * 60 * 60_000;
  const WATCH_TTL = 6 * 60 * 60_000;
  const DATA_VERSION = 5;
  let roomKey = 0;
  let progress = { total: 0, completed: 0 };
  let latest = null;
  let latestSignature = "";
  let latestRun = 0;
  let runId = 0;
  let updatedAt = null;
  let chanceModel = GC.chanceModel([]);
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
    // A link by nickname (/jogador/nick) is swapped for the numeric id of the trigger or avatar when there is one:
    // with it the stats come from the API at once instead of waiting for the rate-limited profile page.
    if (!id || !/^\d+$/.test(id)) {
      const src = element.getAttribute("src") || element.querySelector?.("img[src]")?.getAttribute("src") || "";
      id = element.id?.match(/^trigger-(\d+)$/)?.[1] || src.match(/\/(?:players\/)?avatar\/(\d{3,})/i)?.[1] ||
        src.match(/\/(?:players|jogador|player)\/(\d{3,})/i)?.[1] || id;
    }
    if (!id) return null;
    try { id = decodeURIComponent(id); } catch { return null; }
    if (id === "0" || ["history", "matches", "settings"].includes(id.toLowerCase())) return null;
    // A player box's own text is mostly its level badge, so names come from the link, nickname or avatar first;
    // a bare 1–3 digit text is a level, never a name.
    const link = element.matches?.("a") ? null : element.querySelector?.('a[href*="/jogador/"], a[href*="/player/"]');
    const image = element.matches?.("img") ? element : element.querySelector?.("img[alt]");
    const nick = element.querySelector?.('[class*="nickname" i]');
    const name = [element.getAttribute("data-player-name"), image?.getAttribute("alt"), nick?.textContent,
      element.getAttribute("title"), element.getAttribute("aria-label"), link?.getAttribute("title"),
      link?.getAttribute("aria-label"), element.textContent]
      .map(value => value?.trim()).find(value => value && !/^\d{1,3}$/.test(value)) || id;
    const playerBox = element.closest(".LobbyPlayerVertical, .LobbyPlayerHorizontal, .sala-lineup-player");
    const badge = playerBox?.querySelector(".badge-level-value, .new-badge-level, [data-level], .LevelBadge__subscriber, .LevelBadge__simple");
    const levelText = badge?.getAttribute("data-level") || badge?.className?.match(/LevelBadge__(?:subscriber|simple)--(\d+)/)?.[1] || badge?.textContent;
    const level = Number(levelText);
    return { id, name: name.split(/\s*\||\r?\n/)[0].trim().slice(0, 80), level: Number.isInteger(level) && level >= 1 && level <= 100 ? level : null };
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
    // The lobby page says who is logged in (PLAYERID) in its initial HTML. It comes first: a profile link in some
    // "…Header" can be the room owner's or a featured pro's, and each member of a lobby would get another answer.
    // Read only that numeric marker; never copy the surrounding script or its session data into extension storage.
    for (const script of document.scripts || []) {
      const id = script.textContent?.match(/(?:^|[,;\s])PLAYERID\s*=\s*['"]?(\d+)['"]?/i)?.[1];
      if (id && id !== "0") return id;
    }
    for (const link of document.querySelectorAll(selfLinkSelector)) {
      if (link.closest(roomSelector) || link.closest('[class*="MyRoom"]')) continue;
      const id = playerFrom(link)?.id;
      if (id) return id.toLowerCase();
    }
    return null;
  }
  // Who is in the user's room, read from the GC's room panel: only its member rows (LobbyPlayerHorizontal, the ones
  // GC Booster's auto-kick goes through), never every avatar in the panel. Friends to invite and the like differ for
  // each member, and the five people of one lobby must all be compared as the same team.
  const memberSelectors = [".LobbyPlayerHorizontal", '.MyRoomPlayers .player, #integrantesLobbyShort .player, #integrantesLobby .player'];
  function roomMembers(me) {
    for (const selector of memberSelectors) {
      const members = new Map();
      for (const row of document.querySelectorAll(selector)) {
        if (row.closest(roomSelector) || row.closest("#gc-analyzer-panel, .PlayerPlaceholder")) continue;
        const player = playerFrom(row);
        if (player) members.set(player.id.toLowerCase(), player);
      }
      if (!members.size || members.size > 5) continue;
      // The user's own row may come without a profile link.
      if (me && !members.has(me) && members.size < 5) members.set(me, { id: me, name: "Você", level: null });
      return [...members.values()];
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
    const cards = roomCards();
    for (const card of cards) {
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
      // A room's link carries its number, unlike a menu's. /lobby/partida/{id} is a match already played: GC Booster's
      // level card links the user's last one, and it was taken for a room holding everybody on the page.
      if (!url || !/\d{3,}/.test(new URL(url).pathname) || /\/partida\//i.test(url)) continue;
      if (link.closest(roomSelector)) continue;
      let container = link.parentElement;
      let candidate = null;
      for (let depth = 0; container && depth < 7; depth++, container = container.parentElement) {
        // Holding a room card makes it the list, which would mix the players of several rooms into one.
        if (container === document.body || cards.some(card => container.contains(card))) break;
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
    if (![...found.values()].some(lobby => lobby.mine)) {
      const members = roomMembers(me);
      // Without member rows, a room container counts only when it holds a team (up to five, the user among them).
      const ownNode = members ? document.querySelector(ownSelector) : [...document.querySelectorAll(ownSelector)].find(node => {
        const players = playersIn(node);
        return players.length >= 1 && players.length <= 5 && (!me || players.some(player => player.id.toLowerCase() === me));
      });
      const ownPlayers = members || (ownNode ? playersIn(ownNode) : []);
      if (ownPlayers.length) {
        const ids = ownPlayers.map(player => player.id.toLowerCase());
        // A player is in one room only, so the listed room with most of them is the user's, even a moment out of date.
        const existing = [...found.values()].find(lobby => lobby.players.filter(player => ids.includes(player.id.toLowerCase())).length * 2 > ids.length);
        if (existing) { existing.mine = true; existing.players = ownPlayers.map(player => {
          const listed = existing.players.find(other => other.id.toLowerCase() === player.id.toLowerCase());
          return listed ? { ...player, name: listed.name, level: player.level ?? listed.level } : player;
        }); }
        else found.set("own", { key: null, roomId: `own:${ownNode?.id || "current"}`, mine: true, url: null,
          title: ownNode?.querySelector("h1,h2,h3,h4")?.textContent.trim() || "Minha lobby", players: ownPlayers });
      }
    }
    if (lobbyPath.test(location.pathname) && !found.size) {
      // Only a real room container: before the list loads, the players anywhere on the page (header, banner, friends)
      // are not a team, and they were being saved as "my lobby".
      const container = document.querySelector("#lobbyContent, .MyRoom");
      const current = container ? playersIn(container) : [];
      if (current.length && current.length <= 5) {
        found.set(location.href, { key: null, roomId: `url:${location.href}`, mine: true, url: location.href, title: document.querySelector("h1,h2")?.textContent.trim() || document.title || "Lobby atual", players: current });
      }
    }
    return [...found.values()].sort((a, b) => Number(b.mine) - Number(a.mine)).slice(0, 30);
  }
  function request(type, payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...payload }, response => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else if (response?.error) reject(Object.assign(new Error(response.error), { retryIn: response.retryIn }));
        else resolve(response);
      });
    });
  }
  // While the GC pauses the plugin (429), a request waits out the pause and asks again, up to 3 times, so a burst
  // of rooms doesn't leave players without data. pausedUntil shows the wait in the floating panel.
  let pausedUntil = 0;
  async function gcRequest(payload, tries = 3) {
    for (let attempt = 1; ; attempt++) {
      try { return await request("GC_FETCH", payload); }
      catch (error) {
        if (!(error.retryIn > 0) || attempt >= tries) throw error;
        const wait = Math.min(error.retryIn, 120_000) + 500;
        pausedUntil = Math.max(pausedUntil, Date.now() + wait);
        scheduleRepublish();
        await new Promise(resolve => setTimeout(resolve, wait));
      }
    }
  }
  async function resolveId(player) {
    const response = await gcRequest({ path: `/player/${encodeURIComponent(player.id)}`, format: "text" });
    const id = /^\d+$/.test(player.id) ? player.id : GC.extractPlayerId(response.body);
    if (!id) throw new Error("ID GC indisponível no perfil");
    return { id, steamId: GC.extractSteamId(response.body), level: GC.extractGcLevel(response.body) ?? player.level };
  }
  async function fetchMonth(id, month) {
    return (await gcRequest({ path: `/api/box/historyFilterDate/${id}/${month}`, format: "json" })).body;
  }
  async function gcJson(path) {
    return (await gcRequest({ path, format: "json" })).body;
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
    // A card saved before the official account was read is asked again until the GC answers.
    const slow = previous.dataVersion !== DATA_VERSION || (previous.card && previous.card.official === undefined) || !(Date.now() - (previous.slowCheckedAt || 0) < SLOW_TTL);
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
  // Steam (hours, age, bans), CSWatch, CSRep and Leetify for a player seen for the first time, all at once.
  async function accountChecks(steamId) {
    if (!steamId) return { steam: { hoursOk: null, ageOk: null, reason: "Steam não vinculada no perfil GC" }, watch: { unavailable: true }, rep: { unavailable: true } };
    const [steam, watch, rep, leetify] = await Promise.allSettled([
      request("STEAM_CHECK", { steamId }), request("CSWATCH_CHECK", { steamId }), request("CSREP_CHECK", { steamId }), request("LEETIFY_CHECK", { steamId })
    ]);
    return { steam: steam.status === "fulfilled" ? steam.value : { hoursOk: null, ageOk: null, reason: steam.reason?.message || "Steam indisponível" },
      watch: watch.status === "fulfilled" ? watch.value : { unavailable: true },
      rep: rep.status === "fulfilled" ? rep.value : { unavailable: true },
      leetify: leetify.status === "fulfilled" && !leetify.value?.unavailable ? leetify.value : null };
  }
  // A new player with the numeric GC id (every lobby card has it) is shown from the JSON API alone, level included
  // (player-card). The Steam id is only on the profile page, which the GC rate-limits hard, so it and the Steam-side
  // checks follow in the background (lookUpSteam). A nickname id (typed by the user) needs the profile page first.
  async function firstLook(player, months) {
    if (/^\d+$/.test(player.id)) {
      const recent = await recentData(player.id, months);
      const result = { ...player, gcId: player.id, level: player.level ?? recent.card?.level ?? null, ...recent, steam: { hoursOk: null, ageOk: null, pending: true } };
      await request("HISTORY_SAVE", { player: result });
      lookUpSteam(player, result);
      return result;
    }
    const { id, steamId, level } = await resolveId(player);
    const [checks, recent] = await Promise.all([accountChecks(steamId), recentData(id, months)]);
    const result = { ...player, gcId: id, level, steamId, steamLookedAt: Date.now(), ...recent, ...checks };
    await request("HISTORY_SAVE", { player: result });
    return result;
  }
  // Steam id (profile page) and then Steam, CSWatch and CSRep, one player at a time, outside the job pool, so a slow
  // line of profile pages never holds up the GC stats or the hover card. The background paces the pages. A failure
  // is retried by the next revalidation; a profile without Steam is asked again a day later (steamLookedAt).
  // The players of the user's own room go ahead of everyone waiting.
  const steamLookups = new Set();
  const steamWaiting = [];
  let steamChain = Promise.resolve();
  function lookUpSteam(waitingPlayer, waitingBase) {
    const id = waitingPlayer.id.toLowerCase();
    if (steamLookups.has(id)) return;
    steamLookups.add(id);
    steamWaiting.push({ key: id, player: waitingPlayer, base: waitingBase });
    steamChain = steamChain.then(async () => {
      const first = steamWaiting.findIndex(entry => team.some(mate => mate.id.toLowerCase() === entry.key));
      const [{ key, player, base }] = steamWaiting.splice(Math.max(0, first), 1);
      try {
        const { steamId, level } = await resolveId(player);
        const checks = await accountChecks(steamId);
        const current = known.get(key)?.stats ? known.get(key) : base;
        if (!current?.stats) return;
        const updated = { ...current, steamId, level: current.level ?? level, steamLookedAt: Date.now(), ...checks };
        remember(player, updated);
        await request("HISTORY_SAVE", { player: updated });
      } catch { /* asked again on the next revalidation */ }
      finally { steamLookups.delete(key); }
    });
  }
  // A saved player is shown at once and brought up to date here, every source in parallel: CSRep once a key exists
  // (or for snapshots without its gameplay stats, rep.v < 2); Steam and CSWatch daily, and at once for snapshots
  // taken before restricted playtime was told apart from 0 hours (steam.v < 2); the GC stats every 10 minutes.
  async function revalidate(player, saved, months) {
    const steamId = saved.steamId;
    if (!steamId && /^\d+$/.test(saved.gcId || saved.id) && !(Date.now() - (saved.steamLookedAt || 0) < STEAM_TTL)) lookUpSteam(player, saved);
    const repDue = Boolean(steamId && (saved.rep?.unavailable || saved.rep?.v !== 2) &&
      (await chrome.storage.local.get("csrepApiKey"))?.csrepApiKey);
    const steamDue = Boolean(steamId && (saved.steam?.v !== 2 || !(Date.now() - (saved.steam?.checkedAt || 0) < STEAM_TTL)));
    // Snapshots from before CSWatch's breakdown (watch.v 2) and Leetify are completed at once, then daily with Steam.
    // CSWatch every 6 hours (its score changes with every rescan on the site), and within the hour while its
    // answer was a stale snapshot.
    const watchAge = Date.now() - (saved.watch?.checkedAt || 0);
    const watchDue = steamDue || Boolean(steamId && (saved.watch?.v !== 2 || !(watchAge < WATCH_TTL) ||
      (saved.watch?.stale && !(watchAge < 3_600_000))));
    const leetifyDue = steamDue || Boolean(steamId && saved.leetify === undefined);
    const recentDue = saved.dataVersion !== DATA_VERSION || !(Date.now() - (saved.lastMatchCheckedAt || 0) < RECENT_TTL);
    if (!repDue && !steamDue && !watchDue && !leetifyDue && !recentDue) return saved;
    const [rep, steam, watch, recent, leetify] = await Promise.allSettled([
      repDue ? request("CSREP_CHECK", { steamId }) : null,
      steamDue ? request("STEAM_CHECK", { steamId }) : null,
      watchDue ? request("CSWATCH_CHECK", { steamId }) : null,
      recentDue ? (async () => {
        const gcId = saved.gcId || (/^\d+$/.test(saved.id) ? saved.id : (await resolveId(player)).id);
        return { gcId, ...await recentData(gcId, months, saved) };
      })() : null,
      leetifyDue ? request("LEETIFY_CHECK", { steamId }) : null
    ]);
    const result = { ...saved };
    let changed = false;
    if (rep.value && !rep.value.unavailable) { result.rep = rep.value; changed = true; }
    // Only a complete Steam answer replaces the saved one.
    if (steam.value?.v === 2 || (steam.value?.noKey && saved.steam?.v !== 2)) { result.steam = steam.value; changed ||= steam.value.v === 2; }
    // A new score or new parts are saved too (only the format change used to be).
    if (watch.value && !watch.value.unavailable) {
      changed ||= saved.watch?.v !== 2 || saved.watch?.score !== watch.value.score || saved.watch?.stale !== watch.value.stale ||
        JSON.stringify(saved.watch?.parts || {}) !== JSON.stringify(watch.value.parts || {}) || !saved.watch?.checkedAt;
      result.watch = watch.value;
    }
    if (leetify.value && !leetify.value.unavailable) { result.leetify = leetify.value; changed = true; }
    if (recent.value) {
      Object.assign(result, recent.value);
      result.level = player.level ?? recent.value.card?.level ?? saved.level;
      changed = true;
    }
    if (changed) {
      try { await request("HISTORY_SAVE", { player: result }); } catch { /* saved with the next refresh */ }
    }
    return result;
  }
  async function runPlayer(player, months) {
    try {
      const saved = await request("HISTORY_GET", { playerId: player.id });
      if (!saved?.player?.stats) return await firstLook(player, months);
      // The level on the page is the current one; the saved one stayed as first seen (1 in 5 players was off by a
      // level or more), so the GC's player card, refreshed every few hours, comes before it.
      // A slot without a readable nickname gives the id as the name: the saved nickname is better.
      const stale = { ...saved.player, name: player.name && player.name !== player.id ? player.name : saved.player.name || player.id,
        level: player.level ?? saved.player.card?.level ?? saved.player.level ?? null };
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
      return { ...lobby, analyzed: await Promise.all(lobby.players.map(player => analyzePlayer(player, months, lobby.mine ? 3 : 1))) };
    }));
    // The answer waits for the Steam lookups those players started, and carries what they found.
    for (let chain = null; chain !== steamChain;) await (chain = steamChain);
    return { months, lobbies: results.map(({ analyzed, ...lobby }) => {
      if (!analyzed) return lobby;
      const players = analyzed.map(result => known.get(result.id.toLowerCase()) || result);
      return { ...lobby, players, status: GC.assessLobby(players) };
    }) };
  }
  // Your own room is analyzed even before it fills up; other rooms only once they have five players.
  function isAnalyzable(lobby) {
    return lobby.players.length >= 5 || lobby.mine || lobby.roomId === chosenRoomId;
  }
  function visibleRooms() {
    const rooms = discover();
    if (manualPlayers.length >= 5) rooms.push({ key: null, roomId: "manual:mine", mine: true, url: null,
      title: "Minha equipe informada", players: manualPlayers });
    // Without a room of the user's (nor another one chosen), the user alone is the reference, so the rooms still
    // get a verdict while the user looks around before creating one.
    const me = !rooms.some(room => room.mine || room.roomId === chosenRoomId) && selfId();
    if (me) rooms.push({ key: null, roomId: SELF_ROOM, mine: true, url: null, title: "Você (sem lobby)", players: [{ id: me, name: "Você", level: null }] });
    return rooms;
  }
  // A newly created room of yours becomes the reference automatically; a later manual choice still wins.
  function trackOwnRoom(rooms) {
    const own = rooms.find(room => room.mine && room.roomId !== "manual:mine" && room.roomId !== SELF_ROOM);
    // Out of the room: the next one is a new reference, even though the room panel always has the same id. An old
    // choice (another room, the typed team) stayed as the reference inside it.
    if (!own) { detectedOwnId = null; return; }
    if (own.roomId === detectedOwnId) return;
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
    return { ...viewFor({ months: GC.monthKeys(), lobbies: merged, loading: done < ids.size }, rooms), progress, updatedAt, chanceModel };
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
    if (settled.changed) {
      update.verdictResults = settled.results;
    }
    await chrome.storage.local.set(update);
  }
  // The win chance learns from every full room on the page, not only the user's matches (GC.chanceModel). A room is
  // noted the first time all five have fresh data; when its players show up again with a new match in their form, one
  // match a minute, at most 15 a day, is settled: the scoreboard names the other team, and a rival room that was never
  // seen is looked up and put back to before the match. Nothing is asked while the tab is hidden or the GC paused us.
  const LEARN_PER_DAY = 15;
  const LEARN_MAX = 1500;
  const toNote = new Map();
  let learning = false;
  function noteRooms(data) {
    for (const room of [data.own, ...data.lobbies]) {
      if (room?.players.length !== 5 || !room.players.every(player => player.stats && Date.now() - player.lastMatchCheckedAt < 2 * RECENT_TTL)) continue;
      const key = GC.roomKey(room.players);
      if (!toNote.has(key)) toNote.set(key, { players: room.players });
    }
  }
  async function settleRoom(played, log) {
    const board = await schedule(() => gcJson(`/lobby/partida/${played.id}/1`), 0).promise;
    const teams = GC.matchTeams(board)?.map(ids => [...ids].sort());
    const side = teams?.findIndex(ids => ids.join(",") === played.key) ?? -1;
    if (side < 0) return null; // the five that were seen aren't the five that played
    const rivals = teams[1 - side];
    if (rivals.length !== 5) return null;
    let team = log.find(entry => entry.key === rivals.join(",") && entry.after < Number(played.id))?.team;
    if (!team) {
      const months = GC.monthKeys();
      const players = await Promise.all(rivals.map(id => schedule(async () => {
        const saved = (await request("HISTORY_GET", { playerId: id }))?.player;
        // Card and maps are read again, so that they include the match that is then taken out.
        return GC.beforeMatch(await recentData(id, months, { ...saved, slowCheckedAt: 0 }), played.id, GC.matchPlayerStats(board, id));
      }, 0).promise));
      team = players.every(Boolean) ? GC.teamSnapshot(players) : null;
    }
    const x = GC.teamGaps(log.find(entry => entry.key === played.key).team, team);
    return x && { id: played.id, won: played.won, x, at: Date.now() };
  }
  async function learn() {
    if (learning || !latest || document.hidden || pausedUntil > Date.now()) return;
    learning = true;
    try {
      const stored = await chrome.storage.local.get(["learnLog", "learnMatches", "learnDay"]);
      const { log, changed } = GC.logRooms(stored?.learnLog, toNote.values());
      toNote.clear();
      if (changed) await chrome.storage.local.set({ learnLog: log });
      const day = new Date().toDateString();
      const used = stored?.learnDay?.day === day ? stored.learnDay.count : 0;
      if (used >= LEARN_PER_DAY || latest.loading) return;
      const forms = new Map([...known.values()].filter(player => Array.isArray(player.form)).map(player => [String(player.gcId ?? player.id), player.form]));
      const learnt = new Set((stored?.learnMatches || []).map(match => match.id));
      const played = GC.playedRooms(log, forms);
      // A match with both rooms noted costs a single request, so it goes first.
      const both = room => played.filter(other => other.id === room.id).length;
      const next = played.filter(room => !learnt.has(room.id)).sort((a, b) => both(b) - both(a))[0];
      const settled = new Set(played.filter(room => learnt.has(room.id) || room.id === next?.id).map(room => room.key));
      if (!settled.size) return;
      let match = null;
      if (next) {
        await chrome.storage.local.set({ learnDay: { day, count: used + 1 } });
        try { match = await settleRoom(next, log); } catch { /* the GC didn't answer: this match is skipped */ }
      }
      // Read again: another GC tab may have written meanwhile.
      const now = await chrome.storage.local.get(["learnLog", "learnMatches"]);
      const matches = now?.learnMatches || [];
      await chrome.storage.local.set({ learnLog: (now?.learnLog || []).filter(entry => !settled.has(entry.key)),
        ...(match && !matches.some(other => other.id === match.id) ? { learnMatches: [...matches, match].slice(-LEARN_MAX) } : {}) });
    } finally { learning = false; }
  }
  function publish(data) {
    latest = data;
    noteRooms(data);
    decorate();
    notifyNewGood(data);
    renderPanel();
    scheduleTracking();
    broadcast();
  }
  // The open popup / dashboard follow along, at most once a second (the view carries every player's snapshot, so
  // sending it on every 300 ms repaint while rooms load was a lot of copying for nothing); they read the newest
  // view with GET_LATEST when they open.
  let broadcastTimer = null;
  let broadcastAt = 0;
  function broadcast() {
    if (broadcastTimer) return;
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      broadcastAt = Date.now();
      chrome.runtime.sendMessage({ type: "LOBBIES_UPDATED", data: latest }, () => { void chrome.runtime.lastError; });
    }, Math.max(0, 1000 - (Date.now() - broadcastAt)));
  }
  // Verdict strip on each opponent room card, so the recommendation is visible without opening the popup.
  // It sits right under the room title (where GC Booster puts its "KDR Médio" line) and never changes the card's
  // layout rules; a card without a title gets an absolute overlay instead. Shadow root: the site's CSS can't reach it.
  const TONES = { good: "#4ade80", warn: "#fbbf24", bad: "#ff7a6b", neutral: "#9aa7b5", loading: "#9aa7b5" };
  // Three lines at most: verdict and win chance, why (only when there is something to say), the figures side by side.
  const VERDICT_CSS = `:host { all: initial; display: block; width: 100%; max-width: 100%; box-sizing: border-box; container-type: inline-size; }
    .s { display: grid; gap: 7px; box-sizing: border-box; width: 100%; min-width: 0; padding: 9px 10px; border-radius: 8px;
      background: color-mix(in srgb, var(--c) 12%, #0f141b); font: 500 12px/1.3 system-ui, "Segoe UI", sans-serif; color: #eef2f6;
      font-variant-numeric: tabular-nums; overflow: hidden; }
    .v { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0; }
    .l { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--c); font-weight: 700; font-size: 14px; white-space: nowrap; }
    .loading .l { animation: p 1s ease-in-out infinite alternate; } @keyframes p { to { opacity: .45; } }
    @media (prefers-reduced-motion: reduce) { .loading .l { animation: none; } }
    .reason { color: #cbd5df; min-width: 0; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
    .f { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 10px; }
    .f:not(:has(> :nth-child(3))) { justify-content: flex-start; column-gap: 24px; }
    @container (max-width: 240px) { .f { display: grid; grid-template-columns: 1fr 1fr; } }
    .f span { display: grid; white-space: nowrap; font-size: 13px; font-weight: 700; }
    .f small { color: #9aa7b5; font-size: 11px; font-weight: 500; }
    .f em { font-style: normal; font-size: 12px; font-weight: 600; color: #9aa7b5; }
    .f .good em { color: #4ade80; } .f .bad em { color: #ff7a6b; }
    .chance-block { flex: none; }
    .ch { display: flex; align-items: baseline; gap: 4px; }
    .ch .bar { display: none; }
    .ch b { color: var(--k); font-size: 14px; font-weight: 700; }
    .ch small { color: #9aa7b5; font-size: 11px; }`;
  const painted = new Set();
  function unpaint(card) {
    card.querySelector("[data-gc-verdict]")?.remove();
    delete card.dataset.gcTone;
    painted.delete(card);
  }
  function placeHost(card, host) {
    const header = card.querySelector(".CardHeader");
    if (header) {
      // The new title sits in a compact flex row; the analysis belongs below the whole header.
      host.style.cssText = "display:block;width:calc(100% - 8px);max-width:calc(100% - 8px);margin:4px auto;box-sizing:border-box";
      header.insertAdjacentElement("afterend", host);
      return;
    }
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
  // The win chance bar (GC.winChance, only once the model has proven itself): green from 55%, red up to 45%.
  function chanceBar(chance) {
    const block = el("div", "chance-block");
    const row = el("span", "ch");
    const excluded = chance.accountAlertExcluded || chance.smurfOrTrapExcluded;
    row.style.setProperty("--k", excluded ? TONES.neutral : TONES[chance.tone]);
    row.title = `Chance de vitória da sua equipe: ${chance.value}%. Em ${chance.tested} partidas de teste, o favorito venceu ${chance.accuracy}%.` +
      `${chance.accountAlertExcluded ? " Não considera alertas de conta." : ""}${chance.smurfOrTrapExcluded ? " Não considera o risco de smurf ou armadilha." : ""}`;
    const bar = el("span", "bar");
    const fill = el("i");
    fill.style.width = `${chance.value}%`;
    bar.append(fill);
    row.append(bar, el("b", "", `${chance.value}%`), el("small", "", "vitória"));
    block.append(row);
    return block;
  }
  // The map to play (our widest edge) and the one to veto (theirs), as two more figures of the room.
  function mapFacts(plan) {
    if (!plan) return [];
    const best = plan.playOrder?.[0];
    const avoid = plan.veto?.find(map => map !== best?.map);
    const rates = entry => `${entry.map}: nós ${entry.ours.winRate}% em ${entry.ours.matches} partidas × eles ` +
      (entry.theirs ? `${entry.theirs.winRate}% em ${entry.theirs.matches} partidas` : "nunca jogaram");
    const facts = [];
    if (best) facts.push({ label: best.edge > 0 ? "Jogue" : "Menos ruim", value: best.map, hint: rates(best) });
    if (avoid) {
      const entry = plan.playOrder.find(item => item.map === avoid);
      facts.push({ label: "Vete", value: avoid, hint: entry ? rates(entry) : `${avoid}: eles têm vantagem neste mapa` });
    }
    return facts;
  }
  // view: the verdict plus the room's figures (GC.lobbyFacts) and map plan (GC.mapPlan).
  function paintCard(card, view, signature = JSON.stringify(view)) {
    const color = TONES[view.tone];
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
      line.append(el("span", "l", view.label));
      if (view.chance) line.append(chanceBar(view.chance));
      strip.append(line);
      if (view.notes.length) strip.append(el("div", "reason", view.notes[0].replace(/ \((?:critério|mínimo):[^)]*\)/g, ""))); // the limits stay in the player's tooltip
      const figures = [...view.facts, ...mapFacts(view.plan)];
      if (figures.length) {
        const facts = el("div", "f");
        for (const fact of figures) {
          // The gap carries the colour: green favours the user's team.
          const label = fact.key === "level" ? "Nível" : fact.label;
          const chip = el("span", fact.tone || "");
          chip.title = fact.hint || `${label} da sala adversária e a diferença para o seu time`;
          const value = el("b", "", fact.value);
          if (fact.delta) value.append(" ", el("em", "", fact.delta));
          chip.append(el("small", "", label), value);
          facts.append(chip);
        }
        strip.append(facts);
      }
      host.shadowRoot.replaceChildren(el("style", "", VERDICT_CSS), strip);
    }
    if (card.dataset.gcTone !== view.tone) card.dataset.gcTone = view.tone;
    painted.add(card);
  }
  // Only complete opponent rooms are marked; the user's own room is the reference, not a candidate.
  // Cards are looked up again on every pass, so a card the GC re-created still gets its strip.
  // Ranked once per published view: the strip, the floating panel, notifications and tracking share it.
  const verdictMemo = new WeakMap();
  function verdictsFor(data) {
    if (data && typeof data === "object" && verdictMemo.has(data)) return verdictMemo.get(data);
    const ranked = rankedFor(data);
    if (data && typeof data === "object") verdictMemo.set(data, ranked);
    return ranked;
  }
  function rankedFor(data) {
    return GC.rankLobbies(data?.lobbies, data?.own, data?.chanceModel);
  }
  // Whom the rooms are compared with. The verdict depends on it: the same room is good for a level 18 and "Evitar"
  // for a level 15, so two people with the extension only agree when this line is the same for both.
  function referenceText(own) {
    if (!own?.players?.length) return null;
    const { averageLevel, kd } = own.summary || {};
    const who = own.roomId === SELF_ROOM ? "só você, fora de sala" : own.roomId === "manual:mine" ? "equipe informada"
      : `sua lobby (${own.players.length}/5)`;
    const digits = own.players.length > 1 ? 1 : 0;
    return [who, Number.isFinite(averageLevel) && `Nv ${averageLevel.toFixed(digits).replace(".", ",")}`,
      Number.isFinite(kd) && `K/D ${kd.toFixed(2).replace(".", ",")}`].filter(Boolean).join(" · ");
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
  // Each room's strip view is built once per published view; a DOM change on the GC page only places them again.
  const viewMemo = new WeakMap();
  function stripViews(data) {
    if (!data || typeof data !== "object") return [];
    if (viewMemo.has(data)) return viewMemo.get(data);
    const views = verdictsFor(data).map(({ lobby, verdict }) => {
      const view = verdict.tone === "loading" ? { ...verdict, notes: [], facts: [], plan: null }
        : { ...verdict,
          facts: GC.lobbyFacts(lobby).filter(fact => fact.key === "level" || fact.key === "kd"),
          plan: data.own ? GC.mapPlan(lobby) : null };
      return { lobby, view, signature: JSON.stringify(view) };
    });
    viewMemo.set(data, views);
    return views;
  }
  function paintCards(cards) {
    const targets = new Map();
    for (const { lobby, view, signature } of stripViews(latest)) {
      const card = cardFor(lobby, cards);
      if (card) targets.set(card, { view, signature });
    }
    for (const card of painted) if (!targets.has(card)) unpaint(card);
    for (const [card, { view, signature }] of targets) {
      try { paintCard(card, view, signature); } catch { /* the GC is replacing this card; the next pass retries */ }
    }
  }
  // The new GC card uses a vertical flex column: avatar, level, medal. Put each player's two-month K/D
  // immediately after the level badge, using the same data as the popup and the team comparison.
  const TAG_CSS = `.tags{display:flex;flex:none;gap:3px}.tags i{display:grid;place-items:center;width:14px;height:14px;border-radius:50%;color:#fff;font:700 9px/1 system-ui,"Segoe UI",sans-serif}.tags .prime{background:#2f9e4f}.tags .verified{background:#1d8fe0}`;
  function accountTags(card) {
    const tags = el("span", "tags");
    for (const [key, text, title] of [["prime", "P", "Prime"], ["verified", "✓", "Verificado"]]) {
      if (!card?.[key]) continue;
      const tag = el("i", key, text);
      tag.title = title;
      tags.append(tag);
    }
    return tags;
  }
  // The GC draws one badge per avatar (bottom right): a player who is Verified AND Prime only gets the check mark.
  // So Prime gets its own "P" on the other side, mirroring the GC badge's spot, whatever the card size. Returns what
  // the avatar doesn't show, for the line under the K/D (GC badge not found, or markup changed).
  function paintAccountBadges(slot, card) {
    const own = slot.querySelector("[data-gc-prime]");
    const gcBadge = slot.querySelector('[class*="VerifiedBadge"], [class*="PrimeBadge"]');
    const showsVerified = Boolean(gcBadge && String(gcBadge.className).includes("VerifiedBadge"));
    const missing = card?.verified && !showsVerified ? ["verified"] : [];
    if (!card?.prime) { own?.remove(); return missing; }
    const box = gcBadge?.offsetParent;
    if (own && own.parentElement === box) return missing;
    own?.remove();
    if (!box || box === slot || !slot.contains(box) || !gcBadge.offsetWidth) return ["prime", ...missing];
    const size = Math.max(12, gcBadge.offsetWidth);
    const host = document.createElement("span");
    host.dataset.gcPrime = "";
    host.title = "Prime";
    host.style.cssText = `position:absolute;z-index:2;width:${size}px;height:${size}px;pointer-events:none;` +
      `left:${box.clientWidth - gcBadge.offsetLeft - gcBadge.offsetWidth}px;bottom:${box.clientHeight - gcBadge.offsetTop - gcBadge.offsetHeight}px`;
    host.attachShadow({ mode: "open" });
    host.shadowRoot.replaceChildren(el("style", "", `b{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;background:#2f9e4f;color:#fff;font:700 ${Math.round(size * .62)}px/1 system-ui,"Segoe UI",sans-serif}`), el("b", "", "P"));
    box.append(host);
    return missing;
  }
  function paintPlayerKds(cards) {
    for (const card of cards) {
      for (const slot of card.querySelectorAll("a.LobbyPlayerVertical[href]")) {
        const id = playerFrom(slot)?.id?.toLowerCase();
        // The K/D goes under the slot's own row that holds the level: in Modo Lite the badge sits inside another box,
        // and a K/D placed there ran beside the level, widened the columns and cut off the fifth player.
        const level = [...slot.children].find(child => child.querySelector?.(".LevelBadge") || child.matches?.(".LevelBadge")) || slot.children[1];
        if (!id || !level) continue;
        const player = known.get(id);
        const stats = player?.stats;
        const skill = player ? GC.skillScore(player) : null;
        const kd = skill?.kd ?? (Number.isFinite(stats?.kd) && stats.matches > 0 ? stats.kd : null);
        const expectedKd = skill?.expected?.kd ?? 1.0;
        const value = kd === null ? "—" : kd.toFixed(2);
        const hue = kd === null ? null : Math.round(Math.max(0, Math.min(120, 60 - ((kd - expectedKd) / 0.35) * 60)));
        const color = hue === null ? "#9aa7b5" : `hsl(${hue} 80% 68%)`;
        const mark = player ? GC.accountMark(player) : null;
        const official = GC.isOfficial(player);
        const badges = paintAccountBadges(slot, player?.card);
        let host = slot.querySelector("[data-gc-player-kd]");
        if (host?.dataset.gcPlayerKd === value && host.dataset.gcPlayerHue === String(hue) && host.dataset.gcPlayerMark === (mark?.title ?? "") &&
          host.dataset.gcPlayerBadges === badges.join() && host.dataset.gcPlayerOfficial === String(official)) continue;
        if (!host) {
          host = document.createElement("span");
          host.dataset.gcPlayerKd = "";
          // contain: whatever is written here never widens the player's column (about 45 px on a small card).
          host.style.cssText = "display:block;flex:none;width:100%;min-width:0;contain:inline-size;text-align:center;pointer-events:none";
          host.attachShadow({ mode: "open" });
          level.insertAdjacentElement("afterend", host);
        }
        host.dataset.gcPlayerKd = value;
        host.dataset.gcPlayerHue = String(hue);
        host.dataset.gcPlayerMark = mark?.title ?? "";
        host.dataset.gcPlayerBadges = badges.join();
        host.dataset.gcPlayerOfficial = String(official);
        host.title = skill
          ? `K/D (${skill.kdPeriod}, ${skill.kdMatches} partidas): ${value} · típico do Nv ${skill.level ?? "?"}: ${expectedKd.toFixed(2)}`
          : `K/D médio dos dois últimos meses: ${value}${stats?.matches ? ` (${stats.matches} partidas)` : ""}`;
        const badge = el("span", "badge");
        badge.append(el("small", "", "K/D"), el("b", "", value));
        if (badges.length) badge.append(accountTags({ prime: badges.includes("prime"), verified: badges.includes("verified") }));
        if (official) badge.append(el("span", "mark pro", "Pro"));
        if (official) host.title += " · Conta oficial (pro player)";
        // Whose account the verdict warns about: new Steam account, few hours, ban or community flag.
        if (mark) badge.append(el("span", `mark ${mark.tone}`, mark.text));
        if (mark) host.title += ` · ${mark.title}`;
        host.shadowRoot.replaceChildren(el("style", "", `:host{all:initial;display:block;text-align:center;pointer-events:none}.badge{display:block;margin:3px 0 1px}small{display:none}b{color:${color};font:700 13px/1.2 system-ui,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}${TAG_CSS}.tags{justify-content:center;margin-top:3px}.mark{display:block;width:fit-content;margin:3px auto 0;padding:1px 5px;border-radius:99px;background:#fbbf24;color:#1c1500;font:700 10px/1.3 system-ui,"Segoe UI",sans-serif;white-space:nowrap}.mark.bad{background:#ff7a6b;color:#250805}.mark.pro{background:#f5b301;color:#1b1300}`), badge);
      }
    }
  }
  // The GC rewrites the cards' style attribute on its updates, which wiped inline styles. So cards only get data
  // markers (data-gc-tone, data-gc-hidden, data-gc-focus) and this page stylesheet draws the outline and hides rooms.
  const PAGE_CSS = [
    // Only a good room is outlined: with every card framed in yellow or red, none stood out.
    `[data-gc-tone="good"] { outline: 2px solid #4ade80 !important; outline-offset: -2px !important; box-shadow: 0 0 22px rgba(74, 222, 128, .22) !important; }`,
    // GC Booster's K/D badge repeats ours (same month) and sat on top of the verdict: one K/D per player.
    '.LobbyPlayerVertical:has([data-gc-player-kd]:not([data-gc-player-kd="—"])) .gc-kdr-badge { display: none !important; }',
    // Its "0.00" (no matches this month) says nothing and covered the verdict too.
    '.LobbyPlayerVertical:has([data-gc-player-kd]) .gc-kdr-badge[data-kdr="0.00"] { display: none !important; }',
    // Prime alone: ours says the same as the GC's dark shield, and "P" is always in the same corner.
    '[class*="PrimeBadge"]:has(~ [data-gc-prime]) { visibility: hidden !important; }',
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
    paintPlayerKds(cards);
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
    .box { width: 320px; max-width: calc(100vw - 32px); background: #0f141b; border: 1px solid #232c38; border-radius: 14px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, .55); font: 12px/1.35 system-ui, "Segoe UI", sans-serif; color: #c9d1dc; overflow: hidden; }
    .box.folded { width: auto; min-width: 220px; }
    button { font: inherit; color: inherit; }
    button:focus-visible { outline: 2px solid #5aa9ff; outline-offset: -2px; }
    .head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 11px 12px; background: none; border: 0; cursor: pointer; text-align: left; }
    .head:hover { background: #141a24; }
    .title { font-size: 14px; font-weight: 700; color: #eef2f6; white-space: nowrap; }
    .count { flex: none; min-width: 18px; padding: 1px 6px; border-radius: 9px; background: #4ade80; color: #0d1118; font-weight: 800; font-size: 11px; text-align: center; }
    .count.zero { background: #394150; color: #c9d1dc; }
    .sum { flex: 1; min-width: 0; color: #9aa7b5; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .chev { flex: none; color: #8a94a6; font-size: 12px; }
    .prog { height: 2px; background: #1f2633; }
    .prog i { display: block; height: 100%; background: #4ade80; transition: width .3s; }
    .ours { display: flex; align-items: baseline; gap: 8px; padding: 8px 12px; border-top: 1px solid #1f2633; }
    .ours b { flex: none; color: #9aa7b5; font-weight: 500; }
    .ours span { min-width: 0; color: #eef2f6; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ours.ref span { white-space: normal; }
    .list { max-height: 45vh; overflow: auto; border-top: 1px solid #1f2633; scrollbar-width: thin; }
    .item { display: grid; gap: 4px; width: 100%; text-align: left; background: none; border: 0; padding: 10px 12px; cursor: pointer; }
    .item:hover { background: #161d26; }
    .item + .item { border-top: 1px solid #232c38; }
    .name { display: flex; align-items: baseline; gap: 8px; min-width: 0; color: #eef2f6; font-size: 13px; font-weight: 600; }
    .name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name b { margin-left: auto; flex: none; color: var(--c); font-size: 12px; font-weight: 700; }
    .facts { display: flex; flex-wrap: wrap; gap: 2px 12px; font-variant-numeric: tabular-nums; color: #cbd5df; }
    .facts .good { color: #4ade80; } .facts .bad { color: #ff7a6b; }
    .why { color: #cbd5df; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
    .map { color: #9aa7b5; }
    .empty { margin: 0; padding: 10px; color: #8a94a6; border-top: 1px solid #1f2633; }
    .note { margin: 0; padding: 7px 10px; border-top: 1px solid #1f2633; border-left: 3px solid #f5b942; color: #f5d48a; font-size: 11px; }
    .team { max-height: 46vh; overflow: auto; scrollbar-width: thin; }
    .box:has(+ .team:not(.folded)) .list { max-height: 24vh; }
    .team .sum.alert { color: #ff7a6b; font-weight: 700; }
    .mate { display: grid; gap: 4px; padding: 9px 12px 10px; border-top: 1px solid #232c38; border-left: 3px solid transparent; }
    .mate.good { border-left-color: #4ade80; } .mate.warn { border-left-color: #fbbf24; } .mate.bad { border-left-color: #ff7a6b; }
    .mate .name { align-items: center; } ${TAG_CSS}
    .mate .name b { color: #9aa7b5; font-size: 11px; font-weight: 600; }
    .line { display: grid; grid-template-columns: 54px 1fr; gap: 8px; color: #dbe3ec; }
    .line small { color: #9aa7b5; font-size: 11px; line-height: 16px; }
    .line .good { color: #4ade80; } .line .warn { color: #fbbf24; } .line .bad { color: #ff7a6b; font-weight: 600; }
    .foot { display: flex; flex-wrap: wrap; gap: 2px 6px; padding: 7px 8px; border-top: 1px solid #1f2633; background: #0c1017; }
    .opt { flex: 1 0 auto; display: flex; align-items: center; gap: 6px; min-width: 0; padding: 4px 6px; border: 0; border-radius: 6px;
      background: none; color: #aab4c3; font-size: 11px; cursor: pointer; white-space: nowrap; }
    .opt:hover { background: #161c27; color: #e8edf5; }
    .opt span { overflow: hidden; text-overflow: ellipsis; }
    .sw { position: relative; flex: none; width: 26px; height: 15px; border-radius: 8px; background: #394150; transition: background .15s; }
    .sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 11px; height: 11px; border-radius: 50%; background: #fff; transition: transform .15s; }
    .opt[aria-checked="true"] .sw { background: #4ade80; }
    .opt[aria-checked="true"] .sw::after { transform: translateX(11px); }
    .item .ch { margin: 1px 0; }
    .ch { display: flex; align-items: center; gap: 7px; font-variant-numeric: tabular-nums; }
    .ch small { flex: none; color: #9aa7b5; font-size: 11px; }
    .ch .bar { position: relative; flex: 1; height: 6px; border-radius: 3px; background: #262e3b; overflow: hidden; }
    .ch .bar i { display: block; height: 100%; border-radius: 3px; background: var(--k); }
    .ch .bar::after { content: ""; position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: #0d1118; }
    .ch b { flex: none; min-width: 30px; text-align: right; color: var(--k); font-weight: 700; }`;
  function el(tag, className, text) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text != null) item.textContent = text;
    return item;
  }
  function savePrefs() {
    chrome.storage?.local?.set?.({ onlyCompleteLobbies: onlyComplete, lobbyPanelOpen: panelOpen, notifyGoodLobby: notifyGood, notifyJoined: joinAlert });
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
    for (const fact of facts) {
      const item = el("span", fact.tone, `${fact.key === "level" ? "Nível" : fact.key === "strength" ? "Nota" : fact.label} ${fact.delta ?? fact.value}`);
      item.title = fact.hint || fact.label;
      line.append(item);
    }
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
  // "Nossa lobby": who is in the user's room with them. It opens by itself when someone joins, showing only who came
  // in, and folds 30 s after that player is checked; someone with a ban or a negative mark stays until it is folded.
  // team: the others in the room now; teamView: "folded" | "new" (only who came in) | "all" (opened by the user).
  const JOIN_SHOWN = 30_000;
  const REJOIN_QUIET = 5 * 60_000;
  const TEAM_KEY = "gc-analyzer-team";
  let team = [];
  let teamView = "folded";
  let joinAlert = true;
  let seenTeam = null;
  const arrivals = new Set();
  const announced = new Map();
  function teamPlayers(rooms) {
    const me = selfId();
    // The room the user is in lists its players one per row (.LobbyPlayerHorizontal, as GC Booster reads it).
    const rows = [...document.querySelectorAll(".LobbyPlayerHorizontal")].map(row => playersIn(row)[0]).filter(Boolean);
    const players = rows.length ? [...new Map(rows.map(player => [player.id.toLowerCase(), player])).values()]
      : rooms.find(room => room.roomId.startsWith("card:") && (me ? room.players.some(player => player.id.toLowerCase() === me) : room.mine))?.players;
    return players && players.length <= 5 ? players.filter(player => player.id.toLowerCase() !== me) : null;
  }
  // The user's own thumbs up / down on that player, which the GC draws in the room.
  function annotationOf(id) {
    const row = [`player-trigger-wrapper-${id}`, `player-trigger-${id}`].map(name => document.getElementById(name)).find(Boolean)
      ?.closest(".LobbyPlayerHorizontal, .LobbyPlayerVertical");
    return row?.querySelector(".PlayerAnnotations--negative") ? "negative" : row?.querySelector(".PlayerAnnotations--positive") ? "positive" : null;
  }
  function reportFor(player) {
    const id = player.id.toLowerCase();
    const data = known.get(id);
    return GC.teammateReport(data ? { ...data, level: player.level ?? data.level } : player,
      { annotation: annotationOf(id), together: GC.togetherHistory(known.get(selfId()), data?.gcId ?? id, rosters) });
  }
  function watchTeam(rooms) {
    const players = teamPlayers(rooms);
    if (!players) {
      if (!team.length) return;
      team = [];
      arrivals.clear();
      teamView = "folded";
      renderPanel();
      return;
    }
    const ids = players.map(player => player.id.toLowerCase());
    // Kept for the tab, so F5 doesn't announce again who was already there.
    if (!seenTeam) try { seenTeam = new Set(JSON.parse(sessionStorage.getItem(TEAM_KEY) || "[]")); } catch { seenTeam = new Set(); }
    const joined = players.filter(player => !seenTeam.has(player.id.toLowerCase()) &&
      !(Date.now() - announced.get(player.id.toLowerCase()) < REJOIN_QUIET));
    const changed = ids.join(",") !== team.map(player => player.id.toLowerCase()).join(",");
    seenTeam = new Set(ids);
    try { sessionStorage.setItem(TEAM_KEY, JSON.stringify(ids)); } catch { /* only F5 would announce again */ }
    team = players;
    for (const id of arrivals) if (!ids.includes(id)) arrivals.delete(id);
    if (!arrivals.size && teamView === "new") teamView = "folded";
    for (const player of joined) announce(player);
    if (changed) renderPanel();
  }
  async function announce(player) {
    const id = player.id.toLowerCase();
    announced.set(id, Date.now());
    if (joinAlert) {
      arrivals.add(id);
      if (teamView === "folded") teamView = "new";
    }
    // Asked for here too, because the page isn't analyzed while the tab is hidden, which is when this matters most.
    await analyzePlayer(player, GC.monthKeys(), 4);
    const limit = Date.now() + 20_000;
    while (steamLookups.has(id) && Date.now() < limit) await new Promise(resolve => setTimeout(resolve, 500));
    renderPanel();
    if (!joinAlert || !arrivals.has(id)) return;
    const report = reportFor(player);
    if (document.hidden || document.hasFocus?.() === false) {
      chrome.runtime.sendMessage({ type: "NOTIFY", roomId: `join:${id}`, title: `${player.name} entrou na sua lobby`,
        message: [report.game.text, report.account.text, report.past?.text].filter(Boolean).join(" · ") }, () => { void chrome.runtime.lastError; });
    }
    if (report.alert) return;
    setTimeout(() => {
      arrivals.delete(id);
      if (!arrivals.size && teamView === "new") teamView = "folded";
      renderPanel();
    }, JOIN_SHOWN);
  }
  function teamBox() {
    if (!team.length) return null;
    const reports = team.map(player => ({ player, id: player.id.toLowerCase(), report: reportFor(player) }));
    reports.sort((a, b) => Number(b.report.alert) - Number(a.report.alert));
    const alerts = reports.filter(({ report }) => report.alert).length;
    const open = teamView !== "folded";
    const box = el("section", open ? "box team" : "box team folded");
    box.setAttribute("aria-label", "Jogadores da nossa lobby");
    const head = el("button", "head");
    head.setAttribute("aria-expanded", String(open));
    head.setAttribute("aria-label", teamView === "all" ? "Recolher nossa lobby" : "Mostrar todos da nossa lobby");
    head.addEventListener("click", () => {
      teamView = teamView === "all" ? "folded" : "all";
      if (teamView === "folded") arrivals.clear();
      renderPanel();
    });
    head.append(el("span", "title", "Nossa lobby"), el("span", alerts ? "sum alert" : "sum", alerts ? `${alerts} com alerta` : `${team.length + 1}/5`),
      el("span", "chev", open ? "▾" : "▴"));
    box.append(head);
    for (const { player, id, report } of open ? reports.filter(({ id }) => teamView === "all" || arrivals.has(id)) : []) {
      const item = el("div", `mate ${report.tone}`);
      const name = el("div", "name");
      name.append(el("span", "", player.name));
      const card = known.get(id)?.card;
      if (card?.prime || card?.verified) name.append(accountTags(card));
      if (arrivals.has(id)) name.append(el("b", "", "entrou agora"));
      item.append(name);
      for (const [label, line] of [["Jogo", report.game], ["Conta", report.account], ["Com você", report.past]]) {
        if (!line) continue;
        const row = el("div", "line");
        row.append(el("small", "", label), el("span", line.tone, line.text));
        item.append(row);
      }
      box.append(item);
    }
    return box;
  }
  function renderPanel() {
    if (!document.body || typeof MutationObserver === "undefined") return;
    if (!panelHost?.isConnected) {
      panelHost = document.createElement("div");
      panelHost.id = "gc-analyzer-panel";
      panelHost.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483646;display:flex;flex-direction:column-reverse;align-items:flex-end;gap:8px";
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
    // No countdown: the panel only repaints when players finish, so a number would freeze.
    head.append(el("span", "title", "Lobbies"), count,
      el("span", "sum", latest?.loading && pausedUntil > Date.now() ? "A GC pausou as consultas · retomando sozinho" :
        latest?.loading ? `Analisando${counted?.total ? ` ${counted.completed}/${counted.total}` : "…"}` :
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
        box.append(el("p", "note", "Algumas contas ainda sem checagem na Steam; o plugin tenta de novo sozinho. Com a sua chave Steam (ícone do plugin) é mais rápido."));
      }
      const reference = referenceText(latest?.own);
      if (reference) {
        const against = el("div", "ours ref");
        against.title = "O veredito é relativo: a mesma sala pode ser boa para um time e ruim para outro";
        against.append(el("b", "", "Comparando com"), el("span", "", reference));
        box.append(against);
      }
      const ownMaps = ownMapsText(latest?.own);
      if (ownMaps) {
        const ours = el("div", "ours");
        ours.title = `${ownMaps}\nVitórias por mapa somando o histórico de cada jogador da sua lobby`;
        ours.append(el("b", "", "Nossos mapas"), el("span", "", ownMaps));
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
          item.append(name);
          if (verdict.chance) item.append(chanceBar(verdict.chance));
          const facts = verdict.tone === "loading" ? null : factLine(lobby);
          if (facts) item.append(facts);
          if (verdict.notes?.length) item.append(el("span", "why", verdict.notes.join(" · ")));
          // The full map order is in the tooltip and the popup.
          const maps = verdict.tone === "loading" || !latest?.own ? [] : mapFacts(GC.mapPlan(lobby));
          if (maps.length) item.append(el("span", "map", maps.map(fact => `${fact.label} ${fact.value}`).join(" · ")));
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
        }),
        option("Avisar quem entra", "Mostrar quem entrou na sua lobby, com jogo, bans e conta", joinAlert, () => {
          joinAlert = !joinAlert;
          savePrefs();
        }));
      box.append(foot);
    }
    const mates = teamBox();
    panelHost.shadowRoot.replaceChildren(el("style", "", PANEL_CSS), box, ...(mates ? [mates] : []));
  }

  // Queues every player of the analyzable rooms and repaints as they finish. The rooms can change meanwhile: the
  // next refresh only adds the new players, since finished and running ones are shared through the cache.
  // A player whose lookup failed is asked again once its error has expired (30 s), without waiting for the room
  // to change.
  function retryDue(lobbies) {
    const months = GC.monthKeys().join(",");
    return lobbies.some(lobby => lobby.players.some(player => {
      const id = player.id.toLowerCase();
      return known.get(id)?.error && !(cache.get(`${id}:${months}`)?.expires > Date.now());
    }));
  }
  function refresh(force = false) {
    const { rooms, lobbies, signature } = snapshot();
    watchTeam(rooms);
    // Unchanged rooms are analyzed again once the data is 10 minutes old; a hidden tab waits until it's shown.
    if (!force && signature === latestSignature && Date.now() - latestRun < RECENT_TTL && !retryDue(lobbies)) return;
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
  // Waits for the page to settle, but never over 1.2 s: with GC Booster on, the lobby page changes some ten times a
  // second (seen live), and waiting for quiet left full rooms without a verdict and joins unnoticed.
  let refreshAsked = 0;
  function scheduleRefresh() {
    const now = Date.now();
    refreshAsked ||= now;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { refreshAsked = 0; refresh(); }, Math.max(0, Math.min(400, refreshAsked + 1200 - now)));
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
      // known may be newer than the job's result (the Steam lookup finishes later).
      analyzePlayer(found.player, GC.monthKeys(), 4).then(data => drawTip(found.element, found.player,
        known.get(found.player.id.toLowerCase())?.stats ? known.get(found.player.id.toLowerCase()) : data));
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
    // The GC page changes all the time (timers, counters, animations). Changes made by the extension itself (strips,
    // K/D badges, panel, hover card, data-gc-* markers) are ignored; text-only changes only repaint; rooms are read
    // again only when nodes come or go, or a link/avatar changes.
    const ours = node => {
      const element = node?.nodeType === 1 ? node : node?.parentElement;
      return Boolean(element && (element === tipHost || element === panelHost || tipHost?.contains(element) || panelHost?.contains(element) ||
        element.closest?.("[data-gc-verdict],[data-gc-player-kd],[data-gc-prime],#gc-analyzer-style")));
    };
    // GC Booster takes its K/D badges out and puts them back all the time; they say nothing about the rooms.
    const boosterNode = node => node?.nodeType === 1 && /(?:^|\s)gc-kdr-(?:room-|team-)?badge(?:\s|$)/.test(node.getAttribute?.("class") || "");
    const ownNode = node => node?.nodeType === 1 && (node.matches?.("[data-gc-verdict],[data-gc-player-kd],[data-gc-prime],#gc-analyzer-style") || node === tipHost || node === panelHost);
    new MutationObserver(records => {
      let repaint = !records?.length;
      let rooms = repaint;
      for (const record of records || []) {
        if (ours(record.target)) continue;
        if (record.type === "attributes") {
          // A marker of ours that the GC wiped is put back by the repaint (which writes nothing when all is in place).
          repaint = true;
          if (record.attributeName === "href" || record.attributeName === "src") rooms = true;
        } else if (record.type === "childList") {
          const nodes = [...record.addedNodes, ...record.removedNodes];
          if (nodes.length && nodes.every(node => ownNode(node) || boosterNode(node))) continue;
          repaint = rooms = true;
        } else repaint = true;
        if (rooms) break;
      }
      if (repaint) scheduleDecorate();
      if (rooms) scheduleRefresh();
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    document.addEventListener?.("mouseover", onHover, true);
    document.addEventListener?.("mouseout", onLeave, true);
    document.addEventListener?.("focusin", onHover, true);
    document.addEventListener?.("focusout", onLeave, true);
    document.addEventListener?.("keydown", event => { if (event.key === "Escape") hideTip(); }, true);
    globalThis.addEventListener?.("scroll", hideTip, true);
    // Every minute: refresh (a no-op while the data is fresh), the panel's "há X min" and one step of learning.
    setInterval(() => { refresh(); renderPanel(); learn().catch(() => {}); }, 60_000);
    document.addEventListener?.("visibilitychange", () => { if (!document.hidden) refresh(); });
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== "local" || !changes.learnMatches) return;
      chanceModel = GC.chanceModel(changes.learnMatches.newValue);
      scheduleRepublish();
    });
    const stored = chrome.storage?.local?.get?.(["ownLobbyId", "ownLobbyPlayers", "onlyCompleteLobbies", "lobbyPanelOpen", "notifyGoodLobby", "notifyJoined", "learnMatches"]);
    if (stored?.then) stored.then(value => {
      chosenRoomId = value.ownLobbyId || null;
      onlyComplete = value.onlyCompleteLobbies === true;
      panelOpen = value.lobbyPanelOpen !== false;
      notifyGood = value.notifyGoodLobby === true;
      joinAlert = value.notifyJoined !== false;
      chanceModel = GC.chanceModel(value.learnMatches);
      detectedOwnId = null;
      manualPlayers = Array.isArray(value.ownLobbyPlayers) ? value.ownLobbyPlayers.filter(player =>
        typeof player?.id === "string" && /^[\w-]+$/.test(player.id)).slice(0, 10) : [];
    }).catch(() => {}).finally(() => { renderPanel(); refresh(); });
    else refresh();
  }
})();
