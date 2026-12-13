const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getChampionById, getChampionByKey, formatRunes } = require('./ddragon');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'nuzlocke-state.json');

const DEFAULT_SETTINGS = {
  captureChance: 5,
  winsPerRandomUnlock: 5,
  captureOnDefeat: true,
  includeCoop: true,
  includeCustom: false,
  ignoreRemakes: true,
  onlyOwnedForRandomUnlock: false,
  lockfilePath: '',
  riotApiKey: '',
  riotRegion: 'europe',
  riotGameName: '',
  riotTagLine: '',
  soundEnabled: true,
  overlayEnabled: true,
  overlayMode: 'captures_and_nearmiss',
  overlayHudEnabled: true,
  overlayChampSelectAlert: true,
  overlayNemesisAlert: true,
  captureSoundTheme: 'hextech',
  overlayVolume: 75
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function createInitialState(ddragon, starterId = 'MissFortune', existingSettings = null) {
  const starter = getChampionById(ddragon, starterId) || getChampionById(ddragon, 'MissFortune') || ddragon.championsList[0];
  const now = Date.now();

  const roster = {};
  if (starter) {
    roster[starter.id] = {
      championId: starter.id,
      championKey: starter.key,
      name: starter.name,
      nickname: '',
      status: 'alive',
      source: 'starter',
      capturedAt: now,
      capturedFromPlayer: null,
      capturedInGameId: null,
      killsOnCapture: 0,
      runes: null,
      timesLost: 0,
      timesCaptured: 1,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      diedAt: null,
      diedInGameId: null
    };
  }

  return {
    version: 1,
    runId: crypto.randomUUID(),
    runStartedAt: now,
    starterChampionId: starter ? starter.id : 'MissFortune',
    totalWins: 0,
    totalLosses: 0,
    winStreak: 0,
    bestWinStreak: 0,
    totalKillsTracked: 0,
    totalCaptureRolls: 0,
    totalKillCaptures: 0,
    totalMilestoneUnlocks: 0,
    roster,
    processedGameIds: [],
    history: [],
    settings: { ...DEFAULT_SETTINGS, ...(existingSettings || {}) }
  };
}

function loadState(ddragon) {
  ensureDataDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      parsed.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
      if (!parsed.roster) parsed.roster = {};
      if (!Array.isArray(parsed.processedGameIds)) parsed.processedGameIds = [];
      if (!Array.isArray(parsed.history)) parsed.history = [];
      return parsed;
    } catch {
      // Corrupt state: back it up and create fresh
      const backup = `${STATE_FILE}.corrupt.${Date.now()}`;
      fs.copyFileSync(STATE_FILE, backup);
    }
  }
  const initial = createInitialState(ddragon, 'MissFortune');
  saveState(initial);
  return initial;
}

function saveState(state) {
  ensureDataDir();
  const tmpFile = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, STATE_FILE);
}

function resolveChampion(ddragon, championId, championKey) {
  return getChampionById(ddragon, championId) || getChampionByKey(ddragon, championKey) || null;
}

function upsertCapturedChampion(state, champ, { source, playerName, gameId, killsOnCapture, runes, isShiny = false, captureRollValue = null }) {
  const existing = state.roster[champ.id];
  const wasResurrected = Boolean(existing && existing.status === 'dead');
  const now = Date.now();

  if (existing) {
    existing.status = 'alive';
    existing.source = source;
    existing.capturedAt = now;
    existing.capturedFromPlayer = playerName || null;
    existing.capturedInGameId = gameId || null;
    existing.killsOnCapture = killsOnCapture || 0;
    existing.runes = runes || null;
    existing.isShiny = Boolean(isShiny || existing.isShiny);
    if (captureRollValue !== null) existing.captureRollValue = captureRollValue;
    existing.timesCaptured = (existing.timesCaptured || 0) + 1;
    existing.diedAt = null;
    existing.diedInGameId = null;
  } else {
    state.roster[champ.id] = {
      championId: champ.id,
      championKey: champ.key,
      name: champ.name,
      nickname: '',
      epitaph: '',
      status: 'alive',
      source,
      isShiny: Boolean(isShiny),
      captureRollValue,
      capturedAt: now,
      capturedFromPlayer: playerName || null,
      capturedInGameId: gameId || null,
      killsOnCapture: killsOnCapture || 0,
      runes: runes || null,
      timesLost: 0,
      timesCaptured: 1,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      diedAt: null,
      diedInGameId: null,
      deathDetails: null
    };
  }

  return { wasResurrected, entry: state.roster[champ.id] };
}

