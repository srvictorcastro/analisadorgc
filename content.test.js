const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { GCAnalyzer } = require("./core.js");

test("match page does not start the lobby analyzer", () => {
  vm.runInNewContext(fs.readFileSync("content.js", "utf8"), {
    location: { pathname: "/match" }
  });
});

function setup(playerCount, auto = false, selfHref = null, prefs = {}, defer = false, page = {}) {
  let listener;
  let apiCalls = 0;
  const history = new Map();
  let csrepKey = null;
  let panel;
  let mutationCallback;
  const timers = [];
  let visiblePlayers = playerCount;
  let failures = 0;
  const players = Array.from({ length: Math.max(playerCount, 5) }, (_, i) => ({
    getAttribute(name) { return name === "href" ? `/jogador/${100 + i}` : name === "title" ? `Jogador ${i + 1}${page.hoverSuffix || ""}` : null; },
    textContent: "",
    closest() { return null; },
    querySelector(selector) {
      if (selector === "[data-gc-player-kd]") return this.children?.find(child => child.dataset?.gcPlayerKd != null) || null;
      return page.avatarNames && selector === "img[alt]" ? { getAttribute: () => `Jogador ${i + 1}` } : null;
    }
  }));
  if (page.newSlots) for (const slot of players) {
    const level = { insertAdjacentElement(position, element) { slot.children.splice(2, 0, element); } };
    slot.children = [{}, level, {}];
  }
  const title = { textContent: "Sala Alfa", insertAdjacentElement(position, element) { card.children.push(element); } };
  const newHeader = { insertAdjacentElement(position, element) { card.children.push(element); this.inserted = true; } };
  const card = {
    id: "roomCardWrapper-77", tagName: "DIV", className: "", dataset: {}, children: [], isConnected: true,
    style: { setProperty(name, value) { this[name] = value; }, removeProperty(name) { this[name] = ""; } },
    getBoundingClientRect() { return { width: 320, height: 140 }; },
    getAttribute() { return null; },
    contains() { return false; },
    querySelectorAll(selector) { return selector === "a[href]" ? [] : selector === "a.LobbyPlayerVertical[href]" ?
      page.newSlots ? players.slice(0, visiblePlayers) : [] : players.slice(0, visiblePlayers); },
    querySelector(selector) {
      if (selector === "[data-gc-verdict]") return this.children.find(child => "gcVerdict" in child.dataset) || null;
      if (selector === ".CardHeader" && page.newHeader) return newHeader;
      return selector.includes("LobbyRoom__title") ? title : null;
    },
    scrollIntoView() { this.scrolled = true; }
  };
  const document = {
    scripts: page.playerId ? [{ textContent: `var PLAYERID = ${page.playerId}, PLAYER_LANGUAGE = 'pt-br';` }] : [],
    querySelectorAll(selector) {
      if (selector.includes("roomCardWrapper")) return [card];
      if (selfHref && selector.startsWith("header a[href")) {
        return [{ getAttribute(name) { return name === "href" ? selfHref : null; }, textContent: "", closest() { return null; } }];
      }
      return [];
    },
    querySelector(selector) { return selector.startsWith("[data-gc-analyzer-key=") ? card : null; },
    getElementById() { return null; },
    createElement(tag) {
      return { tag, style: { setProperty() {} }, dataset: {}, remove() { card.children.splice(card.children.indexOf(this), 1); }, children: [], addEventListener() {}, setAttribute() {}, append(...items) { this.children.push(...items); },
        attachShadow() { this.shadowRoot = { replaceChildren(...items) { this.children = items; } }; return this.shadowRoot; } };
    },
    body: { append(element) { element.isConnected = true; panel = element; } }, documentElement: {}
  };
  const chrome = {
    runtime: {
      onMessage: { addListener(fn) { listener = fn; } },
      getManifest() { return { version: "0.4.0" }; },
      sendMessage(message, callback) {
        if (message.type === "LOBBIES_UPDATED") { callback?.(); return; }
        if (message.type === "GC_HEALTH") { callback({ apiStatus: 200 }); return; }
        if (message.type === "STEAM_HEALTH") { callback({ steamKeyConfigured: true, steamApiStatus: 200 }); return; }
        if (message.type === "STEAM_CHECK") { callback({ hours: 1500, ageDays: 800, hoursOk: true, ageOk: true }); return; }
        if (message.type === "CSWATCH_CHECK") { callback({ v: 2, score: 96, risk: "low", flagged: false, parts: { account_legitimacy: 85 }, factors: [] }); return; }
        if (message.type === "LEETIFY_CHECK") { callback({ v: 1, missing: true }); return; }
        if (message.type === "CSREP_CHECK") { callback(csrepKey ? { trust: 87, vacBan: false, gameBan: false, faceitBan: false } : { unavailable: true, reason: "Chave API CSRep não configurada" }); return; }
        if (message.type === "HISTORY_GET") { callback({ player: history.get(message.playerId.toLowerCase()) || null }); return; }
        if (message.type === "HISTORY_SAVE") { history.set(message.player.id.toLowerCase(), message.player); callback({ saved: true }); return; }
        assert.equal(message.type, "GC_FETCH");
        if (failures > 0) { failures--; callback({ error: "A GC limitou as consultas (429).", retryIn: 1000 }); return; }
        apiCalls++;
        if (defer) {
          const reply = callback;
          callback = value => setImmediate(() => reply(value));
        }
        if (message.path.startsWith("/player/")) {
          callback({ body: 'CS GCID: 100; steamId64: "76561197960287930"' });
          return;
        }
        if (message.path.startsWith("/api/box/init/")) {
          callback({ body: {
            playerInfo: { id: "100", nick: "x", level: 17, rating: 2512 },
            lastMatches: [{ id: 1, map: "de_nuke", ratingDiff: 12 }, { id: 3, map: "de_mirage", ratingDiff: -17 }],
            stat: [{ stat: "KDR", value: "0.75" }, { stat: "ADR", value: "71.90" }, { stat: "KAST%", value: "59%" }]
          } });
          return;
        }
        if (message.path.startsWith("/api/player-card/")) { callback({ body: { verified: true, isPrime: false, level: 17 } }); return; }
        if (message.path.endsWith("/maps")) {
          callback({ body: [
            ...Array(6).fill({ map: "de_mirage", win: true }), { map: "de_mirage", win: false },
            ...Array(2).fill({ map: "de_nuke", win: true }), ...Array(4).fill({ map: "de_nuke", win: false }), { map: "de_anubis", win: true }
          ] });
          return;
        }
        callback({ body: {
          matches: { wins: 0, loss: 2 },
          stat: [{ stat: "Matou", value: String(page.kills ?? 1) }, { stat: "Morreu", value: String(page.deaths ?? 4) }]
        } });
      }
    },
    storage: { local: { async get() { return { csrepApiKey: csrepKey, ...prefs }; }, async set() {} } }
  };
  const context = {
    GCAnalyzer, chrome, document, location: { href: "https://gamersclub.com.br/lobby", origin: "https://gamersclub.com.br", hostname: "gamersclub.com.br", pathname: "/lobby" },
    URL, setTimeout(fn) { timers.push(fn); }, setInterval() {}, clearTimeout() {},
    getComputedStyle: () => ({ display: "block", overflow: "visible" }),
    fetch: async () => ({ status: 200, url: "https://gamersclub.com.br/lobby" })
  };
  if (auto) context.MutationObserver = class { constructor(fn) { mutationCallback = fn; } observe() {} };
  vm.runInNewContext(fs.readFileSync("content.js", "utf8"), context);
  function send(message) {
    return new Promise(resolve => listener(message, {}, resolve));
  }
  return { send, card, newHeader, players, history, getApiCalls: () => apiCalls, getPanel: () => panel,
    setCsrepKey(key) { csrepKey = key; },
    setPlayerCount(count) { visiblePlayers = count; mutationCallback?.(); },
    failNext(count) { failures = count; },
    flushTimers() { while (timers.length) timers.shift()(); } };
}

