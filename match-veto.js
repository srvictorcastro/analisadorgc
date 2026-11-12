(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  const MAP = /^de_(?:dust2|nuke|mirage|inferno|vertigo|ancient|anubis|cache|overpass|train)$/i;
  const HOST_ID = "gc-analyzer-veto";
  const STYLE = `:host{all:initial;color-scheme:dark}.box{box-sizing:border-box;width:min(370px,calc(100vw - 24px));max-height:65vh;overflow:auto;padding:15px;border:1px solid #46566d;border-top:3px solid #f5b942;border-radius:12px;background:linear-gradient(160deg,#182334,#0c1320);color:#edf3fb;box-shadow:0 16px 38px #000b;font:13px/1.45 system-ui,"Segoe UI",sans-serif}.head{display:flex;align-items:center;justify-content:space-between;gap:10px}.title{font-size:15px;font-weight:800;letter-spacing:.01em}.collapse,.mini{border:1px solid #52617a;border-radius:7px;background:#26344a;color:#f5f8ff;font:600 12px system-ui;cursor:pointer}.collapse{padding:5px 9px}.mini{padding:9px 13px;box-shadow:0 8px 24px #000a}.collapse:hover,.mini:hover,button:hover{background:#344561}.subtitle{margin:8px 0;color:#b5c2d3;font-size:12px}.recommend{margin:11px 0;padding:11px;border:1px solid #86672d;border-radius:8px;background:#332917}.pick{color:#ffe2a1;font-size:16px;font-weight:800}.reason{margin:5px 0 0;color:#f2e6cc;font-size:12px}.list-title{margin:12px 0 6px;color:#d7e1ef;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.06em}.row{padding:7px 9px;margin-top:5px;border:1px solid #2d3a4d;border-radius:7px;background:#162131;font-variant-numeric:tabular-nums}.row-main{display:flex;justify-content:space-between;gap:9px;font-weight:700}.row-meta{display:block;margin-top:2px;color:#b5c2d3;font-size:11px}.negative{color:#ffab8a}.positive{color:#8ee0b6}.hint{margin:10px 0 0;color:#aab8c9;font-size:11px}.sides{display:flex;gap:7px;margin-top:11px}.sides button{flex:1;padding:8px 5px;border:1px solid #52617a;border-radius:7px;background:#26344a;color:#e8edf5;font:600 11px system-ui;cursor:pointer}.sides button[aria-pressed=true]{border-color:#f5b942;background:#4a3820;color:#ffe2a1}`;
  const LAYOUT_STYLE = `.box{width:min(480px,calc(100vw - 24px));max-height:min(68vh,690px);padding:16px 17px}.head{padding-bottom:10px;border-bottom:1px solid #344155}.title{font-size:17px}.subtitle{margin:10px 0 6px;line-height:1.35}.recommend{margin:12px 0 14px;padding:13px 14px;border-left:4px solid #f5b942;background:linear-gradient(110deg,#43331c,#282519)}.pick{font-size:18px}.reason{line-height:1.4}.list-title{margin:14px 0 7px}.map-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.row{margin:0;padding:9px 10px}.row-main{font-size:12px}.row-meta{font-size:10px}.rate-track{display:grid;grid-template-columns:1fr 1fr;height:5px;margin-top:8px;gap:3px}.rate-track span{display:block;height:100%;border-radius:4px;background:#0c1420;overflow:hidden}.rate-track i{display:block;height:100%}.rate-track .ours{background:#a386ee}.rate-track .theirs{background:#ff9b5a}.sides{margin:11px 0 0}.sides button{padding:8px}.hint{line-height:1.4}@media(max-width:460px){.map-list{grid-template-columns:1fr}.box{max-height:60vh}.row{padding:7px 9px}}`;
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
  function mapCards() {
    const cards = new Map();
    for (const name of document.querySelectorAll("body *")) {
      if (name.children.length || !MAP.test(name.textContent?.trim() || "") || name.closest?.(`#${HOST_ID}, #gc-analyzer-match-player-overlay`)) continue;
      let card = name.parentElement;
      let found = null;
      for (let depth = 0; card && depth < 8; depth++, card = card.parentElement) {
        const text = card.textContent || "";
        const rates = [...text.matchAll(/(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g)].map(match => Number(match[1].replace(",", ".")));
        const map = name.textContent.trim().toLowerCase();
        const namedMaps = [...text.matchAll(/\bde_(?:dust2|nuke|mirage|inferno|vertigo|ancient|anubis|cache|overpass|train)\b/gi)]
          .map(match => match[0].toLowerCase());
        const taken = /(?:^|[^\p{L}])(?:pr[eé][\s-]*)?(?:vetad[oa]|banid[oa]|pick(?:ed)?|escolhid[oa])\b/iu.test(text);
        // The rate labels can sit inside the tile while PRE-VETADO/PICK is on its outer frame.
        // Keep climbing until another map or its rates enter the wrapper.
        if (namedMaps.some(namedMap => namedMap !== map)) break;
        if (found && taken) found.taken = true;
        if (rates.length > 2) break;
        if (rates.length !== 2 || rates.some(rate => rate > 100)) continue;
        found = { map, left: rates[0], right: rates[1], taken: taken || Boolean(found?.taken) };
      }
      if (found && !cards.has(found.map)) cards.set(found.map, found);
    }
    return [...cards.values()];
  }
  function ensureHost() {
    if (host?.isConnected) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "position:fixed;left:clamp(12px,12vw,230px);bottom:18px;z-index:2147483646;pointer-events:auto";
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
      return;
    }
    const box = item("section", "box");
    box.setAttribute("aria-label", "Sugestão de veto GC Analisador");
    const head = item("div", "head");
    head.append(item("div", "title", "Análise do veto"), toggle);
    box.append(head);
    if (side && available.length) {
      available.sort((a, b) => (a.ours - a.theirs) - (b.ours - b.theirs));
      const worst = available[0];
      const disadvantage = worst.theirs - worst.ours;
      box.append(item("p", "subtitle", `Você está no time ${side === "left" ? "roxo" : "laranja"}. Mapas já escolhidos ou vetados saem da lista.`));
      const recommendation = item("div", "recommend");
      recommendation.append(item("div", "pick", `Prioridade de veto: ${worst.map}`));
      recommendation.append(item("p", "reason", disadvantage > 0
        ? `Seu time: ${worst.ours}% · adversário: ${worst.theirs}%. Desvantagem de ${disadvantage.toFixed(2)} pontos percentuais.`
        : `Seu time: ${worst.ours}% · adversário: ${worst.theirs}%. É a menor vantagem entre os mapas disponíveis.`));
      box.append(recommendation, item("div", "list-title", "Mapas disponíveis · pior para melhor"));
      const list = item("div", "map-list");
      for (const card of available) {
        const row = item("div", "row");
        const gap = card.ours - card.theirs;
        const main = item("div", "row-main");
        main.append(item("span", "", card.map), item("span", gap < 0 ? "negative" : "positive", `${gap >= 0 ? "+" : ""}${gap.toFixed(2)} p.p.`));
        row.append(main, item("span", "row-meta", `Nós ${card.ours}% · adversário ${card.theirs}%`));
        const track = item("div", "rate-track");
        const ours = item("i", "ours");
        const theirs = item("i", "theirs");
        ours.style.width = `${card.ours}%`;
        theirs.style.width = `${card.theirs}%`;
        const oursHalf = item("span");
        const theirsHalf = item("span");
        oursHalf.append(ours);
        theirsHalf.append(theirs);
        track.append(oursHalf, theirsHalf);
        row.append(track);
        list.append(row);
      }
      box.append(list);
      box.append(item("p", "hint", `Diferença = taxa do seu time menos a do adversário. Mais negativo = maior prioridade de veto. São taxas exibidas pela GC; a tela não informa quantas partidas compõem cada taxa.`));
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
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(render, 200); }
  new MutationObserver(records => {
    if (records.every(record => record.target === host || host?.contains(record.target))) return;
    schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  render();
})();
