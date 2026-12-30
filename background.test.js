const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function setup(key, games, days = 400, csrepKey = null, csrepResult = { trust_rating: 87, bans: { vac: false, game: false, faceit: false } }, visibility = 3, initial = {}) {
  let listener;
  const requests = [];
  const state = { steamApiKey: key, csrepApiKey: csrepKey, ...initial };
  const chrome = {
    runtime: { onMessage: { addListener(fn) { listener = fn; } } },
    storage: { local: { async get() { return state; }, async set(value) { Object.assign(state, value); },
      async remove(keys) { for (const key of [].concat(keys)) delete state[key]; } } }
  };
  const fetch = async (url, options = {}) => {
    requests.push(String(url));
    if (String(url).includes("gamersclub") && state.gcHold) {
      state.inFlight = (state.inFlight || 0) + 1;
      state.maxInFlight = Math.max(state.maxInFlight || 0, state.inFlight);
      await state.gcHold;
      state.inFlight--;
    }
    if (String(url).includes("gamersclub")) {
      return state.gcStatus === 429 ? { ok: false, status: 429, headers: { get: () => "30" } } : { ok: true, status: 200, json: async () => state.gcBody || {}, text: async () => "" };
    }
    if (String(url).includes("csrep.gg")) {
      assert.equal(options.headers["X-API-Key"], csrepKey);
      return { ok: true, status: 200, json: async () => ({ status: "OK", result: csrepResult }) };
    }
    // Shapes copied from the live public APIs (values made up).
    if (String(url).includes("cswatch.gg")) return { ok: true, status: 200, json: async () => ({ reputationScore: 82, riskLevel: "medium", isCheater: false, convictionCount: 0,
      bans: { vac: true, gameBans: 0, lastBanDays: 900 }, factors: ["Few games owned (9)", "No real name set"], personaName: "nick",
      breakdown: [{ key: "ban_record", label: "Ban Record", weight: 0.28, score: 40 }, { key: "account_legitimacy", label: "Account Legitimacy", weight: 0.17, score: 45 }] }) };
    if (String(url).includes("leetify.com")) {
      if (String(url).endsWith("76561197960287931")) return { ok: false, status: 404 };
      return { ok: true, status: 200, json: async () => ({ privacy_mode: "public", winrate: 0.6, total_matches: 776, name: "nick", ranks: { leetify: 2.53, faceit: 9, faceit_elo: 2100 },
        rating: { aim: 70.88, positioning: 71.9, utility: 74.69, clutch: 0.15 }, recent_matches: [{ data_source: "gamers_club" }, { data_source: "matchmaking" }],
        recent_teammates: [{ steam64_id: "76561198000000001", recent_matches_count: 11 }, { steam64_id: "76561198000000002", recent_matches_count: 2 }] }) };
    }
    return { ok: true, status: 200, json: async () => String(url).includes("GetPlayerSummaries")
      ? { response: { players: [visibility === 3 ? { communityvisibilitystate: 3, timecreated: Math.floor(Date.now() / 1000) - days * 86400 } : { communityvisibilitystate: visibility }] } }
      : String(url).includes("GetPlayerBans")
        ? { players: [{ VACBanned: false, NumberOfGameBans: 0 }] }
        : { response: { games } } };
  };
  vm.runInNewContext(fs.readFileSync("background.js", "utf8"), { chrome, fetch, URL, AbortController, Date, setTimeout, clearTimeout });
  const send = message => new Promise(resolve => listener(message, { tab: { url: "https://gamersclub.com.br/lobby" } }, resolve));
  return { send, requests, state };
}

test("history saves a player and retrieves the snapshot without another GC request", async () => {
  const app = setup(null, []);
  const player = { id: "123456", name: "Jogador", level: 17, stats: { kd: 0.9, matches: 12 } };
  assert.equal((await app.send({ type: "HISTORY_GET", playerId: player.id })).player, null);
  assert.equal((await app.send({ type: "HISTORY_SAVE", player })).saved, true);
  assert.equal((await app.send({ type: "HISTORY_GET", playerId: player.id })).player.level, 17);
  assert.equal(app.requests.length, 0);
});

test("Steam check requires over 1000 CS2 hours and an account at least a year old", async () => {
  const app = setup("a".repeat(32), [{ appid: 730, playtime_forever: 60060 }]);
  const result = await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" });
  assert.equal(result.hours, 1001);
  assert.equal(result.hoursOk, true);
  assert.equal(result.ageOk, true);
  assert.equal(result.vacBanned, false);
  assert.equal(result.gameBans, 0);
  assert.equal(app.requests.length, 3);
});