test("finds a modern GC room card and recommends it by name", async () => {
  const app = setup(5);
  const discovery = await app.send({ type: "DISCOVER" });
  assert.equal(discovery.lobbies.length, 1);
  assert.equal(discovery.lobbies[0].title, "Sala Alfa");
  assert.equal(discovery.lobbies[0].players.length, 5);
  const result = await app.send({ type: "ANALYZE", lobbies: discovery.lobbies });
  assert.equal(result.lobbies[0].status, "recommended");
  assert.equal(app.getApiCalls(), 30);
  const sample = result.lobbies[0].players[0];
  assert.equal(sample.lastMatch.kd, 0.75);
  assert.equal(sample.lastMatch.adr, 71.9);
  assert.equal(sample.lastMatch.kast, 59);
  assert.equal(sample.rating, 2512);
  assert.equal(sample.form.length, 2);
  assert.equal(sample.lastMatch.map, "Mirage");
  assert.equal(sample.lastMatch.won, false);
  assert.equal(sample.maps.best.map, "Mirage");
  assert.equal(sample.maps.worst.map, "Nuke");
  assert.equal(sample.card.verified, true);
  assert.equal(sample.card.prime, false);
  assert.equal(sample.monthStats.matches, 2);
  await app.send({ type: "ANALYZE", lobbies: discovery.lobbies });
  assert.equal(app.getApiCalls(), 30);
  app.setCsrepKey("configured");
  const enriched = await app.send({ type: "ANALYZE", lobbies: discovery.lobbies, force: true });
  assert.equal(app.getApiCalls(), 30);
  assert.equal(enriched.lobbies[0].players[0].rep.trust, 87);
  const focus = await app.send({ type: "FOCUS_LOBBY", key: discovery.lobbies[0].key });
  assert.equal(focus.found, true);
  assert.equal(app.card.scrolled, true);
});

