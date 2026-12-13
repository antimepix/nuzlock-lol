const { QUEUE_NAMES, COOP_QUEUE_IDS } = require('./lcu');

async function riotFetch(url, apiKey) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      headers: { 'X-Riot-Token': apiKey },
      signal: controller.signal
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Riot API HTTP ${res.status}: ${txt.slice(0, 140)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function getAccountByRiotId(apiKey, regionRouting, gameName, tagLine) {
  const url = `https://${regionRouting}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(
    gameName
  )}/${encodeURIComponent(tagLine)}`;
  return await riotFetch(url, apiKey);
}

async function getRecentMatchIds(apiKey, regionRouting, puuid, count = 10) {
  const url = `https://${regionRouting}.api.riotgames.com/lol/match/v5/matches/by-puuid/${encodeURIComponent(
    puuid
  )}/ids?start=0&count=${count}`;
  return await riotFetch(url, apiKey);
}

async function getMatchAndTimeline(apiKey, regionRouting, matchId) {
  const [match, timeline] = await Promise.all([
    riotFetch(`https://${regionRouting}.api.riotgames.com/lol/match/v5/matches/${encodeURIComponent(matchId)}`, apiKey),
    riotFetch(
      `https://${regionRouting}.api.riotgames.com/lol/match/v5/matches/${encodeURIComponent(matchId)}/timeline`,
      apiKey
    ).catch(() => null)
  ]);
  return { match, timeline };
}

function extractRawRunesFromPerks(perks) {
  if (!perks || !Array.isArray(perks.styles)) return null;
  const primary = perks.styles.find((s) => s.description === 'primaryStyle') || perks.styles[0];
  const sub = perks.styles.find((s) => s.description === 'subStyle') || perks.styles[1];
  const sp = perks.statPerks || {};
  return {
    primaryStyleId: Number(primary?.style || 0),
    subStyleId: Number(sub?.style || 0),
    primaryPerkIds: (primary?.selections || []).map((s) => Number(s.perk)).filter(Boolean),
    subPerkIds: (sub?.selections || []).map((s) => Number(s.perk)).filter(Boolean),
    statPerkIds: [sp.offense, sp.flex, sp.defense].map(Number).filter(Boolean)
  };
}

function normalizeRiotMatch(match, timeline, puuid) {
  const info = match?.info;
  if (!info || !Array.isArray(info.participants)) return null;

  const me = info.participants.find((p) => p.puuid === puuid);
  if (!me) return null;

  const byPid = {};
  for (const p of info.participants) {
    byPid[p.participantId] = {
      participantId: p.participantId,
      teamId: p.teamId,
      championKey: Number(p.championId),
      championId: p.championName,
      playerName: p.riotIdGameName
        ? `${p.riotIdGameName}${p.riotIdTagline ? '#' + p.riotIdTagline : ''}`
        : p.summonerName || 'Adversaire',
      rawRunes: extractRawRunesFromPerks(p.perks)
    };
  }

  const killsByVictim = {};
  let killSource = 'timeline';
  if (timeline?.info?.frames) {
    for (const frame of timeline.info.frames) {
      for (const ev of frame.events || []) {
        if (ev.type === 'CHAMPION_KILL' && Number(ev.killerId) === Number(me.participantId)) {
          const vid = Number(ev.victimId);
          if (vid && vid !== me.participantId) {
            killsByVictim[vid] = (killsByVictim[vid] || 0) + 1;
          }
        }
      }
    }
  } else {
    killSource = 'unavailable';
  }

  const enemyKills = [];
  for (const [vidStr, count] of Object.entries(killsByVictim)) {
    const victim = byPid[Number(vidStr)];
    if (!victim || victim.teamId === me.teamId) continue;
    enemyKills.push({
      championKey: victim.championKey,
      championId: victim.championId,
      kills: count,
      playerName: victim.playerName,
      rawRunes: victim.rawRunes
    });
  }

  const queueId = Number(info.queueId) || 0;
  const gameDuration = Number(info.gameDuration) || 0;
  const isRemake = Boolean(me.gameEndedInEarlySurrender) || gameDuration < 240;

  return {
    gameId: match.metadata?.matchId || String(info.gameId),
    platformId: info.platformId || '',
    gameCreation: Number(info.gameCreation) || Date.now(),
    gameDuration,
    queueId,
    queueName: QUEUE_NAMES[queueId] || info.gameMode || `Mode #${queueId}`,
    gameMode: info.gameMode || '',
    isRemake,
    isCustom: queueId === 0,
    isCoop: COOP_QUEUE_IDS.has(queueId),
    win: Boolean(me.win),
    playedChampionKey: Number(me.championId),
    playedChampionId: me.championName,
    kda: {
      kills: Number(me.kills || 0),
      deaths: Number(me.deaths || 0),
      assists: Number(me.assists || 0)
    },
    killSource,
    enemyKills,
    enemies: Object.values(byPid)
      .filter((p) => p.teamId !== me.teamId)
      .map((p) => ({
        championKey: p.championKey,
        championId: p.championId,
        playerName: p.playerName,
        rawRunes: p.rawRunes
      }))
  };
}

module.exports = {
  getAccountByRiotId,
  getRecentMatchIds,
  getMatchAndTimeline,
  normalizeRiotMatch
};
