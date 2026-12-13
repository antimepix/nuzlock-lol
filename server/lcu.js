const fs = require('fs');
const https = require('https');
const { execFile } = require('child_process');

const DEFAULT_LOCKFILE_PATHS = [
  'C:\\Riot Games\\League of Legends\\lockfile',
  'D:\\Riot Games\\League of Legends\\lockfile',
  'E:\\Riot Games\\League of Legends\\lockfile',
  'C:\\Program Files\\Riot Games\\League of Legends\\lockfile'
];

const QUEUE_NAMES = {
  400: 'Normale Draft',
  420: 'Ranked Solo/Duo',
  430: 'Normale Blind',
  440: 'Ranked Flex',
  450: 'ARAM',
  480: 'Swiftplay',
  490: 'Quickplay',
  700: 'Clash',
  830: 'Co-op vs IA (Intro)',
  840: 'Co-op vs IA (Débutant)',
  850: 'Co-op vs IA (Intermédiaire)',
  870: 'Co-op vs IA (Intro)',
  880: 'Co-op vs IA (Débutant)',
  890: 'Co-op vs IA (Intermédiaire)',
  900: 'ARURF',
  1020: 'Un pour Tous',
  1300: 'Blitz du Nexus',
  1400: 'Grimoire Ultime',
  1700: 'Arena',
  1710: 'Arena',
  1900: 'URF'
};

const COOP_QUEUE_IDS = new Set([830, 840, 850, 870, 880, 890]);

const lcuAgent = new https.Agent({ rejectUnauthorized: false });

function parseLockfileContent(content) {
  const parts = content.trim().split(':');
  if (parts.length < 5) return null;
  return {
    processName: parts[0],
    pid: Number(parts[1]),
    port: Number(parts[2]),
    password: parts[3],
    protocol: parts[4] || 'https'
  };
}

function readCredentialsFromLockfiles(customPath) {
  const candidates = [];
  if (customPath) {
    if (customPath.toLowerCase().endsWith('lockfile')) {
      candidates.push(customPath);
    } else {
      candidates.push(`${customPath.replace(/[\\/]+$/, '')}\\lockfile`);
    }
  }
  for (const p of DEFAULT_LOCKFILE_PATHS) {
    if (!candidates.includes(p)) candidates.push(p);
  }

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        const creds = parseLockfileContent(content);
        if (creds && creds.port && creds.password) {
          return { ...creds, source: filePath };
        }
      }
    } catch {
      // Ignore locked or unreadable files
    }
  }
  return null;
}

function readCredentialsFromProcess() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(null);
      return;
    }
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "(Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\").CommandLine"
      ],
      { timeout: 4000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const portMatch = stdout.match(/--app-port=(\d+)/);
        const tokenMatch = stdout.match(/--remoting-auth-token=([\w-]+)/);
        if (portMatch && tokenMatch) {
          resolve({
            processName: 'LeagueClientUx',
            port: Number(portMatch[1]),
            password: tokenMatch[1],
            protocol: 'https',
            source: 'process'
          });
        } else {
          resolve(null);
        }
      }
    );
  });
}

async function detectCredentials(customPath) {
  const fromFile = readCredentialsFromLockfiles(customPath);
  if (fromFile) return fromFile;
  return await readCredentialsFromProcess();
}

function lcuRequest(creds, method, endpoint, body = null) {
  return new Promise((resolve, reject) => {
    if (!creds || !creds.port || !creds.password) {
      return reject(new Error('LCU non connecté'));
    }

    const auth = Buffer.from(`riot:${creds.password}`).toString('base64');
    const payload = body !== null ? JSON.stringify(body) : null;

    const options = {
      hostname: '127.0.0.1',
      port: creds.port,
      path: endpoint,
      method,
      agent: lcuAgent,
      timeout: 8000,
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json'
      }
    };

    if (payload !== null) {
      options.headers['Content-Type'] = 'application/json';
      options.headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (!data) return resolve(null);
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve(data);
          }
        } else {
          const err = new Error(`LCU HTTP ${res.statusCode} on ${endpoint}`);
          err.statusCode = res.statusCode;
          err.body = data;
          reject(err);
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`LCU timeout on ${endpoint}`));
    });
    req.on('error', (err) => reject(err));

    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });
}

