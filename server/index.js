const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const { loadDDragon, getChampionById, getChampionByKey } = require('./ddragon');
const lcu = require('./lcu');
const liveClient = require('./liveClient');
const riotApi = require('./riotApi');
const engine = require('./engine');
const overlayManager = require('./overlayManager');

const PORT = Number(process.env.PORT) || 3456;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

let ddragon = null;
let state = null;

// Runtime connection state
const runtime = {
  lcuConnected: false,
  lcuCreds: null,
  lcuSource: null,
  summoner: null,
  gameflowPhase: 'None',
  ownedChampionKeys: [],
  liveGame: null,
  liveSession: null,
  lastFinishedLiveSession: null,
  lastLiveGameBackup: null, // Persists kills from the most recent live match as fallback
  lastChampSelectKey: null,
  lastHudDigest: '',
  lastSyncAt: null,
  lastSyncError: null,
  isSyncing: false
};

const sseClients = new Set();

function broadcast(event, payload) {
  const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(chunk);
    } catch {
      sseClients.delete(res);
    }
  }
}

function getPublicStatus() {
  return {
    lcuConnected: runtime.lcuConnected,
    lcuSource: runtime.lcuSource,
    summoner: runtime.summoner,
    gameflowPhase: runtime.gameflowPhase,
    ownedCount: runtime.ownedChampionKeys.length,
    liveGame: runtime.liveGame,
    lastSyncAt: runtime.lastSyncAt,
    lastSyncError: runtime.lastSyncError,
    isSyncing: runtime.isSyncing,
    overlayRunning: overlayManager.isRunning(),
    ddragonVersion: ddragon?.version || null
  };
}

function buildOverlayPayloadFromRoll(rollResult) {
  const r = rollResult.roll;
  const pct = r ? `${Number(r.value).toFixed(2)}%` : '';
  const thr = r ? `${r.threshold}%` : `${state?.settings?.captureChance || 5}%`;

  if (rollResult.type === 'shiny') {
    return {
      kind: 'shiny',
      tag: '✨ SHINY CAPTURÉ (< 1%) !',
      title: rollResult.name.toUpperCase(),
      subtitle: `Tirage #${r.rollNumber} : ${pct}  •  Pris à ${rollResult.playerName}`,
      championId: rollResult.championId,
      iconUrl: rollResult.iconUrl,
      durationMs: 7000
    };
  }
  if (rollResult.type === 'resurrected') {
    return {
      kind: 'resurrected',
      tag: '✨ REGAGNÉ DU CIMETIÈRE !',
      title: rollResult.name.toUpperCase(),
      subtitle: `Tirage #${r.rollNumber} : ${pct} (< ${thr})  •  Pris à ${rollResult.playerName}`,
      championId: rollResult.championId,
      iconUrl: rollResult.iconUrl,
      durationMs: 6200
    };
  }
  if (rollResult.type === 'captured') {
    return {
      kind: 'captured',
      tag: '🎯 CHAMPION CAPTURÉ !',
      title: rollResult.name.toUpperCase(),
      subtitle: `Tirage #${r.rollNumber} : ${pct} (< ${thr})  •  Pris à ${rollResult.playerName}`,
      championId: rollResult.championId,
      iconUrl: rollResult.iconUrl,
      durationMs: 6000
    };
  }
  if (rollResult.type === 'nearmiss') {
    return {
      kind: 'nearmiss',
      tag: '😱 SI PROCHE !',
      title: `${rollResult.name} — ${pct}`,
      subtitle: `Tirage #${r.rollNumber} raté de peu (seuil ${thr})`,
      championId: rollResult.championId,
      iconUrl: rollResult.iconUrl,
      durationMs: 3400
    };
  }
  return {
    kind: 'miss',
    tag: '⚔️ TIRAGE DE CAPTURE',
    title: `${rollResult.name} — ${pct} ✗`,
    subtitle: `Tirage #${r.rollNumber} raté (seuil ${thr})`,
    championId: rollResult.championId,
    iconUrl: rollResult.iconUrl,
    durationMs: 2400
  };
}

function shouldShowOverlayForType(type) {
  const mode = state?.settings?.overlayMode || 'captures_and_nearmiss';
  if (['captured', 'shiny', 'resurrected'].includes(type)) return true;
  if (type === 'nearmiss') return mode === 'captures_and_nearmiss' || mode === 'all_kills';
  if (type === 'miss') return mode === 'all_kills';
  return false;
}

function sendOverlayAlertWithSettings(alertPayload) {
  broadcast('overlay_alert', alertPayload);
  if (process.env.DISABLE_OVERLAY === '1' || state?.settings?.overlayEnabled === false) {
    return Promise.resolve(false);
  }
  return overlayManager.showOverlayAlert({
    ...alertPayload,
    soundEnabled: state?.settings?.soundEnabled !== false,
    captureSoundTheme: state?.settings?.captureSoundTheme || 'hextech',
    overlayVolume: state?.settings?.overlayVolume ?? 75
  });
}

