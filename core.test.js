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

test("recommends a room about one level from the team only when account checks are complete", () => {
  const safe = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const lobby = { levelDifference: -1, kdDifference: -0.15, players: Array.from({ length: 5 }, () => ({ steam: safe })) };
  assert.equal(gc.assessRelativeLobby(lobby, { roomId: "mine" }), "recommended");
  // One level above is as good for points; far below or far above is not.
  assert.equal(gc.assessRelativeLobby({ ...lobby, levelDifference: 1 }, { roomId: "mine" }), "recommended");
  assert.equal(gc.assessRelativeLobby({ ...lobby, levelDifference: -1.5 }, { roomId: "mine" }), "not-recommended");
  assert.equal(gc.assessRelativeLobby({ ...lobby, levelDifference: -3 }, { roomId: "mine" }), "not-recommended");
  assert.equal(gc.assessRelativeLobby({ ...lobby, levelDifference: 1.5 }, { roomId: "mine" }), "not-recommended");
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
  // Real fields seen on the GC (2026-11-12): matchmaking level, firepower/teamwork, Major player.
  const pro = gc.parsePlayerCard({ level: 20, matchmakingLevel: 21, firepower: 5045.62, teamwork: 5247.05, isMajorPlayer: true, isPro: false });
  assert.deepEqual([pro.matchmakingLevel, pro.firepower, pro.teamwork, pro.major, pro.pro], [21, 5046, 5247, true, false]);
  assert.equal(card.matchmakingLevel, null);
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
    ({ players, status: "not-recommended", levelDifference: -1, kdDifference: -0.1, ...overrides });
  const own = { players: [], summary: { averageLevel: 14, kd: 1.02 } };
  const good = gc.challengeVerdict(room({ status: "recommended" }), own);
  assert.equal(good.tone, "good");
  assert.deepEqual(good.reasons, ["Nível -1,0", "K/D -0,10"]);
  assert.equal(gc.challengeVerdict(room({ levelDifference: 1.5, kdDifference: 0.2 }), own).label, "Evitar");
  assert.equal(gc.challengeVerdict(room({ levelDifference: -1, kdDifference: 0.15 }), own).label, "Arriscada");
  // A hair above on level and K/D, our Força ahead: an even room, not "Evitar".
  const even = gc.challengeVerdict(room({ levelDifference: 0.2, kdDifference: 0.03, strengthDifference: -5 }), own);
  assert.deepEqual([even.tone, even.label, even.reasons[0]], ["warn", "Equilibrada", "K/D quase igual"]);
  assert.equal(gc.challengeVerdict(room({ levelDifference: 0.2, kdDifference: 0.1 }), own).label, "Evitar");
  assert.equal(gc.challengeVerdict(room({ levelDifference: 0.2, kdDifference: 0, strengthDifference: 10 }), own).label, "Evitar");
  // A level above with a small K/D edge is not even: both figures favour them.
  const above = gc.challengeVerdict(room({ levelDifference: 1.4, kdDifference: 0.06 }), own);
  assert.deepEqual([above.tone, above.label, above.reasons[0]], ["warn", "Arriscada", "Nível e K/D acima"]);
  // Far below: wins pay little and losses cost a lot.
  const low = gc.challengeVerdict(room({ levelDifference: -3 }), own);
  assert.deepEqual([low.tone, low.label, low.reasons[0]], ["warn", "Muito abaixo", "Ganha pouco ponto e perde muito"]);
  assert.deepEqual(gc.challengeVerdict(room({ levelDifference: 2, kdDifference: -0.1 }), own).reasons.slice(0, 1), ["Nível bem acima"]);
  assert.equal(gc.challengeVerdict(room({ levelDifference: null }), own).tone, "neutral");
  const banned = room({ status: "recommended" }, [...room({}).players.slice(0, 4), { stats: {}, steam: { ...steamOk, vacBanned: true } }]);
  assert.deepEqual(gc.challengeVerdict(banned, own).reasons.slice(0, 1), ["1 conta com alerta: Jogador (banimento VAC informado)"]);
  const noSteam = room({ status: "unknown" }, Array.from({ length: 5 }, () => ({ stats: {}, steam: { hoursOk: null } })));
  assert.equal(gc.challengeVerdict(noSteam, own).label, "Provável boa");
  assert.equal(gc.challengeVerdict(room({}, [{ id: "1" }]), own).tone, "loading");
  assert.equal(gc.challengeVerdict(room({}), null).label, "Sem sua lobby");
});

