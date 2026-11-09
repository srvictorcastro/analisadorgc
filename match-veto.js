(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  const MAP = /^de_(?:dust2|nuke|mirage|inferno|vertigo|ancient|anubis|cache|overpass|train)$/i;
  const HOST_ID = "gc-analyzer-veto";
  const STYLE = `:host{all:initial} .box{box-sizing:border-box;width:300px;padding:12px 14px;border:1px solid #394456;border-left:4px solid #f5b942;border-radius:8px;background:#101722;color:#e8edf5;box-shadow:0 12px 28px #0009;font:12px/1.4 system-ui,"Segoe UI",sans-serif} b{color:#fff} .title{font-size:13px;font-weight:800} .pick{margin:8px 0 4px;color:#f5d48a;font-size:15px;font-weight:800} .row{display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-top:1px solid #293342} .row span:last-child{white-space:nowrap;font-variant-numeric:tabular-nums} .hint{margin:7px 0 0;color:#aab4c3;font-size:10px} .sides{display:flex;gap:5px;margin-top:8px} button{flex:1;padding:5px;border:1px solid #47556b;border-radius:4px;background:#192232;color:#e8edf5;font:inherit;cursor:pointer} button[aria-pressed=true]{border-color:#f5b942;color:#f5d48a}`;
  let host;
  let selectedSide = null;
  let timer;
  let lastView = "";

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
      node.id !== HOST_ID && !node.closest?.(`#${HOST_ID}`) && node.children.length === 0 && node.textContent?.trim() === nick);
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
      if (name.children.length || !MAP.test(name.textContent?.trim() || "") || name.closest?.(`#${HOST_ID}`)) continue;
      let card = name.parentElement;
      for (let depth = 0; card && depth < 5; depth++, card = card.parentElement) {
        const text = card.textContent || "";
        const rates = [...text.matchAll(/(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g)].map(match => Number(match[1].replace(",", ".")));
        if (rates.length !== 2 || rates.some(rate => rate > 100)) continue;
        const map = name.textContent.trim().toLowerCase();
        const taken = /\b(?:vetad[oa]|banid[oa]|pick(?:ed)?|escolhid[oa])\b/i.test(text);
        // Prefer the smallest node containing this map and its two team rates.
        if (!cards.has(map)) cards.set(map, { map, left: rates[0], right: rates[1], taken });
        break;
      }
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
    const view = JSON.stringify([side, cards]);
    if (view === lastView && host?.isConnected) return;
    lastView = view;
    ensureHost();
    const box = item("section", "box");
    box.setAttribute("aria-label", "Sugestão de veto GC Analisador");
    box.append(item("div", "title", "Análise do veto"));
    if (side && available.length) {
      available.sort((a, b) => (a.ours - a.theirs) - (b.ours - b.theirs));
      const worst = available[0];
      box.append(item("div", "pick", `Vetar ${worst.map}`));
      for (const card of available.slice(0, 3)) {
        const row = item("div", "row");
        row.append(item("span", "", card.map), item("span", "", `nós ${card.ours}% · eles ${card.theirs}%`));
        box.append(row);
      }
      box.append(item("p", "hint", "Sugestão pela diferença das taxas exibidas pela GC. A tela não informa o tamanho da amostra."));
    } else {
      box.append(item("p", "hint", side ? "Aguardando mapas disponíveis." : "Selecione a cor do seu time para comparar os mapas."));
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
    host.shadowRoot.replaceChildren(item("style", "", STYLE), box);
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(render, 200); }
  new MutationObserver(records => {
    if (records.every(record => record.target === host || host?.contains(record.target))) return;
    schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  render();
})();
