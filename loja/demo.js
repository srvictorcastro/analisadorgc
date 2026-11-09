(() => {
  if (location.search.includes('popup')) document.body.classList.remove('dashboard');
  const makePlayer = (id, name, level, kd, wins = 12) => {
    const deaths = 250;
    const kills = Math.round(deaths * kd);
    return { id: String(id), gcId: String(id), name, level,
      stats: { kd: kills / deaths, kills, deaths, matches: 20, wins, losses: 20 - wins, eligible: true },
      steam: { hoursOk: true, ageOk: true, vacBanned: false, gameBans: 0, hours: 1800, ageDays: 900 },
      lastMatch: { kd, won: wins >= 10, map: 'Mirage' },
      form: Array.from({ length: 5 }, (_, i) => ({ id: id * 10 + i, won: i < Math.round(wins / 4), map: 'Mirage' })) };
  };
  const room = (roomId, title, level, kd, wins) => ({ roomId, title, key: roomId,
    players: Array.from({ length: 5 }, (_, i) => makePlayer(Number(roomId) * 10 + i + 1, `Jogador ${Number(roomId) * 10 + i + 1}`, level + (i % 3) - 1, kd + i * 0.015, wins)) });
  const rooms = [room('1', 'Sua equipe', 17, 1.14, 12), room('2', 'Sala Horizonte', 16, 0.94, 10),
    room('3', 'Sala Vértice', 18, 1.22, 14), room('4', 'Sala Aurora', 17, 1.06, 11)];
  if (location.search.includes('incomplete')) rooms[0].players = rooms[0].players.slice(0, 1);
  const comparison = GCAnalyzer.compareLobbies(rooms, '1');
  comparison.candidates.forEach(candidate => { candidate.status = GCAnalyzer.assessRelativeLobby(candidate, comparison.own); });
  const data = { own: comparison.own, ownRoomId: '1', rooms, lobbies: comparison.candidates, loading: false,
    updatedAt: Date.now(), progress: { total: 20, completed: 20 } };
  window.chrome = {
    runtime: { lastError: null, getURL: value => value, onMessage: { addListener() {} },
      async sendMessage() { return { servers: [], sources: { gc: { total: 0, open: 0 }, warmup: { total: 0, open: 0 } }, at: Date.now() }; } },
    tabs: { async query() { return [{ id: 1, url: 'https://gamersclub.com.br/lobby' }]; },
      sendMessage(_tab, message, callback) { callback(message.type === 'GET_LATEST' ? { data } : {}); },
      async create() {}, async update() {} },
    storage: { local: { async get() { return { steamApiKey: 'configured', verdictResults: [] }; }, async set() {}, async remove() {} },
      onChanged: { addListener() {} } }
  };
})();
