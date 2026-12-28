const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { GCAnalyzer } = require("./core.js");

// The card texts and class names are the ones the GC page had in a live veto (2026-12-27): label and map name run
// together, and "PICK: nick" sits on the frame around the card.
const LABELS = { bannable: "Vetar", banned: "Vetado", pre_vetoed: "Pré-vetado", picked: "Escolhido" };
function setup({ states, picks = {}, ownSide = "left", data } ) {
  let host;
  const cards = Object.fromEntries(Object.entries(states).map(([map, state]) => {
    const frame = {};
    const card = { parentElement: frame, set(next) {
      this.className = `WasdMapCard WasdMapCard--${next} MapCard-ssi08s-6`;
      this.textContent = `${LABELS[next]}${map}`;
      frame.textContent = `${picks[map] ? `PICK: ${picks[map]}` : ""}${this.textContent}31.13%42.67%`;
    } };
    card.set(state);
    return [map, card];
  }));
  const titles = Object.entries(cards).map(([map, card]) => ({ textContent: map, closest: () => card }));
  let turn = null;
  const document = {
    body: { append(node) { host = node; node.isConnected = true; } }, documentElement: {},
    querySelectorAll: selector => selector === ".WasdMapCard__mapTitle" ? titles
      : turn === null ? [] : [{ textContent: "Vetando 00:25", getBoundingClientRect: () => ({ left: turn, width: 100 }) }],
    createElement(tag) { return { tag, style: {}, children: [], textContent: "", append(...nodes) { this.children.push(...nodes); },
      setAttribute() {}, addEventListener(_event, callback) { this.onClick = callback; }, remove() { this.isConnected = false; }, contains: () => false,
      attachShadow() { this.shadowRoot = { children: [], replaceChildren(...nodes) { this.children = nodes; } }; return this.shadowRoot; } }; }
  };
  let changed;
  const saved = new Map();
  const player = (name, maps) => ({ id: name, name, maps: maps && { all: maps.map(([map, wins, matches]) => ({ map, wins, matches })) }, failed: false });
  const view = data || { left: [player("Ana", [["Dust2", 12, 37], ["Inferno", 77, 134], ["Cache", 16, 23], ["Ancient", 22, 40]]), player("Bia", [])],
    right: [player("Caio", [["Dust2", 14, 32], ["Inferno", 26, 48], ["Cache", 5, 6], ["Ancient", 10, 16]]), player("Davi", [])],
    ownSide, loaded: 4, total: 4, error: null };
  vm.runInNewContext(fs.readFileSync("match-veto.js", "utf8"), { document, location: { pathname: "/match" }, innerWidth: 1920, GCAnalyzer,
    GCMatch: { view: () => view, onChange(listener) { changed = listener; } },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    MutationObserver: class { observe() {} }, clearTimeout() {}, setTimeout(callback) { callback(); } });
  const collect = node => [node.textContent || "", ...(node.children || []).flatMap(collect)];
  return { cards, saved, view, player, get host() { return host; }, setTurn(x) { turn = x; }, update: () => changed(),
    text: () => host.shadowRoot.children.slice(1).flatMap(collect).join(" ") };
}
const states = { de_dust2: "bannable", de_nuke: "pre_vetoed", de_inferno: "bannable", de_ancient: "bannable", de_cache: "bannable", de_cbble: "bannable" };

test("veto: a pick stays open until it is vetoed; vetoed and pre-vetoed maps leave the list", () => {
  const app = setup({ states, picks: { de_dust2: "Caio", de_cache: "Ana" } });
  assert.match(app.text(), /Vete este mapa\s+Dust2 /);
  assert.match(app.text(), /32% Nós · 37 partidas\s+44% Eles · 32 partidas/);
  assert.match(app.text(), /pick deles/);
  assert.match(app.text(), /pick nosso/);
  assert.match(app.text(), /Cbble/);
  assert.doesNotMatch(app.text(), /Nuke/);
  // The other team vetoes our pick.
  app.cards.de_cache.set("banned");
  app.cards.de_dust2.set("banned");
  app.update();
  assert.doesNotMatch(app.text(), /Cache|Dust2/);
  assert.match(app.text(), /Vete este mapa\s+Ancient /);
});
test("veto: says whose turn it is, and shows the chosen map at the end", () => {
  const app = setup({ states });
  app.setTurn(100);
  app.update();
  assert.match(app.text(), /Sua vez/);
  app.setTurn(1800);
  app.update();
  assert.match(app.text(), /Vez deles.*Vete na sua vez/);
  for (const [map, card] of Object.entries(app.cards)) card.set(map === "de_inferno" ? "picked" : "banned");
  app.update();
  assert.match(app.text(), /Mapa escolhido\s+Inferno/);
  assert.match(app.text(), /57% Nós · 134 partidas\s+54% Eles · 48 partidas/);
  assert.doesNotMatch(app.text(), /Vete/);
});
test("veto: the user's side flips the comparison; without it the user picks a colour", () => {
  assert.match(setup({ states, ownSide: "right" }).text(), /Vete este mapa\s+Inferno /);
  const app = setup({ states, ownSide: null });
  assert.match(app.text(), /Selecione a cor do seu time/);
  app.host.shadowRoot.children[1].children.at(-1).children[0].onClick();
  assert.match(app.text(), /Vete este mapa\s+Dust2 /);
});
test("veto: no recommendation until the histories are in; hiding is remembered", () => {
  const app = setup({ states });
  const maps = app.view.right[0].maps;
  app.view.right[0].maps = null;
  app.view.loaded = 3;
  app.update();
  assert.match(app.text(), /Lendo o histórico de mapas \(3\/4\)/);
  app.view.right[0].maps = maps;
  app.update();
  assert.match(app.text(), /Vete este mapa\s+Dust2 /);
  app.host.shadowRoot.children[1].children[0].children[1].onClick();
  assert.equal(app.host.shadowRoot.children[1].textContent, "Mostrar veto");
  assert.equal(app.saved.get("gc-analyzer-veto-hidden"), "1");
});