async function getCurrentSummoner(creds) {
  const data = await lcuRequest(creds, 'GET', '/lol-summoner/v1/current-summoner');
  if (!data) return null;
  const riotId = data.gameName
    ? `${data.gameName}${data.tagLine ? '#' + data.tagLine : ''}`
    : data.displayName || 'Invocateur';
  return {
    puuid: data.puuid,
    summonerId: data.summonerId,
    accountId: data.accountId,
    gameName: data.gameName || data.displayName || '',
    tagLine: data.tagLine || '',
    riotId,
    summonerLevel: data.summonerLevel,
    profileIconId: data.profileIconId
  };
}

async function getGameflowPhase(creds) {
  try {
    return await lcuRequest(creds, 'GET', '/lol-gameflow/v1/gameflow-phase');
  } catch {
    return 'None';
  }
}

async function getRecentMatchSummaries(creds, puuid, count = 20) {
  const endpoints = [
    `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=${count}`,
    puuid ? `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=0&endIndex=${count}` : null
  ].filter(Boolean);

  for (const ep of endpoints) {
    try {
      const res = await lcuRequest(creds, 'GET', ep);
      const games = res?.games?.games || res?.games || [];
      if (Array.isArray(games)) {
        return games;
      }
    } catch {
      // Try next endpoint
    }
  }
  return [];
}

async function getGameDetails(creds, gameId) {
  return await lcuRequest(creds, 'GET', `/lol-match-history/v1/games/${gameId}`);
}

async function getGameTimeline(creds, gameId) {
  try {
    return await lcuRequest(creds, 'GET', `/lol-match-history/v1/game-timelines/${gameId}`);
  } catch {
    return null;
  }
}

function extractRawRunesFromStats(stats) {
  if (!stats) return null;
  const primaryStyleId = Number(stats.perkPrimaryStyle) || 0;
  const subStyleId = Number(stats.perkSubStyle) || 0;
  const primaryPerkIds = [stats.perk0, stats.perk1, stats.perk2, stats.perk3].map(Number).filter(Boolean);
  const subPerkIds = [stats.perk4, stats.perk5].map(Number).filter(Boolean);
  const statPerkIds = [stats.statPerk0, stats.statPerk1, stats.statPerk2].map(Number).filter(Boolean);
  if (!primaryStyleId && primaryPerkIds.length === 0) return null;
  return { primaryStyleId, subStyleId, primaryPerkIds, subPerkIds, statPerkIds };
}

function findMyParticipant(game, summoner) {
  const identities = game.participantIdentities || [];
  let myParticipantId = null;

  for (const ident of identities) {
    const p = ident.player || {};
    if (
      (summoner.puuid && p.puuid && p.puuid === summoner.puuid) ||
      (summoner.summonerId && p.summonerId && Number(p.summonerId) === Number(summoner.summonerId)) ||
      (summoner.accountId && p.accountId && Number(p.accountId) === Number(summoner.accountId)) ||
      (summoner.gameName &&
        p.gameName &&
        p.gameName.toLowerCase() === summoner.gameName.toLowerCase() &&
        (!summoner.tagLine || !p.tagLine || p.tagLine.toLowerCase() === summoner.tagLine.toLowerCase()))
    ) {
      myParticipantId = ident.participantId;
      break;
    }
  }

  const participants = game.participants || [];
  if (myParticipantId !== null) {
    const found = participants.find((pt) => pt.participantId === myParticipantId);
    if (found) return found;
  }

  // Fallback: match directly on participant if puuid is present there
  if (summoner.puuid) {
    const found = participants.find((pt) => pt.puuid === summoner.puuid);
    if (found) return found;
  }

  // Fallback for summary objects containing only 1 participant
  if (participants.length === 1) {
    return participants[0];
  }

  return null;
}

function getParticipantDisplayName(game, participantId) {
  const ident = (game.participantIdentities || []).find((i) => i.participantId === participantId);
  const p = ident?.player;
  if (!p) return 'Adversaire';
  if (p.gameName) {
    return p.tagLine ? `${p.gameName}#${p.tagLine}` : p.gameName;
  }
  return p.summonerName || 'Adversaire';
}

