(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  const GC = globalThis.GCAnalyzer;
  const HOST_ID = "gc-analyzer-veto";
  // Same look as the player card (card.js). Green = good map for us, red = good for them, grey = even.
  const STYLE = `
    :host { all: initial; color-scheme: dark; }
    * { box-sizing: border-box; }
    .box { --line: #232c38; --text: #eef2f6; --muted: #9aa7b5; --soft: #161d26; --good: #4ade80; --bad: #ff7a6b; --turn: #fbbf24;
      width: min(320px, calc(100vw - 24px)); max-height: min(80vh, 640px); overflow: auto; padding: 14px; border: 1px solid var(--line);
      border-radius: 14px; background: #0f141b; color: var(--text); box-shadow: 0 18px 40px #000b, 0 2px 6px #0006;
      font: 13px/1.35 system-ui, "Segoe UI", Arial, sans-serif; font-variant-numeric: tabular-nums; }
    p { margin: 0; }
    button { font: 600 12px system-ui, "Segoe UI", Arial, sans-serif; color: #eef2f6; cursor: pointer; }
    button:focus-visible { outline: 2px solid #fbbf24; outline-offset: 2px; }
    .head { display: flex; align-items: center; gap: 8px; }
    .title { font-size: 14px; font-weight: 800; }
    .turn { padding: 2px 9px; border-radius: 99px; background: var(--soft); color: var(--muted); font-size: 11px; font-weight: 700; }
    .turn.mine { background: var(--turn); color: #1c1500; }
    .collapse { margin-left: auto; padding: 4px 6px; border: 0; background: none; color: #9aa7b5; }
    .collapse:hover { color: #eef2f6; }
    .mini { padding: 9px 14px; border: 1px solid #232c38; border-radius: 99px; background: #0f141b; box-shadow: 0 8px 24px #000a; }
    .mini:hover { background: #1d2631; }
    .hero { --tint: 22 29 38; margin-top: 12px; padding: 12px 14px; border-radius: 12px; background: rgb(var(--tint)) right center / cover no-repeat; }
    .hero.ban { --tint: 44 25 26; }
    .hero.play { --tint: 20 39 29; }
    .hero-label { color: var(--muted); font-size: 12px; font-weight: 600; }
    .ban .hero-label { color: #ffa79c; }
    .play .hero-label { color: #86efac; }
    .hero-map { display: flex; align-items: center; gap: 8px; font-size: 26px; font-weight: 700; line-height: 1.2; }
    .hero-rates { display: flex; gap: 20px; margin-top: 8px; }
    .hero-rates strong { display: block; font-size: 18px; line-height: 1.2; }
    .hero-rates span { color: #cbd5df; font-size: 11px; }
    .left { color: #be9dff; }
    .right { color: #ffae7b; }
    .reason { margin-top: 8px; color: #cbd5df; font-size: 12px; }
    .list { margin-top: 12px; }
    .row { display: grid; grid-template-columns: 40px minmax(0, 1fr) 34px 52px 34px; align-items: center; gap: 8px; min-height: 38px;
      border-top: 1px solid var(--line); }
    .row.cols { min-height: 24px; border: 0; color: var(--muted); font-size: 11px; }
    .thumb { height: 26px; border-radius: 6px; background: var(--soft) center / cover no-repeat; }
    .rate { text-align: right; color: var(--muted); }
    .rate.theirs { text-align: left; }
    .cols-title { grid-column: span 2; }
    .cols .left { color: #be9dff; }
    .cols .right { color: #ffae7b; }
    .rate.ahead { color: var(--text); font-weight: 700; }
    .good .rate.ahead { color: var(--good); }
    .bad .rate.ahead { color: var(--bad); }
    .name { display: flex; align-items: center; flex-wrap: wrap; gap: 0 6px; font-size: 14px; font-weight: 700; }
    .tag { color: var(--muted); font-size: 11px; font-weight: 600; white-space: nowrap; }
    .bar { position: relative; height: 8px; border-radius: 4px; background: #232c38; }
    .bar::after { content: ""; position: absolute; left: calc(50% - 1px); top: -3px; width: 2px; height: 14px; background: #4a5868; }
    .bar i { position: absolute; top: 0; height: 100%; border-radius: 4px; background: #7d8b9a; }
    .good .bar i { background: var(--good); }
    .bad .bar i { background: var(--bad); }
    .low .rate, .low .bar { opacity: .45; }
    .hint { margin-top: 12px; color: var(--muted); font-size: 12px; }
    .foot { margin-top: 8px; color: var(--muted); font-size: 11px; }
    .sides { display: flex; gap: 8px; margin-top: 12px; }
    .sides button { flex: 1; padding: 9px 6px; border: 1px solid #334050; border-radius: 9px; background: var(--soft); }
    .sides button:hover { background: #1d2631; }
    .sides button[aria-pressed=true] { border-color: var(--turn); color: var(--turn); }
    @media (min-width: 2200px) { .box { zoom: 1.2; } }
  `;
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
      // The map photo the GC already shows on the card.
      const photo = card.querySelector?.(".WasdMapCard__backgroundImage");
      const image = (photo && getComputedStyle(photo).backgroundImage.match(/^url\("https:\/\/(?:[\w-]+\.)*gamersclub\.com\.br\/[^"\\]+"\)$/)?.[0]) || "";
      cards.set(name, { map: name, pick, image, chosen: CHOSEN_CLASS.test(classes) || CHOSEN_TEXT.test(label),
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
  // Under 3 points either way the map is even; the bar is full at 10 points.
  const tone = edge => edge >= 3 ? "good" : edge <= -3 ? "bad" : "even";
  const rate = entry => entry ? `${entry.winRate}%` : "—";
  const record = entry => entry ? `${entry.winRate}% em ${entry.matches} ${entry.matches === 1 ? "partida" : "partidas"}` : "nunca jogaram";
  const PICK_LABEL = { ours: "pick nosso", theirs: "pick deles" };
  // Where the panel goes: where the user dragged it (kept in localStorage), else right beside the maps, between them
  // and the right column, else the first corner that covers no map tile (tiles must stay clickable).
  const POSITION_KEY = "gc-analyzer-veto-spot"; // renamed in v1.23: spots saved for the old, shorter panel cut this one off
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
  function besideMaps() {
    const column = document.querySelector?.(".PlayerListCard--right")?.getBoundingClientRect();
    const tops = tiles.map(tile => tile.getBoundingClientRect?.()).filter(rect => rect?.width).map(rect => rect.top);
    return column?.width && tops.length ? [`right:${Math.round(innerWidth - column.left + 16)}px;top:${Math.max(12, Math.round(Math.min(...tops)))}px`] : [];
  }
  function place() {
    if (dragged && Number.isFinite(dragged.x) && Number.isFinite(dragged.y)) {
      // Kept whole on screen: the spot may have been saved with a shorter panel or a bigger window.
      const size = host.getBoundingClientRect?.() || { width: 80, height: 40 };
      const x = Math.max(0, Math.min(dragged.x, (globalThis.innerWidth || 1200) - size.width));
      const y = Math.max(0, Math.min(dragged.y, (globalThis.innerHeight || 800) - size.height));
      host.style.cssText = `${BASE}left:${x}px;top:${y}px`;
      return;
    }
    let best = null;
    for (const corner of [...besideMaps(), ...CORNERS]) {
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
  const pickTag = card => card?.pick ? [item("span", "tag", PICK_LABEL[card.pickSide] || "pick")] : [];
  // The suggested (or chosen) map: big name and both teams' win rates.
  function hero(entry, card, side, label, kind, reason) {
    const box = item("div", `hero ${kind}`);
    if (card?.image) box.style.backgroundImage = `linear-gradient(90deg, rgb(var(--tint)) 35%, rgb(var(--tint) / .35)), ${card.image}`;
    const name = item("div", "hero-map");
    name.append(item("span", "", entry.map), ...pickTag(card));
    const rates = item("div", "hero-rates");
    for (const [team, figure, colour] of [["Nós", entry.ours, side], ["Eles", entry.theirs, side === "right" ? "left" : "right"]]) {
      const cell = item("div");
      cell.append(item("strong", colour, rate(figure)), item("span", "", figure ? `${team} · ${figure.matches} ${figure.matches === 1 ? "partida" : "partidas"}` : `${team} · nunca jogaram`));
      rates.append(cell);
    }
    box.append(item("div", "hero-label", label), name, rates);
    if (reason) box.append(item("p", "reason", reason));
    return box;
  }
  // One line per map: our rate, a bar leaning to the favoured team (left = us), their rate.
  function mapRow(entry, card) {
    const row = item("div", `row ${tone(entry.edge)}${entry.lowSample ? " low" : ""}`);
    const name = item("div", "name");
    name.append(item("span", "", entry.map), ...pickTag(card));
    if (entry.lowSample) name.append(item("span", "tag", "pouco jogado"));
    const thumb = item("div", "thumb");
    if (card?.image) thumb.style.backgroundImage = card.image;
    const bar = item("div", "bar");
    const lean = item("i");
    lean.style.width = `${Math.min(50, Math.abs(entry.edge) * 5)}%`;
    lean.style[entry.edge > 0 ? "right" : "left"] = "50%";
    bar.append(lean);
    row.append(thumb, name, item("span", `rate${entry.edge > 0 ? " ahead" : ""}`, rate(entry.ours)), bar,
      item("span", `rate theirs${entry.edge < 0 ? " ahead" : ""}`, rate(entry.theirs)));
    row.title = `Nós: ${record(entry.ours)}\nEles: ${record(entry.theirs)}${entry.lowSample ? "\nMenos de 5 partidas de um dos times: diferença pouco confiável" : ""}`;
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
    if (view === lastView && host?.isConnected) { place(); return; } // the maps may have moved
    lastView = view;
    ensureHost();
    const toggle = item("button", hidden ? "mini" : "collapse", hidden ? "Mostrar veto" : "Ocultar");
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
    box.setAttribute("aria-label", "Sugestão de veto GC Analisador");
    const head = item("div", "head");
    head.append(item("div", "title", "Veto"));
    if (turn && side && !chosen) head.append(item("span", `turn${turn === side ? " mine" : ""}`, turn === side ? "Sua vez" : "Vez deles"));
    head.append(toggle);
    head.title = "Arraste para mover";
    draggable(head);
    box.append(head);
    const cardOf = entry => cards.find(card => GC.mapName(card.map) === entry.map);
    if (plan?.length && chosen) {
      box.append(hero(plan[0], cardOf(plan[0]), side, "Mapa escolhido", tone(plan[0].edge) === "good" ? "play" : ""));
    } else if (plan?.length) {
      const [worst, ...others] = plan;
      box.append(hero(worst, cardOf(worst), side, turn && turn !== side ? "Vete na sua vez" : "Vete este mapa", "ban",
        worst.lowSample ? "Pouco histórico aqui, mas os outros mapas são melhores para vocês."
          : worst.edge >= 0 ? "Nenhum mapa aberto favorece o adversário; neste a vantagem de vocês é a menor." : ""));
      if (others.length) {
        const list = item("div", "list");
        const cols = item("div", "row cols");
        cols.append(item("span", "cols-title", "Outros mapas"), item("span", `rate ${side}`, "Nós"), item("span"), item("span", `rate theirs ${side === "right" ? "left" : "right"}`, "Eles"));
        list.append(cols);
        for (const entry of others) list.append(mapRow(entry, cardOf(entry)));
        box.append(list);
      }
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
      const hint = item("p", "foot", `% de vitórias na GC${data.loaded < data.total ? ` · ${data.loaded} de ${data.total} jogadores` : ""}`);
      hint.title = "Soma das últimas partidas de cada jogador (até 100). A barra pende para o time favorecido e usa taxas suavizadas, para poucas partidas pesarem menos. " +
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
    host.shadowRoot.replaceChildren(item("style", "", STYLE), box);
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
  globalThis.addEventListener?.("resize", schedule);
  render();
})();
