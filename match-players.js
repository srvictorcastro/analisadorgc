(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  const GC = globalThis.GCAnalyzer;
  const HOST_ID = "gc-analyzer-match-players";
  const PLAYER_SELECTOR = 'a[href*="/player/"], a[href*="/jogador/"], img[src*="/avatar/"], [data-player-id], [data-playerid], [data-gcid]';
  // Same look as the veto panel. K/D: gold from 1.15, dimmed under 0.90.
  const STYLE = `
    :host { all: initial; color-scheme: dark; }
    * { box-sizing: border-box; }
    .box { width: min(250px, calc(100vw - 24px)); max-height: min(65vh, 680px); overflow: auto; padding: 14px; border: 1px solid #232c38;
      border-radius: 14px; background: #0f141b; color: #eef2f6; box-shadow: 0 18px 40px #000b, 0 2px 6px #0006;
      font: 13px/1.35 system-ui, "Segoe UI", Arial, sans-serif; font-variant-numeric: tabular-nums; }
    button { font: 600 12px system-ui, "Segoe UI", Arial, sans-serif; color: #eef2f6; cursor: pointer; }
    button:focus-visible { outline: 2px solid #fbbf24; outline-offset: 2px; }
    .panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title { font-size: 14px; font-weight: 800; }
    .collapse { padding: 4px 6px; border: 0; background: none; color: #9aa7b5; }
    .collapse:hover { color: #eef2f6; }
    .mini { padding: 9px 14px; border: 1px solid #232c38; border-radius: 99px; background: #0f141b; box-shadow: 0 8px 24px #000a; }
    .mini:hover { background: #1d2631; }
    .hint { margin: 6px 0 0; color: #9aa7b5; font-size: 12px; }
    .team { margin-top: 14px; }
    .team-name { font-size: 13px; font-weight: 800; }
    .team-name.left { color: #be9dff; }
    .team-name.right { color: #ffae7b; }
    .summary { color: #cbd5df; font-size: 12px; }
    .player { display: grid; grid-template-columns: minmax(0, 1fr) 40px 40px; align-items: center; gap: 6px; min-height: 26px; border-top: 1px solid #232c38; }
    .player span:not(:first-child) { text-align: right; }
    .player.head { min-height: 22px; border: 0; color: #9aa7b5; font-size: 11px; }
    .player-open { min-width: 0; padding: 0; border: 0; background: none; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .player-open:hover { text-decoration: underline; }
    .kd { font-weight: 700; }
    .kd.high { color: #f5b301; }
    .kd.low { color: #9aa7b5; }
    @media (max-width: 700px) { .box { max-height: 52vh; } }
    @media (min-width: 2200px) { .box { zoom: 1.2; } }
  `;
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
      if (cached) {
        cached.level = cached.card?.level ?? cached.level; // snapshots from before v1.24 kept the first level seen
        details.set(id, cached);
      }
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
  // Beside the left column, never over it.
  function place() {
    const column = document.querySelector?.(".PlayerListCard--left")?.getBoundingClientRect();
    if (column?.width) host.style.left = `${Math.round(column.right + 12)}px`;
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
    // How many players are in a figure shows only when somebody is missing.
    const of = count => count < players.length ? ` (${count}/${players.length})` : "";
    section.append(item("div", "summary", `Nível ${levels.length ? average(levels) : "—"}${of(levels.length)} · K/D ${teamKd}${of(withKd.length)}`));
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
      const kd = Number.isFinite(data?.kd) && data.matches > 0 ? data.kd : null;
      row.append(open,
        item("span", "", Number.isFinite(data?.level) ? data.level : "—"),
        item("span", `kd${kd >= 1.15 ? " high" : kd === null || kd < 0.9 ? " low" : ""}`, kd === null ? "—" : kd.toFixed(2)));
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
    if (view === lastView && host?.isConnected) { place(); return; }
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
      host.shadowRoot.replaceChildren(item("style", "", STYLE), toggle);
      place();
      return;
    }
    const box = item("section", "box");
    box.setAttribute("aria-label", "Jogadores da partida");
    const head = item("div", "panel-head");
    head.append(item("div", "title", "Jogadores"), toggle);
    head.title = "Nível GC e K/D dos dois meses de calendário. — indica dado indisponível.";
    box.append(head,
      teamBox("left", teams.left), teamBox("right", teams.right));
    host.shadowRoot.replaceChildren(item("style", "", STYLE), box);
    place();
    for (const player of [...teams.left, ...teams.right]) void loadPlayer(player.id);
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(render, 200); }
  new MutationObserver(records => {
    if (records.every(record => record.target === host || host?.contains(record.target))) return;
    schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  globalThis.GCMatch?.onChange(schedule);
  globalThis.addEventListener?.("resize", schedule);
  render();
})();