test("new GC lobby page identifies the account from PLAYERID and keeps nicknames clean", async () => {
  const app = setup(5, false, null, {}, false, { playerId: 100, hoverSuffix: " | Verificado\n Premium", avatarNames: true });
  const discovery = await app.send({ type: "DISCOVER" });
  assert.equal(discovery.lobbies.length, 1);
  assert.equal(discovery.lobbies[0].mine, true);
  assert.equal(discovery.lobbies[0].players[0].name, "Jogador 1");
});

test("analysis sits below the new GC card header", async () => {
  const app = setup(5, true, "/jogador/999", {}, false, { newHeader: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.newHeader.inserted, true);
  assert.ok(app.card.children.some(child => "gcVerdict" in child.dataset));
});

test("each new GC player card shows the two-month K/D below its level", async () => {
  const app = setup(5, true, "/jogador/999", {}, false, { newSlots: true });
  const badge = slot => slot.children.find(child => child.dataset?.gcPlayerKd != null);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(app.players.every(slot => badge(slot)), JSON.stringify(app.players.map(slot => slot.children.length)));
  for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
  app.flushTimers();
  assert.ok(app.players.every(slot => badge(slot)?.shadowRoot.children[1].children[1].textContent === "0.25"));
  assert.ok(app.players.every(slot => slot.children.filter(child => child.dataset?.gcPlayerKd != null).length === 1));
});

test("higher player K/D is larger and turns red", async () => {
  const app = setup(5, true, "/jogador/999", {}, false, { newSlots: true, kills: 6, deaths: 4 });
  for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
  app.flushTimers();
  const badge = app.players[0].children.find(child => child.dataset?.gcPlayerKd != null);
  assert.equal(badge.shadowRoot.children[1].children[1].textContent, "1.50");
  assert.match(badge.shadowRoot.children[0].textContent, /hsl\(0 92% 68%\)/);
  assert.match(badge.shadowRoot.children[0].textContent, /800 12px/);
});

test("room strip identifies each player's skill score and reads calibration sample size", async () => {
  const app = setup(5, true, "/jogador/999", { verdictResults: [
    { won: true, chance: 65, modelVersion: 3, x: { level: 0, strength: 0, kd: 0 } }, { won: false, chance: 55, modelVersion: 3, x: { level: 0, strength: 0, kd: 0 } }, { won: true, chance: null }
  ] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await app.send({ type: "GET_LATEST" })).data.chanceSamples, 2);
  const host = app.card.children.find(child => "gcVerdict" in child.dataset);
  assert.ok(host);
  const skillRow = host.shadowRoot.children[2];
  assert.equal(skillRow.className, "skills");
  assert.equal(skillRow.children[0].textContent, "Nível de jogo por jogador");
  assert.equal(skillRow.children[1].children.length, 5);
  assert.ok(skillRow.children[1].children.every((player, index) =>
    player.title.startsWith(`Jogador ${index + 1}: `) && player.children[1].textContent === `Jogador ${index + 1}`));
});

test("a saved player shows at once and a closed month is not fetched again", async () => {
  const app = setup(5);
  const discovery = await app.send({ type: "DISCOVER" });
  await app.send({ type: "ANALYZE", lobbies: discovery.lobbies });
  assert.equal(app.getApiCalls(), 30);
  for (const saved of app.history.values()) {
    assert.equal(saved.prevMonth.key, GCAnalyzer.monthKeys()[0]);
    // Fetched after the month closed; the snapshot itself is older than 10 minutes.
    saved.prevMonth.at = Date.now() + 2 * 86_400_000;
    saved.lastMatchCheckedAt = 0;
  }
  const result = await app.send({ type: "ANALYZE", lobbies: discovery.lobbies, force: true });
  // Only the current month and the Rating box, per player: no profile page, no previous month, no card or maps.
  assert.equal(app.getApiCalls(), 40);
  assert.equal(result.lobbies[0].players[0].stats.matches, 4);
  assert.ok(result.lobbies[0].players[0].lastMatchCheckedAt > 0);
});

test("players show up as they finish instead of after the whole page", async () => {
  const app = setup(10, true, null, {}, true);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  let first = null;
  for (let i = 0; i < 40 && !first; i++) {
    await tick();
    app.flushTimers();
    const data = (await app.send({ type: "GET_LATEST" })).data;
    if (data?.lobbies[0]?.players.some(player => player.stats)) first = data;
  }
  assert.ok(first, "some players were published");
  assert.equal(first.loading, true);
  assert.equal(first.progress.total, 10);
  assert.ok(first.progress.completed > 0 && first.progress.completed < 10);
  assert.match(JSON.parse(app.card.children.find(child => "gcVerdict" in child.dataset).dataset.gcVerdict).label, /^Analisando \d+\/10$/);
  for (let i = 0; i < 40; i++) await tick();
  const done = (await app.send({ type: "GET_LATEST" })).data;
  assert.equal(done.loading, false);
  assert.equal(done.progress.completed, 10);
  assert.ok(done.updatedAt > 0);
});

test("a GC pause (429) is waited out and the request asked again, so the player still gets data", async () => {
  const app = setup(5);
  const discovery = await app.send({ type: "DISCOVER" });
  app.failNext(3);
  const pending = app.send({ type: "ANALYZE", lobbies: discovery.lobbies });
  let result = null;
  pending.then(value => { result = value; });
  for (let i = 0; i < 50 && !result; i++) {
    await new Promise(resolve => setImmediate(resolve));
    app.flushTimers();
  }
  assert.ok(result, "analysis finished");
  assert.ok(result.lobbies[0].players.every(player => player.stats && !player.error));
  assert.equal(app.getApiCalls(), 30);
});

test("outside a room, the user found by the header avatar is the reference for the rooms", async () => {
  const app = setup(5, true, "/jogador/999");
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  const data = (await app.send({ type: "GET_LATEST" })).data;
  assert.equal(data.ownRoomId, "self");
  assert.equal(data.own.title, "Você (sem lobby)");
  assert.equal(data.own.players[0].name, "Você");
  assert.equal(data.lobbies.length, 1);
  assert.notEqual(GCAnalyzer.lobbyVerdict(data.lobbies[0], data.own).label, "Sem sua lobby");
});

test("does not query API for a room with fewer than five players", async () => {
  const app = setup(4);
  const discovery = await app.send({ type: "DISCOVER" });
  const result = await app.send({ type: "ANALYZE", lobbies: discovery.lobbies });
  assert.equal(result.lobbies[0].status, "unknown");
  assert.equal(app.getApiCalls(), 0);
});

test("automatic updates show only full rooms and remove them when a player leaves", async () => {
  const app = setup(4, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await app.send({ type: "GET_LATEST" })).data.lobbies.length, 0);
  app.setPlayerCount(5);
  app.flushTimers();
  await new Promise(resolve => setImmediate(resolve));
  const full = (await app.send({ type: "GET_LATEST" })).data;
  assert.equal(full.lobbies.length, 1);
  assert.equal(full.lobbies[0].status, "unknown");
  await app.send({ type: "SET_OWN_LOBBY", roomId: full.lobbies[0].roomId });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await app.send({ type: "GET_LATEST" })).data.own?.title, "Sala Alfa");
  app.setPlayerCount(4);
  app.flushTimers();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await app.send({ type: "GET_LATEST" })).data.lobbies.length, 0);
});

