(() => {
  "use strict";
  if (!/^\/match(?:\/|$)/i.test(location.pathname)) return;

  // The current match's line-ups and each player's map history, shared by match-veto.js and match-players.js.
  // The GC's own match API names all ten players; the page alone doesn't (an animated avatar has no player id).
  const GC = globalThis.GCAnalyzer;
  const RETRY = 4000;
  const MAX_TRIES = 75;
  const listeners = new Set();
  const maps = new Map();
  const failed = new Set();
  let teams = null;
  let ownId = null;
  let error = null;
  let tries = 0;
  let loading = false;

  const changed = () => { for (const listener of listeners) listener(); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function request(type, payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...payload }, response => {
        if (chrome.runtime.lastError || !response || response.error) {
          reject(Object.assign(new Error(response?.error || "Consulta indisponível"), { retryIn: response?.retryIn }));
        } else resolve(response);
      });
    });
  }
  const nicksOn = side => [...document.querySelectorAll(`.PlayerListCard--${side} .PlayerIdentityNickname__nicknameText`)]
    .map(node => node.textContent?.trim()).filter(Boolean);

  // Saved history shows at once; the GC's answer (up to the last 100 matches) replaces it.
  async function loadMaps(id) {
    try {
      const saved = (await request("HISTORY_GET", { playerId: id })).player?.maps;
      if (Array.isArray(saved?.all) && !maps.has(id)) { maps.set(id, saved); changed(); }
    } catch { /* no saved history */ }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { body } = await request("GC_FETCH", { path: `/api/box/history/${id}/maps`, format: "json" });
        if (!Array.isArray(body)) throw new Error("Resposta inesperada da GC");
        maps.set(id, GC.mapStats(body) || { all: [] });
        failed.delete(id);
        changed();
        return;
      } catch (reason) { if (attempt < 2) await wait(reason.retryIn || 1500); }
    }
    if (!maps.has(id)) failed.add(id);
    changed();
  }
  async function load() {
    if (loading || teams || tries >= MAX_TRIES) return;
    loading = true;
    tries++;
    try {
      const match = await request("GC_MATCH", {});
      if (match.teams?.every(team => team.length)) {
        teams = match.teams;
        ownId = match.playerId;
        error = null;
        for (const player of teams.flat()) if (!maps.has(player.id)) void loadMaps(player.id);
      } else error = "Times ainda não informados pela GC";
    } catch (reason) { error = reason.message; }
    loading = false;
    changed();
    if (!teams) setTimeout(load, RETRY);
  }
  // left / right as on the page. The API lists teams A and B; the nicknames in the left column tell which is there.
  function view() {
    if (!teams) return { left: [], right: [], ownSide: null, loaded: 0, total: 0, error };
    const onLeft = nicksOn("left");
    const shown = team => team.filter(player => onLeft.includes(player.name)).length;
    const [a, b] = teams.map(shown);
    // A full column with nobody from this match: the page moved on to another match.
    if (onLeft.length >= 3 && !a && !b) {
      teams = null;
      tries = 0;
      setTimeout(load, 0);
      return { left: [], right: [], ownSide: null, loaded: 0, total: 0, error: null };
    }
    const [left, right] = (b > a ? [teams[1], teams[0]] : teams)
      .map(team => team.map(player => ({ ...player, maps: maps.get(player.id) || null, failed: failed.has(player.id) })));
    const has = team => team.some(player => player.id === ownId);
    const all = [...left, ...right];
    return { left, right, ownSide: has(left) ? "left" : has(right) ? "right" : null,
      loaded: all.filter(player => player.maps).length, total: all.length, error: null };
  }
  globalThis.GCMatch = { view, onChange: listener => { listeners.add(listener); } };
  void load();
})();