function pickRandomUnlockChampion(state, ddragon, ownedChampionKeys = []) {
  const aliveIds = new Set(
    Object.values(state.roster)
      .filter((c) => c.status === 'alive')
      .map((c) => c.championId)
  );

  let pool = ddragon.championsList.filter((c) => !aliveIds.has(c.id));

  if (state.settings.onlyOwnedForRandomUnlock && Array.isArray(ownedChampionKeys) && ownedChampionKeys.length > 0) {
    const ownedSet = new Set(ownedChampionKeys.map(Number));
    const ownedPool = pool.filter((c) => ownedSet.has(c.key));
    if (ownedPool.length > 0) {
      pool = ownedPool;
    }
  }

  if (pool.length === 0) return null;

  const winnerIndex = crypto.randomInt(0, pool.length);
  const winner = pool[winnerIndex];

  // Build roulette strip (18 decoy champions for smooth UI wheel animation)
  const decoys = [];
  for (let i = 0; i < 18; i++) {
    const idx = crypto.randomInt(0, pool.length);
    decoys.push({ id: pool[idx].id, name: pool[idx].name, iconUrl: pool[idx].iconUrl });
  }

  return { winner, decoys };
}

function createLiveSession(fingerprint) {
  return {
    fingerprint: fingerprint || '',
    startedAt: Date.now(),
    rolledEventIds: [],
    rollsByChampionId: {},
    preCaptureSnapshots: {},
    statsDelta: {
      killsTracked: 0,
      captureRolls: 0,
      killCaptures: 0
    }
  };
}

function rollbackLiveSession(state, liveSession) {
  if (!liveSession) return;
  for (const [champId, snapshot] of Object.entries(liveSession.preCaptureSnapshots || {})) {
    if (snapshot === null) {
      delete state.roster[champId];
    } else {
      state.roster[champId] = snapshot;
    }
  }
  state.totalKillsTracked = Math.max(0, (state.totalKillsTracked || 0) - (liveSession.statsDelta?.killsTracked || 0));
  state.totalCaptureRolls = Math.max(0, (state.totalCaptureRolls || 0) - (liveSession.statsDelta?.captureRolls || 0));
  state.totalKillCaptures = Math.max(0, (state.totalKillCaptures || 0) - (liveSession.statsDelta?.killCaptures || 0));
}