test("the user's own room is listed and analyzed before it is full", async () => {
  const app = setup(2, true, "/jogador/101");
  await new Promise(resolve => setImmediate(resolve));
  const data = (await app.send({ type: "GET_LATEST" })).data;
  assert.equal(JSON.stringify(data.rooms.map(room => [room.title, room.mine])), JSON.stringify([["Sala Alfa", true]]));
  assert.equal(data.own?.title, "Sala Alfa");
  assert.equal(data.own.players.length, 2);
  assert.ok(data.own.players.every(player => player.stats));
  assert.equal(data.lobbies.length, 0);
  assert.equal(app.card.children.length, 0, "the user's own room is not marked");
});

test("an incomplete room can be chosen manually as the user's room", async () => {
  const app = setup(3, true);
  await new Promise(resolve => setImmediate(resolve));
  const before = (await app.send({ type: "GET_LATEST" })).data;
  assert.equal(before.own, null);
  assert.equal(before.rooms.length, 1);
  assert.equal((await app.send({ type: "SET_OWN_LOBBY", roomId: before.rooms[0].roomId })).selected, true);
  await new Promise(resolve => setImmediate(resolve));
  const after = (await app.send({ type: "GET_LATEST" })).data;
  assert.equal(after.own?.players.length, 3);
  assert.ok(after.own.players.every(player => player.stats));
});

