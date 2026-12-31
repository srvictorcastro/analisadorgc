(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const results = $("#results");
  const recommendation = $("#recommendation");
  let tabId;
  let loading = false;
  let currentData = null;
  let hasGcTab = false;
  let steamKeyConfigured = null;
  let activeView = "analysis";
  const dashboard = document.body.classList.contains("dashboard");
  // Expanded rows survive the automatic re-renders.
  const openRows = new Set();
  let ownRosterOpen = dashboard;
  const cardStyle = document.createElement("style");
  cardStyle.textContent = GCCard.css;
  document.head.append(cardStyle);
  function setMessage(value) { $("#message").textContent = value; }
  function updateQuickStart() {
    const guide = $("#quick-start");
    if (!guide) return;
    let title, description, action, run;
    if (!hasGcTab) {
      title = "Abra a lista de lobbies";
      description = "Entre na Gamers Club e abra a página de lobbies. Depois, volte ao analisador.";
      action = "Abrir Gamers Club";
      run = () => chrome.tabs.create({ url: "https://gamersclub.com.br/lobby" });
    } else if (currentData && !currentData.own) {
      title = "Escolha sua equipe";
      description = "Selecione sua lobby no campo abaixo. Se ela não aparecer, informe os jogadores da sua equipe.";
      action = "Escolher minha lobby";
      run = () => { $("#own-lobby").focus(); $("#baseline").scrollIntoView({ block: "nearest" }); };
    } else if (currentData?.own && steamKeyConfigured === false) {
      title = "Complete a análise de contas";
      description = "Sem a chave, horas de CS2, idade da conta e bans vêm do perfil público da Steam, que é mais lento. A chave gratuita acelera a checagem.";
      action = "Configurar chave Steam";
      run = () => {
        if (dashboard) $(".settings").open = true;
        else showView("settings");
        $("#steam-key").focus();
        $("#steam-key").scrollIntoView({ block: "nearest" });
      };
    }
    guide.hidden = !title || (!dashboard && activeView !== "analysis");
    if (!title) return;
    $("#quick-start-title").textContent = title;
    $("#quick-start-text").textContent = description;
    const button = $("#quick-start-action");
    button.textContent = action;
    button.onclick = run;
  }
  function send(type, payload = {}) {
    return new Promise((resolve, reject) => chrome.tabs.sendMessage(tabId, { type, ...payload }, response => {
      if (chrome.runtime.lastError) reject(new Error("Abra a Gamers Club em uma aba e recarregue a página após atualizar a extensão."));
      else if (response?.error) reject(new Error(response.error));
      else resolve(response);
    }));
  }
  function node(tag, className, content) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (content != null) item.textContent = content;
    return item;
  }
  const fixed = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",") : "—";
  const kdTone = kd => !Number.isFinite(kd) ? "muted" : kd < 0.9 ? "good" : kd >= 1.15 ? "bad" : "";
  const ICONS = { good: "✓", warn: "!", bad: "✕", neutral: "?", loading: "…" };
  const FACT_HINTS = { level: "Nível médio GC (diferença para a sua equipe)", kd: "K/D da equipe nos últimos dois meses (diferença para a sua)",
    strength: "Nota do time: média das notas de jogo (0–100) dos jogadores; cada nota parte do K/D mensal (1,00 = médio = 50, escala HLTV) e considera também ADR, first kills, multi-kills, KAST e Leetify. A diferença compara com sua equipe.", accounts: "Contas checadas na Steam sem alerta",
    history: "Partidas recentes da sua equipe contra jogadores desta sala",
    form: "Até 10 resultados por jogador; uma partida jogada em conjunto conta uma vez para cada jogador", star: "Melhor jogador pelo nível de jogo, com o K/D de dois meses" };
  // Key figures as chips (GCAnalyzer.lobbyFacts); green favours the user's team, red the other room.
  function facts(list) {
    const row = node("div", "facts");
    for (const fact of list) {
      const chip = node("span", `fact ${fact.tone}`);
      chip.title = fact.hint || FACT_HINTS[fact.key] || fact.label;
      chip.append(node("small", "", fact.label), node("b", "", fact.value));
      if (fact.delta) chip.append(node("em", "", fact.delta));
      row.append(chip);
    }
    return row;
  }
  // The win chance bar (GCAnalyzer.winChance, only once the model has proven itself): green from 55%, red up to 45%.
  function chanceBar(chance) {
    const excluded = chance.accountAlertExcluded || chance.smurfOrTrapExcluded;
    const row = node("div", `chance ${excluded ? "neutral" : chance.tone}`);
    row.title = `Chance de vitória da sua equipe: ${chance.value}%.` +
      `${chance.accountAlertExcluded ? " Não considera alertas de conta." : ""}${chance.smurfOrTrapExcluded ? " Não considera o risco de smurf ou armadilha." : ""}`;
    const bar = node("span", "chance-bar");
    bar.append(node("i"));
    bar.firstChild.style.width = `${chance.value}%`;
    row.append(node("small", "", "Vitória"), bar, node("b", "", `${chance.value}%`));
    const block = node("div", "chance-block");
    block.append(row, node("small", "chance-note", `O favorito venceu ${chance.accuracy}% de ${chance.tested} partidas de teste`));
    return block;
  }
  const accountState = GCAnalyzer.accountState;
  const accountLabels = { pass: "Conta aprovada", fail: "Alerta na conta", pending: "Conta sem dados suficientes" };

  function linkFor(lobby, label) {
    if (!lobby.url) return null;
    const link = node("a", "", label);
    link.href = lobby.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }
  function locationAction(lobby) {
    const link = linkFor(lobby, "Abrir lobby ↗");
    if (link) return link;
    if (!lobby.key) return null;
    const button = node("button", "link-button", "Localizar na página ↗");
    button.type = "button";
    button.addEventListener("click", async () => {
      try {
        const response = await send("FOCUS_LOBBY", { key: lobby.key, roomId: lobby.roomId });
        if (!response.found) setMessage("A lobby mudou na página. Aguarde a atualização automática.");
        else if (dashboard) await chrome.tabs.update(tabId, { active: true });
        else window.close();
      } catch (error) { setMessage(error.message); }
    });
    return button;
  }

  // The same card the GC hover shows, plus links to external profiles.
  function playerDetail(player) {
    const detail = node("div", "player-detail");
    detail.append(GCCard.render(player, { header: false }));
    if (/^\d{17}$/.test(player.steamId || "")) {
      const links = node("div", "external");
      for (const [label, url] of [
        ["Steam", `https://steamcommunity.com/profiles/${player.steamId}`],
        ["Leetify", `https://leetify.com/app/profile/${player.steamId}`],
        ["CSStats", `https://csstats.gg/player/${player.steamId}`],
        ["CSWatch", `https://cswatch.gg/player/${player.steamId}`]
      ]) {
        const anchor = node("a", "", `${label} ↗`);
        anchor.href = url;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        links.append(anchor);
      }
      detail.append(links);
    }
    return detail;
  }

  function roster(players, { scope, ownAverage = null, toned = true }) {
    const table = node("div", "roster");
    const head = node("div", "roster-head");
    for (const label of ["", "Jogador", "Nv", "K/D", "Última"]) head.append(node("span", "", label));
    head.children[3].title = "K/D dos últimos dois meses";
    head.children[4].title = "K/D da última partida";
    table.append(head);
    for (const player of [...players].sort((a, b) => (a.level ?? Infinity) - (b.level ?? Infinity))) {
      const key = `${scope}:${player.id}`;
      const row = node("details", "player");
      row.open = openRows.has(key);
      row.addEventListener("toggle", () => { if (row.open) openRows.add(key); else openRows.delete(key); });
      const summary = node("summary");
      const pending = loading && !player.stats && !player.error;
      const state = pending ? "pending" : accountState(player);
      const dot = node("span", `account ${state}`);
      dot.title = pending ? "Consultando…" : accountLabels[state];
      dot.setAttribute("aria-label", dot.title);
      const below = Number.isFinite(ownAverage) && Number.isInteger(player.level) && player.level < ownAverage;
      const level = node("span", below ? "level below" : "level", player.level ?? "?");
      if (below) level.title = "Abaixo da média da sua equipe";
      const kd = player.stats?.kd;
      const kdCell = node("span", `kd ${toned ? kdTone(kd) : ""}`, pending ? "…" : fixed(kd));
      const last = player.lastMatch;
      const lastCell = node("span", `last ${toned && last ? kdTone(last.kd) : ""}`, pending ? "…" : last ? fixed(last.kd) : "—");
      if (last?.won === true) lastCell.append(node("small", "", "V"));
      else if (last?.won === false) lastCell.append(node("small", "", "D"));
      const name = node("span", "name", player.name);
      if (player.card?.verified) name.append(node("b", "tag verified", "✓"));
      if (player.card?.prime) name.append(node("b", "tag prime", "P"));
      if (GCAnalyzer.isOfficial(player)) {
        const tag = node("b", "tag official", "Pro");
        tag.title = "Conta oficial (pro player)";
        name.append(tag);
      }
      if (player.card?.verified) name.querySelector(".verified").title = "Verificado";
      if (player.card?.prime) name.querySelector(".prime").title = "Prime";
      summary.append(dot, name, level, kdCell, lastCell);
      row.append(summary);
      if (!pending) row.append(playerDetail(player));
      table.append(row);
    }
    return table;
  }

  // Pair the strongest players by GC level for a quick visual comparison; these are not assigned matchups.
  function playerComparison(own, rival) {
    const compare = node("section", "player-comparison");
    compare.append(node("h4", "comparison-title", "Jogadores lado a lado"),
      node("p", "comparison-hint", "Ordenados por nível GC · não são duelos individuais"));
    const sorted = players => [...players].sort((a, b) => (b.level ?? -1) - (a.level ?? -1) ||
      (b.stats?.kd ?? -1) - (a.stats?.kd ?? -1));
    const ours = sorted(own.players);
    const theirs = sorted(rival.players);
    const side = (label, lobby) => {
      const item = node("div", "comparison-team");
      item.append(node("b", "", label), node("small", "", `Média Nv ${fixed(lobby.summary?.averageLevel, 1)} · K/D ${fixed(lobby.summary?.kd)}`));
      return item;
    };
    const teams = node("div", "comparison-teams");
    teams.append(side("Sua equipe", own), side("Eles", rival));
    compare.append(teams);
    const playerCell = player => {
      const cell = node("div", `comparison-player${player ? "" : " missing"}`);
      cell.append(node("b", "", player?.name || "Aguardando jogador"),
        node("small", "", player ? `Nv ${player.level ?? "—"} · K/D ${fixed(player.stats?.kd)}` : "—"));
      return cell;
    };
    for (let i = 0; i < Math.max(ours.length, theirs.length); i++) {
      const row = node("div", "comparison-row");
      row.append(playerCell(ours[i]), playerCell(theirs[i]));
      compare.append(row);
    }
    return compare;
  }

  // One opponent room: verdict, figures, notes and maps always visible; the players open on click. Same verdict,
  // order and figures as the strip on the GC card and the floating panel.
  const openCards = new Set();
  function lobbyCard({ lobby, verdict }) {
    const card = node("details", `card tone-${verdict.tone}`);
    card.open = openCards.has(lobby.roomId);
    const summary = node("summary", "card-summary");
    const head = node("div", "card-head");
    const title = node("h3", "", lobby.title);
    title.title = lobby.title;
    head.append(node("span", "verdict-icon", ICONS[verdict.tone]), title, node("span", "badge", verdict.label), node("span", "chev", "▾"));
    summary.append(head);
    if (verdict.chance) summary.append(chanceBar(verdict.chance));
    if (verdict.tone !== "loading") summary.append(facts(GCAnalyzer.lobbyFacts(lobby)));
    if (verdict.notes.length) summary.append(node("p", "why", verdict.notes.join(" · ")));
    // One line per map note: Vantagem, Deles, Vetar.
    if (verdict.maps.length) {
      const lines = node("div", "maps");
      for (const note of verdict.maps) {
        const [head, ...rest] = note.split(": ");
        const line = node("p");
        if (rest.length) line.append(node("b", "", head), rest.join(": "));
        else line.append(note);
        lines.append(line);
      }
      summary.append(lines);
    }
    summary.append(node("span", "compare-cue", "Ver jogadores lado a lado ▾"));
    const body = node("div", "card-body");
    // The roster is built when the card opens, so the closed list stays light while it updates.
    const fill = () => {
      if (body.childNodes.length) return;
      if (currentData?.own) body.append(playerComparison(currentData.own, lobby));
      const details = node("details", "rival-roster");
      details.append(node("summary", "", "Ver estatísticas dos jogadores deles"),
        roster(lobby.players, { scope: lobby.roomId, ownAverage: currentData?.own?.summary?.averageLevel }));
      body.append(details);
      const action = locationAction(lobby);
      if (action) {
        const actions = node("div", "card-actions");
        actions.append(action);
        body.append(actions);
      }
    };
    if (card.open) fill();
    card.addEventListener("toggle", () => {
      if (card.open) { openCards.add(lobby.roomId); fill(); } else openCards.delete(lobby.roomId);
    });
    card.append(summary, body);
    return card;
  }

  function renderOwn(data) {
    const select = $("#own-lobby");
    select.replaceChildren(node("option", "", "Selecione sua lobby"));
    select.firstChild.value = "";
    for (const room of data.rooms || []) {
      const option = node("option", "", room.mine && room.roomId !== "self" ? `${room.title} (sua lobby)` : room.title);
      option.value = room.roomId;
      select.append(option);
    }
    select.value = data.ownRoomId || "";
    const stats = $("#own-stats");
    const ownRoster = $("#own-roster");
    stats.replaceChildren();
    ownRoster.replaceChildren();
    if (!data.own) return;
    // The colours compare a room with the user's team, so the team's own figures stay neutral (accounts excepted).
    stats.append(facts(GCAnalyzer.lobbyFacts(data.own).map(fact => fact.key === "accounts" ? fact : { ...fact, tone: "" })));
    if (Number.isFinite(data.own.summary?.strength)) stats.append(node("p", "stat-explain",
      "Nota do time (0–100) = média das notas de jogo dos jogadores (parte do K/D mensal: 1,00 = médio = 50; 1,10 bom, 1,30 muito bom, 1,40 elite)."));
    const best = data.own.maps?.ranked.filter(entry => entry.matches >= 5).slice(0, 3) || [];
    if (best.length) {
      const line = node("p", "maps");
      line.title = "Vitórias por mapa somando o histórico de cada jogador da sua lobby";
      line.append(node("b", "", "Nossos mapas"), best.map(entry => `${entry.map} ${entry.winRate}% (${entry.matches})`).join(" · "));
      ownRoster.append(line);
    }
    const details = node("details", "own-roster");
    details.open = ownRosterOpen;
    details.addEventListener("toggle", () => { ownRosterOpen = details.open; });
    details.append(node("summary", "", `Ver jogadores (${data.own.players.length})`), roster(data.own.players, { scope: "own", toned: false }));
    ownRoster.append(details);
  }

  function renderProgress(data) {
    const bar = $("#progress");
    const counted = data.progress;
    bar.hidden = !(data.loading && counted?.total);
    if (!bar.hidden) bar.firstElementChild.style.width = `${Math.round(counted.completed / counted.total * 100)}%`;
  }
  function updatedText(time) {
    if (!Number.isFinite(time)) return null;
    const minutes = Math.floor((Date.now() - time) / 60_000);
    return minutes < 1 ? "atualizado agora" : `atualizado há ${minutes} min`;
  }
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

  function render(data) {
    currentData = data;
    updateQuickStart();
    loading = data.loading === true;
    renderOwn(data);
    renderProgress(data);
    const search = $("#dashboard-search")?.value.trim().toLocaleLowerCase("pt-BR") || "";
    const ranked = data.own ? GCAnalyzer.rankLobbies(data.lobbies, data.own, data.chanceModel).filter(({ lobby }) => !search ||
      lobby.title.toLocaleLowerCase("pt-BR").includes(search) ||
      lobby.players.some(player => player.name.toLocaleLowerCase("pt-BR").includes(search))) : [];

    const best = ranked.find(({ verdict }) => verdict.tone === "good");
    recommendation.replaceChildren();
    recommendation.hidden = !best;
    if (best) {
      const text = node("div");
      const main = GCAnalyzer.lobbyFacts(best.lobby).filter(fact => ["level", "kd", "strength", "accounts"].includes(fact.key));
      text.append(node("span", "eyebrow", "MELHOR OPÇÃO"), node("h2", "", best.lobby.title));
      if (best.verdict.chance) text.append(chanceBar(best.verdict.chance));
      text.append(facts(main));
      recommendation.append(text);
      const action = locationAction(best.lobby);
      if (action) recommendation.append(action);
    }

    results.replaceChildren();
    if (!data.own) results.append(node("p", "empty", "Selecione sua lobby acima para comparar os adversários."));
    else if (!ranked.length) results.append(node("p", "empty", search ? "Nenhuma lobby encontrada para essa busca." :
      "Aguardando lobbies adversárias com 5 jogadores. A lista atualiza sozinha."));
    for (const entry of ranked) results.append(lobbyCard(entry));
    const good = ranked.filter(({ verdict }) => verdict.tone === "good").length;
    const counted = data.progress;
    setMessage(data.error || (!data.own ? "Selecione sua lobby para comparar." : loading
      ? `Analisando ${counted?.total ? `${counted.completed}/${counted.total} jogadores` : "jogadores"}…`
      : [plural(ranked.length, "adversária"), plural(good, "boa"), updatedText(data.updatedAt)].filter(Boolean).join(" · ")));
  }

  // Hit rate (GCAnalyzer.verdictAccuracy) from the results the GC tab stores after each match against a logged room.
  // The dashboard adds the split by verdict label and the latest matches.
  const TONE_NAMES = { good: "Boa", warn: "Atenção", bad: "Evitar" };
  function accuracyRow(tone, name, count, withBar = true) {
    const row = node("div", `acc-row tone-${tone}${count.matches ? "" : " empty-row"}`);
    row.title = count.matches ? `${count.wins} vitórias em ${plural(count.matches, "partida")}` : "Nenhuma partida ainda";
    const bar = node("div", "acc-bar");
    bar.append(node("i"));
    bar.firstChild.style.width = `${count.rate ?? 0}%`;
    const score = node("span", "", count.matches ? `${count.wins}/${count.matches}` : "—");
    if (count.matches) score.append(node("strong", "", `${count.rate}%`));
    row.append(node("span", "verdict-icon", ICONS[tone]), node("b", "", name), ...(withBar ? [bar] : []), score);
    return row;
  }
  // Where the win chance stands: how many matches it has learnt from and, once tested, how often it was right.
  function chanceStatus(model) {
    const text = model.proven ? `Chance de vitória ativa: o favorito venceu ${model.accuracy}% de ${plural(model.tested, "partida")} de teste.`
      : model.count < model.goal ? `Chance de vitória escondida até provar que acerta: aprendeu com ${model.count} de ${model.goal} partidas do lobby.`
        : `Chance de vitória escondida: em ${plural(model.tested, "partida")} de teste o favorito venceu ${model.accuracy}%, pouco para confiar.`;
    return node("p", "hint", text);
  }
  function renderAccuracy(results, learnt) {
    const box = $("#accuracy");
    const summary = GCAnalyzer.verdictAccuracy(results);
    const model = GCAnalyzer.chanceModel(learnt);
    box.hidden = !summary.total.matches && !model.count;
    if (box.hidden) return;
    const head = node("div", "accuracy-head");
    head.append(node("h2", "panel-label", "Acertos"), node("span", "", summary.total.matches
      ? `${summary.total.wins}V ${summary.total.matches - summary.total.wins}D` : ""));
    box.replaceChildren(head);
    for (const count of summary.tones) box.append(accuracyRow(count.tone, TONE_NAMES[count.tone], count));
    box.append(node("p", "hint", !summary.total.matches
      ? "Vitórias da sua equipe contra salas de cada veredito. Aparece aqui depois de jogar contra uma sala analisada."
      : summary.total.matches < 20 ? "Poucas partidas ainda: os números ficam confiáveis a partir de umas 20." : "Vitórias da sua equipe contra salas de cada veredito."));
    box.append(chanceStatus(model));
    if (!dashboard || !summary.total.matches) return;
    const labels = node("div", "acc-sub");
    labels.append(node("h2", "panel-label", "Por veredito"));
    for (const count of summary.labels) labels.append(accuracyRow(count.tone, count.label, count, false));
    // Predicted chance against the real win rate: when they drift apart, the chance needs retuning.
    const calibration = node("div", "acc-sub");
    calibration.append(node("h2", "panel-label", "Chance antiga × real"));
    for (const band of summary.calibration) {
      const row = node("div", "acc-row acc-cal");
      row.title = `Salas com chance prevista de ${band.band} (média ${band.predicted}%): vocês ganharam ${band.wins} de ${band.matches}`;
      row.append(node("b", "", band.band), node("span", "", `prevista ${band.predicted}%`),
        node("span", "", `${band.wins}/${band.matches}`));
      row.lastChild.append(node("strong", "", `${band.rate}%`));
      calibration.append(row);
    }
    // Quality of the chance itself: Brier (0.25 = always "50%") and how often the favoured side won.
    if (summary.brier !== null) {
      const quality = node("p", "hint", [`Erro da previsão (Brier): ${String(summary.brier).replace(".", ",")} — chutar 50% dá 0,25; menor é melhor.`,
        summary.favourite ? `O favorito venceu ${summary.favourite.rate}% de ${plural(summary.favourite.matches, "partida")}.` : null]
        .filter(Boolean).join(" "));
      calibration.append(quality);
    }
    const recent = node("ul", "acc-recent");
    for (const result of summary.recent) {
      const item = node("li");
      item.append(node("span", `result${result.won ? " won" : ""}`, result.won ? "V" : "D"), node("span", "room", result.title || "Sala"),
        node("small", "", [result.label, Number.isFinite(result.chance) ? `${result.chance}%` : null, result.map].filter(Boolean).join(" · ")));
      recent.append(item);
    }
    const latest = node("div", "acc-sub");
    latest.append(node("h2", "panel-label", "Últimas partidas"), recent);
    const reset = node("button", "link-button", "Zerar acertos");
    reset.type = "button";
    reset.addEventListener("click", () => {
      if (confirm("Apagar o histórico de acertos?")) chrome.storage.local.remove(["verdictResults", "verdictLog"]);
    });
    box.append(labels, ...(summary.calibration.length ? [calibration] : []), latest, reset);
  }
  const loadAccuracy = () => chrome.storage.local.get(["verdictResults", "learnMatches"])
    .then(({ verdictResults, learnMatches }) => renderAccuracy(verdictResults, learnMatches));
  loadAccuracy();
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === "local" && (changes.verdictResults || changes.learnMatches)) loadAccuracy();
  });

  // DM servers with a free slot (GC warmup servers and WarmupServer São Paulo), read by the background. "Entrar" opens
  // steam://connect, which starts CS2 (or uses the open game) and joins the server; "Copiar" copies "connect ip:port"
  // for the CS2 console. The list refreshes every 30 s while it's on screen.
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }
  function serverRow(server) {
    const row = node("div", "dm-row");
    const info = node("div", "dm-info");
    const title = node("div", "dm-name");
    title.append(node("span", `dm-source ${server.source === "GC" ? "gc" : ""}`, server.source === "GC" ? "GC" : "WS"), server.name);
    title.title = `${server.source}: ${server.name}`;
    const free = server.slots - server.humans;
    const meta = node("div", "dm-meta");
    meta.append(node("b", "", `${server.humans}/${server.slots}`), ` ${plural(free, "vaga")}`);
    if (server.bots) meta.append(` · ${plural(server.bots, "bot")}`);
    if (server.map) meta.append(` · ${server.map}`);
    if (server.reserved) meta.append(" · ", node("span", "warn", "só assinante"));
    meta.append(node("code", "", server.address));
    info.append(title, meta);
    if (server.reserved) info.title = "A GC reserva as vagas de servidores com 80% ou mais para assinantes";
    const join = node("a", "dm-join", "Entrar");
    join.href = `steam://connect/${server.address}`;
    join.title = `Abre o CS2 pela Steam e entra direto no servidor${server.ac ? " (abra o anti-cheat da GC antes)" : ""}`;
    // An extension page can't follow a steam:// link by itself; the current tab hands it to the Steam client.
    join.addEventListener("click", event => {
      event.preventDefault();
      chrome.tabs.update({ url: join.href }).catch(() => { location.href = join.href; });
    });
    const button = node("button", "dm-copy", "Copiar");
    button.type = "button";
    button.title = `Copia "connect ${server.address}" para colar no console do CS2`;
    button.addEventListener("click", async () => {
      const copied = await copyText(`connect ${server.address}`);
      button.textContent = copied ? "Copiado ✓" : "Falhou";
      button.classList.toggle("done", copied);
      setTimeout(() => { button.textContent = "Copiar"; button.classList.remove("done"); }, 1500);
    });
    row.append(info, join, button);
    return row;
  }
  const sourceText = (name, source) => source.error ? `${name}: não respondeu (${source.error})`
    : !source.total ? `${name}: nenhum servidor lido` : `${name}: ${source.open} de ${source.total} com vaga`;
  let dmLoading = false;
  async function loadServers() {
    if (dmLoading || !$("#dm")) return;
    dmLoading = true;
    $("#dm-refresh").disabled = true;
    try {
      const data = await chrome.runtime.sendMessage({ type: "DM_SERVERS" });
      if (data?.error) throw new Error(data.error);
      const list = $("#dm-list");
      list.replaceChildren(...data.servers.map(serverRow));
      if (!data.servers.length) list.append(node("p", "empty", "Nenhum servidor com vaga agora."));
      $("#dm-status").textContent = [sourceText("GC", data.sources.gc), sourceText("WarmupServer", data.sources.warmup),
        updatedText(data.at)].join(" · ");
    } catch (error) { $("#dm-status").textContent = error.message || "Falha ao buscar os servidores."; }
    finally { dmLoading = false; $("#dm-refresh").disabled = false; }
  }
  $("#dm-refresh")?.addEventListener("click", loadServers);
  setInterval(() => { if ($("#dm") && !$("#dm").hidden) loadServers(); }, 30_000);
  if ($("#dm") && !$("#toggle-dm")) loadServers();

  // The popup shows one view at a time: the analysis, the DM servers or ⚙ settings; each header button toggles its own.
  const views = { dm: $("#toggle-dm"), settings: $("#toggle-settings") };
  function showView(name) {
    activeView = name;
    for (const [view, button] of Object.entries(views)) {
      if (!button) continue;
      $(`#${view}`).hidden = view !== name;
      button.setAttribute("aria-expanded", String(view === name));
      button.classList.toggle("active", view === name);
    }
    $("#analysis").hidden = name !== "analysis";
    updateQuickStart();
    if (name === "dm") loadServers();
  }
  for (const [view, button] of Object.entries(views)) button?.addEventListener("click", () => showView($(`#${view}`).hidden ? view : "analysis"));

  $("#dashboard-search")?.addEventListener("input", () => { if (currentData) render(currentData); });
  $("#open-dashboard")?.addEventListener("click", async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${tabId ? `?tabId=${tabId}` : ""}`) });
    window.close();
  });
  $("#own-lobby").addEventListener("change", async event => {
    const roomId = event.target.value;
    if (!roomId) return;
    try { await send("SET_OWN_LOBBY", { roomId }); }
    catch (error) { setMessage(error.message); }
  });
  $("#save-own-players").addEventListener("click", async () => {
    try {
      await send("SET_OWN_PLAYERS", { players: $("#own-players").value });
      $("#own-players").value = "";
      setMessage("Sua equipe foi salva. Comparando lobbies automaticamente…");
    } catch (error) { setMessage(error.message); }
  });
  $("#save-steam-key").addEventListener("click", async () => {
    const key = $("#steam-key").value.trim();
    if (!/^[a-f0-9]{32}$/i.test(key)) { $("#steam-key-message").textContent = "A chave deve ter 32 caracteres hexadecimais."; return; }
    await chrome.storage.local.set({ steamApiKey: key });
    steamKeyConfigured = true;
    updateQuickStart();
    $("#steam-key").value = "";
    $("#steam-key-message").textContent = "Chave salva. Verificando acesso à Steam…";
    try {
      const health = await send("STEAM_HEALTH");
      $("#steam-key-message").textContent = health.steamApiStatus === 200
        ? "Chave validada pela Steam. A lista será atualizada automaticamente."
        : `Chave salva, mas a Steam respondeu ${health.steamApiStatus ? `HTTP ${health.steamApiStatus}` : health.steamApiError || "sem resposta"}.`;
      await send("REFRESH");
    } catch { $("#steam-key-message").textContent = "Chave salva. Recarregue a aba GC e teste o acesso no diagnóstico."; }
  });
  chrome.storage.local.get("steamApiKey").then(({ steamApiKey }) => {
    steamKeyConfigured = Boolean(steamApiKey);
    updateQuickStart();
    if (steamApiKey) $("#steam-key-message").textContent = "Chave Steam configurada.";
  });
  $("#save-csrep-key").addEventListener("click", async () => {
    const key = $("#csrep-key").value.trim();
    if (!key || key.length > 256) { $("#csrep-key-message").textContent = "Informe uma chave API CSRep válida."; return; }
    try {
      await chrome.storage.local.set({ csrepApiKey: key });
      $("#csrep-key").value = "";
      $("#csrep-key-message").textContent = "Chave CSRep salva. Atualizando dados…";
      await send("REFRESH");
    } catch { $("#csrep-key-message").textContent = "Não foi possível atualizar. Recarregue a aba GC."; }
  });
  chrome.storage.local.get("csrepApiKey").then(({ csrepApiKey }) => {
    if (csrepApiKey) $("#csrep-key-message").textContent = "Chave CSRep configurada.";
  });
  $("#diagnose").addEventListener("click", async () => {
    const status = $("#diagnostic-message");
    const button = $("#diagnose");
    button.disabled = true;
    status.textContent = "Verificando GC, perfil de exemplo e chave Steam…";
    try {
      const report = await send("DIAGNOSE");
      $("#diagnostic-output").value = JSON.stringify(report, null, 2);
      $("#diagnostic-output").hidden = false;
      $("#copy-diagnostic").hidden = false;
      status.textContent = "Relatório pronto. Copie e cole na conversa para conferir o acesso.";
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  $("#copy-diagnostic").addEventListener("click", async () => {
    const output = $("#diagnostic-output");
    try {
      await navigator.clipboard.writeText(output.value);
      $("#diagnostic-message").textContent = "Relatório copiado.";
    } catch {
      output.focus(); output.select();
      $("#diagnostic-message").textContent = "Texto selecionado. Pressione Ctrl+C.";
    }
  });
  (async () => {
    const isGcTab = tab => /^https:\/\/([\w-]+\.)*gamersclub\.(com\.br|gg)\//i.test(tab?.url || "");
    const tabs = dashboard ? await chrome.tabs.query({}) : await chrome.tabs.query({ active: true, currentWindow: true });
    const hintedId = Number(new URLSearchParams(location.search).get("tabId"));
    const source = dashboard ? tabs.find(tab => tab.id === hintedId && isGcTab(tab)) || tabs.find(isGcTab) : tabs[0];
    tabId = source?.id;
    if (!tabId || !isGcTab(source)) {
      setMessage("Abra uma página da Gamers Club para analisar lobbies.");
      updateQuickStart();
      results.replaceChildren(node("p", "empty", "Abra a lista de lobbies da Gamers Club para começar. O botão DM mostra servidores com vaga mesmo fora da GC."));
      return;
    }
    hasGcTab = true;
    updateQuickStart();
    try {
      const response = await send("GET_LATEST");
      if (response.data) render(response.data);
      else setMessage("Procurando lobbies. A lista atualiza sozinha…");
    } catch (error) { setMessage(error.message); }
  })();
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === "LOBBIES_UPDATED" && sender.tab?.id === tabId) render(message.data);
  });
})();
