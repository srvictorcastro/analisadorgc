const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("veto suggestion follows the user's side and excludes picks and bans", () => {
  let host;
  const cards = [
    ["de_dust2", "54.72% 18.59% PICK: doCtor"],
    ["de_inferno", "54.06% 73.48% VETADO"],
    ["de_ancient", "62.25% 38.89%"],
    ["de_cache", "49.28% 26%"],
    ["de_nuke", "22.97% 10%"]
  ].map(([map, rates]) => {
    const parent = { textContent: `${rates} ${map}`, parentElement: null };
    return { children: [], textContent: map, parentElement: parent, closest: () => null };
  });
  const nick = { children: [], textContent: "GUCCIMANE", closest: () => null,
    getBoundingClientRect: () => ({ left: 1800, right: 1880, width: 80, height: 20 }) };
  const body = { append(node) { host = node; node.isConnected = true; } };
  const document = {
    body, documentElement: {}, scripts: [{ textContent: "'plNick': 'GUCCIMANE'" }],
    querySelectorAll: () => [nick, ...cards],
    createElement(tag) { return { tag, style: {}, children: [], textContent: "", append(...nodes) { this.children.push(...nodes); },
      setAttribute() {}, addEventListener() {}, remove() { this.isConnected = false; }, contains: () => false,
      attachShadow() { this.shadowRoot = { children: [], replaceChildren(...nodes) { this.children = nodes; } }; return this.shadowRoot; } }; }
  };
  let mutated;
  const context = { document, location: { pathname: "/match" }, innerWidth: 1919,
    MutationObserver: class { constructor(callback) { mutated = callback; } observe() {} },
    clearTimeout() {}, setTimeout(callback) { callback(); } };
  vm.runInNewContext(fs.readFileSync("match-veto.js", "utf8"), context);
  const text = () => {
    const collect = node => [node.textContent || "", ...(node.children || []).flatMap(collect)];
    return host.shadowRoot.children.flatMap(collect).join(" ");
  };
  assert.match(text(), /Vetar de_ancient/);
  assert.doesNotMatch(text(), /Vetar de_dust2/);
  cards[2].parentElement.textContent = "VETADO de_ancient 62.25% 38.89%";
  mutated([{ target: document.body }]);
  assert.match(text(), /Vetar de_cache/);
});