test("1000 hours and a 364-day account do not pass", async () => {
  const app = setup("a".repeat(32), [{ appid: 730, playtime_forever: 60000 }], 364);
  const result = await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" });
  assert.equal(result.hoursOk, false);
  assert.equal(result.ageOk, false);
});

test("private game hours remain unknown instead of counting as zero", async () => {
  const app = setup("a".repeat(32), undefined);
  const result = await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" });
  assert.equal(result.hours, null);
  assert.equal(result.hoursOk, null);
  assert.equal(result.hoursHidden, true);
});

test("restricted playtime (CS2 listed with 0 minutes) is hidden, not zero hours", async () => {
  const app = setup("a".repeat(32), [{ appid: 730, playtime_forever: 0 }]);
  const result = await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" });
  assert.equal(result.hours, null);
  assert.equal(result.hoursOk, null);
  assert.equal(result.hoursHidden, true);
  assert.equal(result.ageOk, true);
  assert.match(result.reason, /Horas de CS2 privadas/);
});

test("a private Steam profile hides hours and age but still reports bans", async () => {
  const app = setup("a".repeat(32), undefined, 400, null, undefined, 1);
  const result = await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" });
  assert.equal(result.privateProfile, true);
  assert.equal(result.hoursHidden, true);
  assert.equal(result.ageOk, null);
  assert.equal(result.vacBanned, false);
  assert.equal(result.v, 2);
});

test("Steam API key is required and is never returned in result", async () => {
  const app = setup(null, []);
  const result = await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" });
  assert.equal(result.hoursOk, null);
  assert.equal(app.requests.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /a{32}/);
});

test("Steam health reports HTTP status without returning the key", async () => {
  const app = setup("a".repeat(32), []);
  const result = await app.send({ type: "STEAM_HEALTH" });
  assert.equal(result.steamKeyConfigured, true);
  assert.equal(result.steamApiStatus, 200);
  assert.doesNotMatch(JSON.stringify(result), /a{32}/);
});

test("CSWatch returns only public reputation fields and caches the result", async () => {
  const app = setup(null, []);
  const first = await app.send({ type: "CSWATCH_CHECK", steamId: "76561197960287930" });
  const second = await app.send({ type: "CSWATCH_CHECK", steamId: "76561197960287930" });
  assert.equal(first.score, 82);
  assert.equal(first.risk, "medium");
  assert.equal(second.score, 82);
  assert.equal(app.requests.length, 1);
  assert.deepEqual({ ...first.parts }, { ban_record: 40, account_legitimacy: 45 });
  assert.equal(first.lastBanDays, 900);
  assert.deepEqual([...first.factors], ["Few games owned (9)", "No real name set"]);
  assert.equal(first.personaName, undefined);
  // When it was read, so the content script knows when to ask again; a fresh snapshot is not stale.
  assert.equal(first.stale, false);
  assert.ok(Number.isFinite(first.checkedAt));
});

test("Leetify: rating, sub-ratings, FACEIT and frequent teammates; no account is remembered as missing", async () => {
  const app = setup(null, []);
  const found = await app.send({ type: "LEETIFY_CHECK", steamId: "76561197960287930" });
  assert.deepEqual([found.rating, found.aim, found.faceit, found.faceitElo, found.winrate, found.matches, found.gcShare],
    [2.53, 70.88, 9, 2100, 60, 776, 50]);
  // Only teammates with 5+ recent matches together.
  assert.deepEqual([...found.mates], ["76561198000000001"]);
  assert.equal(found.name, undefined);
  assert.deepEqual({ ...await app.send({ type: "LEETIFY_CHECK", steamId: "76561197960287931" }) }, { v: 1, missing: true });
  await app.send({ type: "LEETIFY_CHECK", steamId: "76561197960287931" });
  assert.equal(app.requests.filter(url => url.includes("leetify")).length, 2, "cached");
});

test("CSRep uses its own API key and returns trust separately from skill", async () => {
  const app = setup(null, [], 400, "csrep-test-key");
  const result = await app.send({ type: "CSREP_CHECK", steamId: "76561197960287930" });
  assert.equal(result.trust, 87);
  assert.equal(result.vacBan, false);
  assert.doesNotMatch(JSON.stringify(result), /csrep-test-key/);
});