function pushMiniHudFromSnapshot(snapshot) {
  if (process.env.DISABLE_OVERLAY === '1') return;
  if (!snapshot || state?.settings?.overlayEnabled === false || state?.settings?.overlayHudEnabled === false) {
    if (runtime.lastHudDigest !== 'HIDDEN') {
      runtime.lastHudDigest = 'HIDDEN';
      overlayManager.updateMiniHud({ visible: false });
    }
    return;
  }

  const aliveCount = Object.values(state.roster || {}).filter((c) => c.status === 'alive').length;
  const winsStep = Math.max(1, Number(state.settings?.winsPerRandomUnlock) || 5);
  const winsMod = (state.totalWins || 0) % winsStep;
  const liveRolls = runtime.liveSession?.rollsByChampionId || {};

  const killLines = (snapshot.enemyKills || []).map((ek) => {
    const rec = liveRolls[ek.championId];
    if (rec?.captured) {
      return {
        status: rec.isShiny ? 'shiny' : 'captured',
        text: `${rec.isShiny ? '✨' : '🎯'} ${ek.championName} ×${ek.kills} — ${rec.isShiny ? 'SHINY !' : 'CAPTURÉ !'}`
      };
    }
    if (rec?.alreadyAliveBeforeGame) {
      return { status: 'normal', text: `⚔ ${ek.championName} ×${ek.kills} (déjà vivant)` };
    }
    if (rec?.rolls?.length > 0) {
      const last = rec.rolls[rec.rolls.length - 1];
      return {
        status: last.nearMiss ? 'nearmiss' : 'normal',
        text: `${last.nearMiss ? '😱' : '⚔'} ${ek.championName} ×${ek.kills} (${Number(last.value).toFixed(1)}%)`
      };
    }
    return { status: 'normal', text: `⚔ ${ek.championName} ×${ek.kills}` };
  });

  const payload = {
    visible: true,
    aliveCount,
    winsMod,
    winsStep,
    lastLife: aliveCount <= 1,
    playedChamp: snapshot.playedChampionName || '',
    killLines
  };

  const digest = JSON.stringify(payload);
  if (digest !== runtime.lastHudDigest) {
    runtime.lastHudDigest = digest;
    overlayManager.updateMiniHud(payload);
  }
}

async function pollChampSelect() {
  if (!runtime.lcuConnected || !runtime.lcuCreds || !ddragon || !state) return;
  if (runtime.gameflowPhase !== 'ChampSelect') {
    runtime.lastChampSelectKey = null;
    return;
  }
  if (state.settings.overlayChampSelectAlert === false) return;

  const picked = await lcu.getChampSelectLocalChampion(runtime.lcuCreds);
  if (!picked || !picked.championKey) return;
  if (runtime.lastChampSelectKey === picked.championKey) return;
  runtime.lastChampSelectKey = picked.championKey;

  const champ = getChampionByKey(ddragon, picked.championKey);
  if (!champ) return;

  const entry = state.roster?.[champ.id];
  let alertPayload;
  if (entry && entry.status === 'alive') {
    alertPayload = {
      kind: 'champ_ok',
      tag: '✅ JOUABLE (DANS TA BOX)',
      title: champ.name,
      subtitle: `${entry.wins || 0}V - ${entry.losses || 0}D${entry.isShiny ? '  •  ✨ SHINY' : ''}  •  Prêt pour le Nuzlocke !`,
      championId: champ.id,
      iconUrl: champ.iconUrl,
      durationMs: 3600
    };
  } else if (entry && entry.status === 'dead') {
    alertPayload = {
      kind: 'champ_warn',
      tag: '💀 AU CIMETIÈRE — INTERDIT !',
      title: champ.name,
      subtitle: 'Tu as déjà perdu ce champion ! Sélectionne un champion vivant de ta Box.',
      championId: champ.id,
      iconUrl: champ.iconUrl,
      durationMs: 4800
    };
  } else {
    alertPayload = {
      kind: 'champ_warn',
      tag: '⛔ NON CAPTURÉ — INTERDIT !',
      title: champ.name,
      subtitle: "Ce champion n'est pas encore dans ta Box Nuzlocke !",
      championId: champ.id,
      iconUrl: champ.iconUrl,
      durationMs: 4800
    };
  }

  sendOverlayAlertWithSettings(alertPayload);
}

function checkAndNotifyNemesisForLiveGame(snapshot) {
  if (!snapshot || !state || !ddragon) return;
  if (state.settings.overlayNemesisAlert === false) return;
  const nemesisList = engine.computeNemesisList(state).filter((n) => n.failedRolls >= 2);
  if (nemesisList.length === 0) return;

  const enemyIds = new Set((snapshot.enemyTeam || []).map((e) => e.championId).filter(Boolean));
  const match = nemesisList.find((n) => enemyIds.has(n.championId));
  if (!match) return;

  const champ = getChampionById(ddragon, match.championId);
  if (!champ) return;

  const p = Math.min(1, Math.max(0.001, (Number(state.settings.captureChance) || 5) / 100));
  const cumProb = ((1 - Math.pow(1 - p, match.failedRolls)) * 100).toFixed(1);

  setTimeout(() => {
    sendOverlayAlertWithSettings({
      kind: 'nemesis',
      tag: '😈 TON NÉMÉSIS EST EN FACE !',
      title: champ.name.toUpperCase(),
      subtitle: `${match.failedRolls} kills ratés sans capture (${cumProb}% cumulés) — C'est le moment !`,
      championId: champ.id,
      iconUrl: champ.iconUrl,
      durationMs: 6400
    });
  }, 2200);
}

