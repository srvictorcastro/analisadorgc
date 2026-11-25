(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  const MAP = /^de_(?:dust2|nuke|mirage|inferno|vertigo|ancient|anubis|cache|overpass|train)$/i;
  const HOST_ID = "gc-analyzer-veto";
  const STYLE = `:host{all:initial;color-scheme:dark}.box{box-sizing:border-box;width:min(370px,calc(100vw - 24px));max-height:65vh;overflow:auto;padding:15px;border:1px solid #46566d;border-top:3px solid #f5b942;border-radius:12px;background:linear-gradient(160deg,#182334,#0c1320);color:#edf3fb;box-shadow:0 16px 38px #000b;font:13px/1.45 system-ui,"Segoe UI",sans-serif}.head{display:flex;align-items:center;justify-content:space-between;gap:10px}.title{font-size:15px;font-weight:800;letter-spacing:.01em}.collapse,.mini{border:1px solid #52617a;border-radius:7px;background:#26344a;color:#f5f8ff;font:600 12px system-ui;cursor:pointer}.collapse{padding:5px 9px}.mini{padding:9px 13px;box-shadow:0 8px 24px #000a}.collapse:hover,.mini:hover,button:hover{background:#344561}.subtitle{margin:8px 0;color:#b5c2d3;font-size:12px}.recommend{margin:11px 0;padding:11px;border:1px solid #86672d;border-radius:8px;background:#332917}.pick{color:#ffe2a1;font-size:16px;font-weight:800}.reason{margin:5px 0 0;color:#f2e6cc;font-size:12px}.list-title{margin:12px 0 6px;color:#d7e1ef;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.06em}.row{padding:7px 9px;margin-top:5px;border:1px solid #2d3a4d;border-radius:7px;background:#162131;font-variant-numeric:tabular-nums}.row-main{display:flex;justify-content:space-between;gap:9px;font-weight:700}.row-meta{display:block;margin-top:2px;color:#b5c2d3;font-size:11px}.negative{color:#ffab8a}.positive{color:#8ee0b6}.hint{margin:10px 0 0;color:#aab8c9;font-size:11px}.sides{display:flex;gap:7px;margin-top:11px}.sides button{flex:1;padding:8px 5px;border:1px solid #52617a;border-radius:7px;background:#26344a;color:#e8edf5;font:600 11px system-ui;cursor:pointer}.sides button[aria-pressed=true]{border-color:#f5b942;background:#4a3820;color:#ffe2a1}`;
  const LAYOUT_STYLE = `.box{width:min(300px,calc(100vw - 24px));max-height:min(70vh,640px);padding:12px 13px}.head{padding-bottom:10px;border-bottom:1px solid #344155}.title{font-size:15px}.subtitle{margin:10px 0 6px;line-height:1.35}.recommend{margin:10px 0;padding:10px 11px;border-left:4px solid #f5b942;background:linear-gradient(110deg,#43331c,#282519)}.pick{font-size:16px}.reason{line-height:1.4}.list-title{margin:14px 0 7px}.map-list{display:grid;grid-template-columns:1fr;gap:5px}.row{margin:0;padding:6px 9px}.row-main{font-size:12px}.row-meta{font-size:10px}.rate-track{display:grid;grid-template-columns:1fr 1fr;height:5px;margin-top:8px;gap:3px}.rate-track span{display:block;height:100%;border-radius:4px;background:#0c1420;overflow:hidden}.rate-track i{display:block;height:100%}.rate-track .ours{background:#a386ee}.rate-track .theirs{background:#ff9b5a}.sides{margin:11px 0 0}.sides button{padding:8px}.hint{line-height:1.4}@media(max-width:460px){.box{max-height:55vh}}`;
  let host;
  let selectedSide = null;
  let timer;
  let lastView = "";
  const HIDDEN_KEY = "gc-analyzer-veto-hidden";
  let hidden = false;
  try { hidden = localStorage.getItem(HIDDEN_KEY) === "1"; } catch { /* storage unavailable */ }

  function ownNick() {
    for (const script of document.scripts) {
      const text = script.textContent || "";
      const nick = text.match(/['"]plNick['"]\s*:\s*['"]([^'"]{1,80})['"]/);
      if (nick) return nick[1];
    }
    return null;
  }
  function detectSide() {
    const nick = ownNick();
    if (!nick) return null;
    const nodes = [...document.querySelectorAll("body *")].filter(node =>
      node.id !== HOST_ID && !node.closest?.(`#${HOST_ID}, #gc-analyzer-match-players, #gc-analyzer-match-player-overlay`) &&
      node.children.length === 0 && node.textContent?.trim() === nick);
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (rect.right < innerWidth * 0.25) return "left";
      if (rect.left > innerWidth * 0.75) return "right";
    }
    return null;
  }
  // A map the GC greys out (class names like banned/vetoed/disabled/picked, or a faded or greyscale tile) is taken
  // even without a VETADO/PICK label.
  const TAKEN_CLASS = /(?:^|[\s_-])(?:ban(?:ned)?|vet(?:o|oed|ado|ada)|disabled|blocked|picked|removed)(?:$|[\s_-])/i;
  function markedTaken(node) {
    if (TAKEN_CLASS.test(typeof node.className === "string" ? node.className : "")) return true;
    if (node.getAttribute?.("aria-disabled") === "true" || node.disabled === true) return true;
    if (typeof getComputedStyle !== "function" || node.nodeType !== 1) return false;
    const style = getComputedStyle(node);
    return Number(style.opacity) < 0.5 || /grayscale\((?:0?\.[89]\d*|1(?:\.0+)?|[89]\d%|100%)\)/.test(style.filter || "");
  }
  // The map tiles found by the last scan, so the panel can be kept off them.
  let tiles = [];
  function mapCards() {
    const cards = new Map();
    tiles = [];
    for (const name of document.querySelectorAll("body *")) {
      if (name.children.length || name.textContent?.length > 20 || !MAP.test(name.textContent?.trim() || "") || name.closest?.(`#${HOST_ID}, #gc-analyzer-match-player-overlay`)) continue;
      let card = name.parentElement;
      let found = null;
      let foundTile = null;
      for (let depth = 0; card && depth < 8; depth++, card = card.parentElement) {
        const text = card.textContent || "";
        const rates = [...text.matchAll(/(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g)].map(match => Number(match[1].replace(",", ".")));
        const map = name.textContent.trim().toLowerCase();
        const namedMaps = [...text.matchAll(/\bde_(?:dust2|nuke|mirage|inferno|vertigo|ancient|anubis|cache|overpass|train)\b/gi)]
          .map(match => match[0].toLowerCase());
        const taken = /(?:^|[^\p{L}])(?:pr[eé][\s-]*)?(?:vetad[oa]|banid[oa]|pick(?:ed)?|escolhid[oa])\b/iu.test(text) || markedTaken(card);
        // The rate labels can sit inside the tile while PRE-VETADO/PICK is on its outer frame.
        // Keep climbing until another map or its rates enter the wrapper.
        if (namedMaps.some(namedMap => namedMap !== map)) break;
        if (found && taken) found.taken = true;
        if (rates.length > 2) break;
        if (rates.length !== 2 || rates.some(rate => rate > 100)) continue;
        found = { map, left: rates[0], right: rates[1], taken: taken || Boolean(found?.taken) };
        foundTile = card;
      }
      if (found && !cards.has(found.map)) {
        cards.set(found.map, found);
        if (foundTile) tiles.push(foundTile);
      }
    }
    return [...cards.values()];
  }
  const pretty = map => map.replace(/^de_/, "").replace(/^./, letter => letter.toUpperCase());
  const points = value => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1).replace(".", ",")} p.p.`;
  const percent = value => `${String(Math.round(value * 10) / 10).replace(".", ",")}%`;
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
  function render() {
    if (!document.body) return;
    const cards = mapCards();
    if (!cards.length) { host?.remove(); return; }
    const side = selectedSide || detectSide();
    const available = cards.filter(card => !card.taken).map(card => ({
      map: card.map, ours: side === "left" ? card.left : card.right,
      theirs: side === "left" ? card.right : card.left
    }));
    const view = JSON.stringify([hidden, side, cards]);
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
    if (side && available.length) {
      available.sort((a, b) => (a.ours - a.theirs) - (b.ours - b.theirs));
      const worst = available[0];
      const disadvantage = worst.theirs - worst.ours;
      box.append(item("p", "subtitle", `Time ${side === "left" ? "roxo" : "laranja"} · mapas já vetados ou escolhidos saem da lista.`));
      const recommendation = item("div", "recommend");
      recommendation.append(item("div", "pick", `Prioridade de veto: ${pretty(worst.map)}`));
      recommendation.append(item("p", "reason", disadvantage > 0
        ? `Seu time ${percent(worst.ours)} × adversário ${percent(worst.theirs)}: desvantagem de ${points(disadvantage).slice(1)}`
        : `Seu time ${percent(worst.ours)} × adversário ${percent(worst.theirs)}: a menor vantagem entre os mapas que sobraram.`));
      box.append(recommendation, item("div", "list-title", "Mapas disponíveis · pior para melhor"));
      const list = item("div", "map-list");
      for (const card of available) {
        const row = item("div", "row");
        const gap = card.ours - card.theirs;
        // One line per map, so the panel stays short and off the map tiles.
        const main = item("div", "row-main");
        main.append(item("span", "", pretty(card.map)), item("span", "row-meta", `${percent(card.ours)} × ${percent(card.theirs)}`),
          item("span", gap < 0 ? "negative" : "positive", points(gap)));
        row.title = `Nós ${percent(card.ours)} · adversário ${percent(card.theirs)}`;
        row.append(main);
        list.append(row);
      }
      box.append(list);
      box.append(item("p", "hint", "Nós × adversário, taxas que a GC mostra (sem o nº de partidas). Mais negativo = vetar primeiro."));
    } else {
      box.append(item("p", "hint", side ? "Nenhum mapa disponível para vetar agora." : "Selecione a cor do seu time para comparar os mapas."));
    }
    const sides = item("div", "sides");
    for (const [value, label] of [["left", "Meu time: roxo"], ["right", "Meu time: laranja"]]) {
      const button = item("button", "", label);
      button.type = "button";
      button.setAttribute("aria-pressed", String(side === value));
      button.addEventListener("click", () => { selectedSide = value; lastView = ""; render(); });
      sides.append(button);
    }
    box.append(sides);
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
  render();
})();
