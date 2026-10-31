const test = require("node:test");
const assert = require("node:assert/strict");
const { GCAnalyzer: gc } = require("./core.js");

test("uses current and previous calendar months across a year", () => {
  assert.deepEqual(gc.monthKeys(new Date(2026, 0, 10)), ["2025-12", "2026-01"]);
});

test("combines monthly kills and deaths before calculating K/D", () => {
  const a = gc.parseMonth({ matches: { wins: 1, loss: 3 }, stat: [{ stat: "Matou", value: "9" }, { stat: "Morreu", value: "10" }] });
  const b = gc.parseMonth({ matches: { wins: 2, loss: 3 }, stat: [{ stat: "Matou", value: "6" }, { stat: "Morreu", value: "8" }] });
  assert.deepEqual(gc.combineMonths([a, b]), { wins: 3, losses: 6, kills: 15, deaths: 18, matches: 9, kd: 15 / 18, eligible: true });
});

test("missing or incomplete data never recommends a lobby", () => {
  assert.equal(gc.parseMonth({ matches: { wins: 1, loss: 2 }, stat: [] }), null);
  const qualified = Array.from({ length: 5 }, () => ({ stats: { eligible: true }, steam: { hoursOk: true, ageOk: true } }));
  assert.equal(gc.assessLobby(qualified.slice(0, 4)), "unknown");
  assert.equal(gc.assessLobby([...qualified.slice(0, 4), { error: "sem acesso" }]), "unknown");
  assert.equal(gc.assessLobby([...qualified.slice(0, 4), { stats: { eligible: false } }]), "not-recommended");
  assert.equal(gc.assessLobby(qualified), "recommended");
  assert.equal(gc.assessLobby([...qualified.slice(0, 4), { stats: { eligible: true }, steam: { hoursOk: false, ageOk: true } }]), "not-recommended");
  assert.equal(gc.assessLobby([...qualified.slice(0, 4), { stats: { eligible: true }, steam: { hoursOk: null, ageOk: true } }]), "unknown");
  assert.equal(gc.assessLobby([...qualified.slice(0, 4), { stats: { matches: 0, eligible: false, kd: null } }]), "unknown");
});

test("extracts the GCID displayed on a public profile", () => {
  assert.equal(gc.extractPlayerId("<div>CS GCID: 123456</div>"), "123456");
  assert.equal(gc.extractPlayerId('<div data-player-id="42">'), "42");
});

test("extracts GC level from a player profile", () => {
  assert.equal(gc.extractGcLevel('<div class="gc-featured-level-17">'), 17);
  assert.equal(gc.extractGcLevel('<span class="badge-level-value">20</span>'), 20);
  assert.equal(gc.extractGcLevel("perfil sem nível"), null);
});

test("ranks opponent lobbies by average GC level relative to the selected team", () => {
  const players = (levels, kd) => levels.map(level => ({ level, stats: { kd, matches: 10, kills: kd * 10, deaths: 10 } }));
  const rooms = [
    { roomId: "mine", players: players([18, 18, 18, 18, 18], 1) },
    { roomId: "strong", players: players([20, 20, 20, 20, 20], 1.2) },
    { roomId: "weak", players: players([15, 15, 15, 15, 15], 0.7) }
  ];
  const result = gc.compareLobbies(rooms, "mine");
  assert.equal(result.own.summary.averageLevel, 18);
  assert.deepEqual(result.candidates.map(room => room.roomId), ["weak", "strong"]);
  assert.equal(result.candidates[0].levelDifference, -3);
  assert.equal(result.candidates[0].relative, "weaker");
});