test("a manually supplied team can be used when the user's room is not listed", async () => {
  const app = setup(5, true, null, { verdictResults: [{ won: true, chance: 65, modelVersion: 3, x: { level: 0, strength: 0, kd: 0 } }, { won: false, chance: 55, modelVersion: 3, x: { level: 0, strength: 0, kd: 0 } }] });
  await new Promise(resolve => setImmediate(resolve));
  await app.send({ type: "SET_OWN_PLAYERS", players: "200\n201\n202\n203\n204" });
  await new Promise(resolve => setImmediate(resolve));
  const data = (await app.send({ type: "GET_LATEST" })).data;
  assert.equal(data.ownRoomId, "manual:mine");
  assert.equal(data.own.players.length, 5);
  assert.equal(data.lobbies.length, 1);
  assert.equal(data.lobbies[0].title, "Sala Alfa");
  const strips = app.card.children.filter(child => "gcVerdict" in child.dataset);
  assert.equal(strips.length, 1);
  assert.equal(JSON.parse(strips[0].dataset.gcVerdict).tone, app.card.dataset.gcTone);
  assert.ok(app.card.dataset.gcTone);
  const [, box] = app.getPanel().shadowRoot.children;
  const list = box.children.find(child => child.className === "list");
  assert.match(list.children[0].title, /^Sala Alfa · /);
  assert.match(list.children[0].children.find(child => child.className === "map").textContent,
    /^Jogar \(melhor → pior\): 1\. Mirage ±0, 2\. Anubis ±0, 3\. Nuke ±0 · Melhor deles: Mirage 86% \(35 registros\)/);
  assert.equal(box.children.find(child => child.className === "ours").children[1].textContent, "Mirage 86% · Anubis 100% · Nuke 33%");
  const strip = strips[0].shadowRoot.children[1];
  // The full map detail stays in the panel; this matchup has no favourable map for the compact card.
  assert.equal(strip.children.find(child => child.className === "compact-map").children[0].textContent, "Mais equilibrado: Mirage ±0");
  // The level comes from the player-card API (no profile page needed), so the chance and Nv show up.
  const chance = strip.children.find(child => child.className === "chance-block");
  assert.ok(chance);
  assert.match(chance.children[1].textContent, /Estimativa experimental · 2 partidas neste modelo/);
  assert.deepEqual(strip.children.find(child => child.className === "f").children.map(child => child.children[0].textContent), ["Nv"]);
});