test("CSRep gameplay stats are read by field name and the diagnostic gets field names only", async () => {
  const app = setup(null, [], 400, "csrep-test-key", {
    trust_rating: 100, bans: { vac: false },
    stats: { time_to_damage: 480, reactionTime: "335", crosshair_placement: 6, preaim: { value: 9.9 }, kd_ratio: 1.07, adr: 82.4,
      aim_accuracy: 0.185, head_accuracy: 18.3, hltv_rating: 1.18, kast: "75,4%", matches: 90 },
    performance: { winrate: 52, opening_success: 0.55, clutch_success: 17, trade_kills: 18, survival_rate: 30 }
  });
  const result = await app.send({ type: "CSREP_CHECK", steamId: "76561197960287930", diagnose: true });
  assert.deepEqual(JSON.parse(JSON.stringify(result.stats)), { timeToDamage: 480, reactionTime: 335, crosshair: 6, preaim: 9.9, hltv: 1.18, kd: 1.07, adr: 82.4,
    kast: 75.4, aimAccuracy: 18.5, headAccuracy: 18.3, winrate: 52, opening: 55, clutch: 17, trade: 18, survival: 30, matches: 90 });
  assert.ok(result.fields.includes("stats.time_to_damage"));
  assert.doesNotMatch(JSON.stringify(result.fields), /480|335/);
  const plain = await app.send({ type: "CSREP_CHECK", steamId: "76561197960287930" });
  assert.equal(plain.fields, undefined);
});

