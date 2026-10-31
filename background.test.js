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
      return state.gcStatus === 429 ? { ok: false, status: 429, headers: { get: () => "30" } } : { ok: true, status: 200, json: async () => ({}) };
    }
    if (String(url).includes("csrep.gg")) {
      assert.equal(options.headers["X-API-Key"], csrepKey);
      return { ok: true, status: 200, json: async () => ({ status: "OK", result: csrepResult }) };
    }
    if (String(url).includes("cswatch.gg")) return { ok: true, status: 200, json: async () => ({ reputationScore: 82, riskLevel: "medium", isCheater: false, convictionCount: 0 }) };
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

test("a 429 from the GC pauses every GC request instead of retrying", async () => {
  const app = setup(null, [], 400, null, undefined, 3, { gcStatus: 429 });
  const first = await app.send({ type: "GC_FETCH", path: "/api/player-card/1", format: "json" });
  assert.match(first.error, /429/);
  app.state.gcStatus = 200;
  const second = await app.send({ type: "GC_FETCH", path: "/api/player-card/1", format: "json" });
  assert.match(second.error, /Nova tentativa em \d+ s/);
  assert.equal(app.requests.filter(url => url.includes("gamersclub")).length, 1);
});

test("Steam check without a key says so", async () => {
  const app = setup(null, []);
  assert.equal((await app.send({ type: "STEAM_CHECK", steamId: "76561197960287930" })).noKey, true);
});

test("no more than six GC requests run at once; the rest wait their turn", async () => {
  let release;
  const app = setup(null, [], 400, null, undefined, 3, { gcHold: new Promise(resolve => { release = resolve; }) });
  const pending = Array.from({ length: 10 }, (_, i) => app.send({ type: "GC_FETCH", path: `/api/player-card/${i}`, format: "json" }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(app.state.inFlight, 6);
  release();
  const results = await Promise.all(pending);
  assert.ok(results.every(result => result.body));
  assert.equal(app.state.maxInFlight, 6);
  assert.equal(app.requests.length, 10);
});

// DM servers: WarmupServer card API (shape copied from the live response) and the GC warmup page.
function dmSetup(warmup, gcHtml) {
  let listener;
  const requests = [];
  const chrome = { runtime: { onMessage: { addListener(fn) { listener = fn; } } },
    storage: { local: { async get() { return {}; }, async set() {}, async remove() {} } } };
  const fetch = async url => {
    requests.push(String(url));
    if (String(url).includes("warmupserver")) return { ok: true, status: 200, json: async () => warmup };
    return gcHtml == null ? { ok: false, status: 403 } : { ok: true, status: 200, text: async () => gcHtml };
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

test("DM servers: the GC page is read from embedded JSON or from IPs written in the HTML", async () => {
  const json = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { servers: [
    { name: "GC DM 1", ip: "177.54.1.10", port: 27015, playersOnline: 10, maxPlayers: 20, map: { name: "de_inferno" } },
    { name: "GC DM 2", ip: "177.54.1.11:27015", players: 20, maxPlayers: 20, map: "de_dust2" }] } })}</script>`;
  const markup = `<div class="server"><h3>DM Mirage</h3><span>de_mirage</span><span>7 / 16</span><button data-ip="177.54.1.12:27020">Copiar</button></div>
    <div class="server"><h3>DM Full</h3><span>16/16</span><span>177.54.1.13:27020</span></div>`;
  const app = dmSetup({ cards: [] }, `<html>${json}<body>${markup}</body></html>`);
  const data = await app.send({ type: "DM_SERVERS" });
  assert.deepEqual(data.servers.map(server => [server.source, server.address, server.humans, server.slots, server.map]),
    [["GC", "177.54.1.10:27015", 10, 20, "de_inferno"], ["GC", "177.54.1.12:27020", 7, 16, "de_mirage"]]);
  assert.equal(data.servers[0].name, "GC DM 1");
  assert.deepEqual(data.sources.gc, { total: 4, open: 2, error: null });
});