test("recommends a weaker team only when account checks are complete", () => {
  const safe = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const lobby = { levelDifference: -2, kdDifference: -0.15, players: Array.from({ length: 5 }, () => ({ steam: safe })) };
  assert.equal(gc.assessRelativeLobby(lobby, { roomId: "mine" }), "recommended");
  assert.equal(gc.assessRelativeLobby({ ...lobby, kdDifference: 0.1 }, { roomId: "mine" }), "not-recommended");
  assert.equal(gc.assessRelativeLobby({ ...lobby, players: [{ steam: { ...safe, hoursOk: null } }, ...lobby.players.slice(1)] }, { roomId: "mine" }), "unknown");
  assert.equal(gc.assessRelativeLobby({ ...lobby, players: [{ steam: { ...safe, vacBanned: true } }, ...lobby.players.slice(1)] }, { roomId: "mine" }), "not-recommended");
});

test("extracts the linked Steam ID from a GC profile", () => {
  assert.equal(gc.extractSteamId('steamId64: "76561197960287930"'), "76561197960287930");
  assert.equal(gc.extractSteamId('<a href="https://steamcommunity.com/profiles/76561197960287930">'), "76561197960287930");
  assert.equal(gc.extractSteamId("sem Steam"), null);
});

test("accepts only player IDs and Gamers Club profile links", () => {
  assert.deepEqual(gc.parsePlayerInput("123456\nhttps://gamersclub.com.br/player/gui\nhttps://cs.gamersclub.gg/jogador/42\nhttps://evil.example/player/99\n123456"), [
    { id: "123456", name: "123456" }, { id: "gui", name: "gui" }, { id: "42", name: "42" }
  ]);
});

test("reads the last match from the player box and the scoreboard", () => {
  const init = { lastMatches: [{ id: 10, map: "de_nuke", ratingDiff: 9 }, { id: 12, map: "de_mirage", ratingDiff: -17 }],
    stat: [{ stat: "KDR", value: "0.75" }, { stat: "ADR", value: "71.90" }] };
  assert.deepEqual(gc.latestMatchRef(init), { id: "12", map: "Mirage", won: false, ratingDiff: -17 });
  assert.deepEqual({ ...gc.lastMatchStats(init) }, { kd: 0.75, adr: 71.9, kast: null, hs: null, firstKills: null, multiKills: null });
  assert.deepEqual(gc.recentForm(init).map(match => match.won), [true, false]);
  assert.deepEqual({ ...gc.readStats([{ stat: "HS%", value: "25%" }, { stat: "KAST%", value: "59%" }, { stat: "First Kills", value: "4" }]) },
    { kd: null, adr: null, kast: 59, hs: 25, firstKills: 4, multiKills: null });
  assert.equal(gc.lastMatchStats({ lastMatches: [] }), null);
  const scoreboard = { jogos: { players: { team_a: [{ player: { id: 7 }, nb_kill: 21, death: 14 }], team_b: [{ player: { id: 8 }, nb_kill: 3, death: 9 }] } } };
  assert.deepEqual(gc.matchPlayerStats(scoreboard, "7"), { kd: 1.5, kills: 21, deaths: 14 });
  assert.equal(gc.matchPlayerStats(scoreboard, "9"), null);
});

test("ranks maps by win rate and reads verified/Prime from the player card", () => {
  const matches = [...Array(5).fill({ map: "de_mirage", win: true }), { map: "de_mirage", win: false },
    ...Array(5).fill({ map: "de_nuke", win: false }), { map: "de_nuke", win: true }, { map: "de_anubis", win: true }];
  const maps = gc.mapStats(matches);
  assert.equal(maps.best.map, "Mirage");
  assert.equal(maps.best.winRate, 83);
  assert.equal(maps.worst.map, "Nuke");
  assert.equal(maps.worst.winRate, 17);
  const card = gc.parsePlayerCard({ verified: false, isPrime: true, subscription: "plus", mainRole: { role: "entry_fragger" }, stats: [{ stat: "ADR", value: 70 }] });
  assert.equal(card.verified, false);
  assert.equal(card.prime, true);
  assert.equal(card.role, "Entry fragger");
  assert.equal(card.stats.adr, 70);
  assert.equal(maps.mostPlayed.map, "Mirage");
  assert.deepEqual(maps.all.map(entry => entry.map), ["Mirage", "Nuke", "Anubis"]);
});