function broadcastStateAndStatus() {
  broadcast('state', state);
  broadcast('status', getPublicStatus());
}

// ---------- LCU & Live Client Background Pollers ----------

async function checkLcuConnection() {
  try {
    if (runtime.lcuCreds) {
      // Quick health check
      try {
        const phase = await lcu.getGameflowPhase(runtime.lcuCreds);
        const prevPhase = runtime.gameflowPhase;
        runtime.gameflowPhase = phase;
        if (!runtime.summoner) {
          runtime.summoner = await lcu.getCurrentSummoner(runtime.lcuCreds);
        }
        if (runtime.ownedChampionKeys.length === 0) {
          runtime.ownedChampionKeys = await lcu.getOwnedChampionKeys(runtime.lcuCreds);
        }

        // Trigger immediate sync when a game ends!
        if (
          prevPhase !== phase &&
          ['PreEndOfGame', 'EndOfGame', 'WaitingForStats', 'Lobby', 'None'].includes(phase) &&
          ['InProgress', 'Reconnect', 'PreEndOfGame', 'WaitingForStats'].includes(prevPhase)
        ) {
          setTimeout(() => syncNewMatches({ trigger: 'end_of_game' }), 3500);
          setTimeout(() => syncNewMatches({ trigger: 'end_of_game_retry' }), 10000);
        }

        if (prevPhase !== phase) {
          broadcast('status', getPublicStatus());
        }
        return true;
      } catch {
        // LCU was closed or restarted
        runtime.lcuConnected = false;
        runtime.lcuCreds = null;
        runtime.lcuSource = null;
        runtime.summoner = null;
        runtime.gameflowPhase = 'None';
        broadcast('status', getPublicStatus());
      }
    }

    const creds = await lcu.detectCredentials(state?.settings?.lockfilePath);
    if (!creds) return false;

    const summoner = await lcu.getCurrentSummoner(creds);
    const phase = await lcu.getGameflowPhase(creds);
    const owned = await lcu.getOwnedChampionKeys(creds);

    runtime.lcuCreds = creds;
    runtime.lcuSource = creds.source;
    runtime.lcuConnected = true;
    runtime.summoner = summoner;
    runtime.gameflowPhase = phase;
    runtime.ownedChampionKeys = owned;
    runtime.lastSyncError = null;

    broadcast('status', getPublicStatus());
    // Sync any newly finished games since runStartedAt
    syncNewMatches({ trigger: 'lcu_connected' });
    return true;
  } catch {
    return false;
  }
}

async function pollLiveClient() {
  if (!ddragon || !state) return;
  const raw = await liveClient.fetchLiveGameData();
  if (raw) {
    const snapshot = liveClient.parseLiveSnapshot(raw, ddragon);
    if (snapshot) {
      // Detect start of a new live game
      if (!runtime.liveSession || runtime.liveSession.fingerprint !== snapshot.fingerprint) {
        runtime.liveSession = engine.createLiveSession(snapshot.fingerprint);
        checkAndNotifyNemesisForLiveGame(snapshot);
      }

      // Immediately roll 5% for any new kills in real-time!
      let hadNewRoll = false;
      for (const killEv of snapshot.killEvents || []) {
        const rollRes = engine.rollLiveKill(state, ddragon, runtime.liveSession, killEv);
        if (!rollRes) continue;
        hadNewRoll = true;
        broadcast('live_kill_roll', rollRes);

        if (shouldShowOverlayForType(rollRes.type)) {
          const alertPayload = buildOverlayPayloadFromRoll(rollRes);
          sendOverlayAlertWithSettings(alertPayload);
        }
      }

      snapshot.liveRollsByChamp = runtime.liveSession.rollsByChampionId;
      pushMiniHudFromSnapshot(snapshot);

      const changed =
        hadNewRoll ||
        !runtime.liveGame ||
        runtime.liveGame.scores?.kills !== snapshot.scores?.kills ||
        runtime.liveGame.scores?.deaths !== snapshot.scores?.deaths ||
        runtime.liveGame.enemyKills?.length !== snapshot.enemyKills?.length ||
        Math.abs((runtime.liveGame.gameTime || 0) - snapshot.gameTime) >= 5;

      runtime.liveGame = snapshot;
      runtime.lastLiveGameBackup = snapshot;
      if (hadNewRoll) {
        broadcast('state', state);
      }
      if (changed) {
        broadcast('status', getPublicStatus());
      }
      return;
    }
  }

  if (runtime.liveGame) {
    // Live game just ended! Keep liveSession briefly so end-of-game LCU sync reconciles rolls without double-rolling
    if (runtime.liveSession) {
      runtime.lastFinishedLiveSession = {
        ...runtime.liveSession,
        endedAt: Date.now()
      };
      runtime.liveSession = null;
    }
    runtime.liveGame = null;
    pushMiniHudFromSnapshot(null);
    broadcast('status', getPublicStatus());
    setTimeout(() => syncNewMatches({ trigger: 'live_game_ended' }), 4000);
    setTimeout(() => syncNewMatches({ trigger: 'live_game_ended_retry' }), 12000);
  }
}

