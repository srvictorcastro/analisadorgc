(function (root) {
  "use strict";
  // One player card for the GC hover, the popup and the dashboard. Every class is prefixed "gcx-" so it
  // can live next to the site's CSS or the popup's.
  const css = `
    .gcx { --gcx-bg: #0f141b; --gcx-line: #232c38; --gcx-text: #eef2f6; --gcx-muted: #8d9aa8; --gcx-soft: #161d26;
      --gcx-good: #4ade80; --gcx-bad: #ff7a6b; --gcx-warn: #fbbf24; --gcx-blue: #4c8dff; --gcx-gold: #f5b301;
      color: var(--gcx-text); font: 13px/1.4 system-ui, "Segoe UI", Arial, sans-serif; font-variant-numeric: tabular-nums; }
    .gcx.gcx-floating { width: 330px; padding: 14px; background: var(--gcx-bg); border: 1px solid var(--gcx-line); border-radius: 14px;
      box-shadow: 0 18px 40px #000b, 0 2px 6px #0006; animation: gcx-in .14s ease-out; }
    @keyframes gcx-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .gcx.gcx-floating { animation: none; } }
    .gcx * { box-sizing: border-box; }
    .gcx-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
    .gcx-avatar { width: 38px; height: 38px; border-radius: 10px; object-fit: cover; background: var(--gcx-soft); flex: none; }
    .gcx-id { flex: 1; min-width: 0; }
    .gcx-name { font-size: 15px; font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gcx-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 2px; font-size: 11px; color: var(--gcx-muted); }
    .gcx-badge { display: inline-flex; align-items: center; gap: 3px; font-weight: 700; }
    .gcx-badge.gcx-verified { color: var(--gcx-blue); }
    .gcx-badge.gcx-prime { color: var(--gcx-gold); }
    .gcx-level { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%;
      border: 2px solid var(--gcx-gold); font-weight: 900; font-size: 13px; }
    .gcx-kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1px; background: var(--gcx-line);
      border: 1px solid var(--gcx-line); border-radius: 10px; overflow: hidden; }
    .gcx-kpi { background: var(--gcx-soft); padding: 8px 10px; min-width: 0; }
    .gcx-kpi span { display: block; font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: var(--gcx-muted); }
    .gcx-kpi strong { display: block; font-size: 20px; font-weight: 800; line-height: 1.2; margin-top: 2px; }
    .gcx-kpi em { display: block; font-style: normal; font-size: 11px; color: var(--gcx-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .gcx-rows { margin-top: 10px; display: grid; gap: 7px; }
    .gcx-row { display: grid; grid-template-columns: 62px minmax(0, 1fr) auto; align-items: center; gap: 8px; min-height: 18px; }
    .gcx-label { font-size: 11px; color: var(--gcx-muted); }
    .gcx-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gcx-aside { font-size: 12px; color: var(--gcx-muted); white-space: nowrap; }
    .gcx-form { display: flex; gap: 3px; }
    .gcx-form i { width: 14px; height: 14px; border-radius: 3px; background: #3a4552; font-style: normal; font-size: 9px; font-weight: 900;
      display: grid; place-items: center; color: #0b0f14; }
    .gcx-form i.gcx-w { background: var(--gcx-good); }
    .gcx-form i.gcx-l { background: var(--gcx-bad); }
    .gcx-form i.gcx-last { outline: 2px solid var(--gcx-text); outline-offset: 1px; }
    .gcx-result { font-weight: 800; }
    .gcx-sep { color: var(--gcx-muted); margin: 0 4px; }
    .gcx-trust { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--gcx-line); }
    .gcx-pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 999px; background: var(--gcx-soft);
      border: 1px solid var(--gcx-line); font-size: 11px; font-weight: 700; color: var(--gcx-muted); }
    .gcx-pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .gcx-good { color: var(--gcx-good) !important; } .gcx-bad { color: var(--gcx-bad) !important; } .gcx-warn { color: var(--gcx-warn) !important; }
    .gcx-note { color: var(--gcx-muted); font-size: 12px; }
    .gcx-skeleton { height: 12px; border-radius: 6px; background: linear-gradient(90deg, #18202a, #222c38, #18202a); background-size: 200% 100%;
      animation: gcx-shimmer 1.2s linear infinite; margin-top: 8px; }
    @keyframes gcx-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
    .gcx-skill { margin-bottom: 12px; }
    .gcx-skill-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .gcx-caption { font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: var(--gcx-muted); }
    .gcx-skill-top strong { font-size: 15px; font-weight: 800; color: var(--gcx-c); }
    .gcx-skill-top strong small { font-size: 11px; font-weight: 700; margin-left: 4px; }
    .gcx-pro { color: #facc15; }
    .gcx-top { display: inline-block; margin: 2px 0 4px; padding: 1px 7px; border-radius: 999px; font-size: 10px; font-weight: 700;
      letter-spacing: .03em; color: var(--gcx-muted); border: 1px solid currentColor; }
    .gcx-top.gcx-elite { color: #38bdf8; background: rgba(56, 189, 248, .12); }
    .gcx-bar { position: relative; height: 8px; margin: 5px 0 4px; border-radius: 4px; background: var(--gcx-soft);
      border: 1px solid var(--gcx-line); overflow: hidden; }
    .gcx-bar i { position: absolute; inset: 0 auto 0 0; border-radius: 3px; background: var(--gcx-c); }
    .gcx-bar.gcx-thin { height: 5px; margin: 4px 0 0; }
    .gcx-ticks { display: flex; justify-content: space-between; font-size: 9px; color: var(--gcx-muted); }
    .gcx-basis { font-size: 11px; color: var(--gcx-muted); margin-top: 3px; }
    .gcx-rep { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--gcx-line); }
    .gcx-rep-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .gcx-rep-top strong { font-size: 13px; font-weight: 800; color: var(--gcx-c); }
    .gcx-rep-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; margin-top: 8px; }
    .gcx-rep-grid div { background: var(--gcx-soft); border: 1px solid var(--gcx-line); border-radius: 6px; padding: 4px 6px; min-width: 0; }
    .gcx-rep-grid span { display: block; font-size: 9px; letter-spacing: .04em; text-transform: uppercase; color: var(--gcx-muted);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .gcx-rep-grid b { display: block; font-size: 13px; font-weight: 800; white-space: nowrap; }
    .gcx-maps { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--gcx-line); }
    .gcx-maps-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; margin-top: 8px; }
    .gcx-map { background: var(--gcx-soft); border: 1px solid var(--gcx-line); border-radius: 6px; padding: 4px 6px 5px; min-width: 0; }
    .gcx-map.gcx-few { opacity: .55; }
    .gcx-map span { display: block; font-size: 9px; letter-spacing: .04em; text-transform: uppercase; color: var(--gcx-muted);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .gcx-map b { font-size: 13px; font-weight: 800; color: var(--gcx-c); }
    .gcx-map small { margin-left: 3px; font-size: 10px; color: var(--gcx-muted); }
    .gcx-map .gcx-bar { height: 3px; margin: 3px 0 0; border: 0; background: var(--gcx-line); }`;

  const dec = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",") : "—";
  const int = value => Number.isFinite(value) ? Math.round(value).toLocaleString("pt-BR") : "—";
  const pct = value => Number.isFinite(value) ? `${Math.round(value)}%` : "—";
  const signed = (value, digits = 2) => Number.isFinite(value) ? `${value > 0 ? "+" : value < 0 ? "−" : "±"}${dec(Math.abs(value), digits)}` : "";
  const tone = value => !Number.isFinite(value) || value === 0 ? "" : value > 0 ? "gcx-good" : "gcx-bad";

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function row(label, value, aside) {
    const line = el("div", "gcx-row");
    line.append(el("span", "gcx-label", label));
    line.append(typeof value === "string" ? el("span", "gcx-value", value) : value);
    line.append(aside == null ? el("span") : typeof aside === "string" ? el("span", "gcx-aside", aside) : aside);
    return line;
  }
  function kpi(label, value, note, noteTone = "") {
    const box = el("div", "gcx-kpi");
    box.append(el("span", "", label), el("strong", "", value), el("em", noteTone, note || " "));
    return box;
  }
  function pill(text, state = "") {
    return el("span", `gcx-pill ${state}`, text);
  }
  function extraStats(stats) {
    if (!stats) return "";
    return [Number.isFinite(stats.adr) && `ADR ${int(stats.adr)}`, Number.isFinite(stats.hs) && `HS ${pct(stats.hs)}`,
      Number.isFinite(stats.kast) && `KAST ${pct(stats.kast)}`].filter(Boolean).join(" · ");
  }

  const TIER_COLORS = { Elite: "#38bdf8", "Muito bom": "#4ade80", Bom: "#a3e635", "Médio": "#e8edf5", "Abaixo da média": "#fbbf24", Fraco: "#ff7a6b" };
  // "Nível de jogo": GCAnalyzer.skillScore — anchored on the monthly K/D (1,00 = médio, HLTV scale), with ADR,
  // first kills, multi-kills, KAST and Leetify weighing less.
  function skill(player) {
    const result = root.GCAnalyzer?.skillScore?.(player);
    if (!result) return null;
    const box = el("div", "gcx-skill");
    box.style.setProperty("--gcx-c", TIER_COLORS[result.tier]);
    const top = el("div", "gcx-skill-top");
    const value = el("strong", "", String(result.score));
    value.append(el("small", "", result.tier));
    top.append(el("span", "gcx-caption", "Nível de jogo"), value);
    // Position by GC rating (points), apart from the impact score.
    const badge = result.top ? el("div", `gcx-top${result.top.elite ? " gcx-elite" : ""}`, `${result.top.elite ? "Elite · " : ""}${result.top.label}`) : null;
    if (badge) badge.title = "Posição pelo rating GC entre ~10 mil jogadores vistos pela extensão";
    const bar = el("div", "gcx-bar");
    bar.setAttribute("role", "meter");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.setAttribute("aria-valuenow", String(result.score));
    bar.setAttribute("aria-label", `Nível de jogo ${result.score} de 100, ${result.tier}`);
    const fill = el("i");
    fill.style.width = `${result.score}%`;
    bar.append(fill);
    const ticks = el("div", "gcx-ticks");
    for (const label of ["Fraco", "Abaixo", "Médio", "Bom", "Muito bom", "Elite"]) ticks.append(el("span", "", label));
    const kd = String(result.kd.toFixed(2)).replace(".", ",");
    const basis = el("div", "gcx-basis", `K/D ${kd} (${result.kdPeriod}, ${result.kdMatches} partidas) · base: ${result.basis.join(", ")}${result.lowSample ? " · amostra pequena" : ""}`);
    // The scale the K/D is read on (HLTV, pro players) and what is typical of the player's GC level.
    const typical = result.expected ? ` · típico do Nv ${result.level}: ${result.expected.kd.toFixed(2).replace(".", ",")}` : "";
    const levelDelta = Number.isFinite(result.levelDelta) ? ` (${result.levelDelta > 0 ? "+" : ""}${result.levelDelta} pts vs nível)` : "";
    const relative = el("div", "gcx-basis", `Escala HLTV: K/D 1,00 médio · 1,10 bom · 1,30 muito bom · 1,40 elite${typical}${levelDelta}`);
    box.append(top, ...(badge ? [badge] : []), bar, ticks, basis, ...(relative ? [relative] : []));
    return box;
  }
  // CSRep: trust score plus whichever gameplay stats its API returned for this player.
  const REP_METRICS = [
    ["timeToDamage", "Até dano", value => `${int(value)} ms`, "Tempo até causar dano"], ["reactionTime", "Reação", value => `${int(value)} ms`],
    ["crosshair", "Mira", value => `${dec(value, 1)}°`], ["preaim", "Preaim", value => `${dec(value, 1)}°`],
    ["hltv", "HLTV 2.0", value => dec(value)], ["adr", "ADR", value => dec(value, 1)],
    ["kast", "KAST", value => `${dec(value, 1)}%`], ["aimAccuracy", "Precisão", value => `${dec(value, 1)}%`],
    ["headAccuracy", "Cabeça", value => `${dec(value, 1)}%`], ["winrate", "Vitórias", pct], ["opening", "Abertura", pct],
    ["clutch", "Clutch", pct], ["trade", "Trade", pct], ["survival", "Sobrevive", pct],
    ["wallbang", "Wallbang", value => `${dec(value, 1)}%`], ["smoke", "Smoke", value => `${dec(value, 1)}%`]
  ];
  function csrep(player) {
    const rep = player.rep || {};
    const stats = rep.stats || {};
    const shown = REP_METRICS.filter(([key]) => Number.isFinite(stats[key]));
    if (!Number.isFinite(rep.trust) && !shown.length) return null;
    const box = el("div", "gcx-rep");
    if (Number.isFinite(rep.trust)) {
      const label = rep.trust >= 85 ? "Excelente" : rep.trust >= 70 ? "Boa" : rep.trust >= 50 ? "Regular" : "Baixa";
      box.style.setProperty("--gcx-c", rep.trust >= 70 ? "var(--gcx-good)" : rep.trust >= 50 ? "var(--gcx-warn)" : "var(--gcx-bad)");
      const top = el("div", "gcx-rep-top");
      top.append(el("span", "gcx-caption", "Confiança CSRep"), el("strong", "", `${int(rep.trust)}% · ${label}`));
      const bar = el("div", "gcx-bar gcx-thin");
      const fill = el("i");
      fill.style.width = `${Math.min(100, Math.max(0, rep.trust))}%`;
      bar.append(fill);
      box.append(top, bar);
    } else box.append(el("span", "gcx-caption", "CSRep"));
    if (shown.length) {
      const grid = el("div", "gcx-rep-grid");
      for (const [key, label, format, hint] of shown) {
        const cell = el("div");
        cell.title = hint || label;
        cell.append(el("span", "", label), el("b", "", format(stats[key])));
        grid.append(cell);
      }
      box.append(grid);
    }
    if (Number.isFinite(stats.matches)) box.append(el("div", "gcx-basis", `Últimas ${int(stats.matches)} partidas no CSRep`));
    return box;
  }

  // Leetify (players with an account, mostly their GC matches): rating, aim and positioning, FACEIT level, win rate.
  function leetify(player) {
    const data = player.leetify;
    if (!data || data.missing || (!Number.isFinite(data.rating) && !Number.isFinite(data.aim))) return null;
    const box = el("div", "gcx-rep");
    const top = el("div", "gcx-rep-top");
    top.append(el("span", "gcx-caption", "Leetify"),
      el("span", "gcx-aside", [Number.isFinite(data.matches) && `${int(data.matches)} partidas`, Number.isFinite(data.gcShare) && `${data.gcShare}% GC`].filter(Boolean).join(" · ")));
    const grid = el("div", "gcx-rep-grid");
    for (const [label, value, hint, toneOf] of [
      ["Rating", Number.isFinite(data.rating) ? signed(data.rating) : null, "Rating Leetify: impacto por partida, 0 = média", data.rating],
      ["Mira", Number.isFinite(data.aim) ? int(data.aim) : null, "Nota de mira do Leetify, 0–100", data.aim >= 80 ? 1 : data.aim < 60 ? -1 : 0],
      ["Posição", Number.isFinite(data.positioning) ? int(data.positioning) : null, "Nota de posicionamento do Leetify, 0–100", 0],
      ["FACEIT", Number.isInteger(data.faceit) ? `Nv ${data.faceit}` : null, data.faceitElo ? `ELO ${data.faceitElo}` : "Nível na FACEIT", data.faceit >= 8 ? 1 : 0]
    ]) {
      if (value == null) continue;
      const cell = el("div");
      cell.title = hint;
      cell.append(el("span", "", label), el("b", tone(toneOf), value));
      grid.append(cell);
    }
    box.append(top, grid);
    return box;
  }
  // CSWatch: the community reputation (0–100) and the parts that matter before a challenge, plus its reasons.
  const WATCH_PARTS = [["account_legitimacy", "Legitim.", "Legitimidade da conta"], ["rank_trajectory", "Rank", "Trajetória de rank"],
    ["skill_consistency", "Consistência", "Consistência de habilidade"], ["community_reports", "Denúncias", "Denúncias da comunidade"]];
  const RISK = { low: "risco baixo", medium: "risco médio", high: "risco alto" };
  // Its reasons in Portuguese; the ones that say nothing about the player (no real name, no country…) are left out.
  const FACTORS = [[/^Few games owned \((\d+)\)/i, count => `Poucos jogos (${count})`], [/game library private/i, "Biblioteca privada"],
    [/private steam profile/i, "Perfil privado"], [/cs2 playtime not visible/i, "Horas de CS2 ocultas"],
    [/account creation date unknown/i, "Idade da conta desconhecida"], [/^no (real name|last logoff|country)/i, null]];
  function factorText(text) {
    for (const [pattern, out] of FACTORS) {
      const match = text.match(pattern);
      if (match) return typeof out === "function" ? out(match[1]) : out;
    }
    return text;
  }
  function cswatch(player) {
    const watch = player.watch || {};
    if (!Number.isFinite(watch.score)) return null;
    const box = el("div", "gcx-rep");
    box.style.setProperty("--gcx-c", watch.score >= 80 ? "var(--gcx-good)" : watch.score >= 60 ? "var(--gcx-warn)" : "var(--gcx-bad)");
    const top = el("div", "gcx-rep-top");
    top.append(el("span", "gcx-caption", "Reputação CSWatch"), el("strong", "", [`${int(watch.score)}/100`, RISK[watch.risk]].filter(Boolean).join(" · ")));
    // When the figure was read, and whether CSWatch itself marked it as an old snapshot (the site recomputes it
    // when the profile is opened there, so it may show a newer number).
    const age = Number.isFinite(watch.checkedAt) ? Date.now() - watch.checkedAt : null;
    const ageText = age === null ? null : age < 3_600_000 ? "lido agora há pouco" : age < 86_400_000 ? `lido há ${Math.round(age / 3_600_000)} h` : `lido há ${Math.round(age / 86_400_000)} d`;
    top.title = [ageText && `Reputação ${ageText}`, watch.stale ? "o CSWatch marcou o dado como desatualizado; o site recalcula ao abrir o perfil" : null]
      .filter(Boolean).join(" · ");
    const bar = el("div", "gcx-bar gcx-thin");
    const fill = el("i");
    fill.style.width = `${Math.min(100, Math.max(0, watch.score))}%`;
    bar.append(fill);
    box.append(top, bar);
    const parts = WATCH_PARTS.filter(([key]) => Number.isFinite(watch.parts?.[key]));
    if (parts.length) {
      const grid = el("div", "gcx-rep-grid");
      for (const [key, label, hint] of parts) {
        const cell = el("div");
        cell.title = `${hint}: ${int(watch.parts[key])} de 100`;
        cell.append(el("span", "", label), el("b", watch.parts[key] < 50 ? "gcx-bad" : watch.parts[key] < 70 ? "gcx-warn" : "", int(watch.parts[key])));
        grid.append(cell);
      }
      box.append(el("div", "gcx-basis", "Partes da nota (0–100 cada)"), grid);
    }
    if (watch.stale) box.append(el("div", "gcx-basis", "Dado antigo no CSWatch: pode estar diferente no site"));
    const reasons = (watch.factors || []).map(factorText).filter(Boolean).slice(0, 3);
    if (reasons.length) box.append(el("div", "gcx-basis", reasons.join(" · ")));
    return box;
  }
  const since = days => days < 60 ? `há ${days} dias` : days < 730 ? `há ${Math.round(days / 30)} meses` : `há ${Math.floor(days / 365)} anos`;
  // Every map in the player's history: win rate, record and a bar, best first. Maps with under 3 matches are dimmed.
  function mapGrid(player) {
    const maps = player.maps;
    const all = Array.isArray(maps?.all) ? maps.all.filter(entry => entry?.map && entry.matches > 0) : [];
    if (!all.length) return null;
    const box = el("div", "gcx-maps");
    const top = el("div", "gcx-rep-top");
    top.append(el("span", "gcx-caption", "Mapas"), el("span", "gcx-aside", `${int(maps.matches)} partidas`));
    const grid = el("div", "gcx-maps-grid");
    for (const entry of [...all].sort((a, b) => b.winRate - a.winRate || b.matches - a.matches).slice(0, 8)) {
      const cell = el("div", `gcx-map${entry.matches < 3 ? " gcx-few" : ""}`);
      cell.style.setProperty("--gcx-c", entry.winRate >= 55 ? "var(--gcx-good)" : entry.winRate <= 45 ? "var(--gcx-bad)" : "var(--gcx-text)");
      const mark = entry.map === maps.best?.map ? "▲ " : entry.map === maps.worst?.map ? "▼ " : "";
      cell.title = `${entry.map}: ${entry.wins} vitórias em ${entry.matches} partidas${mark === "▲ " ? " · melhor mapa" : mark ? " · pior mapa" : ""}`;
      const bar = el("div", "gcx-bar");
      const fill = el("i");
      fill.style.width = `${Math.min(100, Math.max(0, entry.winRate))}%`;
      bar.append(fill);
      cell.append(el("span", "", `${mark}${entry.map}`), el("b", "", pct(entry.winRate)), el("small", "", `${entry.wins}/${entry.matches}`), bar);
      grid.append(cell);
    }
    box.append(top, grid);
    return box;
  }

  function header(player) {
    const head = el("div", "gcx-head");
    const id = String(player.gcId || player.id || "");
    if (/^\d+$/.test(id)) {
      const avatar = el("img", "gcx-avatar");
      avatar.alt = "";
      avatar.referrerPolicy = "no-referrer";
      avatar.src = `https://static.gamersclub.com.br/players/avatar/${id}/${id}_full.jpg`;
      avatar.addEventListener("error", () => avatar.replaceWith(el("div", "gcx-avatar")));
      head.append(avatar);
    }
    const who = el("div", "gcx-id");
    who.append(el("div", "gcx-name", player.name || id));
    const meta = el("div", "gcx-meta");
    const card = player.card || {};
    if (card.verified) meta.append(el("span", "gcx-badge gcx-verified", "✓ Verificado"));
    if (card.prime) meta.append(el("span", "gcx-badge gcx-prime", "★ Prime"));
    // GC flags for professional players (Major) and the level the GC matchmaking really uses.
    if (card.major || card.pro || card.official) meta.append(el("span", "gcx-badge gcx-pro", card.major ? "🏆 Pro · Major" : card.pro ? "🏆 Pro" : "🏆 Conta oficial"));
    if (Number.isInteger(card.matchmakingLevel) && Number.isInteger(player.level) && card.matchmakingLevel !== player.level) {
      const gap = card.matchmakingLevel - player.level;
      const mm = el("span", gap >= 3 ? "gcx-bad" : "", `Joga como Nv ${card.matchmakingLevel}`);
      mm.title = "Nível que o matchmaking da GC usa para este jogador" + (gap >= 3 ? " — bem acima do nível exibido: possível smurf" : "");
      meta.append(mm);
    }
    if (card.role) meta.append(el("span", "", card.role));
    if (card.calibrating) meta.append(el("span", "gcx-warn", "Calibrando"));
    if (Number.isFinite(player.rating)) meta.append(el("span", "", `Rating ${int(player.rating)}`));
    if (meta.childNodes.length) who.append(meta);
    head.append(who);
    if (Number.isInteger(player.level)) head.append(el("div", "gcx-level", String(player.level)));
    return head;
  }

  function trust(player) {
    const box = el("div", "gcx-trust");
    const card = player.card || {};
    if (card.verified === false) box.append(pill("Não verificado"));
    if (card.prime === false) box.append(pill("Sem Prime"));
    const steam = player.steam || {};
    const rep = player.rep || {};
    const bans = [steam.vacBanned && "VAC", steam.gameBans > 0 && `${steam.gameBans} ban em jogo`,
      !steam.vacBanned && rep.vacBan && "VAC (CSRep)", rep.faceitBan && "FACEIT"].filter(Boolean);
    if (bans.length) box.append(pill(`Banido · ${bans.join(", ")}${player.watch?.lastBanDays ? ` · ${since(player.watch.lastBanDays)}` : ""}`, "gcx-bad"));
    else if (player.watch?.flagged) box.append(pill("Sinalizado no CSWatch", "gcx-warn"));
    else if (steam.vacBanned === false) box.append(pill("Sem ban", "gcx-good"));
    if (Number.isFinite(steam.ageDays)) {
      const years = Math.floor(steam.ageDays / 365);
      box.append(steam.ageDays < 365 ? pill(`Conta nova · ${steam.ageDays} d`, "gcx-bad")
        : pill(`Conta de ${years} ${years === 1 ? "ano" : "anos"}`, "gcx-good"));
    }
    if (Number.isFinite(steam.hours)) box.append(pill(`${int(steam.hours)} h de CS2`, steam.hoursOk ? "" : "gcx-bad"));
    else if (steam.privateProfile) box.append(pill("Perfil Steam privado"));
    else if (steam.hoursHidden) box.append(pill("Horas privadas"));
    else if (steam.pending) box.append(pill("Checando Steam…"));
    else if (!player.steamId) box.append(pill("Steam não vinculada", "gcx-warn"));
    else if (!Number.isFinite(steam.ageDays)) box.append(pill("Steam sem dados"));
    return box;
  }

  function render(player, { header: showHeader = true, floating = false } = {}) {
    const root = el("div", floating ? "gcx gcx-floating" : "gcx");
    if (showHeader) root.append(header(player));
    if (player.loading) {
      root.append(el("div", "gcx-skeleton"), el("div", "gcx-skeleton"), el("div", "gcx-skeleton"));
      return root;
    }
    if (player.error || !player.stats) {
      root.append(el("div", "gcx-note", player.error || "Sem dados para este jogador."));
      return root;
    }

    const level = skill(player);
    if (level) root.append(level);
    const last = player.lastMatch;
    const month = player.monthStats;
    const monthKd = month?.matches ? month.kd : null;
    const lastVsMonth = Number.isFinite(last?.kd) && Number.isFinite(monthKd) ? last.kd - monthKd : null;
    const kpis = el("div", "gcx-kpis");
    kpis.append(
      kpi("K/D última", last && Number.isFinite(last.kd) ? dec(last.kd) : "—",
        lastVsMonth === null ? (last ? "sem K/D" : "sem partida") : `${signed(lastVsMonth)} vs mês`, tone(lastVsMonth)),
      kpi("K/D mês", month?.matches ? dec(month.kd) : "—", month?.matches ? `${month.matches} partidas` : "sem partidas"),
      kpi("Vitórias mês", month?.matches && Number.isFinite(month.wins) ? pct(month.wins / month.matches * 100) : "—",
        month?.matches && Number.isFinite(month.wins) ? `${month.wins}V ${month.losses}D` : ""));
    root.append(kpis);

    const rows = el("div", "gcx-rows");
    const form = (player.form || []).filter(match => match.won !== null && match.won !== undefined);
    if (form.length) {
      const strip = el("div", "gcx-form");
      form.forEach((match, index) => {
        const square = el("i", `${match.won ? "gcx-w" : "gcx-l"}${index === form.length - 1 ? " gcx-last" : ""}`, match.won ? "V" : "D");
        square.title = [match.won ? "Vitória" : "Derrota", match.map, Number.isFinite(match.ratingDiff) && `${signed(match.ratingDiff, 0)} pts`].filter(Boolean).join(" · ");
        strip.append(square);
      });
      const wins = form.filter(match => match.won).length;
      const points = form.reduce((sum, match) => sum + (Number.isFinite(match.ratingDiff) ? match.ratingDiff : 0), 0);
      const aside = el("span", "gcx-aside");
      aside.append(`${wins}V ${form.length - wins}D · `, el("span", tone(points), `${signed(points, 0)} pts`));
      rows.append(row("Últimas", strip, aside));
    }
    if (last) {
      const value = el("span", "gcx-value");
      if (last.won !== null && last.won !== undefined) value.append(el("span", `gcx-result ${last.won ? "gcx-good" : "gcx-bad"}`, last.won ? "Vitória" : "Derrota"));
      if (last.map) value.append(el("span", "gcx-sep", "·"), last.map);
      if (Number.isFinite(last.ratingDiff)) value.append(el("span", "gcx-sep", "·"), el("span", tone(last.ratingDiff), `${signed(last.ratingDiff, 0)} pts`));
      rows.append(row("Última", value));
      const detail = extraStats(last) || (Number.isInteger(last.kills) ? `${last.kills} abates · ${last.deaths} mortes` : "");
      if (detail) rows.append(row("", detail));
    }
    const usePrevMonth = !(month?.matches >= 5) && extraStats(player.prevMonth?.detail);
    const monthExtra = usePrevMonth || extraStats(player.monthDetail) || extraStats(player.card?.stats);
    if (monthExtra) rows.append(row(usePrevMonth ? "Mês anterior" : "Média mês", monthExtra));
    if (Number.isFinite(player.stats?.kd) && player.stats.matches) {
      rows.append(row("2 meses", `K/D ${dec(player.stats.kd)} · ${pct(player.stats.wins / player.stats.matches * 100)} vitórias`, `${player.stats.matches} partidas`));
    }
    const maps = player.maps;
    const grid = mapGrid(player);
    if (maps?.best && !grid) {
      const value = el("span", "gcx-value");
      value.append(el("span", "gcx-good", `▲ ${maps.best.map} ${pct(maps.best.winRate)}`));
      if (maps.worst) value.append(el("span", "gcx-sep", " "), el("span", "gcx-bad", `▼ ${maps.worst.map} ${pct(maps.worst.winRate)}`));
      const counts = [maps.best, maps.worst].filter(Boolean).map(entry => `${entry.map}: ${entry.wins ?? "?"} de ${entry.matches} vencidas`);
      value.title = [...counts, maps.mostPlayed && `Mais jogado: ${maps.mostPlayed.map}`].filter(Boolean).join("\n");
      rows.append(row("Mapas", value, maps.mostPlayed && maps.mostPlayed.map !== maps.best.map ? `mais jogado ${maps.mostPlayed.map}` : null));
    }
    root.append(rows, trust(player));
    if (grid) root.append(grid);
    for (const box of [leetify(player), cswatch(player), csrep(player)]) if (box) root.append(box);
    return root;
  }

  root.GCCard = { css, render };
})(globalThis);
