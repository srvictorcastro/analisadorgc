const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { GCAnalyzer } = require("./core.js");

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
function setup({ left, answers = {}, saved = {} }) {
  const columns = { left };
  const team = (...ids) => ids.map(id => ({ id, name: `p${id}`, level: 15 }));
  const match = { playerId: "4", teams: [team("1", "2", "3"), team("4", "5", "6")] };
  const context = { GCAnalyzer, location: { pathname: "/match" }, setTimeout: callback => { setImmediate(callback); },
    document: { querySelectorAll: selector => (columns[/--left/.test(selector) ? "left" : "right"] || []).map(textContent => ({ textContent })) },
    chrome: { runtime: { lastError: null, sendMessage(message, callback) {
      if (message.type === "GC_MATCH") return callback(JSON.parse(JSON.stringify(match)));
      if (message.type === "HISTORY_GET") return callback({ player: saved[message.playerId] || null });
      const id = message.path.match(/history\/(\d+)\/maps/)[1];
      callback(answers[id] ? { body: answers[id] } : { error: "HTTP 500" });
    } } } };
  vm.runInNewContext(fs.readFileSync("match-data.js", "utf8"), context);
  return { api: context.GCMatch, columns, match };
}
test("match data puts the teams on the side the page shows and finds the user's team", async () => {
  const played = [{ map: "de_dust2", win: true }, { map: "de_dust2", win: false }];
  const app = setup({ left: ["p4", "p5", "p6"], answers: { 1: played, 4: played }, saved: { 2: { maps: { all: [{ map: "Nuke", wins: 1, matches: 2 }] } } } });
  await settle();
  const view = app.api.view();
  assert.deepEqual([...view.left].map(player => player.id), ["4", "5", "6"]);
  assert.equal(view.ownSide, "left");
  assert.equal(view.left[0].maps.all[0].matches, 2);
  // Saved history stands in for a failed request; a player with neither is marked failed.
  assert.equal(view.right[1].maps.all[0].map, "Nuke");
  assert.equal(view.right[2].failed, true);
  assert.equal(view.loaded, 3);
});
test("match data reloads when the page shows another match", async () => {
  const app = setup({ left: ["p1", "p2", "p3"] });
  await settle();
  assert.equal(app.api.view().ownSide, "right");
  app.columns.left = ["x7", "x8", "x9"];
  app.match.teams[0] = ["7", "8", "9"].map(id => ({ id, name: `x${id}`, level: 10 }));
  assert.equal(app.api.view().total, 0);
  await settle();
  assert.deepEqual([...app.api.view().left].map(player => player.id), ["7", "8", "9"]);
});