async function syncNewMatches({ trigger = 'auto' } = {}) {
  if (runtime.isSyncing || !ddragon || !state) return { newMatches: [] };
  runtime.isSyncing = true;
  runtime.lastSyncError = null;
  broadcast('status', getPublicStatus());

  const newMatches = [];

  try {
    if (runtime.lcuConnected && runtime.lcuCreds && runtime.summoner) {
      const summaries = await lcu.getRecentMatchSummaries(runtime.lcuCreds, runtime.summoner.puuid, 15);
      // Process oldest-to-newest so win streaks and 5-win milestones trigger in exact chronological order
      const sorted = [...summaries].sort((a, b) => (a.gameCreation || 0) - (b.gameCreation || 0));

      for (const summary of sorted) {
        const gid = String(summary.gameId);
        if (state.processedGameIds.includes(gid)) continue;

        // Ignore games played BEFORE the current Nuzlocke run started!
        const created = Number(summary.gameCreation) || 0;
        if (created > 0 && created < state.runStartedAt - 60000) {
          continue;
        }

        try {
          const details = await lcu.getGameDetails(runtime.lcuCreds, gid);
          const timeline = await lcu.getGameTimeline(runtime.lcuCreds, gid);

          // Use live backup if game finished within last 15 minutes
          const liveBackup =
            runtime.lastLiveGameBackup && Date.now() - runtime.lastLiveGameBackup.capturedAt < 15 * 60 * 1000
              ? runtime.lastLiveGameBackup
              : null;

          const normalized = lcu.normalizeLcuGame(details, timeline, runtime.summoner, liveBackup);
          if (!normalized) continue;

          // Match recent live session so kills rolled live are NOT double-rolled & runes get enriched!
          let matchedLiveSession = null;
          if (
            runtime.lastFinishedLiveSession &&
            Date.now() - runtime.lastFinishedLiveSession.endedAt < 15 * 60 * 1000
          ) {
            matchedLiveSession = runtime.lastFinishedLiveSession;
          }

          const result = engine.processMatch(state, ddragon, normalized, {
            ownedChampionKeys: runtime.ownedChampionKeys,
            liveSession: matchedLiveSession
          });
          if (!result.skipped && result.matchRecord) {
            if (matchedLiveSession) {
              runtime.lastFinishedLiveSession = null;
            }
            const mu = result.matchRecord.outcome?.milestoneUnlock;
            if (mu) {
              const mc = getChampionById(ddragon, mu.championId);
              sendOverlayAlertWithSettings({
                kind: 'milestone',
                tag: `🎁 PALIER ${mu.winNumber} VICTOIRES !`,
                title: (mc?.name || mu.name).toUpperCase(),
                subtitle: mu.wasResurrected
                  ? 'Champion aléatoire regagné du Cimetière ! (Runes libres)'
                  : 'Nouveau champion aléatoire débloqué ! (Runes libres)',
                championId: mu.championId,
                iconUrl: mc?.iconUrl || '',
                durationMs: 6800
              });
            }
            newMatches.push(result.matchRecord);
          }
        } catch (err) {
          console.error(`[Sync LCU] Erreur sur game ${gid}:`, err.message);
        }
      }
    } else if (state.settings.riotApiKey && state.settings.riotGameName && state.settings.riotTagLine) {
      // Optional Riot Official API fallback
      const account = await riotApi.getAccountByRiotId(
        state.settings.riotApiKey,
        state.settings.riotRegion || 'europe',
        state.settings.riotGameName,
        state.settings.riotTagLine
      );
      const matchIds = await riotApi.getRecentMatchIds(
        state.settings.riotApiKey,
        state.settings.riotRegion || 'europe',
        account.puuid,
        10
      );

      for (const matchId of [...matchIds].reverse()) {
        if (state.processedGameIds.includes(matchId)) continue;
        const { match, timeline } = await riotApi.getMatchAndTimeline(
          state.settings.riotApiKey,
          state.settings.riotRegion || 'europe',
          matchId
        );
        const created = Number(match?.info?.gameCreation) || 0;
        if (created > 0 && created < state.runStartedAt - 60000) continue;

        const normalized = riotApi.normalizeRiotMatch(match, timeline, account.puuid);
        if (!normalized) continue;

        const result = engine.processMatch(state, ddragon, normalized);
        if (!result.skipped && result.matchRecord) {
          newMatches.push(result.matchRecord);
        }
      }
    }

    runtime.lastSyncAt = Date.now();
  } catch (err) {
    runtime.lastSyncError = err.message;
  } finally {
    runtime.isSyncing = false;
    broadcast('status', getPublicStatus());
    if (newMatches.length > 0) {
      broadcast('state', state);
      broadcast('matches_processed', { trigger, matches: newMatches });
    }
  }

  return { newMatches };
}