function rollLiveKill(state, ddragon, liveSession, killEvent) {
  if (!liveSession || !killEvent) return null;
  const evId = killEvent.eventId;
  if (liveSession.rolledEventIds.includes(evId)) return null;
  liveSession.rolledEventIds.push(evId);

  const enemyChamp = resolveChampion(ddragon, killEvent.championId, killEvent.championKey);
  if (!enemyChamp) return null;

  const cid = enemyChamp.id;
  if (!liveSession.rollsByChampionId[cid]) {
    const existingEntry = state.roster[cid];
    liveSession.rollsByChampionId[cid] = {
      championId: cid,
      championKey: enemyChamp.key,
      name: enemyChamp.name,
      playerName: killEvent.playerName || 'Adversaire',
      kills: 0,
      alreadyAliveBeforeGame: Boolean(existingEntry && existingEntry.status === 'alive'),
      rolls: [],
      captured: false,
      isShiny: false,
      wasResurrected: false
    };
  }

  const record = liveSession.rollsByChampionId[cid];
  record.kills += 1;
  record.playerName = killEvent.playerName || record.playerName;

  state.totalKillsTracked = (state.totalKillsTracked || 0) + 1;
  liveSession.statsDelta.killsTracked += 1;

  // Already alive before this game OR already captured earlier in this game -> no 2nd life!
  const currentlyAlive = Boolean(state.roster[cid] && state.roster[cid].status === 'alive');
  if (currentlyAlive || record.captured || record.alreadyAliveBeforeGame) {
    saveState(state);
    return {
      type: 'already_alive',
      eventId: evId,
      championId: cid,
      championKey: enemyChamp.key,
      name: enemyChamp.name,
      iconUrl: enemyChamp.iconUrl,
      playerName: record.playerName,
      kills: record.kills,
      alreadyAlive: true,
      captured: false,
      isShiny: false,
      wasResurrected: false,
      nearMiss: false,
      roll: null
    };
  }

  const captureChance = Number(state.settings.captureChance) || 5;
  const nearMissCeiling = captureChance + 3;
  const value = crypto.randomInt(0, 10000) / 100;
  const success = value < captureChance;
  const rollIsShiny = success && value < 1.0;
  const nearMiss = !success && value < nearMissCeiling;
  const rollNumber = record.rolls.length + 1;

  const rollObj = {
    rollNumber,
    value,
    threshold: captureChance,
    success,
    isShiny: rollIsShiny,
    nearMiss,
    rolledLive: true
  };

  record.rolls.push(rollObj);
  state.totalCaptureRolls = (state.totalCaptureRolls || 0) + 1;
  liveSession.statsDelta.captureRolls += 1;

  let wasResurrected = false;
  if (success) {
    if (!(cid in liveSession.preCaptureSnapshots)) {
      liveSession.preCaptureSnapshots[cid] = state.roster[cid]
        ? JSON.parse(JSON.stringify(state.roster[cid]))
        : null;
    }
    const res = upsertCapturedChampion(state, enemyChamp, {
      source: 'kill',
      playerName: record.playerName,
      gameId: 'LIVE',
      killsOnCapture: record.kills,
      runes: null,
      isShiny: rollIsShiny,
      captureRollValue: value
    });
    wasResurrected = res.wasResurrected;
    record.captured = true;
    record.isShiny = rollIsShiny;
    record.wasResurrected = wasResurrected;
    state.totalKillCaptures = (state.totalKillCaptures || 0) + 1;
    liveSession.statsDelta.killCaptures += 1;
  }

  saveState(state);
  return {
    type: success ? (rollIsShiny ? 'shiny' : wasResurrected ? 'resurrected' : 'captured') : nearMiss ? 'nearmiss' : 'miss',
    eventId: evId,
    championId: cid,
    championKey: enemyChamp.key,
    name: enemyChamp.name,
    iconUrl: enemyChamp.iconUrl,
    playerName: record.playerName,
    kills: record.kills,
    alreadyAlive: false,
    captured: success,
    isShiny: rollIsShiny,
    wasResurrected,
    nearMiss,
    roll: rollObj
  };
}

