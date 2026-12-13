const https = require('https');

const liveAgent = new https.Agent({ rejectUnauthorized: false });

function fetchLiveGameData() {
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: 2999,
        path: '/liveclientdata/allgamedata',
        method: 'GET',
        agent: liveAgent,
        timeout: 2000
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}

function normalizeName(name) {
  return String(name || '').trim().toLowerCase();
}

function parseLiveSnapshot(allGameData, ddragon) {
  if (!allGameData || !allGameData.activePlayer || !Array.isArray(allGameData.allPlayers)) {
    return null;
  }

  const active = allGameData.activePlayer;
  const activeRiotId = active.riotId || active.summonerName || '';
  const activeGameName = active.riotIdGameName || activeRiotId.split('#')[0] || activeRiotId;

  const me = allGameData.allPlayers.find((p) => {
    const pRiot = p.riotId || p.summonerName || '';
    const pName = p.riotIdGameName || pRiot.split('#')[0] || pRiot;
    return (
      normalizeName(pRiot) === normalizeName(activeRiotId) ||
      normalizeName(pName) === normalizeName(activeGameName)
    );
  });

  if (!me) return null;

  const myNames = new Set(
    [active.summonerName, active.riotId, active.riotIdGameName, me.summonerName, me.riotId, me.riotIdGameName]
      .filter(Boolean)
      .map(normalizeName)
  );

  // Map every player's possible name variants to player object
  const playerByName = {};
  for (const p of allGameData.allPlayers) {
    const variants = [p.summonerName, p.riotId, p.riotIdGameName].filter(Boolean);
    for (const v of variants) {
      playerByName[normalizeName(v)] = p;
    }
  }

  const killsByVictim = {};
  const killEvents = [];
  const events = allGameData.events?.Events || [];

  for (const ev of events) {
    if (ev.EventName === 'ChampionKill') {
      const killer = normalizeName(ev.KillerName);
      if (myNames.has(killer)) {
        const victimPlayer = playerByName[normalizeName(ev.VictimName)];
        if (victimPlayer && victimPlayer.team !== me.team) {
          const vKey = victimPlayer.riotId || victimPlayer.summonerName || ev.VictimName;
          const champObj = findChampByLiveName(ddragon, victimPlayer.championName, victimPlayer.rawChampionName);
          if (!killsByVictim[vKey]) {
            killsByVictim[vKey] = {
              playerName: victimPlayer.riotId || victimPlayer.summonerName || ev.VictimName,
              championName: victimPlayer.championName,
              championId: champObj?.id || null,
              championKey: champObj?.key || null,
              kills: 0
            };
          }
          killsByVictim[vKey].kills += 1;
          killEvents.push({
            eventId: ev.EventID,
            eventTime: ev.EventTime,
            playerName: victimPlayer.riotId || victimPlayer.summonerName || ev.VictimName,
            championName: victimPlayer.championName,
            championId: champObj?.id || null,
            championKey: champObj?.key || null
          });
        }
      }
    }
  }

  const myChamp = findChampByLiveName(ddragon, me.championName, me.rawChampionName);
  const enemyTeam = allGameData.allPlayers
    .filter((p) => p.team !== me.team)
    .map((p) => {
      const champObj = findChampByLiveName(ddragon, p.championName, p.rawChampionName);
      return {
        playerName: p.riotId || p.summonerName || 'Adversaire',
        championName: champObj?.name || p.championName,
        championId: champObj?.id || null,
        championKey: champObj?.key || null
      };
    });

  const fingerprint = [
    allGameData.gameData?.gameMode || '',
    ...allGameData.allPlayers.map((p) => `${p.team}:${p.rawChampionName || p.championName}:${p.riotId || p.summonerName}`).sort()
  ].join('|');

  return {
    active: true,
    fingerprint,
    gameTime: Math.floor(allGameData.gameData?.gameTime || 0),
    gameMode: allGameData.gameData?.gameMode || '',
    myPlayerName: me.riotId || me.summonerName || activeRiotId,
    playedChampionName: myChamp?.name || me.championName,
    playedChampionId: myChamp?.id || null,
    playedChampionKey: myChamp?.key || null,
    scores: me.scores || { kills: 0, deaths: 0, assists: 0 },
    enemyTeam,
    enemyKills: Object.values(killsByVictim),
    killEvents,
    capturedAt: Date.now()
  };
}

function findChampByLiveName(ddragon, championName, rawChampionName) {
  if (!ddragon) return null;
  // rawChampionName looks like "game_character_displayname_MissFortune"
  if (rawChampionName) {
    const parts = rawChampionName.split('_');
    const rawId = parts[parts.length - 1];
    if (ddragon.championsById[rawId]) return ddragon.championsById[rawId];
  }
  const clean = String(championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    ddragon.championsList.find(
      (c) =>
        c.id.toLowerCase() === clean ||
        c.name.toLowerCase().replace(/[^a-z0-9]/g, '') === clean
    ) || null
  );
}

module.exports = {
  fetchLiveGameData,
  parseLiveSnapshot
};