// ---------- HTTP Helpers ----------

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2_000_000) {
        req.destroy();
        reject(new Error('Body trop volumineux'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, urlPath) {
  const safePath = urlPath === '/' ? '/index.html' : urlPath;
  const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  });
}

// ---------- HTTP Request Handler ----------

async function handleRequest(req, res) {
  const parsedUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = parsedUrl.pathname;

  // SSE stream for real-time updates
  if (req.method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write(`event: status\ndata: ${JSON.stringify(getPublicStatus())}\n\n`);
    res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // API endpoints
  if (pathname.startsWith('/api/')) {
    try {
      if (req.method === 'GET' && pathname === '/api/bootstrap') {
        return sendJson(res, 200, {
          state,
          status: getPublicStatus(),
          ddragon: {
            version: ddragon.version,
            championsList: ddragon.championsList,
            runeStylesById: ddragon.runeStylesById,
            runesById: ddragon.runesById,
            shardsById: ddragon.shardsById,
            offlineFallback: Boolean(ddragon.offlineFallback)
          }
        });
      }

      if (req.method === 'GET' && pathname === '/api/status') {
        return sendJson(res, 200, getPublicStatus());
      }

      if (req.method === 'POST' && pathname === '/api/sync') {
        await checkLcuConnection();
        const result = await syncNewMatches({ trigger: 'manual' });
        return sendJson(res, 200, {
          ok: true,
          newMatches: result.newMatches,
          status: getPublicStatus(),
          state
        });
      }

      // Fetch recent LCU matches so user can manually import games played earlier today
      if (req.method === 'GET' && pathname === '/api/lcu/recent-games') {
        if (!runtime.lcuConnected || !runtime.lcuCreds || !runtime.summoner) {
          return sendJson(res, 400, { error: 'Client LoL non détecté. Ouvre League of Legends puis réessaie.' });
        }
        const summaries = await lcu.getRecentMatchSummaries(runtime.lcuCreds, runtime.summoner.puuid, 15);
        const list = summaries.map((g) => {
          const me = (g.participants || [])[0] || {};
          const champ = getChampionByKey(ddragon, me.championId);
          return {
            gameId: String(g.gameId),
            gameCreation: g.gameCreation,
            gameDuration: g.gameDuration,
            queueId: g.queueId,
            queueName: lcu.QUEUE_NAMES[g.queueId] || g.gameMode || `Mode #${g.queueId}`,
            win: Boolean(me.stats?.win),
            kills: me.stats?.kills ?? 0,
            deaths: me.stats?.deaths ?? 0,
            assists: me.stats?.assists ?? 0,
            championId: champ?.id || null,
            championName: champ?.name || `Champ #${me.championId}`,
            championIconUrl: champ?.iconUrl || '',
            alreadyProcessed: state.processedGameIds.includes(String(g.gameId))
          };
        });
        return sendJson(res, 200, { games: list });
      }

      // Import a specific LCU game by ID
      if (req.method === 'POST' && pathname === '/api/lcu/import-game') {
        const body = await readJsonBody(req);
        const gameId = String(body.gameId || '');
        if (!gameId) return sendJson(res, 400, { error: 'gameId manquant' });
        if (!runtime.lcuConnected || !runtime.lcuCreds || !runtime.summoner) {
          return sendJson(res, 400, { error: 'Client LoL non connecté' });
        }

        const details = await lcu.getGameDetails(runtime.lcuCreds, gameId);
        const timeline = await lcu.getGameTimeline(runtime.lcuCreds, gameId);
        const normalized = lcu.normalizeLcuGame(details, timeline, runtime.summoner, null);
        if (!normalized) {
          return sendJson(res, 400, { error: 'Impossible de trouver ton invocateur dans cette partie.' });
        }

        const result = engine.processMatch(state, ddragon, normalized, {
          force: Boolean(body.force),
          ownedChampionKeys: runtime.ownedChampionKeys
        });
        if (result.skipped) {
          return sendJson(res, 400, { error: `Partie ignorée (${result.reason})` });
        }

        broadcast('state', state);
        broadcast('matches_processed', { trigger: 'import', matches: [result.matchRecord] });
        return sendJson(res, 200, { ok: true, matchRecord: result.matchRecord, state });
      }

      // Import a captured champion's enemy runes directly into the LoL client!
      if (req.method === 'POST' && pathname === '/api/lcu/import-runes') {
        const body = await readJsonBody(req);
        if (!runtime.lcuConnected || !runtime.lcuCreds) {
          return sendJson(res, 400, { error: 'Client LoL non connecté.' });
        }
        const entry = state.roster[body.championId];
        if (!entry || !entry.runes) {
          return sendJson(res, 400, { error: 'Aucune page de runes enregistrée pour ce champion.' });
        }

        const imported = await lcu.importRunePageToLcu(runtime.lcuCreds, {
          name: entry.name,
          primaryStyleId: entry.runes.primaryStyleId,
          subStyleId: entry.runes.subStyleId,
          selectedPerkIds: entry.runes.selectedPerkIds
        });
        return sendJson(res, 200, { ok: true, page: imported });
      }

      // Simulate or manually log a match
      if (req.method === 'POST' && pathname === '/api/match/manual') {
        const body = await readJsonBody(req);
        const simMatch = engine.buildSimulatedMatch(state, ddragon, {
          win: Boolean(body.win),
          playedChampionId: body.playedChampionId,
          enemyKills: body.enemyKills
        });
        const result = engine.processMatch(state, ddragon, simMatch, {
          force: true,
          ownedChampionKeys: runtime.ownedChampionKeys
        });
        broadcast('state', state);
        broadcast('matches_processed', { trigger: 'manual', matches: [result.matchRecord] });
        return sendJson(res, 200, { ok: true, matchRecord: result.matchRecord, state });
      }

      // Update champion nickname or manual status (revive / kill / add)
      if (req.method === 'POST' && pathname === '/api/champion/update') {
        const body = await readJsonBody(req);
        const champ = getChampionById(ddragon, body.championId);
        if (!champ) return sendJson(res, 404, { error: 'Champion introuvable' });

        if (body.action === 'nickname') {
          if (state.roster[champ.id]) {
            state.roster[champ.id].nickname = String(body.nickname || '').trim().slice(0, 28);
          }
        } else if (body.action === 'epitaph') {
          if (state.roster[champ.id]) {
            state.roster[champ.id].epitaph = String(body.epitaph || '').trim().slice(0, 120);
          }
        } else if (body.action === 'add' || body.action === 'revive') {
          engine.upsertCapturedChampion(state, champ, {
            source: state.roster[champ.id]?.source || 'manual',
            playerName: state.roster[champ.id]?.capturedFromPlayer || null,
            gameId: state.roster[champ.id]?.capturedInGameId || null,
            killsOnCapture: state.roster[champ.id]?.killsOnCapture || 0,
            runes: state.roster[champ.id]?.runes || null
          });
        } else if (body.action === 'kill') {
          if (state.roster[champ.id]) {
            state.roster[champ.id].status = 'dead';
            state.roster[champ.id].timesLost = (state.roster[champ.id].timesLost || 0) + 1;
            state.roster[champ.id].diedAt = Date.now();
          }
        } else if (body.action === 'remove') {
          delete state.roster[champ.id];
        }

        engine.saveState(state);
        broadcastStateAndStatus();
        return sendJson(res, 200, { ok: true, state });
      }

      // Update settings
      if (req.method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        state.settings = {
          ...state.settings,
          captureChance: Math.max(0.1, Math.min(100, Number(body.captureChance) || 5)),
          winsPerRandomUnlock: Math.max(1, Math.min(50, Math.floor(Number(body.winsPerRandomUnlock) || 5))),
          captureOnDefeat: Boolean(body.captureOnDefeat),
          includeCoop: Boolean(body.includeCoop),
          includeCustom: Boolean(body.includeCustom),
          ignoreRemakes: Boolean(body.ignoreRemakes),
          onlyOwnedForRandomUnlock: Boolean(body.onlyOwnedForRandomUnlock),
          lockfilePath: String(body.lockfilePath || '').trim(),
          riotApiKey: String(body.riotApiKey || '').trim(),
          riotRegion: ['europe', 'americas', 'asia', 'sea'].includes(body.riotRegion) ? body.riotRegion : 'europe',
          riotGameName: String(body.riotGameName || '').trim(),
          riotTagLine: String(body.riotTagLine || '').trim(),
          soundEnabled: body.soundEnabled !== false,
          overlayEnabled: body.overlayEnabled !== false,
          overlayMode: ['captures_only', 'captures_and_nearmiss', 'all_kills'].includes(body.overlayMode)
            ? body.overlayMode
            : 'captures_and_nearmiss',
          overlayHudEnabled: body.overlayHudEnabled !== false,
          overlayChampSelectAlert: body.overlayChampSelectAlert !== false,
          overlayNemesisAlert: body.overlayNemesisAlert !== false,
          captureSoundTheme: ['hextech', 'pokemon', 'arcade', 'silent'].includes(body.captureSoundTheme)
            ? body.captureSoundTheme
            : 'hextech',
          overlayVolume: Math.max(0, Math.min(100, Math.round(Number(body.overlayVolume ?? 75))))
        };
        if (process.env.DISABLE_OVERLAY !== '1') {
          overlayManager.setEnabled(state.settings.overlayEnabled);
          pushMiniHudFromSnapshot(runtime.liveGame);
        }
        engine.saveState(state);
        broadcastStateAndStatus();
        return sendJson(res, 200, { ok: true, state });
      }

      // Test capture sound theme immediately
      if (req.method === 'POST' && pathname === '/api/overlay/sound-test') {
        const body = await readJsonBody(req);
        const theme = ['hextech', 'pokemon', 'arcade', 'silent'].includes(body.captureSoundTheme)
          ? body.captureSoundTheme
          : state.settings.captureSoundTheme || 'hextech';
        const volume = Math.max(0, Math.min(100, Math.round(Number(body.overlayVolume ?? state.settings.overlayVolume ?? 75))));
        const kind = body.kind === 'shiny' ? 'shiny' : 'captured';
        const played = await overlayManager.playPreviewSound({
          captureSoundTheme: theme,
          overlayVolume: volume,
          kind
        });
        return sendJson(res, 200, { ok: true, played });
      }

      // Test the in-game overlay right on screen!
      if (req.method === 'POST' && pathname === '/api/overlay/test') {
        const body = await readJsonBody(req);
        if (body.kind === 'hud_preview') {
          const aliveCount = Object.values(state.roster || {}).filter((c) => c.status === 'alive').length;
          const winsStep = Math.max(1, Number(state.settings?.winsPerRandomUnlock) || 5);
          const winsMod = (state.totalWins || 0) % winsStep;
          const shownNative = await overlayManager.updateMiniHud({
            visible: true,
            aliveCount,
            winsMod,
            winsStep,
            lastLife: aliveCount <= 1,
            playedChamp: 'Test',
            killLines: [
              { status: 'captured', text: '🎯 Ahri ×2 — CAPTURÉ !' },
              { status: 'nearmiss', text: '😱 Yasuo ×1 (5.4%)' },
              { status: 'normal', text: '⚔ Lux ×1 (42.1%)' }
            ]
          });
          // Hide preview after 6 seconds if not actually in a live game
          setTimeout(() => {
            if (!runtime.liveGame) {
              runtime.lastHudDigest = 'HIDDEN';
              overlayManager.updateMiniHud({ visible: false });
            }
          }, 6000);
          return sendJson(res, 200, { ok: true, shownNative });
        }

        const validKinds = ['captured', 'shiny', 'resurrected', 'nearmiss', 'milestone', 'nemesis', 'champ_ok', 'champ_warn'];
        const kind = validKinds.includes(body.kind) ? body.kind : 'captured';
        const list = ddragon.championsList || [];
        const pick = list[Math.floor(Math.random() * list.length)] || { id: 'Ahri', name: 'Ahri', iconUrl: '' };
        const fakeVal = kind === 'shiny' ? '0.42%' : kind === 'nearmiss' ? '5.31%' : '2.18%';

        const templates = {
          shiny: {
            tag: '✨ SHINY CAPTURÉ (< 1%) !',
            title: pick.name.toUpperCase(),
            subtitle: `Tirage #2 : ${fakeVal} (< ${state.settings.captureChance || 5}%)  •  Test Overlay In-Game`,
            durationMs: 6500
          },
          resurrected: {
            tag: '✨ REGAGNÉ DU CIMETIÈRE !',
            title: pick.name.toUpperCase(),
            subtitle: `Tirage #2 : ${fakeVal} (< ${state.settings.captureChance || 5}%)  •  Test Overlay In-Game`,
            durationMs: 5800
          },
          nearmiss: {
            tag: '😱 SI PROCHE !',
            title: `${pick.name} — ${fakeVal}`,
            subtitle: `Tirage #2 raté de peu (seuil ${state.settings.captureChance || 5}%)`,
            durationMs: 3600
          },
          milestone: {
            tag: '🎁 PALIER 5 VICTOIRES !',
            title: pick.name.toUpperCase(),
            subtitle: 'Nouveau champion aléatoire débloqué ! (Runes libres)',
            durationMs: 6000
          },
          nemesis: {
            tag: '😈 TON NÉMÉSIS EST EN FACE !',
            title: pick.name.toUpperCase(),
            subtitle: "11 kills ratés sans capture (43.1% cumulés) — C'est le moment !",
            durationMs: 5800
          },
          champ_ok: {
            tag: '✅ JOUABLE (DANS TA BOX)',
            title: pick.name,
            subtitle: '3V - 0D  •  Prêt pour le Nuzlocke !',
            durationMs: 3600
          },
          champ_warn: {
            tag: '💀 AU CIMETIÈRE — INTERDIT !',
            title: pick.name,
            subtitle: 'Tu as déjà perdu ce champion ! Choisis un champion vivant de ta Box.',
            durationMs: 4400
          },
          captured: {
            tag: '🎯 CHAMPION CAPTURÉ !',
            title: pick.name.toUpperCase(),
            subtitle: `Tirage #2 : ${fakeVal} (< ${state.settings.captureChance || 5}%)  •  Test Overlay In-Game`,
            durationMs: 5800
          }
        };

        const tpl = templates[kind] || templates.captured;
        const alertPayload = {
          kind,
          ...tpl,
          championId: pick.id,
          iconUrl: pick.iconUrl
        };

        const shownNative = await sendOverlayAlertWithSettings(alertPayload);
        return sendJson(res, 200, { ok: true, shownNative, alert: alertPayload });
      }

      // Rescue Starter: pick a new starter (chosen or random) without resetting the run!
      if (req.method === 'POST' && pathname === '/api/run/rescue-starter') {
        const body = await readJsonBody(req);
        const aliveIds = new Set(
          Object.values(state.roster || {})
            .filter((c) => c.status === 'alive')
            .map((c) => c.championId)
        );
        const deadIds = new Set(
          Object.values(state.roster || {})
            .filter((c) => c.status === 'dead')
            .map((c) => c.championId)
        );

        let chosen = null;
        if (body.random) {
          let pool = ddragon.championsList.filter((c) => !aliveIds.has(c.id));
          if (body.excludeDead) {
            const nonDead = pool.filter((c) => !deadIds.has(c.id));
            if (nonDead.length > 0) pool = nonDead;
          }
          if (state.settings.onlyOwnedForRandomUnlock && runtime.ownedChampionKeys.length > 0) {
            const ownedSet = new Set(runtime.ownedChampionKeys.map(Number));
            const ownedPool = pool.filter((c) => ownedSet.has(c.key));
            if (ownedPool.length > 0) pool = ownedPool;
          }
          if (pool.length === 0) {
            return sendJson(res, 400, { error: 'Aucun champion disponible pour un starter aléatoire.' });
          }
          chosen = pool[Math.floor(Math.random() * pool.length)];
        } else {
          chosen = getChampionById(ddragon, body.championId);
          if (!chosen) {
            return sendJson(res, 404, { error: 'Champion introuvable.' });
          }
          if (aliveIds.has(chosen.id)) {
            return sendJson(res, 400, { error: `${chosen.name} est déjà vivant dans ta Box !` });
          }
        }

        const resUpsert = engine.upsertCapturedChampion(state, chosen, {
          source: 'rescue',
          playerName: null,
          gameId: null,
          killsOnCapture: 0,
          runes: null
        });
        state.totalRescues = (state.totalRescues || 0) + 1;
        engine.saveState(state);
        broadcastStateAndStatus();
        return sendJson(res, 200, {
          ok: true,
          champion: chosen,
          wasResurrected: resUpsert.wasResurrected,
          state
        });
      }

      // Reset / Start a new Nuzlocke run
      if (req.method === 'POST' && pathname === '/api/run/reset') {
        const body = await readJsonBody(req);
        const starterId = body.starterChampionId || 'MissFortune';
        state = engine.createInitialState(ddragon, starterId, state.settings);
        engine.saveState(state);
        broadcastStateAndStatus();
        return sendJson(res, 200, { ok: true, state });
      }

      // Refresh Data Dragon cache manually
      if (req.method === 'POST' && pathname === '/api/ddragon/refresh') {
        ddragon = await loadDDragon(true);
        broadcast('status', getPublicStatus());
        return sendJson(res, 200, { ok: true, version: ddragon.version });
      }

      return sendJson(res, 404, { error: 'Endpoint inconnu' });
    } catch (err) {
      console.error('[API Error]', pathname, err);
      return sendJson(res, 500, { error: err.message || 'Erreur serveur' });
    }
  }

  // Static files
  if (pathname === '/overlay') {
    return serveStaticFile(res, '/overlay.html');
  }
  serveStaticFile(res, pathname);
}

async function start() {
  ddragon = await loadDDragon(false);
  state = engine.loadState(ddragon);

  if (process.env.DISABLE_OVERLAY !== '1' && state.settings.overlayEnabled !== false) {
    overlayManager.setEnabled(true);
  }

  const server = http.createServer(handleRequest);

  server.listen(PORT, '127.0.0.1', () => {
    console.log('');
    console.log('======================================================');
    console.log('   LoL NUZLOCKE TRACKER (Style Splinter) est prêt !');
    console.log(`   Ouvre ton navigateur sur : http://localhost:${PORT}`);
    console.log(`   Overlay OBS / 2e écran   : http://localhost:${PORT}/overlay`);
    console.log(`   Overlay In-Game Windows  : ${state.settings.overlayEnabled !== false ? 'ACTIF (Borderless)' : 'Désactivé'}`);
    console.log(`   Patch Data Dragon : ${ddragon.version} (${ddragon.championsList.length} champions)`);
    console.log('======================================================');
    console.log('');

    // Start background LCU & smart Live Client pollers (1s in-game, 2.5s idle)
    checkLcuConnection();

    const scheduleLivePoll = async () => {
      try {
        await pollLiveClient();
      } catch {}
      setTimeout(scheduleLivePoll, runtime.liveGame ? 1000 : 2500);
    };
    scheduleLivePoll();

    setInterval(checkLcuConnection, 4000);
    setInterval(pollChampSelect, 1200);
    setInterval(() => {
      if (runtime.lcuConnected && !runtime.liveGame) {
        syncNewMatches({ trigger: 'periodic' });
      }
    }, 20000);
  });
}

start().catch((err) => {
  console.error('Erreur fatale au démarrage :', err);
  process.exit(1);
});