function normalizeLcuGame(gameDetails, timeline, summoner, liveBackup = null) {
  const me = findMyParticipant(gameDetails, summoner);
  if (!me) return null;

  const myParticipantId = me.participantId;
  const myTeamId = me.teamId;
  const myStats = me.stats || {};
  const gameDuration = Number(gameDetails.gameDuration) || 0;
  const queueId = Number(gameDetails.queueId) || 0;
  const gameType = gameDetails.gameType || '';
  const isRemake =
    Boolean(myStats.gameEndedInEarlySurrender) ||
    gameDuration < 240 ||
    gameDetails.endOfGameResult === 'Abort_TooFewPlayers' ||
    gameDetails.endOfGameResult === 'Abort_Unexpected';

  const isCustom = gameType === 'CUSTOM_GAME' || queueId === 0;
  const isCoop = COOP_QUEUE_IDS.has(queueId);

  const participantsById = {};
  for (const pt of gameDetails.participants || []) {
    participantsById[pt.participantId] = {
      participantId: pt.participantId,
      teamId: pt.teamId,
      championKey: Number(pt.championId),
      playerName: getParticipantDisplayName(gameDetails, pt.participantId),
      kills: Number(pt.stats?.kills || 0),
      deaths: Number(pt.stats?.deaths || 0),
      assists: Number(pt.stats?.assists || 0),
      rawRunes: extractRawRunesFromStats(pt.stats)
    };
  }

  // Count exact kills by ME on each enemy participant using timeline CHAMPION_KILL events
  const killsByVictimPid = {};
  let killSource = 'timeline';
  let totalTimelineKills = 0;

  if (timeline && Array.isArray(timeline.frames) && timeline.frames.length > 0) {
    for (const frame of timeline.frames) {
      for (const ev of frame.events || []) {
        if (ev.type === 'CHAMPION_KILL' && Number(ev.killerId) === Number(myParticipantId)) {
          const victimPid = Number(ev.victimId);
          if (victimPid && victimPid !== myParticipantId) {
            killsByVictimPid[victimPid] = (killsByVictimPid[victimPid] || 0) + 1;
            totalTimelineKills += 1;
          }
        }
      }
    }
  } else {
    killSource = 'none';
  }

  const enemyKills = [];

  if (killSource === 'timeline' && (totalTimelineKills > 0 || Number(myStats.kills || 0) === 0)) {
    for (const [victimPidStr, count] of Object.entries(killsByVictimPid)) {
      const victim = participantsById[Number(victimPidStr)];
      if (!victim) continue;
      if (victim.teamId === myTeamId && myTeamId !== 0) continue; // Ignore teammates if ever
      enemyKills.push({
        championKey: victim.championKey,
        championId: null,
        kills: count,
        playerName: victim.playerName,
        rawRunes: victim.rawRunes
      });
    }
  } else if (liveBackup && Array.isArray(liveBackup.enemyKills) && liveBackup.enemyKills.length > 0) {
    // Fallback to Live Client Data recorded kills during this match
    killSource = 'live-client';
    for (const lk of liveBackup.enemyKills) {
      // Try to enrich with enemy runes from gameDetails
      const matchingEnemy = Object.values(participantsById).find(
        (p) =>
          p.teamId !== myTeamId &&
          ((lk.championKey && p.championKey === lk.championKey) ||
            (lk.playerName && p.playerName.toLowerCase().startsWith(lk.playerName.toLowerCase())))
      );
      enemyKills.push({
        championKey: matchingEnemy?.championKey || lk.championKey || null,
        championId: lk.championId || null,
        kills: lk.kills,
        playerName: matchingEnemy?.playerName || lk.playerName || 'Adversaire',
        rawRunes: matchingEnemy?.rawRunes || null
      });
    }
  } else {
    killSource = 'unavailable';
  }

  return {
    gameId: String(gameDetails.gameId),
    platformId: gameDetails.platformId || '',
    gameCreation: Number(gameDetails.gameCreation) || Date.now(),
    gameDuration,
    queueId,
    queueName: QUEUE_NAMES[queueId] || gameDetails.gameMode || `Mode #${queueId}`,
    gameMode: gameDetails.gameMode || '',
    isRemake,
    isCustom,
    isCoop,
    win: Boolean(myStats.win),
    playedChampionKey: Number(me.championId),
    playedChampionId: null,
    kda: {
      kills: Number(myStats.kills || 0),
      deaths: Number(myStats.deaths || 0),
      assists: Number(myStats.assists || 0)
    },
    killSource,
    enemyKills,
    enemies: Object.values(participantsById)
      .filter((p) => p.teamId !== myTeamId)
      .map((p) => ({
        championKey: p.championKey,
        playerName: p.playerName,
        rawRunes: p.rawRunes
      }))
  };
}