test("account alerts name the player and cause while numerical chance stays qualified", () => {
  const ok = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const players = Array.from({ length: 4 }, (_, i) => ({ name: `P${i + 1}`, stats: { kd: 0.9 }, steam: ok }));
  players.push({ name: "P5", stats: { kd: 0.9 }, steam: { hours: 450, hoursOk: false, ageDays: 120, ageOk: false,
    vacBanned: false, gameBans: 0 } });
  const lobby = { players, status: "not-recommended", levelDifference: -2, kdDifference: -0.2, strengthDifference: -10 };
  const verdict = gc.lobbyVerdict(lobby, { players: [] });
  assert.equal(verdict.label, "Evitar");
  assert.match(verdict.reasons[0], /P5 \(450 h de CS2.*conta Steam com 120 dias/);
  assert.equal(verdict.chance, null); // no model yet
  assert.deepEqual([0, 4].map(i => gc.accountMark(players[i])?.text ?? null), [null, "Nova"]);
  assert.equal(gc.accountMark({ steam: { ...ok, hours: 300, hoursOk: false } }).text, "Horas");
  assert.deepEqual([gc.accountMark({ steam: { ...ok, vacBanned: true } })].map(({ text, tone }) => [text, tone]), [["Ban", "bad"]]);
  assert.equal(gc.accountMark({ steam: { hoursOk: null, ageOk: null, pending: true } }), null);
  const rated = list => list.map(player => ({ ...player, rating: 2500, stats: { kd: 0.9, matches: 10, kills: 90, deaths: 100 } }));
  const model = { proven: true, accuracy: 60, tested: 240, weights: { rating: 0.4, kd: 0, form: 0, maps: 0 } };
  const flagged = gc.lobbyVerdict({ ...lobby, players: rated(players) }, { players: rated(players) }, model);
  assert.deepEqual([flagged.chance.value, flagged.chance.accountAlertExcluded], [50, true]);
  const clean = gc.lobbyVerdict({ ...lobby, players: rated(players).map(player => ({ ...player, steam: ok })) }, { players: rated(players) }, model);
  assert.equal(clean.chance.accountAlertExcluded, undefined);
});

test("a very low player who drags the average down marks the room as a trap or a smurf", () => {
  const ok = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const team = (levels, kds) => levels.map((level, i) => ({ name: `P${i}`, level, steam: ok,
    stats: { kd: kds[i], matches: 10, kills: kds[i] * 10, deaths: 10 } }));
  const own = { roomId: "own", players: team([18, 18, 18, 18, 18], [1, 1, 1, 1, 1]) };
  const rooms = [
    { roomId: "trap", players: team([20, 20, 20, 20, 8], [1, 1, 1, 0.6, 0.7]) },
    { roomId: "smurf", players: team([17, 17, 17, 17, 12], [0.9, 0.9, 0.9, 0.9, 1.4]) },
    { roomId: "fine", players: team([17, 17, 18, 17, 17], [0.9, 0.9, 0.9, 0.9, 0.9]) }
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
  const model = { proven: true, accuracy: 60, tested: 240, weights: { rating: 0.4, kd: 0, form: 0, maps: 0 } };
  const rated = lobby => ({ ...lobby, players: lobby.players.map(player => ({ ...player, rating: 2500 })) });
  assert.equal(gc.lobbyVerdict(rated(byId.smurf), rated(mine), model).chance.smurfOrTrapExcluded, true);
  assert.equal(gc.lobbyVerdict(rated(byId.trap), rated(mine), model).chance.smurfOrTrapExcluded, true);
  assert.equal(byId.fine.status, "recommended");
  assert.equal(gc.challengeVerdict(byId.fine, mine).label, "Boa para desafiar");
  assert.deepEqual(gc.levelSpread(team([20, 20, 19, 20, 9], [1, 1, 1, 1, 0.5]), 21).trap, false);
});

test("skill score is anchored on the monthly K/D (HLTV scale: 1.00 = average), other figures weigh less", () => {
  assert.equal(gc.skillScore({ level: 15, stats: { kd: 1.2, matches: 3, wins: 2 } }), null);
  // This month's K/D once it has 10 matches; ADR moving with it as usual.
  const at = (kd, extra = {}) => gc.skillScore({ level: 15, stats: { kd: 0.5, matches: 25 },
    monthStats: { matches: 20, kills: Math.round(kd * 300), deaths: 300 }, monthDetail: { adr: 80 * kd ** 0.6 }, ...extra });
  assert.deepEqual([0.7, 0.85, 1.0, 1.15, 1.3, 1.45].map(kd => at(kd).tier),
    ["Fraco", "Abaixo da média", "Médio", "Bom", "Muito bom", "Elite"]);
  assert.equal(at(1.0).score, 50);
  assert.equal(at(1.0).kd, 1);
  assert.equal(at(1.0).kdPeriod, "mês atual");
  // The same K/D whatever the level: the level is shown apart (typical K/D of the level).
  assert.equal(at(1.2, { level: 8 }).score, at(1.2, { level: 20 }).score);
  assert.deepEqual(at(1.0, { level: 12 }).expected, { kd: 0.95, adr: 75, kast: 66 });
  // ADR moves the score, but less than the K/D: K/D 1.00 with ADR 65 or 100 stays "Médio".
  const adr = value => gc.skillScore({ stats: { kd: 1, matches: 20 }, monthStats: { matches: 20, kills: 300, deaths: 300 }, monthDetail: { adr: value } });
  assert.ok(adr(65).score < 50 && adr(100).score > 50);
  assert.deepEqual([adr(65).tier, adr(100).tier], ["Médio", "Médio"]);
  // Under 10 matches this month: the two months' K/D, pulled a bit towards the middle.
  const few = gc.skillScore({ level: 15, stats: { kd: 0.7, matches: 6 }, monthStats: { matches: 3, kills: 30, deaths: 40 } });
  assert.equal(few.kdPeriod, "últimos 2 meses");
  assert.ok(few.lowSample && few.score > at(0.7).score);
  assert.deepEqual(gc.skillScore({ stats: { kd: 1.2, matches: 30 } }).basis, ["K/D"]);
});

test("top of the GC: rating badge, and Elite for a top-1% rating with a high score", () => {
  // A pro: level 20, 3,508 points, K/D 1.38 this month, ADR 95.
  const pro = { level: 20, rating: 3508, stats: { kd: 1.48, matches: 94, wins: 83 },
    monthDetail: { adr: 95, kast: 76, multiKills: 106, firstKills: 60 }, monthStats: { matches: 21, kills: 400, deaths: 290 } };
  const skill = gc.skillScore(pro);
  assert.ok(skill.score >= 80 && skill.score < 88);
  assert.equal(skill.tier, "Elite");
  assert.deepEqual(skill.top, { percent: 0.1, elite: true, label: "Top 0,1% da GC" });
  // Same numbers without the rating: "Muito bom".
  assert.equal(gc.skillScore({ ...pro, rating: 2600 }).tier, "Muito bom");
  assert.deepEqual([gc.gcTop(3020).label, gc.gcTop(3020).elite, gc.gcTop(2800).label, gc.gcTop(2300), gc.gcTop(null)],
    ["Top 1% da GC", true, "Top 10% da GC", null, null]);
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
  assert.deepEqual(gc.mapNotes({ maps: theirs, mapAdvantage: advantage, mapOrder: gc.mapEdges(ours, theirs),
    mapVeto: gc.mapVeto(ours, theirs, advantage), ownMapsKnown: true }, {}),
    ["Jogar (melhor → pior): 1. Mirage +20, 2. Ancient −23", "Melhor deles: Ancient 87% (30 registros)",
      "Deles: mais jogam Ancient 87%, pior Mirage 33%", "Vetar: Ancient"]);
  assert.deepEqual(gc.mapNotes({ maps: theirs, mapAdvantage: [], mapOrder: [], mapVeto: [], ownMapsKnown: true }, {})[0],
    "Jogar: sem histórico suficiente para ordenar");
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
  const lobby = steam => ({ levelDifference: -1, kdDifference: -0.1, spread: { smurfs: [] },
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

  const player = kd => ({ level: 15, stats: { kd, matches: 20, wins: 10 } });
  assert.ok(gc.summarizeLobby([player(1.5), player(1.5), player(1.5)]).strength >= 90);
  assert.equal(gc.summarizeLobby([player(1.5), {}, {}]).strength, null);
});

test("a player the GC matches 3+ levels above the shown level is a possible smurf, counted at that level", () => {
  const ok = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const team = (levels, cards = []) => levels.map((level, i) => ({ name: `P${i}`, level, steam: ok, card: cards[i] || null,
    stats: { kd: 0.95, matches: 20, wins: 10, kills: 190, deaths: 200 } }));
  const own = { roomId: "own", players: team([15, 15, 15, 15, 15]) };
  const room = { roomId: "room", players: team([15, 15, 14, 15, 11], [{}, {}, { matchmakingLevel: 15 }, {}, { matchmakingLevel: 20 }]) };
  const { own: mine, candidates } = gc.compareLobbies([own, room], "own");
  const lobby = { ...candidates[0], status: gc.assessRelativeLobby(candidates[0], mine) };
  assert.deepEqual(lobby.spread.smurfs.map(smurf => [smurf.name, smurf.gap, smurf.matched]), [["P4", 9, 20]]);
  const verdict = gc.challengeVerdict(lobby, mine);
  assert.equal(verdict.label, "Possível smurf");
  assert.match(verdict.reasons[0], /P4 nv 11 jogando como nv 20 na GC/);
});

test("Leetify and CSWatch: premade rooms, smurfs by FACEIT level or a distrusted account, Leetify in the Força", () => {
  const ok = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const id = n => `7656119800000000${n}`;
  const team = (levels, extra = []) => levels.map((level, i) => ({ name: `P${i}`, level, steamId: id(i), steam: ok,
    stats: { kd: 0.9, matches: 20, wins: 9, kills: 180, deaths: 200 }, ...(extra[i] || {}) }));
  const own = { roomId: "own", players: team([18, 18, 18, 18, 18]).map(player => ({ ...player, stats: { ...player.stats, kd: 1 } })) };
  // One public Leetify list links three players of the room.
  const stack = { roomId: "stack", players: team([18, 17, 18, 17, 18], [{ leetify: { mates: [id(1), id(2)] } }]) };
  const faceit = { roomId: "faceit", players: team([18, 18, 18, 18, 13], [{}, {}, {}, {}, { leetify: { faceit: 9 } }]) };
  const shady = { roomId: "shady", players: team([18, 18, 18, 18, 13], [{}, {}, {}, {}, { watch: { parts: { account_legitimacy: 30 } } }]) };
  const { own: mine, candidates } = gc.compareLobbies([own, stack, faceit, shady], "own");
  const byId = Object.fromEntries(candidates.map(lobby => [lobby.roomId, { ...lobby, status: gc.assessRelativeLobby(lobby, mine) }]));
  assert.equal(byId.stack.premade, 3);
  const careful = gc.challengeVerdict(byId.stack, mine);
  assert.deepEqual([careful.tone, careful.label], ["warn", "Boa, com cuidado"]);
  assert.ok(careful.notes.includes("Premade: 3 jogam juntos"));
  assert.match(gc.challengeVerdict(byId.faceit, mine).reasons[0], /P4 nv 13 com FACEIT 9/);
  assert.match(gc.challengeVerdict(byId.shady, mine).reasons[0], /P4 nv 13 com conta suspeita/);
  assert.equal(gc.compareLobbies([own, faceit], "own").candidates[0].premade, null);
  const base = { level: 15, stats: { kd: 1, matches: 20, wins: 10 } };
  const withLeetify = gc.skillScore({ ...base, leetify: { rating: 3, aim: 90 } });
  assert.deepEqual(withLeetify.basis, ["K/D", "Leetify"]);
  assert.ok(withLeetify.score > gc.skillScore(base).score);
  assert.deepEqual(gc.skillScore({ ...base, leetify: { missing: true } }).basis, ["K/D"]);
});

test("Força: a room needs all but one player scored; the user alone or a duo needs everyone", () => {
  const scored = { level: 18, stats: { kd: 1.2, wins: 12, losses: 8, matches: 20, kills: 240, deaths: 200 } };
  const unscored = { level: 18, stats: { kd: 1, wins: 1, losses: 1, matches: 2, kills: 20, deaths: 20 } };
  assert.ok(Number.isFinite(gc.summarizeLobby([scored]).strength));
  assert.equal(gc.summarizeLobby([scored, unscored]).strength, null);
  assert.ok(Number.isFinite(gc.summarizeLobby([scored, scored, scored, scored, unscored]).strength));
  assert.equal(gc.summarizeLobby([scored, scored, scored, unscored, unscored]).strength, null);
});

test("a room with a player the GC didn't answer for says so instead of a verdict", () => {
  const players = [...Array.from({ length: 4 }, () => ({ stats: { kd: 0.8 } })), { error: "A GC limitou as consultas (429)." }];
  const verdict = gc.challengeVerdict({ players, levelDifference: null, kdDifference: null }, null);
  assert.equal(verdict.label, "Sem dados");
  assert.equal(verdict.tone, "neutral");
  assert.deepEqual(verdict.reasons, ["1 jogador sem dados: A GC limitou as consultas (429)."]);
});

test("the verdict names a missing Steam key and past matches against the room", () => {
  const players = Array.from({ length: 5 }, () => ({ stats: { kd: 0.8 }, steam: { hoursOk: null, ageOk: null, noKey: true } }));
  const verdict = gc.challengeVerdict({ players, levelDifference: -1, kdDifference: -0.1, strengthDifference: -8,
    history: { matches: 3, wins: 2 } }, {});
  assert.equal(verdict.label, "Provável boa");
  assert.deepEqual(verdict.reasons, ["Nível -1,0", "K/D -0,10", "Nota do time -8", "Já enfrentamos: 2V 1D", "Sem chave Steam: contas não checadas"]);
});

test("one ranking, figures and map plan for every view; a much stronger Força is never a good room", () => {
  const steamOk = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const player = (name, kd, wins) => ({ name, level: 12, stats: { kd, wins: 6, losses: 4, matches: 10 }, steam: steamOk,
    form: Array.from({ length: 10 }, (_, i) => ({ won: i < wins })) });
  const players = [player("a", 0.8, 3), player("b", 0.9, 4), player("c", 1.4, 3), player("d", 0.85, 4), player("e", 0.7, 3)];
  const own = { players: [], summary: { averageLevel: 14, kd: 1 } };
  const room = overrides => ({ players, summary: { averageLevel: 12.4, kd: 0.92, strength: 40 }, status: "recommended",
    levelDifference: -1.2, kdDifference: -0.08, strengthDifference: -7, ...overrides });
  const facts = gc.lobbyFacts(room({ history: { matches: 3, wins: 2 } }));
  assert.deepEqual(facts.map(fact => [fact.label, fact.value, fact.delta ?? null, fact.tone]), [
    ["Nv", "12,4", "−1,2", "good"], ["K/D", "0,92", "−0,08", "good"], ["Nota do time", "40/100", "−7", "good"], ["Contas", "5/5", null, "good"],
    ["Forma", "34% · 50 registros", null, "good"], ["Destaque", "c 1,40", null, "bad"], ["Já enfrentamos", "2V 1D", null, "good"]]);
  // The figures leave the notes: only what lobbyFacts doesn't show stays there.
  assert.deepEqual(gc.challengeVerdict(room({ history: { matches: 1, wins: 0 } }), own).notes, []);
  const stronger = room({ status: "not-recommended", strengthDifference: 11 });
  assert.equal(gc.assessRelativeLobby({ ...stronger, spread: { smurfs: [] } }, own), "not-recommended");
  assert.deepEqual([gc.challengeVerdict(stronger, own).label, gc.challengeVerdict(stronger, own).notes], ["Arriscada", ["Jogam melhor que o nível"]]);
  const ranked = gc.rankLobbies([{ ...stronger, title: "warn" }, { ...room({ status: "not-recommended", levelDifference: 2, kdDifference: 0.2 }), title: "bad" },
    { ...room(), title: "good" }, { ...room(), players: players.slice(0, 4), title: "incomplete" }], own);
  assert.deepEqual(ranked.map(entry => entry.lobby.title), ["good", "warn", "bad"]);
  // Same verdict colour: the room in the level window comes before a room far below, whatever its win chance.
  const far = { ...room({ status: "not-recommended", levelDifference: -4 }), title: "far" };
  assert.equal(gc.lobbyVerdict(far, own).label, "Muito abaixo");
  assert.equal(gc.lobbyFacts(far)[0].tone, "");
  assert.deepEqual(gc.rankLobbies([far, { ...stronger, title: "warn" }], own).map(entry => entry.lobby.title), ["warn", "far"]);
  const loading = gc.lobbyVerdict({ ...room(), players: [...players.slice(0, 3), { id: "x" }, { id: "y" }] }, own);
  assert.equal(loading.label, "Analisando 3/5");
  assert.deepEqual(gc.mapPlan({ mapAdvantage: [{ map: "Nuke", edge: 0.137, ours: { map: "Nuke", winRate: 58, matches: 40, wins: 23 }, theirs: null }],
    maps: { most: { map: "Mirage", winRate: 61, matches: 90 }, worst: { map: "Train", winRate: 40, matches: 12 } }, mapVeto: ["Train"], ownMapsKnown: true }),
  { advantage: [{ map: "Nuke", edge: 14, ours: { map: "Nuke", winRate: 58, matches: 40 }, theirs: null }],
    playOrder: [{ map: "Nuke", edge: 14, ours: { map: "Nuke", winRate: 58, matches: 40 }, theirs: null }],
    theirBest: null, theirMost: { map: "Mirage", winRate: 61, matches: 90 },
    theirWorst: { map: "Train", winRate: 40, matches: 12 }, veto: ["Train"], ownKnown: true });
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

const ratedPlayer = (id, over = {}) => ({ id: String(id), gcId: String(id), rating: 2500, level: 15,
  stats: { kd: 1, matches: 20, wins: 10, losses: 10, kills: 300, deaths: 300 }, form: [], maps: { all: [] }, ...over });
const five = (first, over) => Array.from({ length: 5 }, (_, i) => ratedPlayer(first + i, over));

test("win chance: hidden until the model proves itself on matches it was not trained on", () => {
  const x = { rating: 0, kd: 0, form: 0, maps: 0 };
  // The higher rating wins `of10` in 10; the other figures say nothing.
  const matches = (count, of10) => Array.from({ length: count }, (_, i) => {
    const rating = i % 2 ? 1 : -1;
    return { id: String(1000 + i), won: (rating > 0) === (Math.floor(i / 2) % 10 < of10), x: { ...x, rating, kd: Math.floor(i / 20) % 2 ? 0.5 : -0.5 } };
  });
  const own = { players: five(1, { rating: 2650 }) };
  const room = { players: five(11) };
  assert.equal(gc.winChance(room, own, undefined), null);
  assert.deepEqual([gc.chanceModel([]).count, gc.chanceModel([]).proven, gc.chanceModel([]).goal], [0, false, 200]);
  // Few matches, or a favourite that wins half the time: no number, however long it learns.
  assert.equal(gc.chanceModel(matches(180, 8)).proven, false);
  const coin = gc.chanceModel(matches(400, 5));
  assert.deepEqual([coin.proven, coin.count, coin.tested], [false, 400, 340]);
  assert.equal(gc.winChance(room, own, coin), null);
  const good = gc.chanceModel(matches(260, 8));
  assert.deepEqual([good.proven, good.tested, good.accuracy], [true, 200, 80]);
  const chance = gc.winChance(room, own, good);
  assert.ok(chance.value > 65 && chance.value < 85 && chance.tone === "good" && chance.accuracy === 80 && chance.tested === 200);
  assert.equal(gc.winChance({ players: five(11, { rating: 2650 }) }, own, good).value, 50);
  assert.equal(gc.winChance({ players: five(11, { rating: 2800 }) }, own, good).tone, "bad");
  // A figure that points the wrong way is dropped, not turned around.
  assert.equal(gc.chanceModel(matches(260, 2)).weights.rating, 0);
  // A room without every rating has no chance; broken saved entries are skipped.
  assert.equal(gc.winChance({ players: [...five(11).slice(1), ratedPlayer(20, { rating: null })] }, own, good), null);
  assert.equal(gc.chanceModel([null, { id: "1", won: true }, { id: "2", won: true, x: { rating: 1 } }]).count, 0);
});

test("a player is put back to before the match, so its result can't leak into the prediction", () => {
  const player = ratedPlayer(1, { rating: 2530, form: [{ id: "7", won: true, ratingDiff: 12, map: "Nuke" }, { id: "8", won: true, ratingDiff: 20, map: "Mirage" }, { id: "9", won: false, ratingDiff: -5, map: "Nuke" }],
    maps: { all: [{ map: "Mirage", wins: 6, matches: 10 }, { map: "Nuke", wins: 1, matches: 4 }] } });
  const before = gc.beforeMatch(player, "8", { kills: 20, deaths: 10 });
  assert.equal(before.rating, 2515);
  assert.deepEqual(before.form.map(match => match.id), ["7"]);
  assert.deepEqual([before.stats.matches, before.stats.wins, before.stats.kills, before.stats.deaths], [19, 9, 280, 290]);
  assert.deepEqual(before.maps.all, [{ map: "Mirage", wins: 5, matches: 9 }, { map: "Nuke", wins: 1, matches: 4 }]);
  assert.equal(player.stats.matches, 20);
  assert.equal(gc.beforeMatch(player, "50", { kills: 1, deaths: 1 }), null);
  assert.equal(gc.beforeMatch(player, "8", null), null);
  assert.equal(gc.beforeMatch({ ...player, form: [{ id: "8", won: true, ratingDiff: null }] }, "8", { kills: 1, deaths: 1 }), null);
});

test("full rooms are logged once and settled by the first match 3 of the 5 agree on", () => {
  const played = [{ id: "50", won: true }];
  const room = { players: five(1, { form: played }) };
  const { log, changed } = gc.logRooms([], [room, { players: five(1).slice(0, 4) }, { players: five(21, { rating: null, form: played }) }], 1000);
  assert.deepEqual([changed, log.map(entry => [entry.key, entry.after])], [true, [["1,2,3,4,5", 50]]]);
  // Seen again with better numbers: the first snapshot stays.
  const again = gc.logRooms(log, [{ players: five(1, { form: played, rating: 3000 }) }], 2000);
  assert.deepEqual([again.changed, again.log[0].team.rating], [false, 2500]);
  const forms = (ids, matches) => new Map(ids.map(id => [id, matches]));
  const later = [...played, { id: "60", won: false }, { id: "61", won: true }];
  assert.deepEqual(gc.playedRooms(log, forms(["1", "2"], later)), []);
  assert.deepEqual(gc.playedRooms(log, forms(["1", "2", "3"], played)), []);
  assert.deepEqual(gc.playedRooms(log, forms(["1", "2", "3"], later)), [{ id: "60", won: false, key: "1,2,3,4,5" }]);
  assert.deepEqual(gc.logRooms(log, [], 1000 + 13 * 3_600_000), { log: [], changed: true });
});

test("balanced high-level lobby does not falsely flag typical players as bad Destaque", () => {
  const steamOk = { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const player = (name, kd, matches = 20) => ({
    name, level: 20, rating: 2900,
    stats: { kd, matches, wins: 10, losses: 10, kills: Math.round(kd * matches * 15), deaths: matches * 15 },
    steam: steamOk
  });
  const own = { roomId: "own", players: [1, 2, 3, 4, 5].map(i => player(`O${i}`, 1.22)) };
  const balanced = { roomId: "bal", players: [1, 2, 3, 4, 5].map(i => player(`B${i}`, 1.23)) };
  const { candidates } = gc.compareLobbies([own, balanced], "own");
  const facts = gc.lobbyFacts(candidates[0]);
  const star = facts.find(f => f.key === "star");
  assert.equal(star.tone, "");
  const ratingFact = facts.find(f => f.key === "rating");
  assert.deepEqual([ratingFact.label, ratingFact.value, ratingFact.delta], ["Rating", "2900", "±0"]);
  // Small K/D edge (< 0.15) does not mark "Evitar" when our rating & strength are ahead.
  assert.equal(gc.challengeVerdict({ ...candidates[0], levelDifference: 0.1, kdDifference: 0.11, ratingDifference: -40, strengthDifference: -3 }, own).label, "Arriscada");
});

test("hit rate reports the Brier score and how often the favourite won", () => {
  const accuracy = gc.verdictAccuracy([{ won: true, chance: 70, tone: "good", label: "Boa" }, { won: false, chance: 60, tone: "good", label: "Boa" },
    { won: true, chance: 50, tone: "warn", label: "Atenção" }, { won: false, chance: 30, tone: "bad", label: "Evitar" }]);
  assert.equal(accuracy.brier, 0.197);
  assert.deepEqual(accuracy.favourite, { matches: 3, rate: 67 });
  assert.equal(gc.verdictAccuracy([]).brier, null);
});

test("recent team form counts a shared match once; a shared streak is not counted five times", () => {
  const team = (roomId, won) => ({ roomId, players: Array.from({ length: 5 }, (_, index) => ({
    id: `${roomId}-${index}`, level: 18, stats: { kd: 1, matches: 10, wins: 5, losses: 5, kills: 100, deaths: 100 },
    form: Array.from({ length: 10 }, (_, match) => ({ id: `${roomId}-${match}`, won }))
  })) });
  const compared = gc.compareLobbies([team("ours", true), team("theirs", false)], "ours");
  assert.equal(compared.candidates[0].formDifference, -0.5);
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
  const player = { level: 15, stats: { kd: 1, matches: 30, wins: 15 }, monthStats: { matches: 2 },
    monthDetail: { adr: 140, kast: 95 }, prevMonth: { detail: { adr: 70, kast: 65 } } };
  const early = gc.skillScore(player).score;
  assert.ok(early < gc.skillScore({ ...player, prevMonth: null }).score);
  // With 5+ matches this month, this month counts.
  assert.equal(gc.skillScore({ ...player, monthStats: { matches: 5 } }).score, gc.skillScore({ ...player, prevMonth: null }).score);
});
test("veto plan: worst map first, never-played maps count as 50 % and are flagged as low sample", () => {
  const player = (...maps) => ({ maps: { all: maps.map(([map, wins, matches]) => ({ map, wins, matches })) } });
  const plan = gc.vetoPlan([player(["Dust2", 12, 37], ["Inferno", 77, 134])], [player(["Dust2", 14, 32], ["Inferno", 26, 48], ["Nuke", 9, 10])],
    ["de_inferno", "de_dust2", "de_nuke", "de_cbble"]);
  assert.deepEqual(plan.map(entry => entry.map), ["Nuke", "Dust2", "Cbble", "Inferno"]);
  assert.deepEqual(plan[0], { map: "Nuke", ours: null, theirs: { map: "Nuke", winRate: 90, matches: 10 }, lowSample: true, edge: -27 });
  assert.equal(plan[1].lowSample, false);
  assert.equal(plan[2].edge, 0);
  assert.equal(gc.vetoPlan([{}], [player(["Nuke", 1, 2])], ["de_nuke"]), null);
});

test("statistics audit (2026-12-27): the map gap is two-sided, small samples and gaps don't shout", () => {
  const record = (map, wins, matches) => ({ map, wins, matches });
  const team = (roomId, all) => ({ roomId, players: Array.from({ length: 5 }, (_, i) => ({ id: `${roomId}${i}`, name: `${roomId}${i}`, level: 15,
    stats: { kd: 1, matches: 20, wins: 10, losses: 10, kills: 300, deaths: 300 }, maps: { all } })) });
  // One great map among bad ones: the veto takes it, so the chance must not go up.
  const own = team("own", [record("Mirage", 9, 10), record("Nuke", 2, 10), record("Inferno", 3, 10)]);
  const { candidates: [room] } = gc.compareLobbies([own, team("room", [record("Mirage", 5, 10), record("Nuke", 6, 10), record("Inferno", 6, 10)])], "own");
  assert.ok(room.mapPick.edge > 0);
  const rated = team => gc.teamSnapshot(team.players.map(player => ({ ...player, rating: 2500 })));
  assert.ok(gc.teamGaps(rated(own), rated(room)).maps < 0);
  // 5 of 5 on a rare map is no "best map" while another has a real sample.
  assert.equal(gc.teamMaps([{ maps: { all: [record("Train", 6, 6), record("Mirage", 30, 50)] } }], null, 1).best.map, "Mirage");
  // A stray special-queue map (1 in 200) isn't part of the pool.
  const played = Array.from({ length: 199 }, (_, i) => ({ map: ["Mirage", "Nuke", "Inferno", "Ancient", "Anubis"][i % 5] }));
  assert.equal(gc.activeMapPool([{ form: [...played, { map: "Overpass" }] }]).has("Overpass"), false);
  // K/D +0.02 is noise: no colour. +0.10 favours the room.
  const tone = kd => gc.lobbyFacts({ players: [], summary: { kd: 1 }, kdDifference: kd })[0].tone;
  assert.deepEqual([tone(0.02), tone(0.1), tone(-0.1)], ["", "bad", "good"]);
});

test("teammate report: play, bans with their reason, account doubts and what the user knows of the player", () => {
  const steam = { v: 2, hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 };
  const watch = { parts: { community_reports: 100 }, factors: [] };
  const good = ratedPlayer(1, { steam, watch, stats: { kd: 1.3, matches: 30, wins: 15, losses: 15, kills: 390, deaths: 300 } });
  const clean = gc.teammateReport(good);
  assert.match(clean.game.text, /^(Bom|Muito bom) · K\/D 1,30 em 30 partidas$/);
  assert.deepEqual([clean.game.tone, clean.account.text, clean.past, clean.alert, clean.tone], ["good", "Sem ban conhecido", null, false, "good"]);
  const banned = factor => gc.teammateReport({ ...good, watch: { ...watch, factors: [factor] } }).account;
  assert.deepEqual(banned("Banned on FACEIT for playing on a smurf since 20 Oct 2026"), { text: "Ban na FACEIT por smurf (2026)", tone: "bad" });
  assert.equal(banned("Banned on FACEIT for toxic behaviour").text, "Ban na FACEIT por ofensas");
  assert.equal(banned("Banned on FACEIT for something else since 1 Jan 2025").text, "Ban na FACEIT por something else (2025)");
  assert.equal(banned("No country set").text, "Sem ban conhecido");
  const fresh = gc.teammateReport({ ...good, steam: { ...steam, ageOk: false, ageDays: 40 } });
  assert.deepEqual([fresh.account.text, fresh.tone, fresh.alert], ["Conta nova: 40 dias", "warn", false]);
  // The user's own thumbs down is an alert whatever the figures say.
  const marked = gc.teammateReport(good, { annotation: "negative", together: { matches: 3, wins: 1 } });
  assert.deepEqual([marked.past.text, marked.alert, marked.tone], ["Você marcou negativo na GC · 1V 2D juntos nas suas últimas partidas", true, "bad"]);
  // Nothing is claimed before it was checked.
  assert.equal(gc.teammateReport({ ...good, steam: { hoursOk: null, ageOk: null, pending: true }, watch: undefined }).account.text, "Checando…");
  assert.equal(gc.teammateReport({ ...good, steam: { noKey: true }, watch: undefined }).account.text, "Bans não checados: falta a chave Steam");
  assert.equal(gc.teammateReport({ id: "9", name: "x" }).game.text, "Analisando…");
  const me = { gcId: "1", form: [{ id: "50", won: true }, { id: "51", won: false }, { id: "52", won: true }] };
  const rosters = new Map([["50", [["1", "2"], ["8", "9"]]], ["51", [["8", "9"], ["2", "1"]]], ["52", [["1", "3"], ["2", "9"]]]]);
  assert.deepEqual(gc.togetherHistory(me, "2", rosters), { matches: 2, wins: 1 });
  assert.equal(gc.togetherHistory(me, "8", rosters), null);
});

test("hit rate: a room seen again after the match keeps the verdict from before it; only five-player rooms count", () => {
  const room = (last, size = 5) => ({ title: "Sala", players: Array.from({ length: size }, (_, i) => ({ gcId: String(100 + i), form: [{ id: String(last), won: true }] })) });
  const own = form => ({ players: [{ gcId: "1", form }] });
  const before = [{ id: "50", won: true }];
  let log = gc.logVerdicts([], [{ lobby: room(40), verdict: { tone: "good", label: "Boa para desafiar" } }], own(before), 1000);
  // The room is back on the list with match 61 already in its figures; the user's own data is still the old one.
  log = gc.logVerdicts(log, [{ lobby: room(61), verdict: { tone: "bad", label: "Evitar" } }], own(before), 2000);
  const rosters = new Map([["61", [["1"], ["100", "101", "102", "103", "104"]]]]);
  const settled = gc.settleVerdicts(log, [], own([...before, { id: "61", won: false, map: "Mirage" }]).players, rosters, 3000);
  assert.deepEqual(settled.results.map(result => result.label), ["Boa para desafiar"]);
  assert.deepEqual(gc.logVerdicts([], [{ lobby: room(40, 8), verdict: { tone: "good", label: "Boa para desafiar" } }], own(before), 1000), []);
});

test("a verdict given before every account was checked says so, and a ban found later turns it into Evitar", () => {
  const ok = { stats: { kd: 1 }, steam: { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 } };
  const verdict = steam => gc.challengeVerdict({ players: [ok, ok, ok, ok, { ...ok, steam }], levelDifference: 0.6, kdDifference: 0.02 }, { id: "own" });
  for (const steam of [{ pending: true }, { noKey: true }]) {
    assert.deepEqual([verdict(steam).label, verdict(steam).notes[0]], ["Equilibrada", "K/D quase igual · falta checar 1 conta"]);
  }
  assert.equal(verdict(ok.steam).notes[0], "K/D quase igual");
  assert.equal(verdict({ ...ok.steam, gameBans: 1 }).label, "Evitar");
});

test("a room with an official account is never recommended, even with good figures or a player without data", () => {
  const card = gc.parsePlayerCard({ level: 20, verified: true, isOfficial: true, isPro: false });
  assert.deepEqual([card.official, gc.isOfficial({ card })], [true, true]);
  const ok = { stats: { kd: 0.8 }, steam: { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0 }, card: { verified: true, official: false } };
  const room = (...rest) => ({ status: "recommended", players: [ok, ok, ok, ...rest], levelDifference: -0.5, kdDifference: -0.1 });
  assert.equal(gc.challengeVerdict(room(ok, ok), { id: "own" }).tone, "good");
  const verdict = gc.challengeVerdict(room({ name: "fer", error: "429", card }, ok), { id: "own" });
  assert.deepEqual([verdict.tone, verdict.label, verdict.notes], ["bad", "Evitar · Pro player", ["Conta oficial: fer"]]);
  const banned = { ...ok, name: "X", steam: { ...ok.steam, gameBans: 1 } };
  assert.deepEqual(gc.challengeVerdict(room({ ...ok, name: "fer", card }, banned), { id: "own" }).notes,
    ["Conta oficial: fer", "Com alerta: X (1 banimento em jogo)"]);
  assert.equal(gc.assessRelativeLobby({ ...room({ ...ok, card }, ok), spread: null }, { id: "own" }), "not-recommended");
});