test("a new player's GC stats show before the profile page; the Steam checks fill in after it", async () => {
  const app = setup(5, true, null, {}, true);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  let early = null;
  for (let i = 0; i < 60 && !early; i++) {
    await tick();
    app.flushTimers();
    const data = (await app.send({ type: "GET_LATEST" })).data;
    const players = data?.lobbies[0]?.players || [];
    if (players.length && players.every(player => player.stats) && players.some(player => player.steam?.pending)) early = data;
  }
  assert.ok(early, "stats were published while Steam was still pending");
  assert.equal(early.lobbies[0].players.find(player => player.steam?.pending).level, 17);
  for (let i = 0; i < 80; i++) { await tick(); app.flushTimers(); }
  const done = (await app.send({ type: "GET_LATEST" })).data;
  assert.ok(done.lobbies[0].players.every(player => player.steam?.hoursOk === true && player.steamId === "76561197960287930"));
  assert.ok([...app.history.values()].every(player => player.steamLookedAt > 0));
});

test("the floating switch hides incomplete opponent rooms and shows them again when they fill up", async () => {
  const app = setup(3, true, null, { onlyCompleteLobbies: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.card.dataset.gcHidden, "");
  const [, box] = app.getPanel().shadowRoot.children;
  const foot = box.children.find(child => child.className === "foot");
  assert.equal(foot.children[0].className, "opt");
  assert.equal(foot.children[0].children[1].textContent, "Só completas (1 oculta)");
  // The GC re-renders the card and drops the marker: the next pass hides it again.
  delete app.card.dataset.gcHidden;
  app.setPlayerCount(3);
  assert.equal(app.card.dataset.gcHidden, "");
  app.setPlayerCount(5);
  assert.equal(app.card.dataset.gcHidden, undefined);
});

test("diagnostic report omits player identities and credentials", async () => {
  const app = setup(5);
  const report = await app.send({ type: "DIAGNOSE" });
  assert.equal(report.lobbyPageStatus, 200);
  assert.equal(report.apiStatus, 200);
  assert.equal(report.steamApiStatus, 200);
  assert.equal(report.sampleProfileSteamLinked, true);
  assert.equal(report.playersFound, 5);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /Sala Alfa|Jogador 1|100|101|cookie|token|authorization/i);
});