function processMatch(state, ddragon, normalizedMatch, options = {}) {
  const { force = false, ownedChampionKeys = [], liveSession = null } = options;
  const gameId = String(normalizedMatch.gameId);

  if (!force && state.processedGameIds.includes(gameId)) {
    return { skipped: true, reason: 'already_processed' };
  }

  if (normalizedMatch.isCustom && !state.settings.includeCustom && !force) {
    return { skipped: true, reason: 'custom_game' };
  }

  if (normalizedMatch.isCoop && !state.settings.includeCoop && !force) {
    return { skipped: true, reason: 'coop_game' };
  }

  const playedChamp = resolveChampion(ddragon, normalizedMatch.playedChampionId, normalizedMatch.playedChampionKey);
  const playedChampionId = playedChamp?.id || normalizedMatch.playedChampionId || `Champ_${normalizedMatch.playedChampionKey}`;
  const playedChampionName = playedChamp?.name || playedChampionId;

  // Handle remakes: rollback any live rolls from this remake, log in history, no Nuzlocke consequences
  if (normalizedMatch.isRemake && state.settings.ignoreRemakes) {
    if (liveSession) {
      rollbackLiveSession(state, liveSession);
    }
    if (!state.processedGameIds.includes(gameId)) {
      state.processedGameIds.push(gameId);
    }
    const remakeEntry = {
      gameId,
      playedAt: normalizedMatch.gameCreation || Date.now(),
      processedAt: Date.now(),
      queueName: normalizedMatch.queueName || normalizedMatch.gameMode || 'Partie',
      gameDuration: normalizedMatch.gameDuration || 0,
      win: Boolean(normalizedMatch.win),
      isRemake: true,
      playedChampionId,
      playedChampionName,
      kda: normalizedMatch.kda || { kills: 0, deaths: 0, assists: 0 },
      killSource: normalizedMatch.killSource || 'none',
      outcome: {
        championDied: null,
        milestoneUnlock: null,
        killRolls: []
      }
    };
    state.history.unshift(remakeEntry);
    if (state.history.length > 200) state.history.length = 200;
    saveState(state);
    return { skipped: false, matchRecord: remakeEntry };
  }

  const win = Boolean(normalizedMatch.win);
  let championDied = null;
  let milestoneUnlock = null;

  // 1. Apply Win / Defeat rules
  const rosterEntry = state.roster[playedChampionId];
  if (win) {
    state.totalWins += 1;
    state.winStreak += 1;
    if (state.winStreak > state.bestWinStreak) {
      state.bestWinStreak = state.winStreak;
    }
    if (rosterEntry) {
      rosterEntry.gamesPlayed = (rosterEntry.gamesPlayed || 0) + 1;
      rosterEntry.wins = (rosterEntry.wins || 0) + 1;
    }

    // Every N wins -> unlock 1 random champion
    const step = Math.max(1, Number(state.settings.winsPerRandomUnlock) || 5);
    if (state.totalWins % step === 0) {
      const picked = pickRandomUnlockChampion(state, ddragon, ownedChampionKeys);
      if (picked && picked.winner) {
        const { wasResurrected } = upsertCapturedChampion(state, picked.winner, {
          source: 'milestone5',
          playerName: null,
          gameId,
          killsOnCapture: 0,
          runes: null
        });
        state.totalMilestoneUnlocks += 1;
        milestoneUnlock = {
          winNumber: state.totalWins,
          championId: picked.winner.id,
          championKey: picked.winner.key,
          name: picked.winner.name,
          wasResurrected,
          decoys: picked.decoys
        };
      }
    }
  } else {
    state.totalLosses += 1;
    state.winStreak = 0;

    if (rosterEntry && rosterEntry.status === 'alive') {
      const diedNow = Date.now();
      rosterEntry.gamesPlayed = (rosterEntry.gamesPlayed || 0) + 1;
      rosterEntry.losses = (rosterEntry.losses || 0) + 1;
      rosterEntry.status = 'dead';
      rosterEntry.timesLost = (rosterEntry.timesLost || 0) + 1;
      rosterEntry.diedAt = diedNow;
      rosterEntry.diedInGameId = gameId;
      rosterEntry.deathDetails = {
        kda: normalizedMatch.kda || { kills: 0, deaths: 0, assists: 0 },
        queueName: normalizedMatch.queueName || normalizedMatch.gameMode || 'Partie',
        gameDuration: normalizedMatch.gameDuration || 0,
        diedAt: diedNow
      };

      championDied = {
        championId: rosterEntry.championId,
        name: rosterEntry.name,
        nickname: rosterEntry.nickname || '',
        isShiny: Boolean(rosterEntry.isShiny),
        wins: rosterEntry.wins || 0,
        losses: rosterEntry.losses || 0,
        capturedAt: rosterEntry.capturedAt || null,
        diedAt: diedNow,
        kda: normalizedMatch.kda || { kills: 0, deaths: 0, assists: 0 },
        queueName: normalizedMatch.queueName || normalizedMatch.gameMode || 'Partie',
        gameDuration: normalizedMatch.gameDuration || 0
      };
    }
  }

  // 2. Apply Kill Capture Rolls (5% per kill on each enemy champion, even on defeat if enabled)
  // Reconcile seamlessly with any kills already rolled live during the match (no double-rolling!)
  const shouldRollCaptures = win || Boolean(state.settings.captureOnDefeat);
  const captureChance = Number(state.settings.captureChance) || 5;
  const killRolls = [];

  if (!shouldRollCaptures && liveSession) {
    rollbackLiveSession(state, liveSession);
  }

  if (shouldRollCaptures && Array.isArray(normalizedMatch.enemyKills)) {
    for (const ek of normalizedMatch.enemyKills) {
      const kills = Number(ek.kills) || 0;
      if (kills <= 0) continue;

      const enemyChamp = resolveChampion(ddragon, ek.championId, ek.championKey);
      if (!enemyChamp) continue;

      const formattedRunes = formatRunes(ddragon, ek.rawRunes);
      const preRolled = liveSession?.rollsByChampionId?.[enemyChamp.id] || null;

      if (preRolled) {
        // Kills already rolled live! Only roll delta kills if Nexus exploded right after a kill
        const extraKills = Math.max(0, kills - (preRolled.kills || 0));
        if (extraKills > 0) {
          state.totalKillsTracked += extraKills;
        }

        if (preRolled.alreadyAliveBeforeGame) {
          killRolls.push({
            championId: enemyChamp.id,
            championKey: enemyChamp.key,
            name: enemyChamp.name,
            playerName: ek.playerName || preRolled.playerName || 'Adversaire',
            kills,
            alreadyAlive: true,
            rolls: [],
            captured: false,
            isShiny: false,
            wasResurrected: false,
            capturedLive: false,
            runes: formattedRunes
          });
          continue;
        }

        const rolls = [...(preRolled.rolls || [])];
        let captured = Boolean(preRolled.captured);
        let isShiny = Boolean(preRolled.isShiny);
        let wasResurrected = Boolean(preRolled.wasResurrected);
        let capturedLive = captured;
        let winningRollValue = rolls.find((r) => r.success)?.value ?? null;
        const nearMissCeiling = captureChance + 3;

        // If already captured live, enrich its roster entry with official enemy runes + gameId!
        if (captured && state.roster[enemyChamp.id]) {
          state.roster[enemyChamp.id].capturedInGameId = gameId;
          state.roster[enemyChamp.id].capturedFromPlayer = ek.playerName || preRolled.playerName || state.roster[enemyChamp.id].capturedFromPlayer;
          state.roster[enemyChamp.id].killsOnCapture = kills;
          if (formattedRunes) state.roster[enemyChamp.id].runes = formattedRunes;
        } else if (!captured && extraKills > 0) {
          // Roll only the missed delta kills
          for (let i = 0; i < extraKills; i++) {
            const value = crypto.randomInt(0, 10000) / 100;
            const success = value < captureChance;
            const rollIsShiny = success && value < 1.0;
            const nearMiss = !success && value < nearMissCeiling;
            state.totalCaptureRolls += 1;
            rolls.push({
              rollNumber: rolls.length + 1,
              value,
              threshold: captureChance,
              success,
              isShiny: rollIsShiny,
              nearMiss
            });
            if (success) {
              captured = true;
              isShiny = rollIsShiny;
              winningRollValue = value;
              const res = upsertCapturedChampion(state, enemyChamp, {
                source: 'kill',
                playerName: ek.playerName || preRolled.playerName || 'Adversaire',
                gameId,
                killsOnCapture: kills,
                runes: formattedRunes,
                isShiny,
                captureRollValue: winningRollValue
              });
              wasResurrected = res.wasResurrected;
              state.totalKillCaptures += 1;
              break;
            }
          }
        }

        killRolls.push({
          championId: enemyChamp.id,
          championKey: enemyChamp.key,
          name: enemyChamp.name,
          playerName: ek.playerName || preRolled.playerName || 'Adversaire',
          kills,
          alreadyAlive: false,
          rolls,
          captured,
          isShiny,
          wasResurrected,
          capturedLive,
          runes: formattedRunes
        });
        continue;
      }

      // Standard post-game rolling (for matches not tracked live or manual imports)
      state.totalKillsTracked += kills;

      const currentEntry = state.roster[enemyChamp.id];
      const alreadyAlive = Boolean(currentEntry && currentEntry.status === 'alive');

      if (alreadyAlive) {
        killRolls.push({
          championId: enemyChamp.id,
          championKey: enemyChamp.key,
          name: enemyChamp.name,
          playerName: ek.playerName || 'Adversaire',
          kills,
          alreadyAlive: true,
          rolls: [],
          captured: false,
          isShiny: false,
          wasResurrected: false,
          capturedLive: false,
          runes: formattedRunes
        });
        continue;
      }

      const rolls = [];
      let captured = false;
      let isShiny = false;
      let winningRollValue = null;
      const nearMissCeiling = captureChance + 3;

      for (let i = 1; i <= kills; i++) {
        // Precise 0.00 - 99.99 roll
        const value = crypto.randomInt(0, 10000) / 100;
        const success = value < captureChance;
        const rollIsShiny = success && value < 1.0;
        const nearMiss = !success && value < nearMissCeiling;
        state.totalCaptureRolls += 1;
        rolls.push({
          rollNumber: i,
          value,
          threshold: captureChance,
          success,
          isShiny: rollIsShiny,
          nearMiss
        });
        if (success) {
          captured = true;
          isShiny = rollIsShiny;
          winningRollValue = value;
          break; // No extra lives: stop rolling for this champion once captured!
        }
      }

      let wasResurrected = false;
      if (captured) {
        const res = upsertCapturedChampion(state, enemyChamp, {
          source: 'kill',
          playerName: ek.playerName || 'Adversaire',
          gameId,
          killsOnCapture: kills,
          runes: formattedRunes,
          isShiny,
          captureRollValue: winningRollValue
        });
        wasResurrected = res.wasResurrected;
        state.totalKillCaptures += 1;
      }

      killRolls.push({
        championId: enemyChamp.id,
        championKey: enemyChamp.key,
        name: enemyChamp.name,
        playerName: ek.playerName || 'Adversaire',
        kills,
        alreadyAlive: false,
        rolls,
        captured,
        isShiny,
        wasResurrected,
        capturedLive: false,
        runes: formattedRunes
      });
    }
  }

  if (!state.processedGameIds.includes(gameId)) {
    state.processedGameIds.push(gameId);
  }

  const matchRecord = {
    gameId,
    playedAt: normalizedMatch.gameCreation || Date.now(),
    processedAt: Date.now(),
    queueName: normalizedMatch.queueName || normalizedMatch.gameMode || 'Partie',
    gameDuration: normalizedMatch.gameDuration || 0,
    win,
    isRemake: false,
    playedChampionId,
    playedChampionName,
    kda: normalizedMatch.kda || { kills: 0, deaths: 0, assists: 0 },
    killSource: normalizedMatch.killSource || 'timeline',
    outcome: {
      championDied,
      milestoneUnlock,
      killRolls
    }
  };

  state.history.unshift(matchRecord);
  if (state.history.length > 200) {
    state.history.length = 200;
  }

  saveState(state);
  return { skipped: false, matchRecord };
}