test("parses the current monthly API response shape", () => {
  const month = gc.parseMonth({
    servers: [{ key: "COMPETITIVO (LOBBY)", value: "COMPETITIVO (LOBBY)" }],
    stat: [{ stat: "KDR", value: "0.9" }, { stat: "Matou", value: "442" }, { stat: "Morreu", value: "493" }],
    matches: { wins: 14, loss: 16, matches: 30 }
  });
  assert.deepEqual(month, { wins: 14, losses: 16, kills: 442, deaths: 493, matches: 30 });
});

test("card verdict says whether to challenge a room and why", () => {
  const steamOk = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const room = (overrides, players = Array.from({ length: 5 }, () => ({ stats: { kd: 1 }, steam: steamOk }))) =>
    ({ players, status: "not-recommended", levelDifference: -2, kdDifference: -0.1, ...overrides });
  const own = { players: [], summary: { averageLevel: 14, kd: 1.02 } };
  const good = gc.challengeVerdict(room({ status: "recommended" }), own);
  assert.equal(good.tone, "good");
  assert.deepEqual(good.reasons, ["Nível -2,0", "K/D -0,10"]);
  assert.equal(gc.challengeVerdict(room({ levelDifference: 1.5, kdDifference: 0.2 }), own).label, "Evitar");
  assert.equal(gc.challengeVerdict(room({ levelDifference: -1, kdDifference: 0.05 }), own).label, "Arriscada");
  assert.equal(gc.challengeVerdict(room({ levelDifference: null }), own).tone, "neutral");
  const banned = room({ status: "recommended" }, [...room({}).players.slice(0, 4), { stats: {}, steam: { ...steamOk, vacBanned: true } }]);
  assert.deepEqual(gc.challengeVerdict(banned, own).reasons.slice(0, 1), ["1 conta com alerta"]);
  const noSteam = room({ status: "unknown" }, Array.from({ length: 5 }, () => ({ stats: {}, steam: { hoursOk: null } })));
  assert.equal(gc.challengeVerdict(noSteam, own).label, "Provável boa");
  assert.equal(gc.challengeVerdict(room({}, [{ id: "1" }]), own).tone, "loading");
  assert.equal(gc.challengeVerdict(room({}), null).label, "Sem sua lobby");
});

test("a very low player who drags the average down marks the room as a trap or a smurf", () => {
  const ok = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const team = (levels, kds) => levels.map((level, i) => ({ name: `P${i}`, level, steam: ok,
    stats: { kd: kds[i], matches: 10, kills: kds[i] * 10, deaths: 10 } }));
  const own = { roomId: "own", players: team([18, 18, 18, 18, 18], [1, 1, 1, 1, 1]) };
  const rooms = [
    { roomId: "trap", players: team([20, 20, 20, 20, 8], [1, 1, 1, 0.6, 0.7]) },
    { roomId: "smurf", players: team([17, 17, 17, 17, 12], [0.9, 0.9, 0.9, 0.9, 1.4]) },
    { roomId: "fine", players: team([16, 16, 17, 16, 16], [0.9, 0.9, 0.9, 0.9, 0.9]) }
  ];
  const { own: mine, candidates } = gc.compareLobbies([own, ...rooms], "own");
  const byId = Object.fromEntries(candidates.map(lobby => [lobby.roomId, { ...lobby, status: gc.assessRelativeLobby(lobby, mine) }]));
  assert.ok(Math.abs(byId.trap.levelDifference + 0.4) < 1e-9);
  assert.equal(byId.trap.spread.trap, true);
  assert.equal(byId.trap.status, "not-recommended");
  const trap = gc.challengeVerdict(byId.trap, mine);
  assert.equal(trap.label, "Armadilha");
  assert.deepEqual(trap.reasons.slice(0, 2), ["P4 nv 8 puxa a média", "Sem ele: nível +2,0"]);
  assert.equal(gc.challengeVerdict(byId.smurf, mine).label, "Possível smurf");
  assert.match(gc.challengeVerdict(byId.smurf, mine).reasons[0], /P4 nv 12 com K\/D 1,40/);
  assert.equal(byId.fine.status, "recommended");
  assert.equal(gc.challengeVerdict(byId.fine, mine).label, "Boa para desafiar");
  assert.deepEqual(gc.levelSpread(team([20, 20, 19, 20, 9], [1, 1, 1, 1, 0.5]), 21).trap, false);
});

