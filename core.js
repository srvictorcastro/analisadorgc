(function (root) {
  "use strict";
  function number(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (value == null || String(value).trim() === "") return NaN;
    const text = String(value).trim().replace(/\s/g, "");
    const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") :
      /^\d{1,3}(?:\.\d{3})+$/.test(text) ? text.replace(/\./g, "") : text;
    return Number(normalized);
  }
  // Rates (K/D, ADR, KAST, HS%) are never thousands: a dot is always the decimal point, so "1.250" is 1.25.
  function rate(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (value == null || String(value).trim() === "") return NaN;
    const text = String(value).trim().replace(/\s/g, "").replace("%", "");
    return Number(text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text);
  }
  function monthKeys(now = new Date()) {
    return [-1, 0].map(offset => {
      const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    });
  }
  function parseMonth(data) {
    const source = data?.data && !data.matches && !data.stat ? data.data : data;
    const matches = source?.matches;
    const stats = Array.isArray(source?.stat) ? Object.fromEntries(source.stat.map(item => [String(item.stat).toLowerCase(), item.value])) : {};
    const wins = number(matches?.wins ?? matches?.win);
    const losses = number(matches?.loss ?? matches?.losses);
    let kills = number(stats.matou ?? stats.kills);
    let deaths = number(stats.morreu ?? stats.deaths);
    // A month without matches (e.g. the 1st) may come without kill and death totals: it counts as zero.
    if (wins === 0 && losses === 0 && Number.isNaN(kills) && Number.isNaN(deaths)) kills = deaths = 0;
    if (![wins, losses, kills, deaths].every(n => Number.isInteger(n) && n >= 0)) return null;
    return { wins, losses, kills, deaths, matches: wins + losses };
  }
  function mapName(value) {
    if (typeof value !== "string" || !value.trim()) return null;
    const name = value.trim().replace(/^(?:de|cs|ar)_/i, "").replace(/_/g, " ").slice(0, 40);
    return name.charAt(0).toUpperCase() + name.slice(1);
  }
  function winValue(value) {
    if (typeof value === "boolean") return value;
    if (value === 1 || value === "1") return true;
    if (value === 0 || value === "0") return false;
    return null;
  }
  // GC stat lists are [{ stat: "KDR", value: "0.75" }, { stat: "HS%", value: "25%" }, …]; names vary in case and symbols.
  function readStats(list) {
    if (!Array.isArray(list)) return null;
    const values = {};
    for (const item of list) {
      const key = String(item?.stat ?? "").toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");
      const value = rate(item?.value);
      if (key && Number.isFinite(value) && !(key in values)) values[key] = value;
    }
    const pick = (...keys) => keys.map(key => values[key]).find(Number.isFinite) ?? null;
    return { kd: pick("kdr", "kd"), adr: pick("adr"), kast: pick("kast"), hs: pick("hs", "headshot", "headshots"),
      firstKills: pick("firstkills", "firstkill"), multiKills: pick("multikills", "multikill") };
  }
  const isStatList = value => Array.isArray(value) && value.some(item => item && typeof item === "object" && "stat" in item && "value" in item);
  // /api/box/init/{id} → lastMatches (oldest first; the newest has the highest id) and playerInfo.rating.
  function boxMatches(data) {
    const list = (Array.isArray(data?.lastMatches) ? data.lastMatches : []).filter(match => match?.id != null);
    const ordered = list.every(match => Number.isFinite(number(match.id))) ? [...list].sort((a, b) => number(a.id) - number(b.id)) : list;
    return ordered.map(match => {
      const ratingDiff = number(match.ratingDiff);
      return { id: String(match.id), map: mapName(match.map), ratingDiff: Number.isFinite(ratingDiff) ? ratingDiff : null,
        won: winValue(match.win) ?? (Number.isFinite(ratingDiff) && ratingDiff !== 0 ? ratingDiff > 0 : null) };
    });
  }
  function latestMatchRef(data) {
    return boxMatches(data).at(-1) || null;
  }
  // Results of the last matches, oldest to newest, for the "form" strip.
  function recentForm(data) {
    return boxMatches(data).slice(-10).map(({ id, won, ratingDiff, map }) => ({ id, won, ratingDiff, map }));
  }
  function playerRating(data) {
    const rating = number(data?.playerInfo?.rating);
    return Number.isFinite(rating) && rating > 0 ? rating : null;
  }
  // The profile's Rating box (/api/box/init) shows the last match as a stat list — KDR, ADR, KAST%, HS%… —
  // in the same { stat, value } shape as the monthly history.
  function lastMatchStats(data) {
    let list = [data?.stat, data?.stats, data?.lastMatch?.stat, data?.lastMatch?.stats, data?.matchStats].find(isStatList);
    if (!list) {
      const visit = (value, depth) => {
        if (list || !value || typeof value !== "object" || depth > 3) return;
        if (isStatList(value)) { list = value; return; }
        for (const [key, child] of Object.entries(value)) if (key !== "playerInfo" && key !== "lastMatches") visit(child, depth + 1);
      };
      visit(data, 0);
    }
    const stats = readStats(list);
    return stats && Number.isFinite(stats.kd) && stats.kd >= 0 ? stats : null;
  }
  // Extra monthly figures (ADR, HS%, KAST%) when the history response carries them.
  function monthDetails(data) {
    const source = data?.data && !data.matches && !data.stat ? data.data : data;
    return readStats(source?.stat);
  }
  function statValue(sources, pattern, parse = number) {
    for (const source of sources) {
      if (!source || typeof source !== "object") continue;
      for (const [key, value] of Object.entries(source)) {
        const parsed = parse(value);
        if (pattern.test(key) && Number.isFinite(parsed) && parsed >= 0) return parsed;
      }
    }
    return NaN;
  }
  const entryId = item => String(item?.player?.id ?? item?.idplayer ?? item?.player_id ?? item?.id ?? "");
  // /lobby/partida/{matchId}/1 → jogos.players.team_a / team_b; returns the given player's line.
  function matchPlayerStats(data, playerId) {
    const teams = [data?.jogos?.players?.team_a, data?.jogos?.players?.team_b, data?.data?.teamA?.players, data?.data?.teamB?.players];
    const entry = teams.filter(Array.isArray).flat().find(item => entryId(item) === String(playerId));
    if (!entry) return null;
    const sources = [entry, entry.stats, entry.stat, entry.player];
    const kills = statValue(sources, /^(?:nb_?)?kills?$|^matou$|^abates$/i);
    const deaths = statValue(sources, /^(?:nb_?)?deaths?$|^morreu$|^mortes$/i);
    const counted = Number.isInteger(kills) && Number.isInteger(deaths);
    const kd = counted ? (deaths === 0 ? kills : kills / deaths) : statValue(sources, /^kdr$|^kd$/i, rate);
    if (!Number.isFinite(kd)) return null;
    return { kd, kills: counted ? kills : null, deaths: counted ? deaths : null };
  }
  // The two line-ups of a match scoreboard as GC ids, for "already played against them".
  function matchTeams(data) {
    const sides = [[data?.jogos?.players?.team_a, data?.data?.teamA?.players], [data?.jogos?.players?.team_b, data?.data?.teamB?.players]]
      .map(lists => lists.find(Array.isArray)?.map(entryId).filter(id => /^\d+$/.test(id)) || []);
    return sides.every(side => side.length) ? sides : null;
  }
  // Past matches between the user's team and a room: every recent match of a user's player (from their "form",
  // with the result) whose other side had a player of this room. rosters: match id → [teamA ids, teamB ids].
  function rivalHistory(ownPlayers, roomPlayers, rosters) {
    const rivals = new Set(roomPlayers.map(player => String(player.gcId ?? "")).filter(Boolean));
    const seen = new Map();
    for (const player of ownPlayers) {
      const id = String(player.gcId ?? "");
      for (const match of player.form || []) {
        const teams = match?.id != null && rosters.get(String(match.id));
        if (!id || !teams || seen.has(String(match.id)) || typeof match.won !== "boolean") continue;
        const other = teams[0].includes(id) ? teams[1] : teams[1].includes(id) ? teams[0] : null;
        const faced = other?.filter(rival => rivals.has(rival)) || [];
        if (faced.length) seen.set(String(match.id), { won: match.won, faced: faced.length, map: match.map || null });
      }
    }
    const matches = [...seen.values()];
    return matches.length ? { matches: matches.length, wins: matches.filter(match => match.won).length } : null;
  }
  // /api/box/history/{id}/maps → one item per match with map and win. Best and worst map by win rate,
  // preferring maps with at least 5 matches (then 2) so a single game doesn't decide it.
  function mapStats(list) {
    if (!Array.isArray(list)) return null;
    const maps = new Map();
    for (const match of list) {
      const map = mapName(match?.map);
      if (!map) continue;
      const entry = maps.get(map) || { map, matches: 0, wins: 0 };
      entry.matches++;
      if (winValue(match.win)) entry.wins++;
      maps.set(map, entry);
    }
    const entries = [...maps.values()].map(entry => ({ ...entry, winRate: Math.round(entry.wins / entry.matches * 100) }));
    if (!entries.length) return null;
    const pool = [5, 2, 1].map(min => entries.filter(entry => entry.matches >= min)).find(group => group.length >= 2) || entries;
    pool.sort((a, b) => b.winRate - a.winRate || b.matches - a.matches);
    const all = [...entries].sort((a, b) => b.matches - a.matches);
    return { best: pool[0], worst: pool.length > 1 ? pool[pool.length - 1] : null, mostPlayed: all[0], matches: list.length, all };
  }
  // A team's record per map pools every player's matches (teammates' shared games count once per player). Maps are
  // ranked by the win rate shrunk toward 50% by 5 matches, so 2 wins in 2 games don't beat 30 in 50; the raw win
  // rate is what gets shown. Needs map history from minPlayers players (3 for a room; the user's team, often still
  // filling up, needs 1). pool (optional): only these maps count. most: the most played map; worst: the weakest of
  // the maps played 5+ times (else 2+).
  const SHRINK = 5;
  const shrunk = entry => entry ? (entry.wins + SHRINK / 2) / (entry.matches + SHRINK) : 0.5;
  const regulars = ranked => [5, 2].map(min => ranked.filter(entry => entry.matches >= min)).find(group => group.length) || [];
  function teamMaps(players, pool = null, minPlayers = 3) {
    const withMaps = players.filter(player => Array.isArray(player.maps?.all) && player.maps.all.length);
    if (withMaps.length < minPlayers) return null;
    const maps = new Map();
    for (const player of withMaps) {
      for (const entry of player.maps.all) {
        const map = mapName(entry?.map);
        if (!map || !(entry.matches > 0) || !(entry.wins >= 0) || (pool && !pool.has(map))) continue;
        const total = maps.get(map) || { map, matches: 0, wins: 0, players: 0 };
        total.matches += entry.matches;
        total.wins += Math.min(entry.wins, entry.matches);
        total.players++;
        maps.set(map, total);
      }
    }
    const mapScore = entry => {
      const base = shrunk(entry);
      const coverage = withMaps.length > 0 ? Math.min(1, entry.players / withMaps.length) : 1;
      const weight = 0.85 + 0.15 * coverage;
      return base * weight + 0.5 * (1 - weight);
    };
    const ranked = [...maps.values()].map(entry => ({ ...entry, winRate: Math.round(entry.wins / entry.matches * 100) }))
      .sort((a, b) => mapScore(b) - mapScore(a) || b.matches - a.matches);
    if (!ranked.length) return null;
    const usual = regulars(ranked);
    return { best: [10, 5, 1].map(min => ranked.find(entry => entry.matches >= min)).find(Boolean), ranked, players: withMaps.length,
      most: [...ranked].sort((a, b) => b.matches - a.matches)[0], worst: usual.length > 1 ? usual.at(-1) : null };
  }
  // Every map the user's team plays (5+ pooled matches, else 2+) against a room, best first: edge = our shrunk win
  // rate minus theirs. A map the room never plays counts as 50% for them.
  function mapEdges(ours, theirs) {
    if (!ours || !theirs) return [];
    return regulars(ours.ranked).map(entry => {
      const rival = theirs.ranked.find(other => other.map === entry.map) || null;
      return { map: entry.map, ours: entry, theirs: rival, edge: shrunk(entry) - shrunk(rival) };
    }).sort((a, b) => b.edge - a.edge);
  }
  // The single map to play against a room: the widest edge.
  function mapMatchup(ours, theirs) {
    return mapEdges(ours, theirs)[0] || null;
  }
  // Maps to veto against a room: the 3 with the worst gap for the user's team, among maps either side played 2+
  // times, leaving out the maps to play (a pick, or a list of picks), and only where the room is ahead.
  function mapVeto(ours, theirs, exclude = []) {
    if (!ours || !theirs) return [];
    const skip = new Set([].concat(exclude || []).map(item => item?.map ?? item));
    const names = new Set([...ours.ranked, ...theirs.ranked].filter(entry => entry.matches >= 2).map(entry => entry.map));
    const find = (team, map) => team.ranked.find(entry => entry.map === map) || null;
    return [...names].filter(map => !skip.has(map))
      .map(map => ({ map, edge: shrunk(find(ours, map)) - shrunk(find(theirs, map)) })).filter(entry => entry.edge < 0)
      .sort((a, b) => a.edge - b.edge).slice(0, 3).map(entry => entry.map);
  }
  // The veto screen: the maps still open (names as the GC writes them, "de_dust2"), worst for the user's team first.
  // edge = our shrunk win rate minus theirs, in points; a map a team never played counts as 50% for it. lowSample:
  // a team with under 5 matches there. Null until both teams have some map history.
  function vetoPlan(ourPlayers, theirPlayers, names) {
    const ours = teamMaps(ourPlayers, null, 1);
    const theirs = teamMaps(theirPlayers, null, 1);
    if (!ours || !theirs) return null;
    const find = (team, map) => team.ranked.find(entry => entry.map === map) || null;
    return [...new Set(names.map(mapName).filter(Boolean))].map(map => {
      const [mine, rival] = [find(ours, map), find(theirs, map)];
      return { map, gap: shrunk(mine) - shrunk(rival), ours: mapFigure(mine), theirs: mapFigure(rival),
        lowSample: Math.min(mine?.matches || 0, rival?.matches || 0) < 5 };
    }).sort((a, b) => a.gap - b.gap).map(({ gap, ...entry }) => ({ ...entry, edge: Math.round(gap * 100) || 0 }));
  }
  // The maps the GC plays now, read from the maps of everybody's recent matches on the page, so maps that left the
  // pool drop out of the team figures; a map in under 1% of them (a stray special queue) is out too. Needs 30+ recent
  // matches and 5+ maps; otherwise no filter.
  function activeMapPool(players) {
    const recent = players.flatMap(player => Array.isArray(player.form) ? player.form : []).map(match => mapName(match?.map)).filter(Boolean);
    const counts = new Map();
    for (const map of recent) counts.set(map, (counts.get(map) || 0) + 1);
    const pool = new Set([...counts].filter(([, count]) => count >= recent.length / 100).map(([map]) => map));
    return recent.length >= 30 && pool.size >= 5 ? pool : null;
  }
  // Every eligible map is ordered from the best matchup for us to the worst. The room's strongest map is separate.
  const mapFigure = entry => entry ? { map: entry.map, winRate: entry.winRate, matches: entry.matches } : null;
  const mapEdgeFigure = entry => ({ map: entry.map, edge: Math.round(entry.edge * 100),
    ours: mapFigure(entry.ours), theirs: mapFigure(entry.theirs) });
  function mapPlan(lobby) {
    return { advantage: (lobby.mapAdvantage || []).map(mapEdgeFigure),
      playOrder: (lobby.mapOrder || lobby.mapAdvantage || []).map(mapEdgeFigure),
      theirBest: mapFigure(lobby.maps?.best), theirMost: mapFigure(lobby.maps?.most), theirWorst: mapFigure(lobby.maps?.worst), veto: lobby.mapVeto || [],
      ownKnown: lobby.ownMapsKnown === true };
  }
  // Short map lines shared by the floating panel, the popup and the strip's tooltip.
  function mapNotes(lobby, own) {
    const plan = mapPlan(lobby);
    const notes = [];
    if (plan.playOrder.length) notes.push(`Jogar (melhor → pior): ${plan.playOrder.map((entry, index) =>
      `${index + 1}. ${entry.map} ${entry.edge > 0 ? "+" : entry.edge < 0 ? "−" : "±"}${Math.abs(entry.edge)}`).join(", ")}`);
    else if (own && plan.ownKnown && lobby.maps) notes.push("Jogar: sem histórico suficiente para ordenar");
    if (plan.theirBest) notes.push(`Melhor deles: ${plan.theirBest.map} ${plan.theirBest.winRate}% (${plan.theirBest.matches} registros)`);
    const theirs = [plan.theirMost && `mais jogam ${plan.theirMost.map} ${plan.theirMost.winRate}%`,
      plan.theirWorst && plan.theirWorst.map !== plan.theirMost?.map && `pior ${plan.theirWorst.map} ${plan.theirWorst.winRate}%`].filter(Boolean);
    if (theirs.length) notes.push(`Deles: ${theirs.join(", ")}`);
    if (plan.veto.length) notes.push(`Vetar: ${plan.veto.join(", ")}`);
    if (!notes.length && own) notes.push("Mapas: sem histórico suficiente");
    return notes;
  }
  const ROLES = { entry_fragger: "Entry fragger", entry: "Entry fragger", awper: "AWP", awp: "AWP", sniper: "AWP",
    support: "Suporte", suporte: "Suporte", lurker: "Lurker", igl: "IGL", in_game_leader: "IGL", rifler: "Rifler", anchor: "Âncora",
    beginner: "Iniciante" };
  // /api/player-card/{id} → level, verified, isPrime, mainRole and the month's KDR/ADR/KAST%.
  function parsePlayerCard(data) {
    if (!data || typeof data !== "object") return null;
    const flag = value => typeof value === "boolean" ? value : value === 1 || value === "1" ? true : value === 0 || value === "0" ? false : null;
    const role = String(data.mainRole?.role ?? "").toLowerCase();
    const level = number(data.level);
    return { level: Number.isInteger(level) && level >= 1 && level <= 100 ? level : null,
      verified: flag(data.verified), prime: flag(data.isPrime), calibrating: flag(data.isCalibrating),
      subscription: typeof data.subscription === "string" && data.subscription ? data.subscription.slice(0, 20) : null,
      role: ROLES[role] || (role ? role.replace(/_/g, " ").slice(0, 24) : null), stats: readStats(data.stats),
      // The GC's own view of the player (confirmed live 2026-11-12): matchmakingLevel is the level the matchmaking
      // uses, often 1–2 above the shown level and far above it on a smurf (a level 11 matched as 20); firepower and
      // teamwork follow the rating (correlation 0.95–0.98); isMajorPlayer / isPro mark professional players.
      matchmakingLevel: Number.isInteger(number(data.matchmakingLevel)) && number(data.matchmakingLevel) >= 1 && number(data.matchmakingLevel) <= 100 ? number(data.matchmakingLevel) : null,
      firepower: Number.isFinite(Number(data.firepower)) ? Math.round(Number(data.firepower)) : null,
      teamwork: Number.isFinite(Number(data.teamwork)) ? Math.round(Number(data.teamwork)) : null,
      major: flag(data.isMajorPlayer), pro: flag(data.isPro),
      // The GC's official account, given to pro players: fer has it, with isPro false (read live 2026-12-31).
      official: flag(data.isOfficial) };
  }
  function combineMonths(months) {
    if (!months.length || months.some(month => !month)) return null;
    const total = months.reduce((sum, month) => ({
      wins: sum.wins + month.wins, losses: sum.losses + month.losses,
      kills: sum.kills + month.kills, deaths: sum.deaths + month.deaths,
      matches: sum.matches + month.matches
    }), { wins: 0, losses: 0, kills: 0, deaths: 0, matches: 0 });
    // No deaths: K/D is the kills, as on the GC scoreboard (never Infinity, which would drop the player from every average).
    total.kd = total.deaths === 0 ? (total.kills === 0 ? null : total.kills) : total.kills / total.deaths;
    total.eligible = total.matches > 0 && total.kd !== null && total.kd < 1 && total.losses > total.wins;
    return total;
  }
  function assessLobby(players) {
    if (players.length < 5 || players.some(player => player.error || !player.stats || player.stats.matches === 0 || player.stats.kd === null)) return "unknown";
    if (players.some(player => !player.stats.eligible || player.steam?.hoursOk === false || player.steam?.ageOk === false)) return "not-recommended";
    if (players.some(player => !hoursPass(player.steam) || !agePass(player.steam))) return "unknown";
    return "recommended";
  }
  // Hours or account age hidden by the player's Steam privacy (restricted playtime or a private profile) are no
  // warning sign by themselves, so they count as checked. Real figures still fail when they are low.
  function hoursPass(steam) {
    return steam?.hoursOk === true || (steam?.hoursOk == null && steam?.hoursHidden === true);
  }
  function agePass(steam) {
    return steam?.ageOk === true || (steam?.ageOk == null && steam?.privateProfile === true);
  }
  function extractSteamId(html) {
    return html.match(/steamId64\s*:\s*["'](\d{17})["']/i)?.[1] ||
      html.match(/steamcommunity\.com\/profiles\/(\d{17})/i)?.[1] || null;
  }
  function extractGcLevel(html) {
    const match = html.match(/gc-featured-level-(\d{1,3})\b/i) ||
      html.match(/badge-level-value[^>]*>\s*(\d{1,3})\s*</i);
    const level = Number(match?.[1]);
    return Number.isInteger(level) && level >= 1 && level <= 100 ? level : null;
  }
  const effectiveLevelOf = player => {
    const shown = Number.isInteger(player?.level) && player.level > 0 ? player.level : null;
    const matched = Number.isInteger(player?.card?.matchmakingLevel) && player.card.matchmakingLevel > 0 ? player.card.matchmakingLevel : null;
    return shown && matched ? Math.max(shown, matched) : shown ?? matched;
  };
  function summarizeLobby(players) {
    const levels = players.map(player => player.level).filter(level => Number.isInteger(level) && level > 0);
    const effectiveLevels = players.map(effectiveLevelOf).filter(Number.isFinite);
    const ratings = players.map(player => player.rating).filter(rating => Number.isFinite(rating) && rating > 0);
    const withStats = players.filter(player => Number.isFinite(player.stats?.kd) && player.stats?.matches > 0 &&
      Number.isFinite(player.stats?.kills) && Number.isFinite(player.stats?.deaths));
    // Reliability-weighted average K/D per player (w = matches / (matches + 10)), so one 80-match grinder does not
    // drown out four 10-match teammates, while equal-sample teams match the simple mean.
    let kdWeightedSum = 0;
    let kdWeightTotal = 0;
    for (const player of withStats) {
      const base = monthlyKd(player);
      const kdValue = base ? base.kd : player.stats.kd;
      const matches = base ? base.matches : player.stats.matches;
      const weight = matches / (matches + 10);
      kdWeightedSum += kdValue * weight;
      kdWeightTotal += weight;
    }
    const scores = players.map(player => skillScore(player)).filter(Boolean);
    const deltas = scores.map(entry => entry.levelDelta).filter(Number.isFinite);
    return {
      averageLevel: levels.length ? levels.reduce((total, level) => total + level, 0) / levels.length : null,
      effectiveAverageLevel: effectiveLevels.length ? effectiveLevels.reduce((total, level) => total + level, 0) / effectiveLevels.length : null,
      levelCount: levels.length,
      averageRating: ratings.length >= Math.min(players.length, 3) ? Math.round(ratings.reduce((total, r) => total + r, 0) / ratings.length) : null,
      ratingCount: ratings.length,
      kd: kdWeightTotal > 0 ? kdWeightedSum / kdWeightTotal : null,
      kdCount: withStats.length,
      // Average matches per player behind the K/D (premades share matches, so a team sum would overstate it).
      kdMatches: withStats.length ? withStats.reduce((total, player) => total + player.stats.matches, 0) / withStats.length : null,
      // "Força": the room's average Nível de jogo (0–100), once all but one player have one (at least 3; a team of
      // one or two — the user alone, a duo — needs all of them).
      strength: scores.length && scores.length >= Math.min(players.length, Math.max(3, players.length - 1))
        ? Math.round(scores.reduce((total, entry) => total + entry.score, 0) / scores.length) : null,
      strengthVsLevel: deltas.length && deltas.length >= Math.min(players.length, Math.max(3, players.length - 1))
        ? Math.round(deltas.reduce((total, d) => total + d, 0) / deltas.length) : null
    };
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  // CSWatch's account legitimacy (0–100): live, ordinary players scored 65–90, a private library and profile
  // included, so under 50 is an account worth distrusting.
  const SHADY_LEGITIMACY = 50;
  const shadyAccount = player => player.watch?.parts?.account_legitimacy < SHADY_LEGITIMACY;
  // A FACEIT level this high (Leetify) on a player far below the room's GC level: plays above their GC level.
  const SMURF_FACEIT = 8;
  // GC matchmaking level this many levels above the shown one: plays (and is matched) above their level.
  const MATCHMAKING_GAP = 3;
  // A player far below the rest of the room (e.g. four level 20s and a level 8) drags the average down, so the
  // room looks weaker than it plays. outliers: 6+ levels under the others' median; the room's "core" average leaves
  // them out. smurfs: 4+ levels under it while fragging like the others (month K/D ≥ 1.1), on a fresh Steam
  // account, on an account CSWatch distrusts, or with a high FACEIT level.
  function levelSpread(players, ownAverage = null) {
    const ranked = players.filter(player => Number.isInteger(player.level) && player.level > 0);
    const outliers = [];
    const smurfs = [];
    if (ranked.length >= 4) {
      for (const player of ranked) {
        const gap = median(ranked.filter(other => other !== player).map(other => other.level)) - player.level;
        const kd = player.stats?.kd;
        const fresh = player.steam?.hoursOk === false || player.steam?.ageOk === false;
        const shady = shadyAccount(player);
        const faceit = player.leetify?.faceit >= SMURF_FACEIT ? player.leetify.faceit : null;
        if (gap >= 6) outliers.push({ name: player.name, level: player.level, gap });
        if (gap >= 4 && ((Number.isFinite(kd) && kd >= 1.1) || fresh || shady || faceit)) {
          smurfs.push({ name: player.name, level: player.level, gap, kd: Number.isFinite(kd) ? kd : null, fresh, shady, faceit });
        }
      }
    }
    // The GC itself matches this player well above their shown level: counted at that level.
    for (const player of ranked) {
      const matched = player.card?.matchmakingLevel;
      if (!(matched - player.level >= MATCHMAKING_GAP)) continue;
      const known = smurfs.find(smurf => smurf.name === player.name && smurf.level === player.level);
      if (known) { known.matched = matched; known.gap = Math.max(known.gap, matched - player.level); }
      else smurfs.push({ name: player.name, level: player.level, gap: matched - player.level, kd: null, fresh: false, shady: false, faceit: null, matched });
    }
    const core = ranked.filter(player => !outliers.some(outlier => outlier.name === player.name && outlier.level === player.level));
    const coreAverage = outliers.length && core.length ? core.reduce((total, player) => total + player.level, 0) / core.length : null;
    const coreDifference = coreAverage !== null && ranked.length === players.length && Number.isFinite(ownAverage) ? coreAverage - ownAverage : null;
    return { outliers, smurfs, coreAverage, coreDifference, trap: outliers.length > 0 && coreDifference !== null && coreDifference >= 0 };
  }
  // A premade room: the largest group of its players linked by Leetify's "queues with" lists (5+ recent matches
  // together; one player with a public list is enough to link the others). 3+ is a premade, which plays better
  // together than each player's numbers say.
  function premadeSize(players) {
    const index = new Map(players.map((player, i) => [String(player.steamId || ""), i]).filter(([id]) => /^\d{17}$/.test(id)));
    const parent = players.map((_, i) => i);
    const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
    players.forEach((player, i) => {
      for (const mate of player.leetify?.mates || []) if (index.has(mate)) parent[find(i)] = find(index.get(mate));
    });
    const sizes = new Map();
    players.forEach((_, i) => sizes.set(find(i), (sizes.get(find(i)) || 0) + 1));
    const largest = Math.max(0, ...sizes.values());
    return largest >= 3 ? largest : null;
  }
  function recentTeamForm(players) {
    const seen = new Set();
    const results = players.flatMap(player => (player.form || []).filter(match => {
      if (typeof match.won !== "boolean") return false;
      if (match.id != null) {
        if (seen.has(String(match.id))) return false;
        seen.add(String(match.id));
      }
      return true;
    }));
    return results.length >= 10 ? (results.filter(match => match.won).length + 5) / (results.length + 10) : null;
  }
  function compareLobbies(lobbies, ownRoomId) {
    const own = lobbies.find(lobby => lobby.roomId === ownRoomId);
    const ownSummary = own ? summarizeLobby(own.players) : null;
    const pool = activeMapPool(lobbies.flatMap(lobby => lobby.players));
    const ownMaps = own ? teamMaps(own.players, pool, 1) : null;
    const ourForm = own ? recentTeamForm(own.players) : null;
    const candidates = lobbies.filter(lobby => lobby.roomId !== ownRoomId).map(lobby => {
      const summary = summarizeLobby(lobby.players);
      const maps = teamMaps(lobby.players, pool);
      const edges = mapEdges(ownMaps, maps);
      const mapPick = edges[0] || null;
      // An advantage of under 1 point (it would show as "+0") is no advantage.
      const mapAdvantage = edges.filter(entry => entry.edge >= 0.01).slice(0, 3);
      const comparable = Boolean(own) && ownSummary.levelCount === own.players.length && summary.levelCount === lobby.players.length;
      const levelDifference = comparable ? summary.averageLevel - ownSummary.averageLevel : null;
      const effectiveLevelDifference = comparable && Number.isFinite(summary.effectiveAverageLevel) && Number.isFinite(ownSummary.effectiveAverageLevel)
        ? summary.effectiveAverageLevel - ownSummary.effectiveAverageLevel : levelDifference;
      const ratingDifference = own && Number.isFinite(summary.averageRating) && Number.isFinite(ownSummary?.averageRating)
        ? summary.averageRating - ownSummary.averageRating : null;
      const kdDifference = own && ownSummary.kdCount === own.players.length && summary.kdCount === lobby.players.length &&
        ownSummary.kd !== null && summary.kd !== null ? summary.kd - ownSummary.kd : null;
      const strengthDifference = Number.isFinite(summary.strength) && Number.isFinite(ownSummary?.strength) ? summary.strength - ownSummary.strength : null;
      const theirForm = recentTeamForm(lobby.players);
      const formDifference = Number.isFinite(ourForm) && Number.isFinite(theirForm) ? theirForm - ourForm : null;
      return { ...lobby, summary, levelDifference, effectiveLevelDifference, ratingDifference, kdDifference, strengthDifference, formDifference, maps, mapPick, mapAdvantage,
        mapOrder: edges, mapVeto: mapVeto(ownMaps, maps, mapAdvantage),
        ownMapsKnown: Boolean(ownMaps), premade: premadeSize(lobby.players),
        spread: levelSpread(lobby.players, comparable ? ownSummary.averageLevel : null),
        relative: levelDifference === null ? "unknown" : levelDifference < 0 ? "weaker" : levelDifference > 0 ? "stronger" : "equal" };
    });
    candidates.sort((a, b) => {
      if (a.levelDifference === null) return b.levelDifference === null ? 0 : 1;
      if (b.levelDifference === null) return -1;
      return a.levelDifference - b.levelDifference || (a.summary.kd ?? Infinity) - (b.summary.kd ?? Infinity);
    });
    return { own: own ? { ...own, summary: ownSummary, maps: ownMaps } : null, candidates };
  }
  function assessRelativeLobby(lobby, own) {
    if (!own || lobby.levelDifference === null || lobby.kdDifference === null) return "unknown";
    if (lobby.players.some(player => player.steam?.hoursOk === false || player.steam?.ageOk === false ||
      player.steam?.vacBanned === true || (player.steam?.gameBans ?? 0) > 0)) return "not-recommended";
    if (lobby.players.some(isOfficial)) return "not-recommended";
    if (lobby.spread?.trap || lobby.spread?.smurfs.length) return "not-recommended";
    if (lobby.players.some(player => !hoursPass(player.steam) || !agePass(player.steam) ||
      player.steam?.vacBanned !== false || player.steam?.gameBans !== 0)) return "unknown";
    return inLevelWindow(lobby.levelDifference) && lobby.kdDifference <= 0 && !(lobby.strengthDifference >= STRONGER_BY)
      ? "recommended" : "not-recommended";
  }
  // The GC ranking pays by the level gap: beating a room far below the user's team earns almost nothing and losing
  // to it costs a lot. So the room worth challenging averages about one level below or above the team; the
  // averages have decimals, so "one level" is anything under 1.5 (it rounds to 0 or 1).
  const LEVEL_WINDOW = 1.5;
  // A K/D gap under this is noise between two teams (one or two kills a match).
  const KD_MARGIN = 0.1;
  const inLevelWindow = gap => Number.isFinite(gap) && gap > -LEVEL_WINDOW && gap < LEVEL_WINDOW;
  // A room whose "Força" (average Nível de jogo, 0–100, anchored on monthly K/D) is this much above the
  // user's team plays above its level more than the team does, so it is never "Boa para desafiar". 10 points is
  // half a spread per player; the match data showed no strong effect, so the rule only catches clear gaps.
  const STRONGER_BY = 10;
  const isOfficial = player => Boolean(player?.card?.official || player?.card?.pro || player?.card?.major);
  // "fail" = any ban, low hours, new account or community flag; "pass" = Steam hours and age confirmed.
  function accountState(player) {
    const steam = player.steam || {};
    const rep = player.rep || {};
    if (steam.hoursOk === false || steam.ageOk === false || steam.vacBanned || steam.gameBans > 0 ||
      player.watch?.flagged || rep.vacBan || rep.gameBan || rep.faceitBan) return "fail";
    if (hoursPass(steam) && agePass(steam)) return "pass";
    return "pending";
  }
  function accountAlerts(player) {
    const steam = player.steam || {};
    const rep = player.rep || {};
    const alerts = [];
    if (steam.hoursOk === false) alerts.push(Number.isFinite(steam.hours)
      ? `${Math.round(steam.hours)} h de CS2 (critério: mais de 1.000 h)` : "horas de CS2 abaixo do critério");
    if (steam.ageOk === false) alerts.push(Number.isFinite(steam.ageDays)
      ? `conta Steam com ${steam.ageDays} dias (mínimo: 365)` : "conta Steam recente");
    if (steam.vacBanned || rep.vacBan) alerts.push("banimento VAC informado");
    if (steam.gameBans > 0 || rep.gameBan) alerts.push(steam.gameBans > 0
      ? `${steam.gameBans} banimento${steam.gameBans > 1 ? "s" : ""} em jogo` : "banimento em jogo informado");
    if (rep.faceitBan) alerts.push("banimento FACEIT informado");
    if (player.watch?.flagged) alerts.push("sinalização no CSWatch");
    return alerts;
  }
  // The short mark on the player's slot in the room card; the full reason is in its tooltip.
  function accountMark(player) {
    const alerts = accountAlerts(player);
    if (!alerts.length) return null;
    const steam = player.steam || {};
    const rep = player.rep || {};
    const banned = steam.vacBanned || steam.gameBans > 0 || rep.vacBan || rep.gameBan || rep.faceitBan;
    return { text: banned ? "Ban" : steam.ageOk === false ? "Nova" : steam.hoursOk === false ? "Horas" : "Alerta",
      tone: banned ? "bad" : "warn", title: alerts.join("; ") };
  }
  const decimal = (value, digits) => value.toFixed(digits).replace(".", ",");
  // Why a player was punished on FACEIT, from CSWatch's reasons ("Banned on FACEIT for smurfing since 3 Apr 2026").
  const FACEIT_REASONS = [[/smurf/i, "smurf"], [/cheat/i, "cheat"], [/multiple accounts/i, "várias contas"], [/ban evasion/i, "burlar ban"],
    [/toxic|abus|verbal|harass/i, "ofensas"], [/grief|sabotag|team ?(?:kill|damage)|troll/i, "atrapalhar o time"], [/afk|leav|abandon/i, "abandonar partidas"]];
  function faceitBan(player) {
    const text = (player.watch?.factors || []).find(factor => /^banned on faceit/i.test(factor));
    if (!text) return player.rep?.faceitBan ? "Ban na FACEIT" : null;
    const reason = FACEIT_REASONS.find(([pattern]) => pattern.test(text))?.[1] || text.match(/ for (.+?)(?: since .*)?$/i)?.[1];
    const year = text.match(/ since .*?(\d{4})$/i)?.[1];
    return `Ban na FACEIT${reason ? ` por ${reason}` : ""}${year ? ` (${year})` : ""}`;
  }
  // The user's recent matches with this player on their side: { matches, wins }, from the line-ups the page already
  // has (match id → [team A ids, team B ids]). Null when there is none.
  function togetherHistory(me, playerId, rosters) {
    const mine = String(me?.gcId ?? me?.id ?? "");
    const matches = (me?.form || []).filter(match => typeof match?.won === "boolean" &&
      rosters.get(String(match.id))?.some(side => side.includes(mine) && side.includes(String(playerId))));
    return matches.length ? { matches: matches.length, wins: matches.filter(match => match.won).length } : null;
  }
  // Who has just joined the user's room: how they play (the score every view uses), bans and account alerts, and what
  // the user already knows of them (their own mark on the GC and recent matches together). No source publishes
  // reports or "troll" marks of a GC player, so that is never claimed. annotation: "negative" | "positive" | null.
  function teammateReport(player, { annotation = null, together = null } = {}) {
    const skill = player.stats ? skillScore(player) : null;
    const game = !player.stats ? { text: player.error ? "Sem dados da GC" : "Analisando…", tone: "" }
      : !skill ? { text: player.stats.matches > 0 && Number.isFinite(player.stats.kd)
        ? `K/D ${decimal(player.stats.kd, 2)} em só ${player.stats.matches} partida${player.stats.matches === 1 ? "" : "s"}` : "Sem partidas nos últimos 2 meses", tone: "" }
        : { text: `${skill.tier} · K/D ${decimal(skill.kd, 2)} em ${skill.kdMatches} partida${skill.kdMatches === 1 ? "" : "s"}`,
          tone: skill.score >= 62 ? "good" : skill.score < 40 ? "bad" : "" };
    const steam = player.steam || {};
    const rep = player.rep || {};
    const bans = [steam.vacBanned || rep.vacBan ? "Ban VAC" : null, steam.gameBans > 0 || rep.gameBan ? "Ban em jogo na Steam" : null, faceitBan(player),
      player.watch?.flagged ? "Marcado como cheater no CSWatch" : null,
      player.watch?.parts?.community_reports < 100 ? "Denúncias no CSWatch" : null].filter(Boolean);
    const doubts = [steam.ageOk === false ? Number.isFinite(steam.ageDays) ? `Conta nova: ${steam.ageDays} dias` : "Conta nova" : null,
      steam.hoursOk === false ? Number.isFinite(steam.hours) ? `Só ${Math.round(steam.hours)} h de CS2` : "Poucas horas de CS2" : null].filter(Boolean);
    const unchecked = !player.stats || steam.pending ? "Checando…" : steam.noKey ? "Bans não checados: falta a chave Steam"
      : steam.hoursOk == null && steam.ageOk == null && !player.watch?.parts ? "Steam não vinculada ou privada" : null;
    const account = bans.length || doubts.length ? { text: [...bans, ...doubts].join(" · "), tone: bans.length ? "bad" : "warn" }
      : unchecked ? { text: unchecked, tone: "" } : { text: "Sem ban conhecido", tone: "good" };
    const past = [annotation === "negative" ? "Você marcou negativo na GC" : annotation === "positive" ? "Você marcou positivo na GC" : null,
      together ? `${together.wins}V ${together.matches - together.wins}D juntos nas suas últimas partidas` : null].filter(Boolean);
    return { game, account, past: past.length ? { text: past.join(" · "), tone: annotation === "negative" ? "bad" : annotation === "positive" ? "good" : "" } : null,
      alert: bans.length > 0 || annotation === "negative", tone: bans.length || annotation === "negative" ? "bad" : doubts.length ? "warn" : game.tone };
  }
  const delta = (label, value, digits = 2) => Number.isFinite(value) ? `${label} ${value > 0 ? "+" : ""}${decimal(value, digits)}` : null;
  const historyText = history => history ? `Já enfrentamos: ${history.wins}V ${history.matches - history.wins}D` : null;
  // Verdict shown on each GC room card: should the user's team challenge this room?
  // tone: good | warn | bad | neutral | loading. Deltas are the room's figures minus the user's team.
  // reasons: everything behind the verdict, figures included; notes: the reasons minus the figures that lobbyFacts
  // already shows (alerts, smurfs, players dragging the average).
  function challengeVerdict(lobby, own) {
    const figures = new Set([delta("Nível", lobby.levelDifference, 1), delta("K/D", lobby.kdDifference),
      delta("Nota do time", lobby.strengthDifference, 0), historyText(lobby.history)]);
    const verdict = baseVerdict(lobby, own);
    // An account still to be checked can turn any of these into "Evitar" (a ban, a new account), so the verdict says it
    // is not final. In the first reason, the only one the strip shows. "Provável boa" already says it.
    const unchecked = lobby.players.filter(player => accountState(player) === "pending" && (player.steam?.pending || player.steam?.noKey)).length;
    if (unchecked && verdict.tone === "warn" && verdict.label !== "Provável boa") {
      verdict.reasons[0] += ` · falta checar ${unchecked} conta${unchecked > 1 ? "s" : ""}`;
    }
    return { ...verdict, notes: verdict.reasons.filter(reason => !figures.has(reason)) };
  }
  function baseVerdict(lobby, own) {
    if (lobby.players.some(player => !player.stats && !player.error)) return { tone: "loading", label: "Analisando…", reasons: [] };
    // A room with a pro player is never worth challenging, whatever the figures say or even with some of them missing.
    const officials = lobby.players.filter(isOfficial);
    if (officials.length) {
      const alerts = lobby.players.filter(player => accountState(player) === "fail")
        .map(player => `${String(player.name || player.id || "Jogador")} (${accountAlerts(player).join("; ") || "critério de conta não atendido"})`);
      return { tone: "bad", label: "Evitar · Pro player", reasons: [
        `${officials.length > 1 ? "Contas oficiais" : "Conta oficial"}: ${officials.map(player => String(player.name || player.id || "Jogador")).join(", ")}`,
        ...(alerts.length ? [`Com alerta: ${alerts.join(" · ")}`] : []),
        delta("Nível", lobby.levelDifference, 1), delta("K/D", lobby.kdDifference), delta("Nota do time", lobby.strengthDifference, 0),
        historyText(lobby.history)].filter(Boolean) };
    }
    // A failed player is retried shortly; meanwhile the strip says why there's no verdict.
    const failed = lobby.players.filter(player => player.error && !player.stats);
    if (failed.length) return { tone: "neutral", label: "Sem dados", reasons: [`${failed.length} jogador${failed.length > 1 ? "es" : ""} sem dados: ${failed[0].error}`] };
    if (!own) return { tone: "neutral", label: "Sem sua lobby", reasons: ["Escolha sua lobby no plugin"] };
    const level = lobby.levelDifference;
    const kd = lobby.kdDifference;
    const deltas = [delta("Nível", level, 1), delta("K/D", kd), delta("Nota do time", lobby.strengthDifference, 0),
      historyText(lobby.history)].filter(Boolean);
    const flagged = lobby.players.filter(player => accountState(player) === "fail");
    if (flagged.length) return { tone: "bad", label: "Evitar", reasons: [
      `${flagged.length} conta${flagged.length > 1 ? "s" : ""} com alerta: ${flagged.map(player =>
        `${String(player.name || player.id || "Jogador")} (${accountAlerts(player).join("; ") || "critério de conta não atendido"})`).join(" · ")}`,
      ...deltas] };
    const spread = lobby.spread || { outliers: [], smurfs: [] };
    const smurfs = spread.smurfs.map(player => `${player.name} nv ${player.level} ${player.matched ? `jogando como nv ${player.matched} na GC` : player.kd !== null && player.kd >= 1.1 ? `com K/D ${decimal(player.kd, 2)}`
      : player.faceit ? `com FACEIT ${player.faceit}` : player.shady ? "com conta suspeita" : "com conta nova"}`);
    if (smurfs.length) return { tone: "bad", label: "Possível smurf", reasons: [...smurfs, ...deltas] };
    const dragging = spread.outliers.map(player => `${player.name} nv ${player.level} puxa a média`);
    const withoutThem = delta(spread.outliers.length > 1 ? "Sem eles: nível" : "Sem ele: nível", spread.coreDifference, 1);
    if (spread.trap) return { tone: "bad", label: "Armadilha", reasons: [...dragging, withoutThem, delta("K/D", kd)].filter(Boolean) };
    if (dragging.length) deltas.push(...dragging, ...(withoutThem ? [withoutThem] : []));
    if (lobby.premade) deltas.push(`Premade: ${lobby.premade} jogam juntos`);
    const careful = dragging.length > 0 || Boolean(lobby.premade);
    if (lobby.status === "recommended") return { tone: careful ? "warn" : "good", label: careful ? "Boa, com cuidado" : "Boa para desafiar", reasons: deltas };
    if (!Number.isFinite(level) || !Number.isFinite(kd)) return { tone: "neutral", label: "Sem comparação", reasons: ["Dados incompletos de algum jogador"] };
    // "Evitar" needs a real margin: a K/D 0.10+ higher or a Força 10+ higher, at the same level or above. A hair
    // above on both (Nv +0.2, K/D +0.03) is an even room, not a stronger one; likewise a small K/D edge (< 0.15)
    // when our rating and Força are both ahead is balanced, not "Evitar".
    const counterBalanced = level < 0.5 && kd < 0.15 && Number.isFinite(lobby.ratingDifference) && lobby.ratingDifference < 0 &&
      Number.isFinite(lobby.strengthDifference) && lobby.strengthDifference < 0;
    if (level >= 0 && ((kd >= KD_MARGIN && !counterBalanced) || lobby.strengthDifference >= STRONGER_BY)) return { tone: "bad", label: "Evitar", reasons: ["Mais forte", ...deltas] };
    if (level <= -LEVEL_WINDOW) return { tone: "warn", label: "Muito abaixo", reasons: ["Ganha pouco ponto e perde muito", ...(kd >= KD_MARGIN ? ["K/D maior"] : []), ...deltas] };
    if ((lobby.effectiveLevelDifference ?? level) >= LEVEL_WINDOW) return { tone: "warn", label: "Arriscada", reasons: ["Nível bem acima", ...deltas] };
    if (kd >= KD_MARGIN) return { tone: "warn", label: "Arriscada", reasons: ["K/D maior", ...deltas] };
    if (lobby.strengthDifference >= STRONGER_BY) return { tone: "warn", label: "Arriscada", reasons: ["Jogam melhor que o nível", ...deltas] };
    // A whole level above and no K/D to make up for it (four level 20s against an 18 team): not an even room.
    if (level >= 1 && kd > 0) return { tone: "warn", label: "Arriscada", reasons: ["Nível e K/D acima", ...deltas] };
    if (kd > 0) return { tone: "warn", label: "Equilibrada", reasons: ["K/D quase igual", ...deltas] };
    const pending = lobby.players.filter(player => accountState(player) === "pending");
    const noKey = pending.length > 0 && pending.every(player => player.steam?.noKey);
    const checking = pending.filter(player => player.steam?.pending).length;
    return { tone: "warn", label: "Provável boa", reasons: [...deltas, noKey ? "Sem chave Steam: contas não checadas"
      : checking ? `Checando contas na Steam (${checking})` : `Steam sem dados (${pending.length})`] };
  }
  // Win chance. The hand-weighted models up to v5 predicted the user's 116 settled matches no better than a coin, so
  // the chance is now learnt from the matches of every full room seen in the lobby and stays hidden until it proves
  // itself on matches it was not trained on.
  //
  // A team as it was before a match. Null unless every player has a GC rating and the team has a K/D.
  function teamSnapshot(players) {
    const ratings = players.map(player => player.rating).filter(rating => Number.isFinite(rating) && rating > 0);
    const { kd } = summarizeLobby(players);
    if (!players.length || ratings.length < players.length || !Number.isFinite(kd)) return null;
    return { rating: Math.round(ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length), kd: Math.round(kd * 1000) / 1000,
      form: recentTeamForm(players), maps: (teamMaps(players, null, 1)?.ranked || []).map(({ map, wins, matches }) => [map, wins, matches]) };
  }
  // The gaps between two teams, positive when they favour the first. Each is in units of about one usual gap. The
  // level is left out: it is the rating cut into steps. Both teams veto their worst maps, so maps = the median edge.
  const CHANCE_KEYS = ["rating", "kd", "form", "maps"];
  function teamGaps(ours, theirs) {
    if (!ours || !theirs) return null;
    const record = (team, map) => { const found = team.maps.find(([name]) => name === map); return { wins: found?.[1] || 0, matches: found?.[2] || 0 }; };
    const edges = [...new Set([...ours.maps, ...theirs.maps].map(([map]) => map))].map(map => [record(ours, map), record(theirs, map)])
      .filter(([a, b]) => a.matches + b.matches >= 10).map(([a, b]) => shrunk(a) - shrunk(b));
    const gap = (value, unit) => Math.round(Math.max(-4, Math.min(4, value / unit)) * 1000) / 1000 || 0;
    return { rating: gap(ours.rating - theirs.rating, 150), kd: gap(ours.kd - theirs.kd, 0.1),
      form: Number.isFinite(ours.form) && Number.isFinite(theirs.form) ? gap(ours.form - theirs.form, 0.1) : 0,
      maps: edges.length ? gap(median(edges), 0.1) : 0 };
  }
  // A player put back to before a match that is already in their data, so the result can't leak into what predicts it:
  // the rating without the points of that match and later ones, the form up to it, and the month and map records
  // without it. line = the player's kills and deaths there. Null when any of it can't be undone.
  function beforeMatch(player, matchId, line) {
    const form = Array.isArray(player?.form) ? player.form : [];
    const index = form.findIndex(match => String(match.id) === String(matchId));
    const match = form[index];
    const since = form.slice(index);
    if (!match || typeof match.won !== "boolean" || !(player.rating > 0) || !since.every(entry => Number.isFinite(entry.ratingDiff)) ||
      !Number.isFinite(line?.kills) || !Number.isFinite(line?.deaths)) return null;
    const without = stats => {
      if (!stats || stats.matches < 1 || stats.kills < line.kills || stats.deaths < line.deaths) return stats;
      return combineMonths([{ ...stats, matches: stats.matches - 1, kills: stats.kills - line.kills, deaths: stats.deaths - line.deaths,
        wins: Math.max(0, stats.wins - Number(match.won)), losses: Math.max(0, stats.losses - Number(!match.won)) }]);
    };
    const maps = player.maps?.all && { ...player.maps, all: player.maps.all.map(entry => entry.map !== match.map ? entry
      : { ...entry, matches: entry.matches - 1, wins: Math.max(0, entry.wins - Number(match.won)) }).filter(entry => entry.matches > 0) };
    return { ...player, rating: player.rating - since.reduce((sum, entry) => sum + entry.ratingDiff, 0), form: form.slice(0, index),
      stats: without(player.stats), monthStats: without(player.monthStats), maps };
  }
  // learnLog: every full room seen, as it was then ({ key, after: newest match id, seenAt, team }). An entry waits up
  // to 12 hours for the room's next match.
  const LEARN_LOG_MAX = 400;
  function logRooms(log, rooms, now = Date.now()) {
    const kept = (Array.isArray(log) ? log : []).filter(entry => now - entry.seenAt < LOG_TTL);
    let changed = kept.length !== (log?.length || 0);
    for (const { players } of rooms) {
      const key = roomKey(players);
      // The first snapshot stays until the room's next match is learnt: a later one could already include it.
      if (players.length !== 5 || key.split(",").length !== 5 || kept.some(entry => entry.key === key)) continue;
      const after = latestMatchId(players);
      const team = after === null ? null : teamSnapshot(players);
      if (!team) continue;
      kept.push({ key, after, seenAt: now, team });
      changed = true;
    }
    return { log: kept.slice(-LEARN_LOG_MAX), changed };
  }
  // The first match each logged room played after it was seen: { id, won, key }, found in the forms of players the
  // page looked up again (forms: GC id → form), so it costs no request. 3 of the 5 must agree on match and result.
  function playedRooms(log, forms) {
    return (Array.isArray(log) ? log : []).map(entry => {
      const counts = new Map();
      for (const id of entry.key.split(",")) for (const match of forms.get(id) || []) {
        if (!(Number(match?.id) > entry.after) || typeof match.won !== "boolean") continue;
        const label = `${match.id}:${match.won}`;
        counts.set(label, (counts.get(label) || 0) + 1);
      }
      const first = [...counts].filter(([, count]) => count >= 3).map(([label]) => label.split(":"))
        .sort((a, b) => Number(a[0]) - Number(b[0]))[0];
      return first ? { id: first[0], won: first[1] === "true", key: entry.key } : null;
    }).filter(Boolean);
  }
  const sigmoid = z => 1 / (1 + Math.exp(-z));
  // Logistic regression with no base line (even teams = 50%) and weights pulled towards 0 (spread 0.3). A figure whose
  // weight comes out negative (a better K/D that "loses" matches) is noise: it is dropped and the rest fitted again.
  function fitChance(samples) {
    let keys = [...CHANCE_KEYS];
    for (;;) {
      let theta = keys.map(() => 0);
      for (let step = 0; step < 15 && keys.length; step++) {
        const gradient = theta.map(value => -value / 0.09);
        const hessian = theta.map((_, i) => theta.map((__, j) => i === j ? 1 / 0.09 : 0));
        for (const { x, won } of samples) {
          const p = sigmoid(keys.reduce((sum, key, i) => sum + x[key] * theta[i], 0));
          keys.forEach((key, i) => {
            gradient[i] += (Number(won) - p) * x[key];
            keys.forEach((other, j) => { hessian[i][j] += p * (1 - p) * x[key] * x[other]; });
          });
        }
        const move = solve(hessian, gradient);
        if (!move) break;
        theta = theta.map((value, i) => value + move[i]);
        if (Math.max(...move.map(Math.abs)) < 1e-6) break;
      }
      const worst = theta.length ? theta.indexOf(Math.min(...theta)) : -1;
      if (worst < 0 || theta[worst] >= 0) return Object.fromEntries(CHANCE_KEYS.map(key => [key, keys.includes(key) ? theta[keys.indexOf(key)] : 0]));
      keys = keys.filter((_, i) => i !== worst);
    }
  }
  const predictChance = (weights, x) => sigmoid(CHANCE_KEYS.reduce((sum, key) => sum + weights[key] * x[key], 0));
  // The model and its exam. Matches go in order: each block of 20 is predicted by a model fitted only on the earlier
  // ones (from the 61st match on). It is proven with 200+ matches, a favourite that wins clearly more than half the
  // time (2 standard errors over 50%) and a squared error under the coin's 0.25. If it stops passing, it hides again.
  const CHANCE_GOAL = 200;
  const CHANCE_WARMUP = 60;
  function chanceModel(matches) {
    const samples = (Array.isArray(matches) ? matches : []).filter(match => typeof match?.won === "boolean" &&
      CHANCE_KEYS.every(key => Number.isFinite(match.x?.[key]))).sort((a, b) => Number(a.id) - Number(b.id));
    const model = { count: samples.length, goal: CHANCE_GOAL, tested: 0, accuracy: null, error: null, proven: false, weights: null };
    if (samples.length <= CHANCE_WARMUP) return model;
    let hits = 0;
    let squared = 0;
    for (let start = CHANCE_WARMUP; start < samples.length; start += 20) {
      const weights = fitChance(samples.slice(0, start));
      for (const { x, won } of samples.slice(start, start + 20)) {
        const p = predictChance(weights, x);
        hits += p === 0.5 ? 0.5 : Number((p > 0.5) === won);
        squared += (p - Number(won)) ** 2;
        model.tested++;
      }
    }
    const rate = hits / model.tested;
    model.accuracy = Math.round(rate * 100);
    model.error = Math.round(squared / model.tested * 1000) / 1000;
    model.proven = samples.length >= CHANCE_GOAL && rate - 2 * Math.sqrt(0.25 / model.tested) > 0.5 && squared / model.tested < 0.25;
    model.weights = fitChance(samples);
    return model;
  }
  // Solves A·v = b (small, dense) by Gaussian elimination with partial pivoting.
  function solve(matrix, vector) {
    const size = vector.length;
    const a = matrix.map((row, i) => [...row, vector[i]]);
    for (let col = 0; col < size; col++) {
      let pivot = col;
      for (let row = col + 1; row < size; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
      [a[col], a[pivot]] = [a[pivot], a[col]];
      if (Math.abs(a[col][col]) < 1e-12) return null;
      for (let row = col + 1; row < size; row++) {
        const factor = a[row][col] / a[col][col];
        for (let k = col; k <= size; k++) a[row][k] -= factor * a[col][k];
      }
    }
    const out = Array(size).fill(0);
    for (let row = size - 1; row >= 0; row--) {
      let sum = a[row][size];
      for (let k = row + 1; k < size; k++) sum -= a[row][k] * out[k];
      out[row] = sum / a[row][row];
    }
    return out;
  }
  // The user's team's chance against a room; null while the model hasn't proven itself or a team lacks data.
  function winChance(lobby, own, model) {
    if (!model?.proven) return null;
    const x = teamGaps(teamSnapshot(own?.players || []), teamSnapshot(lobby.players || []));
    if (!x) return null;
    const value = Math.round(100 * predictChance(model.weights, x));
    return { value, tone: value >= 55 ? "good" : value <= 45 ? "bad" : "warn", accuracy: model.accuracy, tested: model.tested };
  }
  // The verdict as every view shows it: with the map lines and the win chance, or with how many players are ready
  // while loading.
  function lobbyVerdict(lobby, own, model = null) {
    const verdict = challengeVerdict(lobby, own);
    if (verdict.tone !== "loading") {
      const chance = own ? winChance(lobby, own, model) : null;
      if (chance && lobby.players.some(player => accountState(player) === "fail")) chance.accountAlertExcluded = true;
      if (chance && (lobby.spread?.smurfs?.length || lobby.spread?.trap)) chance.smurfOrTrapExcluded = true;
      return { ...verdict, maps: mapNotes(lobby, own), chance };
    }
    const ready = lobby.players.filter(player => player.stats || player.error).length;
    return { ...verdict, label: `Analisando ${ready}/${lobby.players.length}`, maps: [] };
  }
  // Complete rooms with their verdicts, best first; within a verdict, rooms in the level window first (a room far
  // below wins often but pays little), then by win chance; otherwise they keep compareLobbies' order (weakest
  // first). The popup, the dashboard and the floating panel all list rooms this way.
  const TONE_ORDER = { good: 0, warn: 1, loading: 2, neutral: 3, bad: 4 };
  function rankLobbies(lobbies, own, model = null) {
    return (lobbies || []).filter(lobby => lobby.players.length >= 5).map(lobby => ({ lobby, verdict: lobbyVerdict(lobby, own, model) }))
      .sort((a, b) => TONE_ORDER[a.verdict.tone] - TONE_ORDER[b.verdict.tone] ||
        Number(inLevelWindow(b.lobby.levelDifference)) - Number(inLevelWindow(a.lobby.levelDifference)) ||
        (b.verdict.chance?.value ?? 0) - (a.verdict.chance?.value ?? 0));
  }
  // Hit rate: every verdict a room gets is logged with the user's team's newest match id at that moment ("after").
  // The team's first later match whose other side had 3+ of that room's players settles it with the match result.
  const LOG_TTL = 12 * 3_600_000;
  const RESULTS_MAX = 300;
  const roomKey = players => players.map(player => String(player.gcId ?? "")).filter(id => /^\d+$/.test(id)).sort().join(",");
  function latestMatchId(players) {
    const ids = players.flatMap(player => (player.form || []).map(match => Number(match?.id))).filter(Number.isFinite);
    return ids.length ? Math.max(...ids) : null;
  }
  function logVerdicts(log, ranked, own, now = Date.now()) {
    const kept = (Array.isArray(log) ? log : []).filter(entry => now - entry.seenAt < LOG_TTL);
    const after = own ? latestMatchId(own.players) : null;
    if (after === null) return kept;
    for (const { lobby, verdict } of ranked) {
      const key = roomKey(lobby.players);
      const last = latestMatchId(lobby.players);
      if (!["good", "warn", "bad"].includes(verdict.tone) || key.split(",").length !== 5) continue;
      const seen = { tone: verdict.tone, label: verdict.label, chance: verdict.chance?.value ?? null,
        title: lobby.title || "", seenAt: now, last };
      // Seen again after the room played: a new entry, since the match may have been the one against the user's team
      // and the verdict from before it is the one to judge.
      const entry = kept.find(item => item.key === key && (item.last ?? null) === last);
      if (entry) Object.assign(entry, seen);
      else kept.push({ key, after, ...seen });
    }
    return kept;
  }
  // The team's recent matches with a known result and line-up, oldest first, as { id, won, map, rivals }.
  function teamMatches(ownPlayers, rosters) {
    const seen = new Map();
    for (const player of ownPlayers) {
      const id = String(player.gcId ?? "");
      for (const match of player.form || []) {
        const teams = match?.id != null && rosters.get(String(match.id));
        if (!id || !teams || seen.has(String(match.id)) || typeof match.won !== "boolean") continue;
        const rivals = teams[0].includes(id) ? teams[1] : teams[1].includes(id) ? teams[0] : null;
        if (rivals) seen.set(String(match.id), { id: String(match.id), won: match.won, map: match.map || null, rivals: new Set(rivals) });
      }
    }
    return [...seen.values()].sort((a, b) => Number(a.id) - Number(b.id));
  }
  function settleVerdicts(log, results, ownPlayers, rosters, now = Date.now()) {
    const settled = Array.isArray(results) ? [...results] : [];
    const done = new Set(settled.map(result => result.matchId));
    let open = Array.isArray(log) ? [...log] : [];
    const faced = (entry, match) => entry.key.split(",").filter(id => match.rivals.has(id)).length >= 3;
    for (const match of teamMatches(ownPlayers, rosters)) {
      if (done.has(match.id)) continue;
      // The latest sighting before the match is the verdict the team acted on.
      const claims = open.filter(entry => Number(match.id) > entry.after && !(entry.last >= Number(match.id)) && faced(entry, match)).sort((a, b) => b.seenAt - a.seenAt);
      if (!claims.length) continue;
      const { tone, label, chance = null, title } = claims[0];
      settled.push({ matchId: match.id, won: match.won, map: match.map, tone, label, chance,
        title, at: now });
      done.add(match.id);
      open = open.filter(entry => !claims.includes(entry));
    }
    return { log: open, results: settled.slice(-RESULTS_MAX), changed: settled.length !== (results?.length || 0) };
  }
  // Predicted win chance against what happened, by band: whether the chance on the rooms can be trusted.
  const CHANCE_BANDS = [[0, 45, "até 45%"], [45, 55, "45–55%"], [55, 65, "55–65%"], [65, 101, "65% ou mais"]];
  // Wins per verdict tone (good, warn, bad), per label and per predicted chance, for the popup and the dashboard.
  function verdictAccuracy(results) {
    const count = list => ({ matches: list.length, wins: list.filter(result => result.won).length,
      rate: list.length ? Math.round(list.filter(result => result.won).length / list.length * 100) : null });
    const list = Array.isArray(results) ? results : [];
    const labels = [...new Set(list.map(result => result.label))].map(label => ({ label,
      tone: list.find(result => result.label === label).tone, ...count(list.filter(result => result.label === label)) }))
      .sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || b.matches - a.matches);
    const calibration = CHANCE_BANDS.map(([low, high, band]) => {
      const inBand = list.filter(result => Number.isFinite(result.chance) && result.chance >= low && result.chance < high);
      return { band, predicted: inBand.length ? Math.round(inBand.reduce((sum, result) => sum + result.chance, 0) / inBand.length) : null,
        ...count(inBand) };
    }).filter(band => band.matches);
    // Quality of the predicted chance: Brier score (mean squared error; always saying 50% scores 0.25, lower is
    // better) and how often the side the model favoured won (rooms predicted 45–55% left out as coin flips).
    const predicted = list.filter(result => Number.isFinite(result.chance));
    const brier = predicted.length ? Math.round(predicted.reduce((sum, result) =>
      sum + (result.chance / 100 - Number(result.won)) ** 2, 0) / predicted.length * 1000) / 1000 : null;
    const decided = predicted.filter(result => result.chance >= 55 || result.chance <= 45);
    const favourite = decided.length ? { matches: decided.length,
      rate: Math.round(decided.filter(result => (result.chance >= 55) === result.won).length / decided.length * 100) } : null;
    return { total: count(list), tones: ["good", "warn", "bad"].map(tone => ({ tone, ...count(list.filter(result => result.tone === tone)) })),
      labels, calibration, brier, favourite, recent: list.slice(-10).reverse() };
  }
  // Key figures of a room, with the gap to the user's team when there is one. tone "good" = the figure favours the
  // user's team (the room is weaker), "bad" = it favours the room.
  const gap = (value, digits) => Number.isFinite(value) ? `${value > 0 ? "+" : value < 0 ? "−" : "±"}${decimal(Math.abs(value), digits)}` : null;
  // Gaps too small to mean anything stay uncoloured (K/D +0,02 used to show red next to "K/D quase igual").
  const FAVOUR_MARGIN = { level: 0.5, rating: 50, kd: 0.05, strength: 3 };
  const favour = (key, value) => !Number.isFinite(value) || Math.abs(value) < FAVOUR_MARGIN[key] ? "" : value < 0 ? "good" : "bad";
  function lobbyFacts(lobby) {
    const summary = lobby.summary || {};
    const facts = [];
    // A room far below isn't in the user's favour for points, so its level gap isn't green.
    if (Number.isFinite(summary.averageLevel)) facts.push({ key: "level", label: "Nv", value: decimal(summary.averageLevel, 1),
      delta: gap(lobby.levelDifference, 1), tone: lobby.levelDifference <= -LEVEL_WINDOW ? "" : favour("level", lobby.levelDifference) });
    if (Number.isFinite(summary.averageRating)) facts.push({ key: "rating", label: "Rating", value: String(Math.round(summary.averageRating)),
      delta: gap(lobby.ratingDifference, 0), tone: favour("rating", lobby.ratingDifference),
      hint: "Média de Rating GC da sala. Ajuda a desempatar salas do mesmo nível." });
    if (Number.isFinite(summary.kd)) facts.push({ key: "kd", label: "K/D", value: decimal(summary.kd, 2),
      delta: gap(lobby.kdDifference, 2), tone: favour("kd", lobby.kdDifference) });
    if (Number.isFinite(summary.strength)) facts.push({ key: "strength", label: "Nota do time", value: `${summary.strength}/100`,
      delta: gap(lobby.strengthDifference, 0), tone: favour("strength", lobby.strengthDifference),
      hint: `Média das notas de jogo (0–100) dos jogadores. Considera K/D e vitórias; ADR, KAST, CSRep e Leetify entram quando disponíveis. A diferença compara esta sala com a sua equipe.${Number.isFinite(summary.strengthVsLevel) ? ` Esta sala está ${summary.strengthVsLevel > 0 ? "+" : ""}${summary.strengthVsLevel} frente ao típico do nível.` : ""}` });
    const states = lobby.players.map(accountState);
    const flagged = states.filter(state => state === "fail").length;
    const passed = states.filter(state => state === "pass").length;
    if (lobby.players.some(player => player.stats)) facts.push({ key: "accounts", label: "Contas",
      value: flagged ? `${flagged} alerta${flagged > 1 ? "s" : ""}` : `${passed}/${lobby.players.length}`,
      tone: flagged ? "bad" : passed === lobby.players.length ? "good" : "" });
    // Recent form: up to 10 results per player; a shared match counts once for each player.
    const form = lobby.players.flatMap(player => Array.isArray(player.form) ? player.form : []).filter(match => typeof match?.won === "boolean");
    if (form.length >= 10) {
      const rate = Math.round(form.filter(match => match.won).length / form.length * 100);
      facts.push({ key: "form", label: "Forma", value: `${rate}% · ${form.length} registros`,
        tone: rate >= 55 ? "bad" : rate <= 45 ? "good" : "" });
    }
    // The room's best player by Nível de jogo, with their two-month K/D. Only flag red when genuinely above their level
    // (or elite 82+), so normal players in high-level lobbies don't falsely look dangerous.
    const best = lobby.players.map(player => ({ player, skill: skillScore(player) })).filter(entry => entry.skill)
      .sort((a, b) => b.skill.score - a.skill.score)[0];
    if (best) {
      const aboveLevel = best.skill.levelDelta == null ? best.skill.score >= 65 : best.skill.levelDelta >= 10;
      facts.push({ key: "star", label: "Destaque", value: `${String(best.player.name || best.player.id).slice(0, 16)} ${decimal(best.skill.kd, 2)}`,
        tone: best.skill.score >= 82 || (best.skill.score >= 65 && aboveLevel) ? "bad" : "" });
    }
    if (lobby.history) {
      const losses = lobby.history.matches - lobby.history.wins;
      facts.push({ key: "history", label: "Já enfrentamos", value: `${lobby.history.wins}V ${losses}D`,
        tone: lobby.history.wins > losses ? "good" : lobby.history.wins < losses ? "bad" : "" });
    }
    return facts;
  }
  const monthly = (player, key) => [player.monthStats?.matches >= 5 ? player.monthDetail?.[key] : null,
    player.prevMonth?.detail?.[key], player.monthDetail?.[key]].find(Number.isFinite);
  // Per level 1–21: median two-month K/D, monthly ADR and KAST% (levels 1–3 and 20–21 pooled), shown on the card
  // as what is typical for the player's level.
  const LEVEL_NORMS = [[0.73, 65, 60], [0.73, 65, 60], [0.73, 65, 60], [0.82, 68, 62], [0.86, 71, 64], [0.89, 72, 65],
    [0.91, 73, 65], [0.93, 73, 65], [0.89, 73, 65], [0.91, 72, 65], [0.95, 74, 65], [0.95, 75, 66], [0.96, 75, 66],
    [0.99, 78, 67], [1.00, 79, 67], [1.03, 80, 68], [1.05, 81, 68], [1.10, 83, 69], [1.14, 85, 69], [1.23, 91, 70], [1.23, 91, 70]];
  // "Top da GC": where a GC rating falls among the 9,986 rated players the extension saw (Nov 2026). Lobby players
  // lean towards high levels, so against every GC account the real position is even higher.
  const RATING_TOPS = [[3200, 0.1], [3055, 0.5], [3011, 1], [2879, 5], [2775, 10], [2573, 25]];
  function gcTop(rating) {
    if (!Number.isFinite(rating)) return null;
    const found = RATING_TOPS.find(([min]) => rating >= min);
    return found ? { percent: found[1], elite: found[1] <= 1, label: `Top ${String(found[1]).replace(".", ",")}% da GC` } : null;
  }
  // Impact: how much a player kills and decides rounds, placed on the distribution of 8,145 GC players with 10+
  // matches in a month (IMPACT_QUANTILES), turned into a normal score per metric and weighted. K/D, ADR and
  // multi-kills move together (correlation 0.88-0.92: how much they frag); first kills (opening duels) are a separate
  // impact (0.53-0.71); KAST is consistency; HS% says nothing about strength (0.12 with K/D) and the win rate is noise.
  const QUANTILE_STEPS = [0.01, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98, 0.99];
  const IMPACT_QUANTILES = {
    kd: [0.657, 0.783, 0.844, 0.91, 0.958, 0.995, 1.033, 1.072, 1.12, 1.178, 1.272, 1.365, 1.484, 1.574],
    adr: [56.6, 64.4, 68.4, 72.6, 75.3, 77.7, 79.9, 82.1, 84.7, 88.1, 93.1, 97.8, 103.2, 107.4],
    kast: [58, 61, 63, 65, 66, 67, 67.5, 68, 69, 70, 72, 73, 75, 76],
    multiKills: [2.03, 2.64, 2.94, 3.31, 3.55, 3.78, 3.97, 4.19, 4.43, 4.74, 5.19, 5.6, 6.13, 6.46],
    firstKills: [1.01, 1.33, 1.52, 1.75, 1.92, 2.08, 2.24, 2.41, 2.6, 2.83, 3.19, 3.5, 3.89, 4.15],
    leetify: [-3.23, -1.84, -1.13, -0.46, 0.06, 0.49, 0.89, 1.37, 1.85, 2.5, 3.25, 3.95, 4.94, 6.05]
  };
  // Percentile (0-1) of a value on a quantile table, linear between steps, 0.5% / 99.5% outside it.
  function quantileRank(value, table) {
    if (value <= table[0]) return 0.005;
    if (value >= table[table.length - 1]) return 0.995;
    for (let i = 1; i < table.length; i++) if (value <= table[i]) {
      const span = table[i] - table[i - 1];
      return QUANTILE_STEPS[i - 1] + (span > 0 ? (value - table[i - 1]) / span : 0) * (QUANTILE_STEPS[i] - QUANTILE_STEPS[i - 1]);
    }
    return 0.995;
  }
  // Normal quantile (Acklam's approximation) and normal CDF (Abramowitz-Stegun 7.1.26).
  function probit(p) {
    const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
    const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
    const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
    const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
    if (p < 0.02425) {
      const q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - 0.02425) return -probit(1 - p);
    const q = p - 0.5, r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  function normalCdf(z) {
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
  }
  // The month whose per-match figures are used: this month once it has 5+ matches, else the closed previous month.
  function impactMonth(player) {
    const current = player.monthDetail && player.monthStats?.matches > 0 ? { detail: player.monthDetail, matches: player.monthStats.matches } : null;
    const previous = player.prevMonth?.detail && player.prevMonth.value?.matches > 0 ? { detail: player.prevMonth.detail, matches: player.prevMonth.value.matches } : null;
    return current?.matches >= 5 ? current : previous || current;
  }
  const perMatch = key => player => {
    const month = impactMonth(player);
    return month && Number.isFinite(month.detail[key]) ? month.detail[key] / month.matches : null;
  };
  const IMPACT_METRICS = [
    // [label, read, quantile table, weight]
    ["K/D", player => player.stats.kd, "kd", 0.25],
    ["ADR", player => [monthly(player, "adr"), player.card?.stats?.adr, player.rep?.stats?.adr].find(Number.isFinite), "adr", 0.3],
    ["Multi-kills", perMatch("multiKills"), "multiKills", 0.15],
    ["First kills", perMatch("firstKills"), "firstKills", 0.15],
    ["KAST", player => [monthly(player, "kast"), player.card?.stats?.kast, player.rep?.stats?.kast].find(Number.isFinite), "kast", 0.1],
    ["Leetify", player => player.leetify?.rating, "leetify", 0.15]
  ];
  // Spread of the weighted normal scores over the same players (correlated metrics average to less than 1), so the
  // combined figure is a real percentile again.
  const IMPACT_SPREAD = 0.9;
  // Combined impact as a normal score over every GC player (0 = the GC median), before any shrinking.
  function impactZ(player) {
    if (!Number.isFinite(player?.stats?.kd) || !(player.stats.matches >= 5)) return null;
    const parts = IMPACT_METRICS.map(([label, read, table, weight]) => {
      const value = read(player);
      return { label, value, z: Number.isFinite(value) ? probit(quantileRank(value, IMPACT_QUANTILES[table])) : null, weight };
    }).filter(part => Number.isFinite(part.z));
    const weight = parts.reduce((sum, part) => sum + part.weight, 0);
    return { z: parts.reduce((sum, part) => sum + part.z * part.weight, 0) / weight / IMPACT_SPREAD, parts, matches: player.stats.matches };
  }
  // The headline "Nível de jogo" (0–100) is anchored on the MONTHLY K/D, as HLTV reads pro players: K/D 1.00 is an
  // average player (score 50) and every step up is a better player. HLTV reference (pros, last 12 months): the
  // average pro sits around 1.00, good starters 1.10–1.20, stars 1.25–1.35 and the very top (donk, ZywOo, m0NESY)
  // 1.35–1.45. The GC lobbies the extension saw (10,704 players, Nov 2026) match that scale: median monthly K/D
  // 1.03, top 10% 1.29, top 5% 1.39, top 1% 1.63.
  // K/D carries 70% of the score; ADR 15% (it moves with K/D but also counts damage without the kill), and the
  // impact figures (first kills, multi-kills), KAST and Leetify share the rest. Each figure becomes a 0–100 score on
  // its own scale (SKILL_SCALES: K/D and ADR on fixed anchors, the others as a percentile among GC players).
  // The K/D is this month's once it has 10 matches, else the last two months'. With fewer than 10 matches the score is
  // pulled towards 50 (5 matches count 75%); from 10 on, the K/D speaks for itself.
  const SKILL_SCALES = {
    kd: [[0.6, 5], [0.75, 15], [0.85, 28], [0.95, 42], [1.0, 50], [1.1, 63], [1.2, 75], [1.3, 84], [1.4, 91], [1.55, 97], [1.8, 100]],
    adr: [[55, 5], [65, 18], [72, 35], [78, 47], [80, 50], [88, 65], [95, 78], [102, 88], [110, 95], [120, 100]],
    kast: [[58, 10], [63, 30], [67, 47], [68, 50], [71, 65], [74, 80], [78, 93], [82, 100]]
  };
  function onScale(value, anchors) {
    if (value <= anchors[0][0]) return anchors[0][1] * Math.max(0, value) / anchors[0][0];
    for (let i = 1; i < anchors.length; i++) if (value <= anchors[i][0]) {
      const [x0, y0] = anchors[i - 1];
      const [x1, y1] = anchors[i];
      return y0 + (value - x0) / (x1 - x0) * (y1 - y0);
    }
    return anchors.at(-1)[1];
  }
  // The K/D the score stands on: this month with 10+ matches, else the two months together.
  function monthlyKd(player) {
    const month = player.monthStats;
    if (month?.matches >= 10 && month.deaths > 0) return { kd: month.kills / month.deaths, matches: month.matches, period: "mês atual" };
    if (Number.isFinite(player.stats?.kd) && player.stats.matches >= 5) return { kd: player.stats.kd, matches: player.stats.matches, period: "últimos 2 meses" };
    return null;
  }
  const percentileOf = table => value => quantileRank(value, IMPACT_QUANTILES[table]) * 100;
  const SKILL_METRICS = [
    // [label, read, to 0–100, weight]
    ["K/D", player => monthlyKd(player)?.kd, value => onScale(value, SKILL_SCALES.kd), 0.65],
    ["ADR", player => [monthly(player, "adr"), player.card?.stats?.adr, player.rep?.stats?.adr].find(Number.isFinite), value => onScale(value, SKILL_SCALES.adr), 0.14],
    ["First kills", perMatch("firstKills"), percentileOf("firstKills"), 0.05],
    ["Multi-kills", perMatch("multiKills"), percentileOf("multiKills"), 0.04],
    ["KAST", player => [monthly(player, "kast"), player.card?.stats?.kast, player.rep?.stats?.kast].find(Number.isFinite), value => onScale(value, SKILL_SCALES.kast), 0.03],
    ["HLTV 2.0", player => player.rep?.stats?.hltv, value => onScale(value, SKILL_SCALES.kd), 0.03],
    ["Firepower", player => player.card?.firepower, value => Math.max(0, Math.min(100, value)), 0.03],
    ["Leetify", player => player.leetify?.rating, percentileOf("leetify"), 0.03]
  ];
  // Tiers by score, i.e. roughly by monthly K/D: Fraco < 0.80, Abaixo da média 0.80–0.94, Médio 0.95–1.09,
  // Bom 1.10–1.29, Muito bom 1.30–1.39, Elite 1.40+ (HLTV star level). A top-1% GC rating with a score of 80+ is Elite
  // too: up there the K/D is made against the strongest GC players.
  const SKILL_TIERS = [[88, "Elite"], [80, "Muito bom"], [62, "Bom"], [40, "Médio"], [20, "Abaixo da média"], [0, "Fraco"]];
  const ELITE_WITH_TOP = 80;
  const levelOf = player => Number.isInteger(player?.level) && player.level >= 1 ? Math.min(21, player.level) : null;
  function expectedScoreForLevel(level) {
    if (!level) return null;
    const [kd, adr, kast] = LEVEL_NORMS[Math.min(21, Math.max(1, level)) - 1];
    return Math.round((onScale(kd, SKILL_SCALES.kd) * 0.65 + onScale(adr, SKILL_SCALES.adr) * 0.14 + onScale(kast, SKILL_SCALES.kast) * 0.03) / 0.82);
  }
  // Score memo: the same snapshot object is scored by many views (strip, panel, ranking, popup) on every repaint.
  const skillMemo = new WeakMap();
  function skillScore(player) {
    if (!player || typeof player !== "object") return null;
    const memo = skillMemo.get(player);
    if (memo && memo.kd === player.stats?.kd && memo.level === player.level && memo.matches === player.stats?.matches &&
      memo.month === player.monthStats && memo.card === player.card && memo.rep === player.rep &&
      memo.leetify === player.leetify && memo.rating === player.rating) return memo.result;
    const result = computeSkill(player);
    skillMemo.set(player, { kd: player.stats?.kd, level: player.level, matches: player.stats?.matches, month: player.monthStats,
      card: player.card, rep: player.rep, leetify: player.leetify, rating: player.rating, result });
    return result;
  }
  function computeSkill(player) {
    const base = monthlyKd(player);
    if (!base) return null;
    const parts = SKILL_METRICS.map(([label, read, scale, weight]) => {
      const value = read(player);
      return { label, value, score: Number.isFinite(value) ? scale(value) : null, weight };
    }).filter(part => Number.isFinite(part.score));
    const weight = parts.reduce((sum, part) => sum + part.weight, 0);
    const raw = parts.reduce((sum, part) => sum + part.score * part.weight, 0) / weight;
    const shrink = Math.min(1, 0.5 + base.matches / 20);
    const score = Math.round(Math.max(0, Math.min(100, 50 + (raw - 50) * shrink)));
    const top = gcTop(player.rating);
    const tier = top?.elite && score >= ELITE_WITH_TOP ? "Elite" : SKILL_TIERS.find(([min]) => score >= min)[1];
    const level = levelOf(player);
    const norm = level ? LEVEL_NORMS[level - 1] : null;
    const expectedScore = expectedScoreForLevel(level);
    const levelDelta = expectedScore !== null ? score - expectedScore : null;
    return { score, tier, kd: Math.round(base.kd * 100) / 100, kdMatches: base.matches, kdPeriod: base.period,
      basis: parts.map(part => part.label), matches: base.matches, lowSample: base.matches < 10, top, level,
      expectedScore, levelDelta,
      expected: norm ? { kd: norm[0], adr: norm[1], kast: norm[2] } : null };
  }
  function extractPlayerId(html) {
    const patterns = [
      /CS\s*GCID\s*:\s*(\d+)/i,
      /data-player(?:-id|Id)=["'](\d+)["']/i,
      /["'](?:playerId|player_id|gcid)["']\s*:\s*["']?(\d+)/i
    ];
    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match) return match[1];
    }
    return null;
  }
  function parsePlayerInput(text) {
    const players = new Map();
    for (const item of text.split(/[\n,;]+/)) {
      const value = item.trim();
      if (!value) continue;
      let id = null;
      try {
        const url = new URL(value);
        if (/(^|\.)gamersclub\.(?:com\.br|gg)$/.test(url.hostname)) id = url.pathname.match(/^\/(?:player|jogador)\/([^/?#]+)/i)?.[1];
      } catch { if (/^[\w-]+$/.test(value)) id = value; }
      if (id) {
        try { id = decodeURIComponent(id); } catch { continue; }
        players.set(id.toLowerCase(), { id, name: id });
      }
    }
    return [...players.values()];
  }
  root.GCAnalyzer = { monthKeys, parseMonth, readStats, latestMatchRef, recentForm, playerRating, lastMatchStats, monthDetails, matchPlayerStats, matchTeams, rivalHistory, mapStats, teamMaps, mapEdges, mapMatchup, mapVeto, vetoPlan, mapName, activeMapPool, mapNotes, parsePlayerCard, combineMonths, assessLobby, hoursPass, agePass, levelSpread, assessRelativeLobby, accountState, isOfficial, challengeVerdict, lobbyVerdict, rankLobbies, lobbyFacts, mapPlan, logVerdicts, settleVerdicts, verdictAccuracy, winChance, accountMark, togetherHistory, teammateReport, roomKey, teamSnapshot, teamGaps, beforeMatch, logRooms, playedRooms, chanceModel, skillScore, impactZ, gcTop, extractPlayerId, extractSteamId, extractGcLevel, summarizeLobby, compareLobbies, parsePlayerInput };
})(typeof module === "object" && module.exports ? module.exports : globalThis);