function buildSimulatedMatch(state, ddragon, { win, playedChampionId, enemyKills }) {
  const aliveList = Object.values(state.roster).filter((c) => c.status === 'alive');
  const played =
    getChampionById(ddragon, playedChampionId) ||
    (aliveList[0] ? getChampionById(ddragon, aliveList[0].championId) : null) ||
    getChampionById(ddragon, 'MissFortune');

  // Sample realistic runes for simulated captures
  const sampleRunePages = [
    {
      primaryStyleId: 8000,
      subStyleId: 8200,
      primaryPerkIds: [8005, 9111, 9104, 8014],
      subPerkIds: [8226, 8233],
      statPerkIds: [5005, 5008, 5011]
    },
    {
      primaryStyleId: 8100,
      subStyleId: 8200,
      primaryPerkIds: [8112, 8126, 8138, 8106],
      subPerkIds: [8226, 8210],
      statPerkIds: [5008, 5008, 5001]
    },
    {
      primaryStyleId: 8000,
      subStyleId: 8400,
      primaryPerkIds: [8010, 9111, 9105, 8299],
      subPerkIds: [8473, 8451],
      statPerkIds: [5005, 5008, 5001]
    },
    {
      primaryStyleId: 8200,
      subStyleId: 8300,
      primaryPerkIds: [8229, 8226, 8210, 8237],
      subPerkIds: [8345, 8347],
      statPerkIds: [5007, 5008, 5011]
    }
  ];

  const fakeEnemyNames = ['FakerSmurf#EUW', 'ZedDiff#FR1', 'TopGapEnjoyer#EUW', 'MidOrFeed#404', 'KennenMain#SPL'];

  let killsList = [];
  if (Array.isArray(enemyKills) && enemyKills.length > 0) {
    killsList = enemyKills
      .map((ek, idx) => {
        const champ = resolveChampion(ddragon, ek.championId, ek.championKey);
        if (!champ || !Number(ek.kills)) return null;
        return {
          championId: champ.id,
          championKey: champ.key,
          kills: Number(ek.kills),
          playerName: ek.playerName || fakeEnemyNames[idx % fakeEnemyNames.length],
          rawRunes: ek.rawRunes || sampleRunePages[idx % sampleRunePages.length]
        };
      })
      .filter(Boolean);
  } else {
    // Pick 3 random enemies
    const pool = ddragon.championsList.filter((c) => c.id !== played?.id);
    for (let i = 0; i < 3 && pool.length > 0; i++) {
      const idx = crypto.randomInt(0, pool.length);
      const enemy = pool.splice(idx, 1)[0];
      killsList.push({
        championId: enemy.id,
        championKey: enemy.key,
        kills: crypto.randomInt(1, 5),
        playerName: fakeEnemyNames[i % fakeEnemyNames.length],
        rawRunes: sampleRunePages[i % sampleRunePages.length]
      });
    }
  }

  const totalKills = killsList.reduce((acc, k) => acc + k.kills, 0);

  return {
    gameId: `SIM_${Date.now()}_${crypto.randomInt(100, 999)}`,
    platformId: 'SIM',
    gameCreation: Date.now(),
    gameDuration: crypto.randomInt(1200, 2200),
    queueId: 420,
    queueName: 'Simulation / Manuel',
    gameMode: 'CLASSIC',
    isRemake: false,
    isCustom: false,
    isCoop: false,
    win: Boolean(win),
    playedChampionId: played?.id || 'MissFortune',
    playedChampionKey: played?.key || 21,
    kda: {
      kills: totalKills,
      deaths: win ? crypto.randomInt(1, 5) : crypto.randomInt(5, 11),
      assists: crypto.randomInt(2, 12)
    },
    killSource: 'manual',
    enemyKills: killsList
  };
}

function computeNemesisList(state) {
  const failedByChamp = {};
  for (const m of state?.history || []) {
    for (const kr of m.outcome?.killRolls || []) {
      if (kr.alreadyAlive) continue;
      const cid = kr.championId;
      for (const r of kr.rolls || []) {
        if (!r.success) {
          if (!failedByChamp[cid]) {
            failedByChamp[cid] = { championId: cid, name: kr.name, failedRolls: 0, bestAttempt: 999 };
          }
          failedByChamp[cid].failedRolls += 1;
          const val = Number(r.value);
          if (val < failedByChamp[cid].bestAttempt) failedByChamp[cid].bestAttempt = val;
        }
      }
    }
  }
  const roster = state?.roster || {};
  return Object.values(failedByChamp)
    .filter((item) => roster[item.championId]?.status !== 'alive')
    .sort((a, b) => b.failedRolls - a.failedRolls || a.bestAttempt - b.bestAttempt);
}

module.exports = {
  DEFAULT_SETTINGS,
  createInitialState,
  loadState,
  saveState,
  createLiveSession,
  rollbackLiveSession,
  rollLiveKill,
  processMatch,
  upsertCapturedChampion,
  buildSimulatedMatch,
  computeNemesisList
};
