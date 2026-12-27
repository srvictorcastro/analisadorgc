(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  const GC = globalThis.GCAnalyzer;
  const HOST_ID = "gc-analyzer-match-players";
  const PLAYER_SELECTOR = 'a[href*="/player/"], a[href*="/jogador/"], img[src*="/avatar/"], [data-player-id], [data-playerid], [data-gcid]';
  const STYLE = `:host{all:initial;color-scheme:dark}.box{box-sizing:border-box;width:min(365px,calc(100vw - 24px));max-height:57vh;overflow:auto;padding:14px;border:1px solid #46566d;border-top:3px solid #8d56f4;border-radius:12px;background:linear-gradient(160deg,#182334,#0c1320);color:#edf3fb;box-shadow:0 16px 38px #000b;font:13px/1.45 system-ui,"Segoe UI",sans-serif}.panel-head{display:flex;align-items:center;justify-content:space-between;gap:10px}.title{font-size:15px;font-weight:800}.collapse,.mini{border:1px solid #52617a;border-radius:7px;background:#26344a;color:#f5f8ff;font:600 12px system-ui;cursor:pointer}.collapse{padding:5px 9px}.mini{padding:9px 13px;box-shadow:0 8px 24px #000a}.collapse:hover,.mini:hover{background:#344561}.hint{margin:7px 0 0;color:#aebdd0;font-size:11px}.team{margin-top:12px;padding:10px;border:1px solid #334257;border-left:3px solid #8d56f4;border-radius:8px;background:#141e2d}.team.right{border-left-color:#ff8b45}.team-name{font-size:13px;font-weight:800}.team-name.left{color:#be9dff}.team-name.right{color:#ffae7b}.summary{color:#d3ddeb;font-size:11px;margin:4px 0 9px}.player{display:grid;grid-template-columns:minmax(0,1fr) 45px 47px;gap:7px;padding:5px 6px;border-top:1px solid #2b384a;font-variant-numeric:tabular-nums}.player:nth-child(even){background:#1b293a}.player span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.player span:not(:first-child){text-align:right;font-weight:650}.player.head{color:#9cacc0;font-size:10px;text-transform:uppercase;letter-spacing:.03em}.player.head span:not(:first-child){font-weight:600}`;
  const PLAYER_STYLE = `.player-open{min-width:0;padding:0;border:0;background:none;color:#e4ecfa;text-align:left;font:600 11px system-ui;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}.player-open:hover,.player-open:focus-visible{color:#cfb6ff;text-decoration:underline}.player-open:focus-visible{outline:2px solid #cfb6ff;outline-offset:2px}.box{max-height:min(65vh,680px)}@media(max-width:700px){.box{max-height:52vh}}`;
  const stats = new Map();
  const details = new Map();
  let host;
  let overlayHost;
  let overlayPlayerId = null;
  let timer;
  let lastView = "";
  const HIDDEN_KEY = "gc-analyzer-players-hidden";
  let hidden = false;
  try { hidden = localStorage.getItem(HIDDEN_KEY) === "1"; } catch { /* storage unavailable */ }

  function gcId(node) {
    const href = node.getAttribute?.("href") || "";
    const src = node.getAttribute?.("src") || "";
    return node.getAttribute?.("data-player-id") || node.getAttribute?.("data-playerid") ||
      node.getAttribute?.("data-gcid") || href.match(/\/(?:player|jogador)\/(\d+)(?:[/?#]|$)/i)?.[1] ||
      src.match(/\/(?:players\/)?avatar\/(\d{3,})/i)?.[1] || null;
  }
  function ownIdentity() {
    for (const script of document.scripts || []) {
      const source = script.textContent || "";
      const id = source.match(/['"]plID['"]\s*:\s*['"]?(\d+)/)?.[1];
      const nick = source.match(/['"]plNick['"]\s*:\s*['"]([^'"]{1,80})['"]/)?.[1];
      if (id && nick) return { id, nick };
    }
    return null;
  }
  function visiblePlayers() {
    // The GC's match API names everybody; reading the columns misses players whose avatar has no id (animated ones).
    const match = globalThis.GCMatch?.view();
    if (match?.total) return { left: match.left.map(({ id, name }) => ({ id, name })), right: match.right.map(({ id, name }) => ({ id, name })) };
    const result = { left: new Map(), right: new Map() };
    const own = ownIdentity();
    for (const node of document.querySelectorAll(PLAYER_SELECTOR)) {
      if (node.closest?.(`#${HOST_ID}, #gc-analyzer-match-player-overlay`)) continue;
      const id = gcId(node);
      if (!/^\d{3,}$/.test(String(id || "")) || !node.getBoundingClientRect) continue;
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.top < 80 || rect.top > innerHeight * 0.85) continue;
      const side = rect.right < innerWidth * 0.25 ? "left" : rect.left > innerWidth * 0.75 ? "right" : null;
      if (!side || result[side].has(id) || result[side].size >= 5) continue;
      const container = node.closest?.('[class*="Player"], [class*="player"]') || node.parentElement;
      const nick = container?.querySelector?.('[class*="nickname" i], [class*="Nick"], [class*="nick"]')?.textContent?.trim();
      const rawName = nick || node.getAttribute?.("alt") || node.getAttribute?.("title") || node.textContent?.trim();
      const name = id === own?.id ? own.nick : rawName && !/^\d+$/.test(rawName) ? rawName.slice(0, 40) : null;
      result[side].set(id, { id, name });
    }
    return { left: [...result.left.values()], right: [...result.right.values()] };
  }
  function request(type, payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...payload }, response => {
        if (chrome.runtime.lastError || response?.error || !response) reject(new Error(response?.error || "Consulta indisponível"));
        else resolve(response);
      });
    });
  }
  async function loadPlayer(id) {
    if (stats.has(id)) return;
    stats.set(id, { pending: true });
    try {
      const cached = (await request("HISTORY_GET", { playerId: id })).player;
      if (cached) details.set(id, cached);
      if (cached?.stats && Date.now() - (cached.lastMatchCheckedAt || 0) < 10 * 60_000) {
        stats.set(id, { name: cached.name, level: cached.level, kd: cached.stats.kd, matches: cached.stats.matches,
          kills: cached.stats.kills, deaths: cached.stats.deaths });
        render();
        return;
      }
      const months = GC.monthKeys();
      const [previous, current, card] = await Promise.allSettled([
        request("GC_FETCH", { path: `/api/box/historyFilterDate/${id}/${months[0]}`, format: "json" }),
        request("GC_FETCH", { path: `/api/box/historyFilterDate/${id}/${months[1]}`, format: "json" }),
        request("GC_FETCH", { path: `/api/player-card/${id}`, format: "json" })
      ]);
      const values = [previous, current].map(result => result.status === "fulfilled" ? GC.parseMonth(result.value.body) : null);
      const combined = GC.combineMonths(values);
      const profile = card.status === "fulfilled" ? GC.parsePlayerCard(card.value.body) : null;
      stats.set(id, { name: cached?.name, level: profile?.level ?? cached?.level ?? null,
        kd: combined?.kd ?? null, matches: combined?.matches ?? 0, kills: combined?.kills, deaths: combined?.deaths,
        error: !combined });
      details.set(id, { ...cached, id, gcId: id, level: profile?.level ?? cached?.level ?? null,
        card: profile ?? cached?.card, stats: combined ?? cached?.stats,
        monthStats: values[1] ? GC.combineMonths([values[1]]) : cached?.monthStats });
    } catch {
      stats.set(id, { error: true });
    }
    render();
  }
  function ensureHost() {
    if (host?.isConnected) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "position:fixed;left:clamp(12px,11vw,215px);top:88px;z-index:2147483645;pointer-events:auto";
    host.attachShadow({ mode: "open" });
    document.body.append(host);
  }
  function item(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  }
  function showOverlay(player) {
    if (overlayPlayerId === player.id) { hideOverlay(); return; }
    overlayPlayerId = player.id;
    if (!overlayHost?.isConnected) {
      overlayHost = document.createElement("div");
      overlayHost.id = "gc-analyzer-match-player-overlay";
      overlayHost.style.cssText = "position:fixed;right:16px;top:80px;z-index:2147483647;width:min(350px,calc(100vw - 32px));max-height:calc(100vh - 96px);overflow:auto;box-sizing:border-box";
      overlayHost.attachShadow({ mode: "open" });
      document.body.append(overlayHost);
    }
    renderOverlay(player);
  }
  function hideOverlay() {
    overlayPlayerId = null;
    overlayHost?.remove();
  }
  function renderOverlay(player) {
    if (overlayPlayerId !== player.id || !overlayHost?.isConnected) return;
    const card = globalThis.GCCard;
    if (!card) return;
    const close = item("button", "overlay-close", "Fechar ×");
    close.type = "button";
    close.addEventListener("click", hideOverlay);
    const data = details.get(player.id);
    const view = card.render(data?.stats ? { ...data, name: player.name || data.name || `GC ${player.id}` }
      : { id: player.id, name: player.name || `GC ${player.id}`, loading: true }, { floating: true });
    overlayHost.shadowRoot.replaceChildren(item("style", "", `:host{all:initial;color-scheme:dark}${card.css}.overlay-close{position:sticky;top:0;display:block;margin:0 0 6px auto;padding:6px 10px;border:1px solid #52617a;border-radius:7px;background:#26344a;color:#fff;font:600 12px system-ui;cursor:pointer;z-index:1}`), close, view);
  }
  function teamBox(side, players) {
    const section = item("section", `team ${side}`);
    section.append(item("div", `team-name ${side}`, side === "left" ? "Time roxo" : "Time laranja"));
    if (!players.length) {
      section.append(item("p", "hint", "Jogadores ainda não identificados nesta coluna."));
      return section;
    }
    const known = players.map(player => stats.get(player.id)).filter(value => value && !value.pending);
    const levels = known.map(value => value.level).filter(Number.isFinite);
    const withKd = known.filter(value => Number.isFinite(value.kd) && value.matches > 0);
    const average = values => (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1);
    const totalKills = withKd.reduce((sum, value) => sum + (value.kills || 0), 0);
    const totalDeaths = withKd.reduce((sum, value) => sum + (value.deaths || 0), 0);
    const teamKd = withKd.length && withKd.every(value => Number.isFinite(value.kills) && Number.isFinite(value.deaths))
      ? (totalDeaths ? totalKills / totalDeaths : totalKills).toFixed(2) : "—";
    section.append(item("div", "summary", `Nível GC ${levels.length ? average(levels) : "—"} (${levels.length}/${players.length}) · K/D agregado ${teamKd} (${withKd.length}/${players.length})`));
    const head = item("div", "player head");
    head.append(item("span", "", "Jogador"), item("span", "", "Nível"), item("span", "", "K/D"));
    section.append(head);
    for (const player of players) {
      const data = stats.get(player.id);
      const row = item("div", "player");
      const open = item("button", "player-open", player.name || data?.name || `GC ${player.id}`);
      open.type = "button";
      open.title = `Mostrar análise de ${open.textContent}`;
      open.setAttribute("aria-label", open.title);
      open.addEventListener("click", () => showOverlay(player));
      row.append(open,
        item("span", "", Number.isFinite(data?.level) ? data.level : "—"),
        item("span", "", Number.isFinite(data?.kd) && data.matches > 0 ? data.kd.toFixed(2) : "—"));
      const skill = details.get(player.id) && GC?.skillScore ? GC.skillScore(details.get(player.id)) : null;
      if (data?.error) row.title = "Dados da GC indisponíveis";
      else if (data?.pending) row.title = "Consultando dados da GC";
      else if (data?.matches) row.title = `${data.matches} partidas nos dois meses de calendário${skill ? ` · Nível de jogo ${skill.score}/100 (${skill.tier})` : ""}`;
      section.append(row);
    }
    return section;
  }
  function render() {
    if (!document.body) return;
    const teams = visiblePlayers();
    if (!teams.left.length && !teams.right.length) { host?.remove(); hideOverlay(); return; }
    if (overlayPlayerId) {
      const selected = [...teams.left, ...teams.right].find(player => player.id === overlayPlayerId);
      if (selected) renderOverlay(selected); else hideOverlay();
    }
    const view = JSON.stringify([hidden, teams, [...stats]]);
    if (view === lastView && host?.isConnected) return;
    lastView = view;
    ensureHost();
    const toggle = item("button", hidden ? "mini" : "collapse", hidden ? "Mostrar jogadores" : "Ocultar");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(!hidden));
    toggle.addEventListener("click", () => {
      hidden = !hidden;
      try { localStorage.setItem(HIDDEN_KEY, hidden ? "1" : "0"); } catch { /* storage unavailable */ }
      lastView = "";
      render();
    });
    if (hidden) {
      host.shadowRoot.replaceChildren(item("style", "", STYLE + PLAYER_STYLE), toggle);
      return;
    }
    const box = item("section", "box");
    box.setAttribute("aria-label", "Jogadores da partida");
    const head = item("div", "panel-head");
    head.append(item("div", "title", "Jogadores da partida"), toggle);
    box.append(head,
      item("p", "hint", "Nível GC e K/D dos dois meses de calendário. — indica dado indisponível."),
      teamBox("left", teams.left), teamBox("right", teams.right));
    host.shadowRoot.replaceChildren(item("style", "", STYLE + PLAYER_STYLE), box);
    for (const player of [...teams.left, ...teams.right]) void loadPlayer(player.id);
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(render, 200); }
  new MutationObserver(records => {
    if (records.every(record => record.target === host || host?.contains(record.target))) return;
    schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  globalThis.GCMatch?.onChange(schedule);
  render();
})();
