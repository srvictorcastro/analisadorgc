(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  const GC = globalThis.GCAnalyzer;
  const HOST_ID = "gc-analyzer-veto";
  const STYLE = `:host{all:initial;color-scheme:dark}.box{box-sizing:border-box;width:min(370px,calc(100vw - 24px));max-height:65vh;overflow:auto;padding:15px;border:1px solid #46566d;border-top:3px solid #f5b942;border-radius:12px;background:linear-gradient(160deg,#182334,#0c1320);color:#edf3fb;box-shadow:0 16px 38px #000b;font:13px/1.45 system-ui,"Segoe UI",sans-serif}.head{display:flex;align-items:center;justify-content:space-between;gap:10px}.title{font-size:15px;font-weight:800;letter-spacing:.01em}.collapse,.mini{border:1px solid #52617a;border-radius:7px;background:#26344a;color:#f5f8ff;font:600 12px system-ui;cursor:pointer}.collapse{padding:5px 9px}.mini{padding:9px 13px;box-shadow:0 8px 24px #000a}.collapse:hover,.mini:hover,button:hover{background:#344561}.subtitle{margin:8px 0;color:#b5c2d3;font-size:12px}.recommend{margin:11px 0;padding:11px;border:1px solid #86672d;border-radius:8px;background:#332917}.pick{color:#ffe2a1;font-size:16px;font-weight:800}.reason{margin:5px 0 0;color:#f2e6cc;font-size:12px}.list-title{margin:12px 0 6px;color:#d7e1ef;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.06em}.row{padding:7px 9px;margin-top:5px;border:1px solid #2d3a4d;border-radius:7px;background:#162131;font-variant-numeric:tabular-nums}.row-main{display:flex;justify-content:space-between;gap:9px;font-weight:700}.row-meta{display:block;margin-top:2px;color:#b5c2d3;font-size:11px}.negative{color:#ffab8a}.positive{color:#8ee0b6}.hint{margin:10px 0 0;color:#aab8c9;font-size:11px}.sides{display:flex;gap:7px;margin-top:11px}.sides button{flex:1;padding:8px 5px;border:1px solid #52617a;border-radius:7px;background:#26344a;color:#e8edf5;font:600 11px system-ui;cursor:pointer}.sides button[aria-pressed=true]{border-color:#f5b942;background:#4a3820;color:#ffe2a1}`;
  const LAYOUT_STYLE = `.box{width:min(300px,calc(100vw - 24px));max-height:min(70vh,640px);padding:12px 13px}.head{padding-bottom:10px;border-bottom:1px solid #344155}.title{font-size:15px}.subtitle{margin:10px 0 6px;line-height:1.35}.recommend{margin:10px 0;padding:10px 11px;border-left:4px solid #f5b942;background:linear-gradient(110deg,#43331c,#282519)}.pick{font-size:16px}.reason{line-height:1.4}.list-title{margin:14px 0 7px}.map-list{display:grid;grid-template-columns:1fr;gap:5px}.row{margin:0;padding:6px 9px}.row-main{font-size:12px}.row-meta{font-size:10px}.row.low{opacity:.62}.turn{font-weight:700}.turn.mine{color:#ffe2a1}.pick-tag{margin-left:6px;padding:1px 5px;border-radius:4px;background:#2b384c;color:#c7d3e3;font-size:9.5px;font-weight:700}.pick-tag.ours{background:#1f3d31;color:#8ee0b6}.pick-tag.theirs{background:#472d22;color:#ffb898}.sides{margin:11px 0 0}.sides button{padding:8px}.hint{line-height:1.4}@media(max-width:460px){.box{max-height:55vh}}`;
  let host;
  let selectedSide = null; // only when the GC does not say which team the user is on
  let timer;
  let lastView = "";
  const HIDDEN_KEY = "gc-analyzer-veto-hidden";
  let hidden = false;
  try { hidden = localStorage.getItem(HIDDEN_KEY) === "1"; } catch { /* storage unavailable */ }

  // The GC's own map cards (seen live 2026-12-27): .WasdMapCard--bannable is open, --banned and --pre_vetoed are out,
  // and the card reads "Vetar", "Vetado", "Pré-vetado" or "Escolhido". "PICK: nick" sits on the frame around the card
  // and is only the map a team wants: it stays open and can still be vetoed.
  const OUT_CLASS = /--(?:banned|pre_?vetoed|vetoed)\b/i;
  const OUT_TEXT = /^(?:pr[eé][\s-]*)?vetad[oa]/iu;
  const CHOSEN_CLASS = /--(?:picked|chosen|selected)\b/i;
  const CHOSEN_TEXT = /^escolhid[oa]/i;
  // The map tiles found by the last scan, so the panel can be kept off them.
  let tiles = [];
  function mapCards() {
    tiles = [];
    const cards = new Map();
    for (const title of document.querySelectorAll(".WasdMapCard__mapTitle")) {
      const card = title.closest(".WasdMapCard");
      const name = title.textContent?.trim().toLowerCase() || "";
      if (!card || !/^[a-z]{2}_\w+$/.test(name) || cards.has(name)) continue;
      const label = card.textContent.trim();
      const classes = String(card.className);
      const frame = card.parentElement?.textContent.trim() || "";
      const pick = frame.match(/^PICK:\s*(.+?)\s*(?:Vetar|Vetad[oa]|Pr[eé][\s-]*vetad[oa]|Escolhid[oa]|[a-z]{2}_)/iu)?.[1] || null;
      cards.set(name, { map: name, pick, chosen: CHOSEN_CLASS.test(classes) || CHOSEN_TEXT.test(label),
        out: OUT_CLASS.test(classes) || OUT_TEXT.test(label) });
      tiles.push(card);
    }
    return [...cards.values()];
  }
  // Whose turn it is: the "Vetando 00:25" countdown hangs on that team's column.
  function turnSide() {
    for (const node of document.querySelectorAll('[class*="CountdownTooltip__content"]')) {
      if (!/^vetando/i.test(node.textContent?.trim() || "")) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width) return rect.left + rect.width / 2 < innerWidth / 2 ? "left" : "right";
    }
    return null;
  }
  const points = value => `${value > 0 ? "+" : value < 0 ? "−" : "±"}${Math.abs(value)}`;
  const record = entry => entry ? `${entry.winRate}% (${entry.matches})` : "nunca jogaram";
  // Where the panel goes: where the user dragged it (kept in localStorage), else the first corner that covers no
  // map tile (the panel used to sit bottom-left over the tiles, so maps couldn't be clicked).
  const POSITION_KEY = "gc-analyzer-veto-position";
  const CORNERS = ["right:12px;bottom:16px", "left:12px;bottom:16px", "right:12px;top:84px", "left:12px;top:84px"];
  const BASE = "position:fixed;z-index:2147483646;pointer-events:auto;";
  let dragged = null;
  try { dragged = JSON.parse(localStorage.getItem(POSITION_KEY) || "null"); } catch { /* storage unavailable */ }
  // Area of the map tiles under the panel (0 = none covered).
  function overlapsTiles() {
    const box = host.getBoundingClientRect?.();
    if (!box?.width) return 0;
    return tiles.reduce((sum, tile) => {
      const rect = tile.getBoundingClientRect?.();
      if (!rect?.width) return sum;
      const width = Math.min(rect.right, box.right) - Math.max(rect.left, box.left);
      const height = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
      return sum + (width > 0 && height > 0 ? width * height : 0);
    }, 0);
  }
  function place() {
    if (dragged && Number.isFinite(dragged.x) && Number.isFinite(dragged.y)) {
      const x = Math.max(0, Math.min(dragged.x, (globalThis.innerWidth || 1200) - 80));
      const y = Math.max(0, Math.min(dragged.y, (globalThis.innerHeight || 800) - 40));
      host.style.cssText = `${BASE}left:${x}px;top:${y}px`;
      return;
    }
    let best = null;
    for (const corner of CORNERS) {
      host.style.cssText = BASE + corner;
      const covered = overlapsTiles();
      if (!covered) return;
      if (!best || covered < best.covered) best = { corner, covered };
    }
    host.style.cssText = BASE + best.corner;
  }
  // Drag by the title bar; the spot is remembered for the next vetoes.
  function draggable(handle) {
    handle.style.cursor = "move";
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || event.target?.closest?.("button")) return;
      const start = host.getBoundingClientRect();
      const dx = event.clientX - start.left;
      const dy = event.clientY - start.top;
      const move = moved => {
        dragged = { x: Math.round(moved.clientX - dx), y: Math.round(moved.clientY - dy) };
        host.style.cssText = `${BASE}left:${Math.max(0, dragged.x)}px;top:${Math.max(0, dragged.y)}px`;
      };
      const stop = () => {
        removeEventListener("pointermove", move, true);
        removeEventListener("pointerup", stop, true);
        try { if (dragged) localStorage.setItem(POSITION_KEY, JSON.stringify(dragged)); } catch { /* storage unavailable */ }
      };
      addEventListener("pointermove", move, true);
      addEventListener("pointerup", stop, true);
      event.preventDefault();
    });
  }
  function ensureHost() {
    if (host?.isConnected) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = BASE + CORNERS[0];
    host.attachShadow({ mode: "open" });
    document.body.append(host);
  }
  function item(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function mapRow(entry, card) {
    const row = item("div", `row${entry.lowSample ? " low" : ""}`);
    const main = item("div", "row-main");
    const name = item("span", "map-name", entry.map);
    if (card?.pick) name.append(item("small", `pick-tag ${card.pickSide}`, card.pickSide === "ours" ? "pick nosso" : card.pickSide === "theirs" ? "pick deles" : "pick"));
    main.append(name, item("span", entry.edge < 0 ? "negative" : entry.edge > 0 ? "positive" : "", points(entry.edge)));
    row.append(main, item("span", "row-meta", `Nós ${record(entry.ours)} × eles ${record(entry.theirs)}`));
    row.title = entry.lowSample ? "Menos de 5 partidas de um dos times neste mapa: diferença pouco confiável" : "";
    return row;
  }
  function render() {
    if (!document.body) return;
    const cards = mapCards();
    if (!cards.length) { host?.remove(); return; }
    const data = globalThis.GCMatch?.view() || { left: [], right: [], ownSide: null, loaded: 0, total: 0, error: "Dados da partida indisponíveis" };
    const side = data.ownSide || selectedSide;
    const [ours, theirs] = side === "right" ? [data.right, data.left] : [data.left, data.right];
    const turn = turnSide();
    for (const card of cards) {
      card.pickSide = !card.pick || !side ? "" : ours.some(player => player.name === card.pick) ? "ours"
        : theirs.some(player => player.name === card.pick) ? "theirs" : "";
    }
    const chosen = cards.find(card => card.chosen) || null;
    const open = chosen ? [chosen] : cards.filter(card => !card.out);
    // A recommendation waits for (almost) everybody's history, so it doesn't jump around while it loads.
    const ready = team => team.length > 0 && (team.filter(player => player.maps).length >= 4 || team.every(player => player.maps || player.failed));
    const plan = side && ready(ours) && ready(theirs) ? GC.vetoPlan(ours, theirs, open.map(card => card.map)) : null;
    const view = JSON.stringify([hidden, side, turn, cards, plan, data.loaded, data.total, data.error]);
    if (view === lastView && host?.isConnected) return;
    lastView = view;
    ensureHost();
    const toggle = item("button", hidden ? "mini" : "collapse", hidden ? "Mostrar análise do veto" : "Ocultar");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(!hidden));
    toggle.addEventListener("click", () => {
      hidden = !hidden;
      try { localStorage.setItem(HIDDEN_KEY, hidden ? "1" : "0"); } catch { /* storage unavailable */ }
      lastView = "";
      render();
    });
    if (hidden) {
      host.shadowRoot.replaceChildren(item("style", "", STYLE + LAYOUT_STYLE), toggle);
      place();
      return;
    }
    const box = item("section", "box");
    box.setAttribute("aria-label", "Sugestão de veto GC Analisador");
    const head = item("div", "head");
    head.append(item("div", "title", "Análise do veto"), toggle);
    head.title = "Arraste para mover";
    draggable(head);
    box.append(head);
    const cardOf = entry => cards.find(card => GC.mapName(card.map) === entry.map);
    if (plan?.length && chosen) {
      box.append(item("p", "subtitle", `Mapa escolhido: ${plan[0].map}`), mapRow(plan[0], null));
    } else if (plan?.length) {
      const worst = plan[0];
      if (turn) box.append(item("p", `subtitle turn ${turn === side ? "mine" : ""}`, turn === side ? "Vez do seu time vetar" : "Vez do adversário vetar"));
      const recommendation = item("div", "recommend");
      recommendation.append(item("div", "pick", `Vetar: ${worst.map}`),
        item("p", "reason", worst.edge < 0 ? `Nós ${record(worst.ours)} × eles ${record(worst.theirs)}`
          : worst.lowSample ? "Pouco histórico neste mapa; os outros favorecem mais o seu time." : "Nenhum mapa favorece o adversário; este é o de menor vantagem."));
      box.append(recommendation, item("div", "list-title", "Mapas abertos · pior para melhor"));
      const list = item("div", "map-list");
      for (const entry of plan) list.append(mapRow(entry, cardOf(entry)));
      box.append(list);
    } else if (!data.total) {
      box.append(item("p", "hint", data.error ? `Aguardando os times da partida… (${data.error})` : "Buscando os times da partida…"));
    } else if (!side) {
      box.append(item("p", "hint", "Selecione a cor do seu time para comparar os mapas."));
    } else {
      const waiting = [...ours, ...theirs].some(player => !player.maps && !player.failed);
      box.append(item("p", "hint", waiting ? `Lendo o histórico de mapas (${data.loaded}/${data.total})…`
        : open.length ? "Sem histórico de mapas suficiente para comparar." : "Todos os mapas já foram decididos."));
    }
    if (plan?.length) {
      const hint = item("p", "hint", `Vitórias (partidas) no histórico da GC · ${data.loaded}/${data.total} jogadores`);
      hint.title = "Soma das últimas partidas de cada jogador (até 100). A diferença em pontos usa taxas suavizadas, para poucas partidas pesarem menos. " +
        "Os percentuais sobre os mapas são do GC Booster, que conta 0% para quem nunca jogou o mapa.";
      box.append(hint);
    }
    if (!data.ownSide && data.total) {
      const sides = item("div", "sides");
      for (const [value, label] of [["left", "Meu time: roxo"], ["right", "Meu time: laranja"]]) {
        const button = item("button", "", label);
        button.type = "button";
        button.setAttribute("aria-pressed", String(side === value));
        button.addEventListener("click", () => { selectedSide = value; lastView = ""; render(); });
        sides.append(button);
      }
      box.append(sides);
    }
    host.shadowRoot.replaceChildren(item("style", "", STYLE + LAYOUT_STYLE), box);
    place();
  }
  // At most one scan every 400 ms, however often the page changes (the veto timer ticks every second). Class and
  // style changes count too: the GC may grey out a vetoed map without changing its text.
  function schedule() { if (!timer) timer = setTimeout(() => { timer = null; render(); }, 400); }
  new MutationObserver(records => {
    if (records.every(record => record.target === host || host?.contains(record.target))) return;
    schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["class", "style", "disabled", "aria-disabled"] });
  globalThis.GCMatch?.onChange(schedule);
  render();
})();