async function importRunePageToLcu(creds, { name, primaryStyleId, subStyleId, selectedPerkIds }) {
  if (!primaryStyleId || !subStyleId || !Array.isArray(selectedPerkIds) || selectedPerkIds.length < 6) {
    throw new Error('Données de runes incomplètes pour import LCU');
  }

  const pages = await lcuRequest(creds, 'GET', '/lol-perks/v1/pages');
  const editablePages = (pages || []).filter((p) => p.isEditable && p.isDeletable);

  // Reuse an existing "[Nuzlocke]" page if present, or delete current editable page if full
  const existingNuzPage = editablePages.find((p) => (p.name || '').startsWith('[Nuzlocke]'));
  if (existingNuzPage) {
    await lcuRequest(creds, 'DELETE', `/lol-perks/v1/pages/${existingNuzPage.id}`);
  } else {
    const inventory = await lcuRequest(creds, 'GET', '/lol-perks/v1/inventory').catch(() => null);
    const maxPages = inventory?.ownedPageCount || 2;
    if (editablePages.length >= maxPages && editablePages.length > 0) {
      const target = editablePages.find((p) => p.current) || editablePages[editablePages.length - 1];
      await lcuRequest(creds, 'DELETE', `/lol-perks/v1/pages/${target.id}`);
    }
  }

  const payload = {
    name: `[Nuzlocke] ${name}`.slice(0, 25),
    primaryStyleId: Number(primaryStyleId),
    subStyleId: Number(subStyleId),
    selectedPerkIds: selectedPerkIds.map(Number),
    current: true
  };

  return await lcuRequest(creds, 'POST', '/lol-perks/v1/pages', payload);
}

async function getOwnedChampionKeys(creds) {
  try {
    const champs = await lcuRequest(creds, 'GET', '/lol-champions/v1/owned-champions-minimal');
    if (!Array.isArray(champs)) return [];
    return champs.filter((c) => c.ownership?.owned || c.ownership?.xboxGPReward).map((c) => Number(c.id));
  } catch {
    return [];
  }
}

async function getChampSelectLocalChampion(creds) {
  try {
    const session = await lcuRequest(creds, 'GET', '/lol-champ-select/v1/session');
    if (!session || session.localPlayerCellId === undefined || session.localPlayerCellId === null) {
      return null;
    }
    const cellId = session.localPlayerCellId;
    const me = (session.myTeam || []).find((p) => p.cellId === cellId);
    if (!me) return null;

    let championKey = Number(me.championId) || 0;
    let locked = championKey > 0;

    // Also check active pick action if hovering a champion before locking
    if (!championKey && Array.isArray(session.actions)) {
      for (const group of session.actions) {
        for (const act of group || []) {
          if (act.actorCellId === cellId && act.type === 'pick' && Number(act.championId) > 0) {
            championKey = Number(act.championId);
            locked = Boolean(act.completed);
          }
        }
      }
    }

    if (!championKey && Number(me.championPickIntent) > 0) {
      championKey = Number(me.championPickIntent);
      locked = false;
    }

    if (!championKey) return null;
    return { championKey, locked };
  } catch {
    return null;
  }
}

module.exports = {
  detectCredentials,
  lcuRequest,
  getCurrentSummoner,
  getGameflowPhase,
  getRecentMatchSummaries,
  getGameDetails,
  getGameTimeline,
  normalizeLcuGame,
  importRunePageToLcu,
  getOwnedChampionKeys,
  getChampSelectLocalChampion,
  QUEUE_NAMES,
  COOP_QUEUE_IDS
};
