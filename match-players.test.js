const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { GCAnalyzer } = require("./core.js");

test("match player panel separates teams and labels missing data", async () => {
  let host;
  let overlay;
  const players = [
    { id: "1417122", name: "", left: 1800, right: 1880 },
    { id: "1234567", name: "draken", left: 20, right: 100 }
  ].map(player => ({
    textContent: player.name,
    getAttribute(key) { return key === "href" ? `/jogador/${player.id}` : null; },
    getBoundingClientRect() { return { left: player.left, right: player.right, top: 300, width: 80, height: 30 }; },
    closest() { return null; }, parentElement: null
  }));
  const document = {
    scripts: [{ textContent: "'plID': '1417122', 'plNick': 'GUCCIMANE'" }],
    body: { append(node) { if (node.id === "gc-analyzer-match-player-overlay") overlay = node; else host = node; node.isConnected = true; } }, documentElement: {},
    querySelectorAll() { return players; },
    createElement(tag) { return { tag, textContent: "", style: {}, children: [], append(...nodes) { this.children.push(...nodes); },
      setAttribute() {}, addEventListener(_event, callback) { this.onClick = callback; }, remove() { this.isConnected = false; }, contains: () => false,
      attachShadow() { this.shadowRoot = { children: [], replaceChildren(...nodes) { this.children = nodes; } }; return this.shadowRoot; } }; }
  };
  const chrome = { runtime: { lastError: null, sendMessage(message, callback) {
    if (message.type === "HISTORY_GET") callback({ player: message.playerId === "1417122"
      ? { name: "1417122", level: 20, stats: { kd: 1.2, kills: 120, deaths: 100, matches: 24 }, lastMatchCheckedAt: Date.now() } : null });
    else callback({ error: "GC indisponível" });
  } } };
  vm.runInNewContext(fs.readFileSync("match-players.js", "utf8"), {
    GCAnalyzer, GCCard: { css: "", render(player) { const node = document.createElement("div"); node.textContent = `${player.name} ${player.stats?.kd ?? "carregando"}`; return node; } },
    chrome, document, location: { pathname: "/match" }, innerWidth: 1919, innerHeight: 1080,
    MutationObserver: class { observe() {} }, clearTimeout() {}, setTimeout(callback) { callback(); }
  });
  await new Promise(resolve => setImmediate(resolve));
  const collect = node => [node.textContent || "", ...(node.children || []).flatMap(collect)];
  const rendered = host.shadowRoot.children.flatMap(collect).join(" ");
  assert.match(rendered, /Time roxo/);
  assert.match(rendered, /Time laranja/);
  assert.match(rendered, /GUCCIMANE/);
  assert.match(rendered, /1\.20/);
  assert.match(rendered, /K\/D agregado 1\.20/);
  assert.match(rendered, /draken/);
  host.shadowRoot.children[1].children[2].children[3].children[0].onClick();
  assert.match(overlay.shadowRoot.children.flatMap(collect).join(" "), /draken/);
  overlay.shadowRoot.children[1].onClick();
  assert.equal(overlay.isConnected, false);
  assert.match(rendered, /—/);
  host.shadowRoot.children[1].children[0].children[1].onClick();
  assert.equal(host.shadowRoot.children[1].textContent, "Mostrar jogadores");
  host.shadowRoot.children[1].onClick();
  assert.match(host.shadowRoot.children.flatMap(collect).join(" "), /Time roxo/);
});

test("match player panel combines two GC months for a new player", async () => {
  let host;
  const player = { textContent: "draken", getAttribute(key) { return key === "href" ? "/jogador/1234567" : null; },
    getBoundingClientRect() { return { left: 20, right: 100, top: 300, width: 80, height: 30 }; },
    closest() { return null; }, parentElement: null };
  const document = { body: { append(node) { host = node; node.isConnected = true; } }, documentElement: {},
    querySelectorAll() { return [player]; }, createElement(tag) {
      return { tag, textContent: "", style: {}, children: [], append(...nodes) { this.children.push(...nodes); },
        setAttribute() {}, addEventListener(_event, callback) { this.onClick = callback; }, remove() { this.isConnected = false; }, contains: () => false,
        attachShadow() { this.shadowRoot = { children: [], replaceChildren(...nodes) { this.children = nodes; } }; return this.shadowRoot; } };
    } };
  const chrome = { runtime: { lastError: null, sendMessage(message, callback) {
    if (message.type === "HISTORY_GET") return callback({ player: null });
    if (message.path?.includes("historyFilterDate")) return callback({ body: {
      matches: { wins: 5, loss: 5 }, stat: [{ stat: "Matou", value: 60 }, { stat: "Morreu", value: 50 }]
    } });
    if (message.path?.includes("player-card")) return callback({ body: { level: 18 } });
    callback({ error: "Consulta inesperada" });
  } } };
  vm.runInNewContext(fs.readFileSync("match-players.js", "utf8"), {
    GCAnalyzer, chrome, document, location: { pathname: "/match" }, innerWidth: 1919, innerHeight: 1080,
    MutationObserver: class { observe() {} }, clearTimeout() {}, setTimeout(callback) { callback(); }
  });
  await new Promise(resolve => setImmediate(resolve));
  const collect = node => [node.textContent || "", ...(node.children || []).flatMap(collect)];
  const rendered = host.shadowRoot.children.flatMap(collect).join(" ");
  assert.match(rendered, /draken/);
  assert.match(rendered, /K\/D agregado 1\.20/);
  assert.match(rendered, /18 1\.20/);
});