test("skill score turns a player's numbers into a 0–100 bar with a tier", () => {
  assert.equal(gc.skillScore({ stats: { kd: 1.2, matches: 3, wins: 2 } }), null);
  const strong = gc.skillScore({ stats: { kd: 1.5, matches: 40, wins: 26 }, monthDetail: { adr: 100, kast: 80 }, rep: { stats: { hltv: 1.4 } } });
  assert.equal(strong.score, 100);
  assert.equal(strong.tier, "Elite");
  assert.deepEqual(strong.basis, ["K/D", "HLTV 2.0", "ADR", "KAST", "Vitórias"]);
  const weak = gc.skillScore({ stats: { kd: 0.6, matches: 10, wins: 3 } });
  assert.equal(weak.score, 0);
  assert.equal(weak.tier, "Fraco");
  assert.equal(weak.lowSample, true);
  const middle = gc.skillScore({ stats: { kd: 1.05, matches: 20, wins: 10 } });
  assert.equal(middle.score, 50);
  assert.equal(middle.tier, "Bom");
});

test("pools the players' map records into team maps and picks the map to play against a room", () => {
  const player = (...maps) => ({ maps: { all: maps.map(([map, wins, matches]) => ({ map, wins, matches })) } });
  const ours = gc.teamMaps([player(["Mirage", 6, 10], ["Ancient", 7, 10]), player(["Mirage", 5, 10], ["Ancient", 6, 10]),
    player(["Mirage", 6, 10], ["Nuke", 2, 2], ["Ancient", 5, 10])]);
  assert.equal(ours.best.map, "Ancient");
  assert.equal(ours.best.matches, 30);
  assert.equal(ours.best.winRate, 60);
  assert.equal(ours.ranked.find(entry => entry.map === "Nuke").matches, 2);
  const theirs = gc.teamMaps([player(["Ancient", 9, 10], ["Mirage", 3, 10]), player(["Ancient", 8, 10], ["Mirage", 4, 10]),
    player(["Ancient", 9, 10], ["Mirage", 3, 10])]);
  assert.equal(theirs.best.map, "Ancient");
  const pick = gc.mapMatchup(ours, theirs);
  assert.equal(pick.map, "Mirage");
  assert.equal(pick.theirs.winRate, 33);
  // Our best maps against them (edge in points), their most played and worst map, and the maps where they're ahead.
  const advantage = gc.mapEdges(ours, theirs).filter(entry => entry.edge > 0).slice(0, 3);
  assert.deepEqual(gc.mapNotes({ maps: theirs, mapAdvantage: advantage, mapVeto: gc.mapVeto(ours, theirs, advantage), ownMapsKnown: true }, {}),
    ["Vantagem: Mirage +20", "Deles: mais jogam Ancient 87%, pior Mirage 33%", "Vetar: Ancient"]);
  assert.deepEqual(gc.mapNotes({ maps: theirs, mapAdvantage: [], mapVeto: [], ownMapsKnown: true }, {})[0], "Vantagem: nenhum mapa");
  assert.equal(gc.teamMaps([player(["Mirage", 1, 2]), player(["Mirage", 1, 2])]), null);
  assert.equal(gc.mapMatchup(ours, null), null);
  const compared = gc.compareLobbies([{ roomId: "a", players: [player(["Mirage", 6, 10]), player(["Mirage", 6, 10]), player(["Mirage", 6, 10])] },
    { roomId: "b", players: [player(["Mirage", 2, 10]), player(["Mirage", 2, 10]), player(["Mirage", 2, 10])] }], "a");
  assert.equal(compared.own.maps.best.map, "Mirage");
  assert.equal(compared.candidates[0].mapPick.map, "Mirage");
  // The user's team counts with a single player's map history (rooms still need 3).
  const solo = gc.compareLobbies([{ roomId: "a", players: [player(["Mirage", 6, 10]), { id: "x" }] },
    { roomId: "b", players: [player(["Mirage", 2, 10]), player(["Mirage", 2, 10]), player(["Mirage", 2, 10])] }], "a");
  assert.deepEqual(solo.candidates[0].mapAdvantage.map(entry => entry.map), ["Mirage"]);
  assert.equal(solo.candidates[0].ownMapsKnown, true);
});