test("history keeps one key per player, migrates the old single object and drops players unseen for 30 days", async () => {
  const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
  const app = setup(null, [], 400, null, undefined, 3, {
    playerHistory: { "77": { player: { id: "77", level: 9, stats: { kd: 1 } }, analyzedAt: new Date().toISOString() } },
    "player:old": { player: { id: "old" }, analyzedAt: old }, "match:1": { teams: [["1"], ["2"]], at: Date.parse(old) }
  });
  assert.equal((await app.send({ type: "HISTORY_GET", playerId: "77" })).player.level, 9);
  assert.equal(app.state.playerHistory, undefined);
  assert.equal((await app.send({ type: "HISTORY_SAVE", player: { id: "123456", name: "Jogador", stats: { kd: 0.9 } } })).saved, true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(app.state["player:123456"].player.name, "Jogador");
  assert.equal(app.state["player:old"], undefined);
  assert.equal(app.state["match:1"], undefined);
  assert.ok(app.state["player:77"]);
});

test("a 429 from the GC pauses every GC request and tells the page when to ask again", async () => {
  const app = setup(null, [], 400, null, undefined, 3, { gcStatus: 429 });
  const first = await app.send({ type: "GC_FETCH", path: "/api/player-card/1", format: "json" });
  assert.match(first.error, /429/);
  assert.ok(first.retryIn > 25_000 && first.retryIn <= 30_000, "Retry-After: 30");
  app.state.gcStatus = 200;
  const second = await app.send({ type: "GC_FETCH", path: "/api/player-card/1", format: "json" });
  assert.match(second.error, /Nova tentativa em \d+ s/);
  assert.ok(second.retryIn > 0);
  assert.equal(app.requests.filter(url => url.includes("gamersclub")).length, 1);
  // The pause is the API lane's: profile pages still go out.
  assert.ok((await app.send({ type: "GC_FETCH", path: "/player/1", format: "text" })).body !== undefined);
  assert.equal(app.requests.filter(url => url.includes("gamersclub")).length, 2);
});

test("profile pages go two at a time, while the API takes eight", async () => {
  let release;
  const app = setup(null, [], 400, null, undefined, 3, { gcHold: new Promise(resolve => { release = resolve; }) });
  const pending = [...Array.from({ length: 4 }, (_, i) => app.send({ type: "GC_FETCH", path: `/player/${i}`, format: "text" })),
    ...Array.from({ length: 10 }, (_, i) => app.send({ type: "GC_FETCH", path: `/api/player-card/${i}`, format: "json" }))];
  await new Promise(resolve => setTimeout(resolve, 0));
  // Eight API calls and one page; the second page waits its 200 ms.
  assert.equal(app.state.inFlight, 9);
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(app.state.inFlight, 10);
  release();
  await Promise.all(pending);
  assert.equal(app.requests.length, 14);
});

test("Steam check without a key says so", async () => {
  const app = setup(null, []);
  assert.equal((await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" })).noKey, true);
});

test("no more than eight GC API requests run at once; the rest wait their turn", async () => {
  let release;
  const app = setup(null, [], 400, null, undefined, 3, { gcHold: new Promise(resolve => { release = resolve; }) });
  const pending = Array.from({ length: 10 }, (_, i) => app.send({ type: "GC_FETCH", path: `/api/player-card/${i}`, format: "json" }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(app.state.inFlight, 8);
  release();
  const results = await Promise.all(pending);
  assert.ok(results.every(result => result.body));
  assert.equal(app.state.maxInFlight, 8);
  assert.equal(app.requests.length, 10);
});

// DM servers: WarmupServer card API and GC /api/servers (shapes copied from the live responses).
function dmSetup(warmup, gc) {
  let listener;
  const requests = [];
  const chrome = { runtime: { onMessage: { addListener(fn) { listener = fn; } } },
    storage: { local: { async get() { return {}; }, async set() {}, async remove() {} } } };
  const fetch = async (url, options = {}) => {
    requests.push(String(url));
    if (String(url).includes("warmupserver")) return { ok: true, status: 200, json: async () => warmup };
    assert.equal(options.method, "POST");
    assert.equal(options.body, "[]");
    return gc == null ? { ok: false, status: 403 } : { ok: true, status: 200, json: async () => gc };
  };
  vm.runInNewContext(fs.readFileSync("background.js", "utf8"), { chrome, fetch, URL, AbortController, Date, setTimeout, clearTimeout });
  const send = message => new Promise(resolve => listener(message, {}, value => resolve(JSON.parse(JSON.stringify(value)))));
  return { send, requests };
}
const card = (ip, name, users, bots, slots, code = "BR", freshness = "fresh") => ({ ip, code, region: code === "BR" ? "South America" : "North America", map: "de_mirage",
  lines: ["Sao Paulo", name], slots_configured: slots, live: { server_current_users: users, server_current_bots: bots,
    server_total_shown_slots: slots, freshness } });

test("DM servers: only São Paulo servers with a human slot free, fullest first; bots don't take a slot", async () => {
  const app = dmSetup({ cards: [
    card("108.165.179.206:21337", "Mirage 21 Rifles", 0, 4, 22),
    card("108.165.179.206:27000", "Mirage 23 Rifles (+AWP)", 15, 2, 24),
    card("108.165.179.206:21212", "Dust2 21 MultiCFG", 24, 0, 24),
    card("108.165.179.206:29000", "AIM-DM 15", 3, 8, 14, "BR", "stale"),
    card("23.156.136.146:26640", "Dust2 23 MultiCFG", 2, 0, 24, "US")
  ] }, null);
  const data = await app.send({ type: "DM_SERVERS" });
  assert.deepEqual(data.servers.map(server => [server.address, server.humans, server.slots]),
    [["108.165.179.206:27000", 15, 24], ["108.165.179.206:21337", 0, 22]]);
  assert.equal(data.servers[0].name, "Mirage 23 Rifles (+AWP)");
  assert.equal(data.servers[0].bots, 2);
  assert.deepEqual(data.sources.warmup, { total: 4, open: 2, error: null });
  assert.equal(data.sources.gc.error, "HTTP 403");
  await app.send({ type: "DM_SERVERS" });
  assert.equal(app.requests.length, 2, "cached for 20 s");
});

const gcServer = (id, name, mode, port, used, slots, map = "de_mirage", mask = "155.2.189.30") => ({ filter_id: "6", server_id: id, id,
  mask, port: String(port), slots: String(slots), slots_used: String(used), ip: mask, name, has_reserved_slots: true, type_name: "CS2",
  mode_name: mode, map_name: map, map_image: "images/sv_maps/4", is_elite: false, ac: true });

test("DM servers: GC deathmatch servers from /api/servers, connecting to mask:port; 80 %+ full flagged for subscribers", async () => {
  const app = dmSetup({ cards: [] }, { servers: [
    gcServer("259", "Arena 1v1", "Arena", 10007, 3, 16, "aim_multigame"),
    gcServer("224", "DM Rifle [DUST2]", "Deathmatch", 10001, 13, 16, "de_dust2"),
    gcServer("229", "DM Rifle [MIRAGE]", "Deathmatch", 10012, 6, 16),
    gcServer("230", "DM Pistol HS [MIRAGE]", "Deathmatch", 10014, 16, 16),
    { ...gcServer("231", "DM Multimod [MIRAGE]", "Deathmatch", 10011, 0, 16, "de_mirage", "gc-dm.example"), ip: "155.2.189.31" }
  ], ac: false, pagination: { current: 1, perPage: 90, total: 5 } });
  const data = await app.send({ type: "DM_SERVERS" });
  assert.deepEqual(data.servers.map(server => [server.source, server.address, server.humans, server.slots, server.map, server.reserved]),
    [["GC", "155.2.189.30:10001", 13, 16, "de_dust2", true], ["GC", "155.2.189.30:10012", 6, 16, "de_mirage", false]]);
  assert.equal(data.servers[0].name, "DM Rifle [DUST2]");
  assert.equal(data.servers[0].ac, true);
  assert.deepEqual(data.sources.gc, { total: 3, open: 2, error: null });
  assert.match(app.requests[1], /\/api\/servers\?server-type=CS2/);
});
test("the current match is passed on without the server address, password or token", async () => {
  const app = setup(null, null);
  app.state.gcBody = { data: { playerId: 7, ip: "1.2.3.4:27015", password: "segredo", token: "abc",
    teamA: { players: [{ id: 7, nick: " Ana ", level: 13, steam64: "76561190000000000" }] }, teamB: { players: [{ id: 8, nick: "Caio", level: 17 }, { nick: "sem id" }] } } };
  const answer = await app.send({ type: "GC_MATCH" });
  assert.deepEqual(JSON.parse(JSON.stringify(answer)), { playerId: "7", teams: [[{ id: "7", name: "Ana", level: 13 }], [{ id: "8", name: "Caio", level: 17 }]] });
});

test("without a Steam key the public profile gives the same facts, with no cookies sent", async () => {
  // Shapes copied from the live public pages (values made up).
  const xml = (extra, visibility = 3) => `<?xml version="1.0"?><profile><visibilityState>${visibility}</visibilityState><vacBanned>0</vacBanned>${extra}</profile>`;
  const cs2 = hours => `<mostPlayedGames><mostPlayedGame><gameLink><![CDATA[https://steamcommunity.com/app/730]]></gameLink><hoursOnRecord><![CDATA[${hours}]]></hoursOnRecord></mostPlayedGame></mostPlayedGames>`;
  const page = ban => `<div class="no_header profile_page">${ban ? `<div class="profile_ban_status"><div class="profile_ban">${ban}<span class="profile_ban_info">| Info</span></div></div>` : ""}</div>`;
  const options = [];
  const check = async (body, html, status = 200) => {
    let listener;
    const chrome = { runtime: { onMessage: { addListener(fn) { listener = fn; } } }, storage: { local: { async get() { return {}; }, async set() {}, async remove() {} } } };
    const context = { chrome, URL, AbortController, AbortSignal, setTimeout, clearTimeout, fetch: async (url, init) => {
      options.push(init); return { ok: status === 200, status, text: async () => String(url).includes("xml=1") ? body : html }; } };
    vm.runInNewContext(fs.readFileSync("background.js", "utf8"), context);
    return new Promise(resolve => listener({ type: "STEAM_CHECK", steamId: "76561197960287930" }, { tab: { url: "https://gamersclub.com.br/lobby" } }, resolve));
  };
  const good = await check(xml(`<memberSince>February 10, 2017</memberSince>${cs2("4,105")}`), page());
  assert.deepEqual([good.v, good.hours, good.hoursOk, good.ageOk, good.vacBanned, good.gameBans], [2, 4105, true, true, false, 0]);
  const banned = await check(xml(`<memberSince>February 10, 2017</memberSince>${cs2("4,105")}`), page("1 game ban on record"));
  assert.deepEqual([banned.hoursOk, banned.gameBans], [true, 1]);
  // Low hours already rule the account out: one request, not two.
  const before = options.length;
  assert.equal((await check(xml(`<memberSince>February 10, 2017</memberSince>${cs2("745")}`), page())).hoursOk, false);
  assert.equal(options.length, before + 1);
  const hidden = await check(xml("", 1), page());
  assert.deepEqual([hidden.privateProfile, hidden.hoursHidden, hidden.hoursOk, hidden.ageOk], [true, true, null, null]);
  assert.ok(options.every(init => init.credentials === "omit"));
  // Blocked, or a page that isn't a profile: not checked, never "clean".
  assert.equal((await check("", "", 429)).noKey, true);
  assert.equal((await check(xml(cs2("4,105")), "<html>error</html>")).noKey, true);
});

test("results of the false RANKED Rise / RANKED Pro rooms leave the hit rate; real rooms stay", async () => {
  const entries = ["RANKED Rise", "Sala Alfa", "RANKED Pro", "ranked da galera"].map(title => ({ title, won: true }));
  const app = setup(null, [], 400, null, undefined, 3, { verdictResults: entries, verdictLog: entries });
  await new Promise(resolve => setImmediate(resolve));
  for (const key of ["verdictResults", "verdictLog"]) assert.deepEqual(Array.from(app.state[key], entry => entry.title), ["Sala Alfa", "ranked da galera"]);
});