test("Steam hours or age hidden by privacy do not block a recommendation; real low figures still do", () => {
  const ok = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const hidden = { hoursOk: null, hoursHidden: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const privateProfile = { hoursOk: null, hoursHidden: true, ageOk: null, privateProfile: true, vacBanned: false, gameBans: 0 };
  assert.equal(gc.accountState({ steam: hidden }), "pass");
  assert.equal(gc.accountState({ steam: privateProfile }), "pass");
  assert.equal(gc.accountState({ steam: { ...hidden, hoursOk: false, hours: 200, hoursHidden: false } }), "fail");
  assert.equal(gc.accountState({ steam: { hoursOk: null, ageOk: true } }), "pending");
  const lobby = steam => ({ levelDifference: -2, kdDifference: -0.1, spread: { smurfs: [] },
    players: [ok, ok, ok, ok, steam].map(item => ({ steam: item })) });
  assert.equal(gc.assessRelativeLobby(lobby(hidden), {}), "recommended");
  assert.equal(gc.assessRelativeLobby(lobby(privateProfile), {}), "recommended");
  assert.equal(gc.assessRelativeLobby(lobby({ ...privateProfile, vacBanned: true }), {}), "not-recommended");
});

test("rival history, veto, active map pool and team strength", () => {
  assert.deepEqual(gc.matchTeams({ jogos: { players: { team_a: [{ player: { id: 1 } }, { player: { id: 2 } }], team_b: [{ player: { id: 9 } }] } } }),
    [["1", "2"], ["9"]]);
  assert.equal(gc.matchTeams({ jogos: {} }), null);
  const rosters = new Map([["10", [["1", "2"], ["9", "8"]]], ["11", [["7"], ["1"]]], ["12", [["1"], ["5"]]]]);
  const own = [{ gcId: "1", form: [{ id: "10", won: true }, { id: "11", won: false }, { id: "12", won: true }] },
    { gcId: "2", form: [{ id: "10", won: true }] }];
  assert.deepEqual(gc.rivalHistory(own, [{ gcId: "9" }, { gcId: "7" }], rosters), { matches: 2, wins: 1 });
  assert.equal(gc.rivalHistory(own, [{ gcId: "4" }], rosters), null);

  const team = (...maps) => ({ ranked: maps.map(([map, wins, matches]) => ({ map, wins, matches, winRate: Math.round(wins / matches * 100) })) });
  const ours = team(["Mirage", 30, 40], ["Inferno", 10, 30], ["Nuke", 15, 30], ["Ancient", 15, 30]);
  const theirs = team(["Mirage", 10, 30], ["Inferno", 25, 30], ["Nuke", 15, 30], ["Anubis", 20, 25]);
  const pick = gc.mapMatchup(ours, theirs);
  assert.equal(pick.map, "Mirage");
  // Only maps where the room is ahead (Nuke is even, Ancient unknown to them: 50%).
  assert.deepEqual(gc.mapVeto(ours, theirs, pick), ["Inferno", "Anubis"]);

  const form = maps => ({ form: maps.map(map => ({ map })) });
  const many = Array.from({ length: 6 }, () => form(["Mirage", "Inferno", "Nuke", "Ancient", "Anubis"]));
  assert.deepEqual([...gc.activeMapPool(many)].sort(), ["Ancient", "Anubis", "Inferno", "Mirage", "Nuke"]);
  assert.equal(gc.activeMapPool([form(["Mirage", "Nuke"])]), null);
  const old = { maps: { all: [{ map: "Cache", wins: 9, matches: 10 }, { map: "Mirage", wins: 5, matches: 10 }] } };
  assert.equal(gc.teamMaps([old, old, old], new Set(["Mirage"])).ranked.length, 1);

  const player = kd => ({ stats: { kd, matches: 20, wins: 10 } });
  assert.equal(gc.summarizeLobby([player(1.5), player(1.5), player(1.5)]).strength, 85);
  assert.equal(gc.summarizeLobby([player(1.5), {}, {}]).strength, null);
});

test("the verdict names a missing Steam key and past matches against the room", () => {
  const players = Array.from({ length: 5 }, () => ({ stats: { kd: 0.8 }, steam: { hoursOk: null, ageOk: null, noKey: true } }));
  const verdict = gc.challengeVerdict({ players, levelDifference: -2, kdDifference: -0.1, strengthDifference: -8,
    history: { matches: 3, wins: 2 } }, {});
  assert.equal(verdict.label, "Provável boa");
  assert.deepEqual(verdict.reasons, ["Nível -2,0", "K/D -0,10", "Força -8", "Já enfrentamos: 2V 1D", "Sem chave Steam: contas não checadas"]);
});

test("one ranking, figures and map plan for every view; a much stronger Força is never a good room", () => {
  const steamOk = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const player = (name, kd, wins) => ({ name, stats: { kd, wins: 6, losses: 4, matches: 10 }, steam: steamOk,
    form: Array.from({ length: 10 }, (_, i) => ({ won: i < wins })) });
  const players = [player("a", 0.8, 3), player("b", 0.9, 4), player("c", 1.4, 3), player("d", 0.85, 4), player("e", 0.7, 3)];
  const own = { players: [], summary: { averageLevel: 14, kd: 1 } };
  const room = overrides => ({ players, summary: { averageLevel: 12.4, kd: 0.92, strength: 40 }, status: "recommended",
    levelDifference: -1.6, kdDifference: -0.08, strengthDifference: -7, ...overrides });
  const facts = gc.lobbyFacts(room({ history: { matches: 3, wins: 2 } }));
  assert.deepEqual(facts.map(fact => [fact.label, fact.value, fact.delta ?? null, fact.tone]), [
    ["Nv", "12,4", "−1,6", "good"], ["K/D", "0,92", "−0,08", "good"], ["Força", "40", "−7", "good"], ["Contas", "5/5", null, "good"],
    ["Últ. 10", "34%", null, "good"], ["Destaque", "c 1,40", null, "bad"], ["Já enfrentamos", "2V 1D", null, "good"]]);
  // The figures leave the notes: only what lobbyFacts doesn't show stays there.
  assert.deepEqual(gc.challengeVerdict(room({ history: { matches: 1, wins: 0 } }), own).notes, []);
  const stronger = room({ status: "not-recommended", strengthDifference: 6 });
  assert.equal(gc.assessRelativeLobby({ ...stronger, spread: { smurfs: [] } }, own), "not-recommended");
  assert.deepEqual([gc.challengeVerdict(stronger, own).label, gc.challengeVerdict(stronger, own).notes], ["Arriscada", ["Jogam melhor que o nível"]]);
  const ranked = gc.rankLobbies([{ ...stronger, title: "warn" }, { ...room({ status: "not-recommended", levelDifference: 2, kdDifference: 0.2 }), title: "bad" },
    { ...room(), title: "good" }, { ...room(), players: players.slice(0, 4), title: "incomplete" }], own);
  assert.deepEqual(ranked.map(entry => entry.lobby.title), ["good", "warn", "bad"]);
  const loading = gc.lobbyVerdict({ ...room(), players: [...players.slice(0, 3), { id: "x" }, { id: "y" }] }, own);
  assert.equal(loading.label, "Analisando 3/5");
  assert.deepEqual(gc.mapPlan({ mapAdvantage: [{ map: "Nuke", edge: 0.137, ours: { map: "Nuke", winRate: 58, matches: 40, wins: 23 }, theirs: null }],
    maps: { most: { map: "Mirage", winRate: 61, matches: 90 }, worst: { map: "Train", winRate: 40, matches: 12 } }, mapVeto: ["Train"], ownMapsKnown: true }),
  { advantage: [{ map: "Nuke", edge: 14, ours: { map: "Nuke", winRate: 58, matches: 40 }, theirs: null }],
    theirMost: { map: "Mirage", winRate: 61, matches: 90 }, theirWorst: { map: "Train", winRate: 40, matches: 12 }, veto: ["Train"], ownKnown: true });
});

test("a room's verdict is settled by the team's next match against it, and the hit rate counts per verdict", () => {
  const room = (title, first) => ({ title, players: Array.from({ length: 5 }, (_, i) => ({ gcId: String(first + i) })) });
  const own = form => ({ players: [{ gcId: "1", form }, { gcId: "2", form: [] }] });
  const weak = room("Fracos", 100);
  const strong = room("Fortes", 200);
  const ranked = [{ lobby: weak, verdict: { tone: "good", label: "Boa para desafiar" } },
    { lobby: strong, verdict: { tone: "bad", label: "Evitar" } }, { lobby: room("Carregando", 300), verdict: { tone: "loading", label: "Analisando 3/5" } }];
  // No match known for the team yet: nothing to measure from.
  assert.deepEqual(gc.logVerdicts([], ranked, own([]), 1000), []);
  let log = gc.logVerdicts([], ranked, own([{ id: "50", won: true }]), 1000);
  assert.deepEqual(log.map(entry => [entry.title, entry.after]), [["Fracos", 50], ["Fortes", 50]]);
  // Seen again: the verdict and time update, the starting match stays.
  log = gc.logVerdicts(log, [{ lobby: weak, verdict: { tone: "warn", label: "Boa, com cuidado", chance: { value: 58 } } }], own([{ id: "50", won: true }]), 2000);
  assert.deepEqual([log[0].label, log[0].after, log[0].seenAt], ["Boa, com cuidado", 50, 2000]);

  const rosters = new Map([
    ["50", [["1", "2"], ["100", "101", "102", "103", "104"]]], // before the room was seen: not counted
    ["60", [["1", "2"], ["900", "901", "902", "903", "904"]]], // someone else
    ["61", [["100", "101", "102", "7", "8"], ["1", "2"]]] // 3 of the room's players
  ]);
  const form = [{ id: "50", won: true, map: "Nuke" }, { id: "60", won: false }, { id: "61", won: true, map: "Mirage" }];
  const settled = gc.settleVerdicts(log, [], own(form).players, rosters, 3000);
  assert.equal(settled.changed, true);
  assert.deepEqual(settled.results, [{ matchId: "61", won: true, map: "Mirage", tone: "warn", label: "Boa, com cuidado", chance: 58, title: "Fracos", at: 3000 }]);
  assert.deepEqual(settled.log.map(entry => entry.title), ["Fortes"]);
  const again = gc.settleVerdicts(settled.log, settled.results, own(form).players, rosters, 4000);
  assert.equal(again.changed, false);
  // Old sightings expire.
  assert.deepEqual(gc.logVerdicts(again.log, [], own(form), 3000 + 13 * 3_600_000), []);

  const accuracy = gc.verdictAccuracy([...settled.results, { matchId: "70", won: false, tone: "good", label: "Boa para desafiar", chance: 70 },
    { matchId: "71", won: true, tone: "good", label: "Boa para desafiar", chance: 66 }, { matchId: "72", won: true, tone: "good", label: "Boa para desafiar" }]);
  assert.deepEqual(accuracy.total, { matches: 4, wins: 3, rate: 75 });
  assert.deepEqual(accuracy.tones.map(({ tone, matches, wins, rate }) => [tone, matches, wins, rate]),
    [["good", 3, 2, 67], ["warn", 1, 1, 100], ["bad", 0, 0, null]]);
  assert.deepEqual(accuracy.labels.map(({ label, matches }) => [label, matches]), [["Boa para desafiar", 3], ["Boa, com cuidado", 1]]);
  assert.equal(accuracy.recent[0].matchId, "72");
  // Predicted chance against what happened, by band; results without a chance are left out.
  assert.deepEqual(accuracy.calibration.map(({ band, predicted, matches, rate }) => [band, predicted, matches, rate]),
    [["55–65%", 58, 1, 100], ["65% ou mais", 68, 2, 50]]);
});

test("win chance grows with the gap in level and Força, never past 15–85%", () => {
  assert.equal(gc.winChance({ levelDifference: null, strengthDifference: 4 }), null);
  assert.deepEqual(gc.winChance({ levelDifference: 0, strengthDifference: 0 }), { value: 50, tone: "warn", withStrength: true });
  assert.equal(gc.winChance({ levelDifference: -1, strengthDifference: null }).value, 55);
  assert.equal(gc.winChance({ levelDifference: -1, strengthDifference: -10 }).value, 60);
  assert.equal(gc.winChance({ levelDifference: 3, strengthDifference: 15 }).tone, "bad");
  assert.equal(gc.winChance({ levelDifference: -12, strengthDifference: -40 }).value, 85);
  assert.equal(gc.winChance({ levelDifference: 12, strengthDifference: 40 }).value, 15);
  // A possible smurf counts at the others' level: 5 levels under them in a room of 5 is one level of average.
  const players = Array(5).fill({});
  assert.equal(gc.winChance({ levelDifference: -2, strengthDifference: 0, players, spread: { smurfs: [{ gap: 5 }] } }).value, 55);
});

test("rates with three decimals stay rates, an empty month counts as zero and no deaths is not infinite K/D", () => {
  const stats = gc.readStats([{ stat: "KDR", value: "1.250" }, { stat: "ADR", value: "71.900" }, { stat: "KAST%", value: "68,5%" }]);
  assert.deepEqual([stats.kd, stats.adr, stats.kast], [1.25, 71.9, 68.5]);
  assert.equal(gc.matchPlayerStats({ jogos: { players: { team_a: [{ player: { id: 7 }, kdr: "1.500" }], team_b: [] } } }, 7).kd, 1.5);
  // Counts still read Brazilian thousands.
  assert.deepEqual(gc.parseMonth({ matches: { wins: 30, loss: 25 }, stat: [{ stat: "Matou", value: "1.234" }, { stat: "Morreu", value: "1.000" }] }),
    { wins: 30, losses: 25, kills: 1234, deaths: 1000, matches: 55 });
  // The 1st of the month: no matches yet and no kill totals.
  assert.deepEqual(gc.parseMonth({ matches: { wins: 0, loss: 0 }, stat: [] }), { wins: 0, losses: 0, kills: 0, deaths: 0, matches: 0 });
  assert.equal(gc.parseMonth({ matches: { wins: 2, loss: 1 }, stat: [] }), null);
  assert.equal(gc.combineMonths([{ wins: 1, losses: 0, kills: 12, deaths: 0, matches: 1 }]).kd, 12);
});

test("early in the month the Força uses the previous month's ADR and KAST", () => {
  const player = { stats: { kd: 1, matches: 30, wins: 15 }, monthStats: { matches: 2 },
    monthDetail: { adr: 140, kast: 95 }, prevMonth: { detail: { adr: 70, kast: 65 } } };
  const early = gc.skillScore(player).score;
  assert.ok(early < gc.skillScore({ ...player, prevMonth: null }).score);
  // With 5+ matches this month, this month counts.
  assert.equal(gc.skillScore({ ...player, monthStats: { matches: 5 } }).score, gc.skillScore({ ...player, prevMonth: null }).score);
});
