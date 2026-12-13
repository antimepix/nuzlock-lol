(() => {
  const App = {
    state: null,
    status: null,
    ddragon: null,
    championsById: {},
    activeTab: 'box',
    searchQuery: '',
    roleFilter: '',
    revealQueue: [],
    isRevealOpen: false
  };

  // ---------- Subtle Web Audio Synth Effects ----------
  function playTone(type) {
    if (!App.state?.settings?.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const beep = (freq, start, duration, wave = 'triangle', gainVal = 0.08) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now + start);
        gain.gain.setValueAtTime(gainVal, now + start);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + start);
        osc.stop(now + start + duration);
      };

      if (type === 'capture') {
        beep(523.25, 0, 0.14, 'triangle', 0.1);
        beep(659.25, 0.11, 0.14, 'triangle', 0.1);
        beep(783.99, 0.22, 0.18, 'triangle', 0.11);
        beep(1046.5, 0.34, 0.48, 'triangle', 0.13);
        beep(523.25, 0.34, 0.45, 'sine', 0.08);
      } else if (type === 'throw') {
        beep(300, 0, 0.09, 'sine', 0.07);
        beep(480, 0.07, 0.12, 'sine', 0.07);
        beep(720, 0.15, 0.16, 'triangle', 0.06);
      } else if (type === 'wobble') {
        beep(240, 0, 0.08, 'sine', 0.06);
        beep(310, 0.08, 0.09, 'sine', 0.05);
      } else if (type === 'click') {
        beep(880, 0, 0.09, 'triangle', 0.11);
        beep(1318.5, 0.07, 0.18, 'triangle', 0.11);
      } else if (type === 'shiny') {
        beep(783.99, 0, 0.12, 'sine', 0.09);
        beep(987.77, 0.08, 0.12, 'sine', 0.09);
        beep(1174.66, 0.16, 0.14, 'triangle', 0.1);
        beep(1567.98, 0.24, 0.24, 'triangle', 0.12);
        beep(2093.0, 0.36, 0.55, 'sine', 0.11);
      } else if (type === 'nearmiss') {
        beep(440, 0, 0.1, 'triangle', 0.07);
        beep(370, 0.11, 0.22, 'triangle', 0.06);
      } else if (type === 'death') {
        beep(220, 0, 0.32, 'sawtooth', 0.06);
        beep(196, 0.26, 0.35, 'sawtooth', 0.055);
        beep(146.83, 0.52, 0.65, 'sawtooth', 0.065);
      } else if (type === 'milestone') {
        beep(440, 0, 0.12);
        beep(554.37, 0.1, 0.12);
        beep(659.25, 0.2, 0.15);
        beep(880, 0.32, 0.45);
      }
    } catch {
      // Ignore autoplay restrictions
    }
  }

  // ---------- Helpers ----------
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDate(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function champAsset(championId) {
    return (
      App.championsById[championId] || {
        id: championId,
        name: championId,
        title: '',
        tags: [],
        iconUrl: '',
        splashUrl: ''
      }
    );
  }

  function showToast(message, variant = 'info') {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${variant}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 220);
    }, 3600);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Erreur HTTP ${res.status}`);
    }
    return data;
  }

  function openModal(id) {
    document.getElementById(id)?.classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
    if (id === 'revealModal') {
      App.isRevealOpen = false;
      if (App.revealQueue.length > 0) {
        setTimeout(() => showNextReveal(), 250);
      }
    }
  }

  // ---------- Rendering ----------
  function renderStatus() {
    const st = App.status;
    if (!st) return;

    const pill = document.getElementById('lcuPill');
    const pillText = document.getElementById('lcuPillText');

    if (st.lcuConnected) {
      pill.classList.remove('disconnected');
      pill.classList.add('connected');
      const who = st.summoner?.riotId || 'Client LoL connecté';
      const phaseLabel = st.gameflowPhase && st.gameflowPhase !== 'None' ? ` (${st.gameflowPhase})` : '';
      pillText.textContent = `LoL connecté : ${who}${phaseLabel}`;
    } else {
      pill.classList.remove('connected');
      pill.classList.add('disconnected');
      pillText.textContent = 'Client LoL non détecté (auto-détection active)';
    }

    // Live game banner
    const liveBanner = document.getElementById('liveBanner');
    if (st.liveGame && st.liveGame.active) {
      liveBanner.classList.remove('hidden');
      const champ = champAsset(st.liveGame.playedChampionId);
      const img = document.getElementById('liveChampImg');
      img.src = champ.iconUrl || '';
      img.alt = st.liveGame.playedChampionName || '';
      document.getElementById('liveTitle').textContent = `Partie en cours : ${st.liveGame.playedChampionName || 'Champion'}`;
      const sc = st.liveGame.scores || { kills: 0, deaths: 0, assists: 0 };
      document.getElementById('liveMeta').textContent = `${formatDuration(st.liveGame.gameTime)} • ${sc.kills}/${sc.deaths}/${sc.assists} • Suivi des kills en direct`;

      const killsList = document.getElementById('liveKillsList');
      const enemyKills = st.liveGame.enemyKills || [];
      const liveRollsByChamp = st.liveGame.liveRollsByChamp || {};
      if (enemyKills.length === 0) {
        killsList.innerHTML = `<span class="live-kills-empty">Aucun kill sur ennemi pour le moment...</span>`;
      } else {
        const chance = App.state?.settings?.captureChance || 5;
        killsList.innerHTML = enemyKills
          .map((ek) => {
            const c = champAsset(ek.championId);
            const liveRec = liveRollsByChamp[ek.championId] || null;
            let statusBadge = `<span style="color: var(--cyan);">(${ek.kills} tirage${ek.kills > 1 ? 's' : ''} à ${chance}%)</span>`;
            if (liveRec) {
              if (liveRec.captured) {
                statusBadge = liveRec.isShiny
                  ? `<span style="color: #fde047; font-weight:800;">✨ SHINY CAPTURÉ !</span>`
                  : `<span style="color: var(--cyan); font-weight:800;">🎯 CAPTURÉ EN DIRECT !</span>`;
              } else if (liveRec.alreadyAliveBeforeGame) {
                statusBadge = `<span style="color: var(--text-muted);">(Déjà vivant)</span>`;
              } else if (liveRec.rolls?.length > 0) {
                const last = liveRec.rolls[liveRec.rolls.length - 1];
                statusBadge = last.nearMiss
                  ? `<span style="color: #fde68a;">(${Number(last.value).toFixed(1)}% 😱)</span>`
                  : `<span style="color: var(--text-muted);">(dernier : ${Number(last.value).toFixed(1)}% ✗)</span>`;
              }
            }
            return `
              <div class="live-kill-chip" title="${esc(ek.playerName)}" style="${liveRec?.captured ? 'border-color: var(--cyan); box-shadow: 0 0 12px rgba(10,200,185,0.4);' : ''}">
                ${c.iconUrl ? `<img src="${esc(c.iconUrl)}" alt="" />` : ''}
                <span>${esc(c.name || ek.championName)} &times;${ek.kills}</span>
                ${statusBadge}
              </div>
            `;
          })
          .join('');
      }
    } else {
      liveBanner.classList.add('hidden');
    }
  }

  function renderStats() {
    if (!App.state || !App.ddragon) return;
    const rosterList = Object.values(App.state.roster || {});
    const alive = rosterList.filter((c) => c.status === 'alive');
    const dead = rosterList.filter((c) => c.status === 'dead');

    const totalChamps = App.ddragon.championsList.length;
    const wins = App.state.totalWins || 0;
    const losses = App.state.totalLosses || 0;
    const totalGames = wins + losses;
    const winrate = totalGames > 0 ? Math.round((wins / totalGames) * 100) : 0;

    document.getElementById('statAlive').textContent = alive.length;
    document.getElementById('statTotalChamps').textContent = `/ ${totalChamps}`;
    document.getElementById('statDead').textContent = dead.length;
    document.getElementById('statRecord').textContent = `${wins}V - ${losses}D`;
    document.getElementById('statWinrate').textContent = `${winrate}%`;
    document.getElementById('statStreak').textContent = `Série : ${App.state.winStreak || 0} • Record : ${App.state.bestWinStreak || 0}`;

    // Milestone progress
    const step = Math.max(1, Number(App.state.settings?.winsPerRandomUnlock) || 5);
    const mod = wins % step;
    const remaining = step - mod;
    const pipsEl = document.getElementById('milestonePips');
    pipsEl.innerHTML = Array.from({ length: step }, (_, idx) => `<span class="pip ${idx < mod ? 'filled' : ''}"></span>`).join('');
    document.getElementById('statMilestoneText').textContent =
      remaining === 1
        ? 'Plus que 1 victoire avant 1 champion aléatoire !'
        : `Encore ${remaining} victoires avant 1 champion aléatoire`;

    document.getElementById('statCaptures').textContent = App.state.totalKillCaptures || 0;
    document.getElementById('statRolls').textContent = `/ ${App.state.totalCaptureRolls || 0} tirages`;
    document.getElementById('statKillsTracked').textContent = `${App.state.totalKillsTracked || 0} kills analysés`;

    // Tab counts
    const shinyCount = rosterList.filter((c) => c.isShiny).length;
    document.getElementById('tabCountBox').textContent = alive.length;
    document.getElementById('tabCountDead').textContent = dead.length;
    document.getElementById('tabCountAll').textContent = totalChamps;
    document.getElementById('tabCountHistory').textContent = (App.state.history || []).length;
    const shinyBadge = document.getElementById('tabCountShiny');
    if (shinyBadge) shinyBadge.textContent = `✨ ${shinyCount}`;

    // Wipeout banner
    const wipeout = document.getElementById('wipeoutBanner');
    if (alive.length === 0) {
      wipeout.classList.remove('hidden');
    } else {
      wipeout.classList.add('hidden');
    }
  }

  function matchesFilters(champObj, rosterEntry) {
    const q = App.searchQuery.trim().toLowerCase();
    if (q) {
      const hay = `${champObj.name} ${champObj.id} ${rosterEntry?.nickname || ''} ${rosterEntry?.capturedFromPlayer || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (App.roleFilter) {
      if (!(champObj.tags || []).includes(App.roleFilter)) return false;
    }
    return true;
  }

  function sourceBadgeHtml(entry) {
    if (entry.status === 'dead') {
      return `<span class="source-pill dead">💀 PERDU (${entry.timesLost || 1}x)</span>`;
    }
    if (entry.source === 'starter') return `<span class="source-pill starter">★ STARTER</span>`;
    if (entry.source === 'rescue') return `<span class="source-pill starter">🛟 STARTER SECOURS</span>`;
    if (entry.source === 'kill') return `<span class="source-pill kill">🎯 CAPTURÉ 5%</span>`;
    if (entry.source === 'milestone5') return `<span class="source-pill milestone5">🎁 5 VICTOIRES</span>`;
    return `<span class="source-pill manual">✎ MANUEL</span>`;
  }

  function getDeathInfo(entry) {
    if (entry.deathDetails) return entry.deathDetails;
    if (entry.diedInGameId) {
      const m = (App.state.history || []).find((h) => h.gameId === entry.diedInGameId);
      if (m) {
        return {
          kda: m.kda || { kills: 0, deaths: 0, assists: 0 },
          queueName: m.queueName || 'Partie',
          gameDuration: m.gameDuration || 0,
          diedAt: entry.diedAt || m.playedAt
        };
      }
    }
    return null;
  }

  function renderRollChipHtml(r, animatedDelayMs = null) {
    const threshold = Number(r.threshold || App.state?.settings?.captureChance || 5);
    const isShiny = Boolean(r.isShiny || (r.success && Number(r.value) < 1));
    const isNearMiss = Boolean(r.nearMiss || (!r.success && Number(r.value) >= threshold && Number(r.value) < threshold + 3));
    const classes = ['roll-chip'];
    if (animatedDelayMs !== null) classes.push('animated');
    if (isShiny) classes.push('shiny');
    else if (r.success) classes.push('hit');
    else if (isNearMiss) classes.push('near-miss');

    const icon = isShiny ? '✨' : r.success ? '✓' : isNearMiss ? '😱' : '✗';
    const styleAttr = animatedDelayMs !== null ? ` style="animation-delay:${animatedDelayMs}ms"` : '';
    const titleAttr = isShiny
      ? 'Capture SHINY (< 1%) !'
      : isNearMiss
      ? 'SI PROCHE ! Juste au-dessus du seuil !'
      : '';
    return `<span class="${classes.join(' ')}"${styleAttr}${titleAttr ? ` title="${titleAttr}"` : ''}>#${r.rollNumber}: ${Number(r.value).toFixed(1)}% ${icon}</span>`;
  }

  function renderChampionCard(entry) {
    const c = champAsset(entry.championId);
    const isDead = entry.status === 'dead';
    const isShiny = Boolean(entry.isShiny);
    const keystone = entry.runes?.primaryPerks?.[0];
    const subStyle = entry.runes?.subStyle;

    let originText = 'Champion de départ';
    if (entry.source === 'rescue') {
      originText = 'Starter de secours (run continuée)';
    } else if (entry.source === 'kill') {
      originText = entry.capturedFromPlayer
        ? `Pris à ${entry.capturedFromPlayer}`
        : 'Capturé sur un kill (5%)';
    } else if (entry.source === 'milestone5') {
      originText = 'Débloqué au palier 5 victoires';
    } else if (entry.source === 'manual') {
      originText = 'Ajouté manuellement';
    }

    const deathInfo = isDead ? getDeathInfo(entry) : null;
    const tombBlock = isDead
      ? `
        ${
          deathInfo
            ? `<div class="tomb-meta">💀 Tombé en ${esc(deathInfo.queueName)} (${deathInfo.kda?.kills ?? 0}/${deathInfo.kda?.deaths ?? 0}/${deathInfo.kda?.assists ?? 0}) &bull; ${formatDate(deathInfo.diedAt)}</div>`
            : ''
        }
        ${entry.epitaph ? `<div class="tomb-epitaph">« ${esc(entry.epitaph)} »</div>` : ''}
      `
      : '';

    const runesFooter = keystone
      ? `
        <div class="mini-runes-icons">
          ${keystone.iconUrl ? `<img class="mini-keystone" src="${esc(keystone.iconUrl)}" alt="${esc(keystone.name)}" title="${esc(keystone.name)}" />` : ''}
          ${subStyle?.iconUrl ? `<img class="mini-substyle" src="${esc(subStyle.iconUrl)}" alt="${esc(subStyle.name)}" title="${esc(subStyle.name)}" />` : ''}
          <span class="mini-runes-label">${esc(keystone.name)}</span>
        </div>
        <span class="free-runes-tag">Libre</span>
      `
      : `
        <span class="mini-runes-label">Runes de ta préférence</span>
        <span class="free-runes-tag">Runes libres</span>
      `;

    return `
      <article class="champ-card ${isDead ? 'dead' : ''} ${isShiny ? 'shiny' : ''}" data-open-champ="${esc(entry.championId)}">
        <div class="champ-card-banner">
          <img class="champ-card-art" src="${esc(c.splashUrl)}" alt="${esc(c.name)}" loading="lazy" />
          <div class="champ-card-gradient"></div>
          ${sourceBadgeHtml(entry)}
          <span class="record-pill">${entry.wins || 0}V - ${entry.losses || 0}D</span>
          ${isShiny ? `<span class="shiny-pill">✨ SHINY</span>` : ''}
        </div>
        <div class="champ-card-body">
          <div class="champ-name-row">
            <div class="champ-name">${esc(c.name)}</div>
            ${entry.nickname ? `<div class="champ-nickname">"${esc(entry.nickname)}"</div>` : ''}
          </div>
          <div class="champ-origin-meta">${esc(originText)}</div>
          ${tombBlock}
          <div class="mini-runes-bar">
            ${runesFooter}
          </div>
        </div>
      </article>
    `;
  }

  function renderBox() {
    const grid = document.getElementById('boxGrid');
    const alive = Object.values(App.state.roster || {})
      .filter((e) => e.status === 'alive')
      .sort((a, b) => {
        if (a.source === 'starter') return -1;
        if (b.source === 'starter') return 1;
        return (b.capturedAt || 0) - (a.capturedAt || 0);
      })
      .filter((e) => matchesFilters(champAsset(e.championId), e));

    const allAliveCount = Object.values(App.state.roster || {}).filter((e) => e.status === 'alive').length;

    if (alive.length === 0) {
      if (allAliveCount === 0) {
        grid.innerHTML = `
          <div class="empty-state">
            <h3>💀 Plus aucun champion vivant dans ta Box</h3>
            <p style="margin-bottom: 14px;">Tu peux reprendre un nouveau starter pour continuer ta run sans perdre tes stats !</p>
            <button id="btnEmptyBoxRescue" class="btn btn-gold">🛟 Reprendre un Starter</button>
          </div>
        `;
        const btn = document.getElementById('btnEmptyBoxRescue');
        if (btn) btn.onclick = openRescueModal;
      } else {
        grid.innerHTML = `
          <div class="empty-state">
            <h3>Aucun champion jouable ne correspond à ta recherche</h3>
            <p>Efface le filtre ou la recherche pour revoir tes champions.</p>
          </div>
        `;
      }
      return;
    }

    grid.innerHTML = alive.map(renderChampionCard).join('');
  }

  function renderGraveyard() {
    const grid = document.getElementById('graveyardGrid');
    const dead = Object.values(App.state.roster || {})
      .filter((e) => e.status === 'dead')
      .sort((a, b) => (b.diedAt || 0) - (a.diedAt || 0))
      .filter((e) => matchesFilters(champAsset(e.championId), e));

    if (dead.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>Le Cimetière est vide ✨</h3>
          <p>Aucun champion perdu pour le moment. Bonne chance pour la suite de ta run !</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = dead.map(renderChampionCard).join('');
  }

  function renderPokedex() {
    const grid = document.getElementById('pokedexGrid');
    const roster = App.state.roster || {};
    const list = App.ddragon.championsList.filter((c) => matchesFilters(c, roster[c.id]));

    grid.innerHTML = list
      .map((c) => {
        const entry = roster[c.id];
        const status = entry ? entry.status : 'locked';
        const isShiny = Boolean(entry?.isShiny);
        const badge = isShiny ? '✨' : status === 'alive' ? '✅' : status === 'dead' ? '💀' : '';
        return `
          <div class="dex-tile ${status} ${isShiny ? 'shiny' : ''}" data-open-champ="${esc(c.id)}" title="${esc(c.name)} (${isShiny ? 'Shiny ' : ''}${status === 'alive' ? 'Jouable' : status === 'dead' ? 'Cimetière' : 'Non capturé'})">
            ${badge ? `<span class="dex-status-badge">${badge}</span>` : ''}
            <img src="${esc(c.iconUrl)}" alt="${esc(c.name)}" loading="lazy" />
            <div class="dex-name">${esc(c.name)}</div>
          </div>
        `;
      })
      .join('');
  }

  function renderHistory() {
    const container = document.getElementById('historyList');
    const history = App.state.history || [];

    if (history.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Aucune partie enregistrée</h3>
          <p>Lance une partie sur League of Legends (ou clique sur "Simuler / Manuel" en haut) pour voir tes tirages de capture ici !</p>
        </div>
      `;
      return;
    }

    container.innerHTML = history
      .map((m) => {
        const played = champAsset(m.playedChampionId);
        const cls = m.isRemake ? 'remake' : m.win ? 'win' : 'loss';
        const tagText = m.isRemake ? 'REMAKE' : m.win ? 'VICTOIRE' : 'DÉFAITE';

        const eventsHtml = [];
        if (m.outcome?.championDied) {
          eventsHtml.push(`
            <div class="event-line death">
              <span>💀 <strong>${esc(m.outcome.championDied.name)}</strong> est mort suite à la défaite et rejoint le Cimetière.</span>
            </div>
          `);
        }
        if (m.outcome?.milestoneUnlock) {
          const mu = m.outcome.milestoneUnlock;
          eventsHtml.push(`
            <div class="event-line milestone">
              <span>🎁 <strong>Palier ${mu.winNumber} victoires !</strong> Champion aléatoire ${mu.wasResurrected ? 'regagné' : 'débloqué'} : <strong>${esc(mu.name)}</strong></span>
            </div>
          `);
        }

        for (const kr of m.outcome?.killRolls || []) {
          const ec = champAsset(kr.championId);
          if (kr.alreadyAlive) {
            eventsHtml.push(`
              <div class="event-line">
                <span>⚔️ <strong>${esc(ec.name)}</strong> (${kr.kills} kill${kr.kills > 1 ? 's' : ''}) — <em>Déjà vivant dans ta Box (pas de 2e vie)</em></span>
              </div>
            `);
          } else {
            const chips = (kr.rolls || []).map((r) => renderRollChipHtml(r)).join('');
            eventsHtml.push(`
              <div class="event-line ${kr.captured ? 'captured' : ''}">
                <span>
                  ${kr.isShiny ? '✨' : kr.captured ? '🎯' : '⚔️'}
                  <strong>${esc(ec.name)}</strong>
                  <span style="color: var(--text-muted);">(${esc(kr.playerName)} • ${kr.kills} kill${kr.kills > 1 ? 's' : ''})</span>
                  ${
                    kr.captured
                      ? kr.isShiny
                        ? ' — <strong style="color:#fde047;">SHINY CAPTURÉ !</strong>'
                        : kr.wasResurrected
                        ? ' — <strong>REGAGNÉ !</strong>'
                        : ' — <strong>CAPTURÉ !</strong>'
                      : ''
                  }
                </span>
                <div class="roll-chips">${chips}</div>
              </div>
            `);
          }
        }

        if (eventsHtml.length === 0 && !m.isRemake) {
          eventsHtml.push(
            `<div class="event-line"><span style="color: var(--text-muted);">Aucun kill enregistré sur les champions ennemis dans cette partie.</span></div>`
          );
        }

        return `
          <div class="history-card ${cls}">
            <div class="history-head">
              <div class="history-main">
                ${played.iconUrl ? `<img class="history-champ-img" src="${esc(played.iconUrl)}" alt="${esc(played.name)}" />` : ''}
                <div>
                  <div>
                    <span class="history-result-tag ${cls}">${tagText}</span>
                    <strong style="margin-left: 8px; font-size: 1rem;">${esc(played.name)}</strong>
                    <span style="margin-left: 8px; color: var(--gold); font-weight: 700;">${m.kda?.kills ?? 0}/${m.kda?.deaths ?? 0}/${m.kda?.assists ?? 0}</span>
                  </div>
                  <div class="history-sub">${esc(m.queueName)} &bull; ${formatDuration(m.gameDuration)} &bull; ${formatDate(m.playedAt)}</div>
                </div>
              </div>
            </div>
            <div class="history-events">${eventsHtml.join('')}</div>
          </div>
        `;
      })
      .join('');
  }

  function renderRngStats() {
    const root = document.getElementById('rngStatsRoot');
    if (!root || !App.state || !App.ddragon) return;

    const chance = Number(App.state.settings?.captureChance || 5);
    const p = Math.min(1, Math.max(0.001, chance / 100));
    const totalRolls = App.state.totalCaptureRolls || 0;
    const totalCaptures = App.state.totalKillCaptures || 0;
    const expected = totalRolls * p;
    const diff = totalCaptures - expected;

    // Scan history for detailed roll stats & Nemesis tracking
    let bestRoll = null;
    let closestMiss = null;
    let nearMissCount = 0;
    const failedByChamp = {};

    for (const m of App.state.history || []) {
      for (const kr of m.outcome?.killRolls || []) {
        if (kr.alreadyAlive) continue;
        const cid = kr.championId;
        for (const r of kr.rolls || []) {
          const val = Number(r.value);
          const thr = Number(r.threshold || chance);
          if (!bestRoll || val < bestRoll.value) {
            bestRoll = { value: val, championId: cid, name: kr.name, success: Boolean(r.success) };
          }
          if (!r.success) {
            if (val >= thr && val < thr + 3) {
              nearMissCount += 1;
            }
            if (!closestMiss || val < closestMiss.value) {
              closestMiss = { value: val, championId: cid, name: kr.name, threshold: thr };
            }
            if (!failedByChamp[cid]) {
              failedByChamp[cid] = { championId: cid, name: kr.name, failedRolls: 0, bestAttempt: 999 };
            }
            failedByChamp[cid].failedRolls += 1;
            if (val < failedByChamp[cid].bestAttempt) failedByChamp[cid].bestAttempt = val;
          }
        }
      }
    }

    // Filter Nemesis to champions NOT currently alive in roster
    const roster = App.state.roster || {};
    const nemesisCandidates = Object.values(failedByChamp)
      .filter((item) => roster[item.championId]?.status !== 'alive')
      .sort((a, b) => b.failedRolls - a.failedRolls || a.bestAttempt - b.bestAttempt);

    const topNemesis = nemesisCandidates[0] || null;
    const shinyChamps = Object.values(roster).filter((c) => c.isShiny);

    // Luck gauge position (0% = super unlucky, 50% = neutral, 100% = super lucky)
    let gaugePct = 50;
    let verdictText = 'En attente de tirages';
    let verdictClass = 'neutral';

    if (totalRolls > 0) {
      const stdDev = Math.max(0.8, Math.sqrt(totalRolls * p * (1 - p)));
      const z = diff / stdDev;
      gaugePct = Math.max(6, Math.min(94, 50 + z * 20));
      if (z >= 1.3) {
        verdictText = '✨ Béni par RNGesus';
        verdictClass = 'lucky';
      } else if (z >= 0.4) {
        verdictText = '🍀 Plutôt chanceux';
        verdictClass = 'lucky';
      } else if (z <= -1.3) {
        verdictText = '💀 Maudit par Riot';
        verdictClass = 'unlucky';
      } else if (z <= -0.4) {
        verdictText = '😬 Un peu poissard';
        verdictClass = 'unlucky';
      } else {
        verdictText = '⚖️ Dans la moyenne';
        verdictClass = 'neutral';
      }
    }

    const nemesisHtml = topNemesis
      ? (() => {
          const nc = champAsset(topNemesis.championId);
          const cumProb = (1 - Math.pow(1 - p, topNemesis.failedRolls)) * 100;
          const others = nemesisCandidates
            .slice(1, 6)
            .map((item) => {
              const oc = champAsset(item.championId);
              const oProb = (1 - Math.pow(1 - p, item.failedRolls)) * 100;
              return `
                <div class="nemesis-row">
                  <div class="nemesis-row-left">
                    <img src="${esc(oc.iconUrl)}" alt="${esc(oc.name)}" />
                    <div>
                      <strong>${esc(oc.name)}</strong>
                      <div class="muted-small">Meilleur essai : ${item.bestAttempt.toFixed(1)}%</div>
                    </div>
                  </div>
                  <div style="text-align:right;">
                    <strong style="color:#ff8a98;">${item.failedRolls} raté${item.failedRolls > 1 ? 's' : ''}</strong>
                    <div class="muted-small">${oProb.toFixed(0)}% cumulé</div>
                  </div>
                </div>
              `;
            })
            .join('');

          return `
            <div class="nemesis-hero">
              <img src="${esc(nc.splashUrl)}" alt="${esc(nc.name)}" />
              <div class="nemesis-hero-content">
                <div>
                  <div class="source-pill dead" style="position:static; display:inline-block; margin-bottom:6px;">😈 TON NÉMÉSIS #1</div>
                  <div style="font-family:'Cinzel',serif; font-size:1.45rem; font-weight:800; color:var(--gold-bright);">${esc(nc.name)}</div>
                  <div class="muted-small" style="color:#fecdd3;">Meilleur tirage : ${topNemesis.bestAttempt.toFixed(2)}% (toujours pas capturé !)</div>
                </div>
                <div style="text-align:right;">
                  <div style="font-family:'Cinzel',serif; font-size:1.65rem; font-weight:800; color:#ff8a98;">${topNemesis.failedRolls} kills ratés</div>
                  <div class="muted-small" style="color:var(--gold-bright);">${cumProb.toFixed(1)}% de chances cumulées</div>
                </div>
              </div>
            </div>
            ${others ? `<div class="nemesis-list">${others}</div>` : ''}
          `;
        })()
      : `<div class="empty-state" style="padding:28px 16px;"><h3>Aucun Némésis pour l'instant</h3><p>Dès que tu rateras des tirages à ${chance}% sur un champion ennemi, le plus tenace apparaîtra ici !</p></div>`;

    const shinyHtml =
      shinyChamps.length > 0
        ? `<div class="champ-grid">${shinyChamps.map(renderChampionCard).join('')}</div>`
        : `<div class="empty-state" style="padding:26px 16px;"><h3>Aucun champion Shiny (&lt; 1%) pour le moment</h3><p>Si un tirage de capture tombe sous <strong>1.00%</strong>, le champion débloque un cadre Shiny doré spécial ✨</p></div>`;

    root.innerHTML = `
      <div class="rng-grid-2">
        <div class="rng-panel">
          <div class="rng-panel-title">
            <span>🍀 Compteur de Chance (RNG)</span>
            <span class="luck-verdict-badge ${verdictClass}">${verdictText}</span>
          </div>

          <div class="luck-gauge-wrap">
            <div class="luck-gauge-bar">
              <div class="luck-gauge-marker" style="left: ${gaugePct.toFixed(1)}%;"></div>
            </div>
            <div class="luck-gauge-labels">
              <span>💀 Maudit</span>
              <span>⚖️ Attendu (${expected.toFixed(1)})</span>
              <span>✨ RNGesus</span>
            </div>
          </div>

          <div class="rng-mini-grid">
            <div class="rng-mini-box">
              <div class="lbl">Captures vs Attendu</div>
              <div class="val">${totalCaptures} <span style="font-size:0.85rem; color:var(--text-muted);">/ ${expected.toFixed(1)}</span></div>
              <div class="sub">${diff >= 0 ? `+${diff.toFixed(1)} au-dessus` : `${diff.toFixed(1)} en dessous`} de la moyenne</div>
            </div>
            <div class="rng-mini-box">
              <div class="lbl">Tirages "SI PROCHE !"</div>
              <div class="val" style="color:#fde68a;">${nearMissCount} 😱</div>
              <div class="sub">Entre ${chance}% et ${chance + 3}%</div>
            </div>
            <div class="rng-mini-box">
              <div class="lbl">Meilleur tirage ever</div>
              <div class="val" style="color:var(--cyan);">${bestRoll ? `${bestRoll.value.toFixed(2)}%` : '—'}</div>
              <div class="sub">${bestRoll ? esc(bestRoll.name) : 'Aucun tirage encore'}</div>
            </div>
            <div class="rng-mini-box">
              <div class="lbl">Échec le plus cruel</div>
              <div class="val" style="color:#ff8a98;">${closestMiss ? `${closestMiss.value.toFixed(2)}%` : '—'}</div>
              <div class="sub">${closestMiss ? `Sur ${esc(closestMiss.name)} (seuil ${closestMiss.threshold}%)` : 'Aucun échec encore'}</div>
            </div>
          </div>
        </div>

        <div class="rng-panel">
          <div class="rng-panel-title">
            <span>😈 Champions qui te fuient</span>
            <span class="muted-small">Non possédés actuellement</span>
          </div>
          ${nemesisHtml}
        </div>
      </div>

      <div class="rng-panel">
        <div class="rng-panel-title">
          <span>✨ Hall des Shiny (Captures &lt; 1.00%)</span>
          <span class="muted-small">${shinyChamps.length} obtenu${shinyChamps.length > 1 ? 's' : ''}</span>
        </div>
        ${shinyHtml}
      </div>
    `;
  }

  function renderAll() {
    if (!App.state || !App.ddragon) return;
    renderStatus();
    renderStats();
    renderBox();
    renderGraveyard();
    renderPokedex();
    renderHistory();
    renderRngStats();
  }

  // ---------- Champion Detail Modal ----------
  function openChampionModal(championId) {
    const c = champAsset(championId);
    const entry = App.state.roster?.[championId] || null;
    const isDead = entry?.status === 'dead';
    const isAlive = entry?.status === 'alive';

    let runesSectionHtml = '';
    if (entry?.runes) {
      const r = entry.runes;
      const primaryItems = (r.primaryPerks || [])
        .map(
          (p, i) => `
          <div class="rune-item ${i === 0 ? 'keystone' : ''}">
            ${p.iconUrl ? `<img src="${esc(p.iconUrl)}" alt="${esc(p.name)}" />` : ''}
            <span>${esc(p.name)}</span>
          </div>
        `
        )
        .join('');
      const subItems = (r.subPerks || [])
        .map(
          (p) => `
          <div class="rune-item">
            ${p.iconUrl ? `<img src="${esc(p.iconUrl)}" alt="${esc(p.name)}" />` : ''}
            <span>${esc(p.name)}</span>
          </div>
        `
        )
        .join('');
      const shards = (r.statPerks || [])
        .map(
          (s) => `
          <span class="shard-pill" title="${esc(s.name)}">
            ${s.iconUrl ? `<img src="${esc(s.iconUrl)}" alt="" />` : ''}
            ${esc(s.short || s.name)}
          </span>
        `
        )
        .join('');

      runesSectionHtml = `
        <div class="rune-showcase">
          <div class="rune-showcase-head">
            <div>
              <strong style="color: var(--gold-bright);">Runes de ${esc(entry.capturedFromPlayer || 'l’adversaire')}</strong>
              <div class="muted-small">Référence de capture (runes libres activées : optionnelles)</div>
            </div>
            <button id="btnImportRunesToLcu" class="btn btn-gold btn-sm" ${App.status?.lcuConnected ? '' : 'disabled title="Ouvre le client LoL pour importer"'}>
              ⚡ Importer dans LoL
            </button>
          </div>
          <div class="rune-trees-grid">
            <div class="rune-tree-col">
              <div class="rune-tree-title">
                ${r.primaryStyle?.iconUrl ? `<img src="${esc(r.primaryStyle.iconUrl)}" alt="" />` : ''}
                <span>${esc(r.primaryStyle?.name || 'Arbre principal')}</span>
              </div>
              ${primaryItems}
            </div>
            <div class="rune-tree-col">
              <div class="rune-tree-title">
                ${r.subStyle?.iconUrl ? `<img src="${esc(r.subStyle.iconUrl)}" alt="" />` : ''}
                <span>${esc(r.subStyle?.name || 'Arbre secondaire')}</span>
              </div>
              ${subItems}
            </div>
          </div>
          ${shards ? `<div class="shards-row">${shards}</div>` : ''}
        </div>
      `;
    } else if (entry) {
      runesSectionHtml = `
        <div class="rune-showcase">
          <strong style="color: var(--gold);">Runes libres</strong>
          <div class="muted-small" style="margin-top: 4px;">
            Ce champion n'a pas été capturé sur un ennemi (ou ses runes n'étaient pas disponibles). Tu joues les runes que tu veux !
          </div>
        </div>
      `;
    }

    const actionsHtml = isAlive
      ? `
        <button class="btn btn-danger btn-sm" data-champ-action="kill" data-champ-id="${esc(c.id)}">💀 Envoyer au Cimetière</button>
        <button class="btn btn-ghost btn-sm" data-champ-action="remove" data-champ-id="${esc(c.id)}">Retirer de la Box</button>
      `
      : isDead
      ? `
        <button class="btn btn-primary btn-sm" data-champ-action="revive" data-champ-id="${esc(c.id)}">✨ Remettre en jouable (manuel)</button>
        <button class="btn btn-ghost btn-sm" data-champ-action="remove" data-champ-id="${esc(c.id)}">Retirer du Cimetière</button>
      `
      : `
        <button class="btn btn-primary btn-sm" data-champ-action="add" data-champ-id="${esc(c.id)}">+ Ajouter manuellement à la Box</button>
      `;

    const content = document.getElementById('championModalContent');
    content.innerHTML = `
      <div class="champ-modal-hero ${isDead ? 'dead' : ''}">
        <img src="${esc(c.splashUrl)}" alt="${esc(c.name)}" />
        <div class="champ-modal-hero-overlay">
          <div style="margin-bottom: 6px; display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            ${entry ? sourceBadgeHtml(entry).replace('position: absolute;', '') : '<span class="source-pill manual" style="position:static;">NON CAPTURÉ</span>'}
            ${entry?.isShiny ? `<span class="shiny-pill" style="position:static;">✨ SHINY ${entry.captureRollValue != null ? `(${Number(entry.captureRollValue).toFixed(2)}%)` : '(< 1%)'}</span>` : ''}
          </div>
          <div class="champ-modal-name">${esc(c.name)}</div>
          <div class="muted-small">${esc(c.title)} ${c.tags?.length ? '• ' + c.tags.join(' / ') : ''}</div>
        </div>
      </div>

      <div class="champ-modal-body">
        ${
          entry
            ? `
          <div class="form-row-2">
            <div class="stat-card" style="padding: 10px 14px;">
              <div class="stat-label">Stats dans la run</div>
              <div style="font-weight: 700; color: var(--gold-bright);">${entry.wins || 0} Victoires &bull; ${entry.losses || 0} Défaites</div>
              <div class="muted-small">Capturé ${entry.timesCaptured || 1}x &bull; Perdu ${entry.timesLost || 0}x</div>
            </div>
            <div class="stat-card" style="padding: 10px 14px;">
              <div class="stat-label">Origine</div>
              <div style="font-weight: 700; color: var(--cyan);">${
                entry.source === 'starter'
                  ? 'Starter de départ'
                  : entry.source === 'rescue'
                  ? 'Starter de secours (run continuée)'
                  : entry.source === 'kill'
                  ? `Kill sur ${esc(entry.capturedFromPlayer || 'ennemi')}`
                  : entry.source === 'milestone5'
                  ? 'Palier 5 victoires'
                  : 'Ajout manuel'
              }</div>
              <div class="muted-small">${formatDate(entry.capturedAt)}</div>
            </div>
          </div>

          <div class="form-group">
            <label>Surnom Nuzlocke</label>
            <div class="nickname-row">
              <input type="text" id="champNicknameInput" class="text-input" value="${esc(entry.nickname || '')}" placeholder="Donne un surnom à ce champion..." maxlength="28" />
              <button id="btnSaveNickname" class="btn btn-secondary">Enregistrer</button>
            </div>
          </div>

          ${
            isDead || (entry.timesLost || 0) > 0
              ? (() => {
                  const di = getDeathInfo(entry);
                  return `
                    <div class="rune-showcase" style="border-color: rgba(232, 64, 87, 0.45); background: rgba(40, 10, 18, 0.45);">
                      <div style="font-weight: 700; color: #ff8a98; margin-bottom: 6px;">🪦 Détails de la tombe</div>
                      <div class="muted-small" style="margin-bottom: 10px;">
                        ${
                          di
                            ? `Dernière partie : <strong>${esc(di.queueName)}</strong> &bull; KDA <strong>${di.kda?.kills ?? 0}/${di.kda?.deaths ?? 0}/${di.kda?.assists ?? 0}</strong> &bull; ${formatDate(di.diedAt)}`
                            : `Tombé au combat le ${formatDate(entry.diedAt)}`
                        }
                      </div>
                      <div class="nickname-row">
                        <input type="text" id="champEpitaphInput" class="text-input" value="${esc(entry.epitaph || '')}" placeholder="Écris une épitaphe sur sa tombe..." maxlength="120" />
                        <button id="btnSaveEpitaph" class="btn btn-danger btn-sm">Graver</button>
                      </div>
                    </div>
                  `;
                })()
              : ''
          }
        `
            : ''
        }

        ${runesSectionHtml}

        <div class="modal-footer" style="justify-content: space-between; flex-wrap: wrap;">
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">${actionsHtml}</div>
          <button class="btn btn-ghost btn-sm" data-close="championModal">Fermer</button>
        </div>
      </div>
    `;

    // Wire dynamic modal buttons
    const saveNickBtn = document.getElementById('btnSaveNickname');
    if (saveNickBtn) {
      saveNickBtn.onclick = async () => {
        const nickname = document.getElementById('champNicknameInput').value;
        try {
          const data = await api('/api/champion/update', {
            method: 'POST',
            body: JSON.stringify({ championId: c.id, action: 'nickname', nickname })
          });
          App.state = data.state;
          renderAll();
          showToast('Surnom enregistré !', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    const saveEpitaphBtn = document.getElementById('btnSaveEpitaph');
    if (saveEpitaphBtn) {
      saveEpitaphBtn.onclick = async () => {
        const epitaph = document.getElementById('champEpitaphInput').value;
        try {
          const data = await api('/api/champion/update', {
            method: 'POST',
            body: JSON.stringify({ championId: c.id, action: 'epitaph', epitaph })
          });
          App.state = data.state;
          renderAll();
          showToast('Épitaphe gravée sur la tombe 🪦', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    const importRunesBtn = document.getElementById('btnImportRunesToLcu');
    if (importRunesBtn) {
      importRunesBtn.onclick = async () => {
        importRunesBtn.disabled = true;
        try {
          await api('/api/lcu/import-runes', {
            method: 'POST',
            body: JSON.stringify({ championId: c.id })
          });
          showToast(`Runes de ${c.name} importées dans ton client LoL !`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          importRunesBtn.disabled = false;
        }
      };
    }

    content.querySelectorAll('[data-champ-action]').forEach((btn) => {
      btn.onclick = async () => {
        const action = btn.getAttribute('data-champ-action');
        try {
          const data = await api('/api/champion/update', {
            method: 'POST',
            body: JSON.stringify({ championId: c.id, action })
          });
          App.state = data.state;
          renderAll();
          closeModal('championModal');
          showToast('Box mise à jour !', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    openModal('championModal');
  }

  // ---------- End-of-Game Reveal Modal & Roulette ----------
  function enqueueReveals(matches) {
    for (const m of matches || []) {
      if (!m.isRemake) App.revealQueue.push(m);
    }
    if (!App.isRevealOpen && App.revealQueue.length > 0) {
      showNextReveal();
    }
  }

  function showNextReveal() {
    const match = App.revealQueue.shift();
    if (!match) return;
    App.isRevealOpen = true;

    const played = champAsset(match.playedChampionId);
    const out = match.outcome || {};
    const anyCaptured = (out.killRolls || []).some((k) => k.captured);
    const anyNearMiss = (out.killRolls || []).some((k) =>
      (k.rolls || []).some((r) => r.nearMiss || (!r.success && Number(r.value) < (r.threshold || 5) + 3))
    );

    if (out.championDied) playTone('death');
    else if (anyNearMiss && !anyCaptured) setTimeout(() => playTone('nearmiss'), 500);
    if (out.milestoneUnlock) setTimeout(() => playTone('milestone'), 650);

    const deathHtml = out.championDied
      ? `
        <div class="death-box" style="justify-content: space-between; flex-wrap: wrap;">
          <div style="display:flex; align-items:center; gap:14px;">
            <img src="${esc(played.iconUrl)}" alt="${esc(played.name)}" />
            <div>
              <div style="font-family:'Cinzel',serif; font-size:1.1rem; color:#ff8a98; font-weight:800;">
                💀 ${esc(out.championDied.name)} EST TOMBÉ AU COMBAT
              </div>
              <div class="muted-small">
                Défaite enregistrée — il rejoint le Cimetière. Tu pourras le regagner à 5% sur un kill ou au palier 5 victoires !
              </div>
            </div>
          </div>
          <button id="btnReplayDeathCine" class="btn btn-danger btn-sm">🎬 Revoir KO</button>
        </div>
      `
      : '';

    let rouletteHtml = '';
    if (out.milestoneUnlock) {
      const mu = out.milestoneUnlock;
      const winnerChamp = champAsset(mu.championId);
      const decoys = mu.decoys || [];
      const strip = [...decoys.slice(0, 14), { id: winnerChamp.id, name: winnerChamp.name, iconUrl: winnerChamp.iconUrl, isWinner: true }, ...decoys.slice(14)];

      rouletteHtml = `
        <div class="roulette-box">
          <div style="text-align:center; font-family:'Cinzel',serif; color:#e9d5ff; font-weight:800;">
            🎁 PALIER ${mu.winNumber} VICTOIRES — TIRAGE CHAMPION ALÉATOIRE !
          </div>
          <div class="roulette-viewport">
            <div class="roulette-pointer"></div>
            <div class="roulette-track" id="rouletteTrack">
              ${strip
                .map(
                  (item) => `
                  <div class="roulette-item ${item.isWinner ? 'winner' : ''}">
                    <img src="${esc(item.iconUrl)}" alt="${esc(item.name)}" />
                    <span>${esc(item.name)}</span>
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
          <div class="roulette-result" id="rouletteResult">Tirage en cours...</div>
        </div>
      `;
    }

    const rollsHtml =
      (out.killRolls || []).length === 0
        ? `<div class="muted-small" style="padding: 10px 0;">Aucun kill sur un champion ennemi dans cette partie.</div>`
        : (out.killRolls || [])
            .map((kr) => {
              const ec = champAsset(kr.championId);
              if (kr.alreadyAlive) {
                return `
                  <div class="reveal-roll-card">
                    <div class="reveal-roll-left">
                      <img src="${esc(ec.iconUrl)}" alt="${esc(ec.name)}" />
                      <div>
                        <strong>${esc(ec.name)}</strong>
                        <div class="muted-small">${kr.kills} kill${kr.kills > 1 ? 's' : ''} &bull; Déjà vivant dans ta Box (pas de 2e vie)</div>
                      </div>
                    </div>
                  </div>
                `;
              }

              const chips = (kr.rolls || []).map((r, idx) => renderRollChipHtml(r, idx * 140)).join('');
              const keystone = kr.runes?.primaryPerks?.[0];
              const hasNearMiss = (kr.rolls || []).some(
                (r) => r.nearMiss || (!r.success && Number(r.value) < (r.threshold || 5) + 3)
              );

              return `
                <div class="reveal-roll-card ${kr.captured ? 'captured' : ''}">
                  <div class="reveal-roll-left">
                    <img src="${esc(ec.iconUrl)}" alt="${esc(ec.name)}" />
                    <div>
                      <div>
                        <strong>${esc(ec.name)}</strong>
                        ${
                          kr.captured
                            ? `<span style="color: ${kr.isShiny ? '#fde047' : 'var(--cyan)'}; font-weight:800; margin-left:6px;">${
                                kr.isShiny ? '✨ SHINY CAPTURÉ !' : kr.wasResurrected ? '✨ REGAGNÉ !' : '🎯 CAPTURÉ !'
                              }</span>`
                            : hasNearMiss
                            ? `<span style="color: #fde68a; font-weight:800; margin-left:6px;">😱 SI PROCHE !</span>`
                            : ''
                        }
                      </div>
                      <div class="muted-small">
                        ${esc(kr.playerName)} &bull; ${kr.kills} kill${kr.kills > 1 ? 's' : ''}
                        ${kr.capturedLive ? ` &bull; <span style="color:var(--cyan);">⚡ Capturé en direct</span>` : ''}
                        ${keystone ? ` &bull; Rune : ${esc(keystone.name)}` : ''}
                      </div>
                    </div>
                  </div>
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <div class="roll-chips">${chips}</div>
                    ${kr.captured ? `<button class="btn btn-gold btn-sm" data-replay-capture="${esc(kr.championId)}">🎬 Animation</button>` : ''}
                  </div>
                </div>
              `;
            })
            .join('');

    const content = document.getElementById('revealModalContent');
    content.innerHTML = `
      <div class="reveal-banner ${match.win ? 'win' : 'loss'}">
        <h2>${match.win ? '🏆 VICTOIRE' : '💀 DÉFAITE'}</h2>
        <div class="muted-small" style="color: var(--gold-bright); margin-top: 4px;">
          ${esc(played.name)} (${match.kda?.kills ?? 0}/${match.kda?.deaths ?? 0}/${match.kda?.assists ?? 0}) &bull; ${esc(match.queueName)}
        </div>
      </div>

      ${deathHtml}
      ${rouletteHtml}

      <div class="reveal-section-title">🎯 TIRAGES DE CAPTURE (${App.state.settings.captureChance}% PAR KILL)</div>
      <div>${rollsHtml}</div>

      <div class="modal-footer" style="margin-top: 18px;">
        <button class="btn btn-primary" data-close="revealModal">Continuer</button>
      </div>
    `;

    const capturedRolls = (out.killRolls || []).filter((kr) => kr.captured);

    content.querySelectorAll('[data-replay-capture]').forEach((btn) => {
      btn.onclick = () => {
        const cid = btn.getAttribute('data-replay-capture');
        const kr = capturedRolls.find((x) => x.championId === cid);
        if (kr) playCaptureCinematics([kr]);
      };
    });

    const replayDeathBtn = document.getElementById('btnReplayDeathCine');
    if (replayDeathBtn && out.championDied) {
      replayDeathBtn.onclick = () => playDeathCinematic(out.championDied);
    }

    openModal('revealModal');

    // Automatically chain KO cinematic -> Capture cinematics!
    if (out.championDied) {
      setTimeout(() => {
        playDeathCinematic(out.championDied, () => {
          if (capturedRolls.length > 0) {
            setTimeout(() => playCaptureCinematics(capturedRolls), 350);
          }
        });
      }, 450);
    } else if (capturedRolls.length > 0) {
      const delayBeforeCine = out.milestoneUnlock ? 3500 : 850;
      setTimeout(() => {
        playCaptureCinematics(capturedRolls);
      }, delayBeforeCine);
    }

    // Animate roulette smoothly if milestone unlocked
    if (out.milestoneUnlock) {
      const track = document.getElementById('rouletteTrack');
      const resultLabel = document.getElementById('rouletteResult');
      if (track) {
        const winnerIndex = Math.min(14, (out.milestoneUnlock.decoys || []).length);
        const itemStride = 80; // 72px width + 8px gap
        const targetOffset = -(winnerIndex * itemStride + 36);
        track.style.transform = 'translateX(0px)';
        requestAnimationFrame(() => {
          track.style.transition = 'transform 3.2s cubic-bezier(0.12, 0.86, 0.18, 1)';
          track.style.transform = `translateX(${targetOffset}px)`;
        });
        setTimeout(() => {
          if (resultLabel) {
            resultLabel.innerHTML = `✨ Champion ${out.milestoneUnlock.wasResurrected ? 'regagné' : 'débloqué'} : <span style="color: var(--cyan); font-size: 1.05rem;">${esc(out.milestoneUnlock.name)}</span> (Runes libres)`;
          }
        }, 3250);
      }
    }
  }

  // ---------- Fullscreen Capture Cinematic (Hextech Pokéball + Particles) ----------
  const CaptureCine = {
    queue: [],
    active: false,
    timers: [],
    rafId: null
  };

  function clearCineTimers() {
    for (const t of CaptureCine.timers) clearTimeout(t);
    CaptureCine.timers = [];
  }

  function stopParticles() {
    if (CaptureCine.rafId) {
      cancelAnimationFrame(CaptureCine.rafId);
      CaptureCine.rafId = null;
    }
    const canvas = document.getElementById('captureParticlesCanvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function burstParticles(mode = 'normal') {
    const canvas = document.getElementById('captureParticlesCanvas');
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const ctx = canvas.getContext('2d');
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const palette =
      mode === 'shiny'
        ? ['#fde047', '#facc15', '#f472b6', '#38bdf8', '#ffffff', '#c084fc']
        : mode === 'resurrected'
        ? ['#a855f7', '#e9d5ff', '#c8aa6e', '#ffffff']
        : ['#0ac8b9', '#c8aa6e', '#f0e6d2', '#38bdf8', '#ffffff'];

    const count = mode === 'shiny' ? 170 : 120;
    const particles = Array.from({ length: count }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 11;
      return {
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2.5,
        size: 3 + Math.random() * 6,
        color: palette[Math.floor(Math.random() * palette.length)],
        alpha: 1,
        decay: 0.008 + Math.random() * 0.012,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.25,
        shape: Math.random() > 0.45 ? 'rect' : 'circle'
      };
    });

    function frame() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let aliveCount = 0;
      for (const p of particles) {
        if (p.alpha <= 0) continue;
        aliveCount++;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16; // gentle gravity
        p.vx *= 0.985;
        p.alpha -= p.decay;
        p.rot += p.vrot;

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 'rect') {
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (aliveCount > 0) {
        CaptureCine.rafId = requestAnimationFrame(frame);
      } else {
        CaptureCine.rafId = null;
      }
    }

    stopParticles();
    CaptureCine.rafId = requestAnimationFrame(frame);
  }

  function closeCaptureCinematic() {
    clearCineTimers();
    stopParticles();
    CaptureCine.queue = [];
    CaptureCine.active = false;
    document.getElementById('captureCinematic')?.classList.add('hidden');
  }

  function playCaptureCinematics(items) {
    if (!Array.isArray(items) || items.length === 0) return;
    CaptureCine.queue.push(...items);
    if (!CaptureCine.active) {
      runNextCaptureCinematic();
    }
  }

  function runNextCaptureCinematic() {
    const item = CaptureCine.queue.shift();
    if (!item) {
      closeCaptureCinematic();
      return;
    }

    CaptureCine.active = true;
    clearCineTimers();
    stopParticles();

    const overlay = document.getElementById('captureCinematic');
    const stage = document.getElementById('captureCinematicStage');
    const c = champAsset(item.championId);
    const winningRoll = (item.rolls || []).find((r) => r.success) || { rollNumber: 1, value: 2.4 };
    const isResurrected = Boolean(item.wasResurrected);
    const isShiny = Boolean(item.isShiny || Number(winningRoll.value) < 1.0);
    const particleMode = isShiny ? 'shiny' : isResurrected ? 'resurrected' : 'normal';

    overlay.classList.remove('hidden');

    // Phase 1: Target absorption + Hextech Pokéball 3 wobbles
    stage.innerHTML = `
      <div class="capture-arena" id="captureArena">
        <div class="capture-energy-ring"></div>
        ${c.iconUrl ? `<img class="capture-target-icon" src="${esc(c.iconUrl)}" alt="${esc(c.name)}" />` : ''}
        <div class="hex-pokeball" id="hexPokeball">
          <div class="hex-pokeball-btn"></div>
        </div>
      </div>
      <div class="capture-status-text" id="captureStatusText">Lancer de la Hextech Ball sur ${esc(c.name)}...</div>
      <div class="capture-status-sub">Tirage #${winningRoll.rollNumber} — ${item.kills || 1} kill${(item.kills || 1) > 1 ? 's' : ''} sur ${esc(item.playerName || 'l’adversaire')}</div>
    `;

    playTone('throw');

    // Schedule 3 suspenseful wobble ticks
    const wobbleLabels = ['1...', '2...', '3...'];
    wobbleLabels.forEach((label, idx) => {
      const t = setTimeout(() => {
        playTone('wobble');
        const txt = document.getElementById('captureStatusText');
        if (txt) txt.textContent = label;
      }, 1150 + idx * 580);
      CaptureCine.timers.push(t);
    });

    // Lock + shockwave click!
    const tLock = setTimeout(() => {
      playTone('click');
      const ball = document.getElementById('hexPokeball');
      const arena = document.getElementById('captureArena');
      const txt = document.getElementById('captureStatusText');
      if (ball) ball.classList.add('locked');
      if (arena) {
        const wave = document.createElement('div');
        wave.className = 'capture-shockwave';
        arena.appendChild(wave);
      }
      if (txt) txt.textContent = isShiny ? '✨ SHINY CAPTURÉ (< 1%) !' : isResurrected ? '✨ CHAMPION REGAGNÉ !' : '🎯 CAPTURÉ !';
      burstParticles(particleMode);
    }, 2880);
    CaptureCine.timers.push(tLock);

    // Phase 2: Reveal holographic splash art card
    const tReveal = setTimeout(() => {
      playTone(isShiny ? 'shiny' : 'capture');
      burstParticles(particleMode);

      const runesStrip = [];
      if (item.runes?.primaryPerks?.[0]) {
        const ks = item.runes.primaryPerks[0];
        runesStrip.push(`
          <span class="capture-rune-badge">
            ${ks.iconUrl ? `<img src="${esc(ks.iconUrl)}" alt="" />` : ''}
            <strong>${esc(ks.name)}</strong>
          </span>
        `);
      }
      if (item.runes?.subStyle) {
        const ss = item.runes.subStyle;
        runesStrip.push(`
          <span class="capture-rune-badge">
            ${ss.iconUrl ? `<img src="${esc(ss.iconUrl)}" alt="" />` : ''}
            ${esc(ss.name)}
          </span>
        `);
      }

      const hasMore = CaptureCine.queue.length > 0;
      const ribbonClass = isShiny ? 'shiny' : isResurrected ? 'resurrected' : '';
      const ribbonLabel = isShiny
        ? '✨ CHAMPION SHINY CAPTURÉ (< 1%) !'
        : isResurrected
        ? '✨ REGAGNÉ DU CIMETIÈRE'
        : '🎯 NOUVEAU CHAMPION CAPTURÉ';

      stage.innerHTML = `
        <div class="capture-reveal-card ${isShiny ? 'shiny' : ''}">
          <div class="capture-reveal-hero">
            <img src="${esc(c.splashUrl)}" alt="${esc(c.name)}" />
            <div class="capture-reveal-hero-grad">
              <div class="capture-ribbon ${ribbonClass}">
                ${ribbonLabel}
              </div>
              <div>
                <div class="capture-reveal-champ-name">${esc(c.name)}</div>
                <div class="capture-reveal-champ-title">${esc(c.title)}</div>
              </div>
            </div>
          </div>
          <div class="capture-reveal-body">
            <div class="capture-roll-highlight">
              <span>🎲 Tirage #${winningRoll.rollNumber} : <strong>${Number(winningRoll.value).toFixed(2)}%</strong> (&lt; ${App.state?.settings?.captureChance || 5}%)</span>
              <span>&bull;</span>
              <span>Pris à <strong>${esc(item.playerName || 'Adversaire')}</strong></span>
            </div>
            ${
              runesStrip.length > 0
                ? `<div class="capture-runes-strip">${runesStrip.join('')}</div>`
                : `<div class="muted-small">Runes libres activées</div>`
            }
            <div style="display:flex; justify-content:center; gap:10px; margin-top:4px;">
              <button id="btnCaptureNext" class="btn ${isShiny ? 'btn-gold' : 'btn-primary'}">
                ${hasMore ? `Champion suivant (${CaptureCine.queue.length} restant)` : 'Ajouter à ma Box !'}
              </button>
            </div>
          </div>
        </div>
      `;

      const nextBtn = document.getElementById('btnCaptureNext');
      if (nextBtn) {
        nextBtn.onclick = () => runNextCaptureCinematic();
      }
    }, 3450);
    CaptureCine.timers.push(tReveal);
  }

  // ---------- Fullscreen Death / KO Cinematic ----------
  const DeathCine = {
    active: false,
    onDone: null
  };

  function closeDeathCinematic() {
    document.getElementById('deathCinematic')?.classList.add('hidden');
    DeathCine.active = false;
    const cb = DeathCine.onDone;
    DeathCine.onDone = null;
    if (typeof cb === 'function') cb();
  }

  function playDeathCinematic(diedInfo, onDone = null) {
    if (!diedInfo) return;
    DeathCine.active = true;
    DeathCine.onDone = onDone;

    const c = champAsset(diedInfo.championId);
    const overlay = document.getElementById('deathCinematic');
    const stage = document.getElementById('deathCinematicStage');
    const kda = diedInfo.kda || { kills: 0, deaths: 0, assists: 0 };

    playTone('death');

    stage.innerHTML = `
      <div class="death-memorial-card">
        <div class="death-hero">
          <img src="${esc(c.splashUrl)}" alt="${esc(c.name)}" />
          <div class="death-fracture"></div>
          <div class="death-hero-overlay">
            <div class="death-ribbon">💀 TOMBÉ AU COMBAT — R.I.P.</div>
            <div>
              <div class="death-champ-name">${esc(c.name)}${diedInfo.nickname ? ` <span style="font-size:1.1rem; color:#fca5a5;">"${esc(diedInfo.nickname)}"</span>` : ''}</div>
              <div class="muted-small" style="color:#fecdd3;">${esc(c.title)}</div>
            </div>
          </div>
        </div>
        <div class="death-body">
          <div class="death-stats-strip">
            <div class="death-stat-cell">
              <span>Bilan dans la run</span>
              <strong>${diedInfo.wins ?? 0}V - ${diedInfo.losses ?? 1}D</strong>
            </div>
            <div class="death-stat-cell">
              <span>Dernière game</span>
              <strong>${kda.kills}/${kda.deaths}/${kda.assists}</strong>
            </div>
            <div class="death-stat-cell">
              <span>Mode</span>
              <strong>${esc(diedInfo.queueName || 'Défaite')}</strong>
            </div>
          </div>
          <div class="muted-small">
            ${diedInfo.capturedAt ? `Rejoint le ${formatDate(diedInfo.capturedAt)} &rarr; ` : ''}Tombé le ${formatDate(diedInfo.diedAt || Date.now())}.<br />
            <em>Tu peux écrire une épitaphe sur sa tombe dans l'onglet Cimetière, et le regagner à 5% sur un kill !</em>
          </div>
          <div style="display:flex; justify-content:center;">
            <button id="btnConfirmDeathCine" class="btn btn-danger">Envoyer au Cimetière 🪦</button>
          </div>
        </div>
      </div>
    `;

    overlay.classList.remove('hidden');
    document.getElementById('btnConfirmDeathCine').onclick = () => closeDeathCinematic();
  }

  // ---------- Import Recent Games Modal ----------
  async function openImportModal() {
    const listEl = document.getElementById('recentGamesList');
    listEl.innerHTML = `<div class="muted-small">Chargement des dernières parties depuis le client LoL...</div>`;
    openModal('importModal');

    try {
      const data = await api('/api/lcu/recent-games');
      const games = data.games || [];
      if (games.length === 0) {
        listEl.innerHTML = `<div class="muted-small">Aucune partie récente trouvée dans l'historique du client LoL.</div>`;
        return;
      }

      listEl.innerHTML = games
        .map(
          (g) => `
          <div class="recent-game-row">
            <div style="display:flex; align-items:center; gap:10px;">
              ${g.championIconUrl ? `<img src="${esc(g.championIconUrl)}" style="width:40px;height:40px;border-radius:8px;" alt="" />` : ''}
              <div>
                <div>
                  <span class="history-result-tag ${g.win ? 'win' : 'loss'}">${g.win ? 'V' : 'D'}</span>
                  <strong style="margin-left:6px;">${esc(g.championName)}</strong>
                  <span style="margin-left:6px; color:var(--gold);">${g.kills}/${g.deaths}/${g.assists}</span>
                </div>
                <div class="muted-small">${esc(g.queueName)} &bull; ${formatDuration(g.gameDuration)} &bull; ${formatDate(g.gameCreation)}</div>
              </div>
            </div>
            <div>
              ${
                g.alreadyProcessed
                  ? `<span class="muted-small">Déjà comptée ✓</span>`
                  : `<button class="btn btn-primary btn-sm" data-import-gid="${esc(g.gameId)}">Importer</button>`
              }
            </div>
          </div>
        `
        )
        .join('');

      listEl.querySelectorAll('[data-import-gid]').forEach((btn) => {
        btn.onclick = async () => {
          const gameId = btn.getAttribute('data-import-gid');
          btn.disabled = true;
          btn.textContent = '...';
          try {
            const res = await api('/api/lcu/import-game', {
              method: 'POST',
              body: JSON.stringify({ gameId, force: true })
            });
            App.state = res.state;
            renderAll();
            closeModal('importModal');
            if (res.matchRecord) enqueueReveals([res.matchRecord]);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Importer';
          }
        };
      });
    } catch (err) {
      listEl.innerHTML = `<div class="event-line death">${esc(err.message)}</div>`;
    }
  }

  // ---------- Simulate / Manual Match Modal ----------
  function addSimEnemyRow() {
    const container = document.getElementById('simEnemyRows');
    const row = document.createElement('div');
    row.className = 'sim-enemy-row';
    const options = App.ddragon.championsList
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
      .join('');
    row.innerHTML = `
      <select class="select-input sim-enemy-champ">${options}</select>
      <input type="number" class="text-input sim-enemy-kills" min="1" max="30" value="2" title="Nombre de kills" />
      <button type="button" class="btn btn-ghost btn-sm sim-remove-row">&times;</button>
    `;
    row.querySelector('.sim-remove-row').onclick = () => row.remove();
    container.appendChild(row);
  }

  function openSimulateModal() {
    const sel = document.getElementById('simPlayedChamp');
    const alive = Object.values(App.state.roster || {}).filter((c) => c.status === 'alive');
    const aliveOpts = alive.map((c) => `<option value="${esc(c.championId)}">★ ${esc(c.name)} (Vivant)</option>`);
    const otherOpts = App.ddragon.championsList
      .filter((c) => !alive.some((a) => a.championId === c.id))
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`);

    sel.innerHTML = [...aliveOpts, ...otherOpts].join('');
    document.getElementById('simEnemyRows').innerHTML = '';
    openModal('simulateModal');
  }

  // ---------- Rescue Starter Modal ----------
  function updateRescuePreview() {
    const sel = document.getElementById('rescueStarterSelect');
    const preview = document.getElementById('rescuePreviewCard');
    if (!sel || !preview) return;
    const c = champAsset(sel.value);
    const entry = App.state?.roster?.[c.id];
    const statusTag = entry?.status === 'dead'
      ? '<span class="source-pill dead" style="position:static; display:inline-block; margin-bottom:6px;">💀 AU CIMETIÈRE (SERA RESSUSCITÉ)</span>'
      : '<span class="source-pill starter" style="position:static; display:inline-block; margin-bottom:6px;">🛟 NOUVEAU STARTER</span>';

    preview.innerHTML = `
      <img src="${esc(c.splashUrl)}" alt="${esc(c.name)}" />
      <div class="nemesis-hero-content">
        <div>
          ${statusTag}
          <div style="font-family:'Cinzel',serif; font-size:1.5rem; font-weight:800; color:var(--gold-bright);">${esc(c.name)}</div>
          <div class="muted-small" style="color:var(--gold);">${esc(c.title)} ${c.tags?.length ? '• ' + c.tags.join(' / ') : ''}</div>
        </div>
        <span class="free-runes-tag">Runes libres</span>
      </div>
    `;
  }

  function openRescueModal() {
    closeModal('settingsModal');
    const sel = document.getElementById('rescueStarterSelect');
    const roster = App.state?.roster || {};
    const candidates = (App.ddragon?.championsList || []).filter((c) => roster[c.id]?.status !== 'alive');

    if (candidates.length === 0) {
      showToast('Tous les champions sont déjà vivants dans ta Box !', 'info');
      return;
    }

    sel.innerHTML = candidates
      .map((c) => {
        const isDead = roster[c.id]?.status === 'dead';
        return `<option value="${esc(c.id)}">${esc(c.name)}${isDead ? ' (💀 Cimetière)' : ''}</option>`;
      })
      .join('');

    // Pre-select original starter if available, else first candidate
    const orig = App.state?.starterChampionId || 'MissFortune';
    if (candidates.some((c) => c.id === orig)) {
      sel.value = orig;
    }

    updateRescuePreview();
    openModal('rescueModal');
  }

  async function submitRescueStarter({ random = false } = {}) {
    const sel = document.getElementById('rescueStarterSelect');
    const excludeDead = Boolean(document.getElementById('rescueExcludeDead')?.checked);
    try {
      const res = await api('/api/run/rescue-starter', {
        method: 'POST',
        body: JSON.stringify({
          random,
          excludeDead,
          championId: random ? null : sel.value
        })
      });
      App.state = res.state;
      renderAll();
      closeModal('rescueModal');
      playTone('milestone');
      showToast(
        `🛟 Nouveau starter ${res.wasResurrected ? 'ressuscité' : 'ajouté'} : ${res.champion.name} ! La run continue !`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ---------- Settings Modal ----------
  function openSettingsModal() {
    const s = App.state.settings || {};
    document.getElementById('setCaptureChance').value = s.captureChance ?? 5;
    document.getElementById('setWinsMilestone').value = s.winsPerRandomUnlock ?? 5;
    document.getElementById('setCaptureOnDefeat').checked = s.captureOnDefeat !== false;
    document.getElementById('setIncludeCoop').checked = s.includeCoop !== false;
    document.getElementById('setIncludeCustom').checked = Boolean(s.includeCustom);
    document.getElementById('setIgnoreRemakes').checked = s.ignoreRemakes !== false;
    document.getElementById('setOnlyOwned').checked = Boolean(s.onlyOwnedForRandomUnlock);
    document.getElementById('setSoundEnabled').checked = s.soundEnabled !== false;
    document.getElementById('setOverlayEnabled').checked = s.overlayEnabled !== false;
    document.getElementById('setOverlayHudEnabled').checked = s.overlayHudEnabled !== false;
    document.getElementById('setOverlayChampSelect').checked = s.overlayChampSelectAlert !== false;
    document.getElementById('setOverlayNemesis').checked = s.overlayNemesisAlert !== false;
    document.getElementById('setOverlayMode').value = s.overlayMode || 'captures_and_nearmiss';
    document.getElementById('setCaptureSoundTheme').value = s.captureSoundTheme || 'hextech';
    const vol = s.overlayVolume ?? 75;
    document.getElementById('setOverlayVolume').value = vol;
    document.getElementById('overlayVolumeLabel').textContent = `${vol}%`;
    document.getElementById('setLockfilePath').value = s.lockfilePath || '';
    document.getElementById('setRiotKey').value = s.riotApiKey || '';
    document.getElementById('setRiotName').value = s.riotGameName || '';
    document.getElementById('setRiotTag').value = s.riotTagLine || '';
    document.getElementById('setRiotRegion').value = s.riotRegion || 'europe';

    const starterSel = document.getElementById('resetStarterSelect');
    starterSel.innerHTML = App.ddragon.championsList
      .map(
        (c) =>
          `<option value="${esc(c.id)}" ${c.id === (App.state.starterChampionId || 'MissFortune') ? 'selected' : ''}>${esc(c.name)}</option>`
      )
      .join('');

    openModal('settingsModal');
  }

  // ---------- Event Wiring & SSE ----------
  function connectSSE() {
    const es = new EventSource('/api/events');
    es.addEventListener('status', (e) => {
      try {
        App.status = JSON.parse(e.data);
        renderStatus();
      } catch {}
    });
    es.addEventListener('state', (e) => {
      try {
        App.state = JSON.parse(e.data);
        renderAll();
      } catch {}
    });
    es.addEventListener('matches_processed', (e) => {
      try {
        const payload = JSON.parse(e.data);
        if (payload.trigger !== 'manual' && payload.trigger !== 'import') {
          enqueueReveals(payload.matches || []);
        }
      } catch {}
    });
    es.addEventListener('live_kill_roll', (e) => {
      try {
        const kr = JSON.parse(e.data);
        if (kr.captured) {
          showToast(
            kr.isShiny
              ? `✨ SHINY CAPTURÉ EN DIRECT : ${kr.name} (${kr.roll.value.toFixed(2)}%) !`
              : `🎯 CAPTURÉ EN DIRECT : ${kr.name} (${kr.roll.value.toFixed(2)}%) !`,
            'success'
          );
        } else if (kr.nearMiss) {
          showToast(`😱 SI PROCHE sur ${kr.name} : ${kr.roll.value.toFixed(1)}% !`, 'info');
        }
      } catch {}
    });
  }

  function wireEvents() {
    // Tabs
    document.querySelectorAll('.tab').forEach((tabBtn) => {
      tabBtn.onclick = () => {
        const target = tabBtn.getAttribute('data-tab');
        App.activeTab = target;
        document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === tabBtn));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${target}`));
        document.getElementById('filterBar').classList.toggle('hidden', target === 'history' || target === 'stats');
      };
    });

    // Search & Role filter
    document.getElementById('searchInput').oninput = (e) => {
      App.searchQuery = e.target.value;
      renderBox();
      renderGraveyard();
      renderPokedex();
    };
    document.getElementById('roleFilter').onchange = (e) => {
      App.roleFilter = e.target.value;
      renderBox();
      renderGraveyard();
      renderPokedex();
    };

    // Delegated clicks for champion cards & modal closes
    document.addEventListener('click', (e) => {
      const closeTarget = e.target.closest('[data-close]');
      if (closeTarget) {
        closeModal(closeTarget.getAttribute('data-close'));
        return;
      }
      const champTarget = e.target.closest('[data-open-champ]');
      if (champTarget) {
        openChampionModal(champTarget.getAttribute('data-open-champ'));
      }
    });

    // Topbar buttons
    document.getElementById('btnSync').onclick = async () => {
      const btn = document.getElementById('btnSync');
      btn.disabled = true;
      try {
        const data = await api('/api/sync', { method: 'POST' });
        App.status = data.status;
        App.state = data.state;
        renderAll();
        if (data.newMatches?.length > 0) {
          showToast(`${data.newMatches.length} nouvelle(s) partie(s) analysée(s) !`, 'success');
          enqueueReveals(data.newMatches);
        } else {
          showToast(
            App.status.lcuConnected
              ? 'Synchronisé — aucune nouvelle partie depuis ta dernière game.'
              : 'Client LoL non détecté. Lance LoL ou configure une clé API dans les paramètres.',
            'info'
          );
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    document.getElementById('btnImportRecent').onclick = openImportModal;
    document.getElementById('btnSimulate').onclick = openSimulateModal;
    document.getElementById('btnSettings').onclick = openSettingsModal;
    document.getElementById('btnWipeoutReset').onclick = openSettingsModal;
    document.getElementById('btnOpenRescue').onclick = openRescueModal;
    document.getElementById('btnSettingsOpenRescue').onclick = openRescueModal;
    document.getElementById('rescueStarterSelect').onchange = updateRescuePreview;
    document.getElementById('btnRescueConfirm').onclick = () => submitRescueStarter({ random: false });
    document.getElementById('btnRescueRandom').onclick = () => submitRescueStarter({ random: true });
    document.getElementById('btnAddSimEnemy').onclick = addSimEnemyRow;
    document.getElementById('btnSkipCapture').onclick = () => runNextCaptureCinematic();
    document.getElementById('btnCloseDeathCine').onclick = () => closeDeathCinematic();

    const triggerTestCapture = (forceShiny) => {
      closeModal('simulateModal');
      const list = App.ddragon?.championsList || [];
      const pick = list[Math.floor(Math.random() * list.length)] || { id: 'Ahri', name: 'Ahri' };
      const sampleKeystone = App.ddragon?.runesById?.[8112] || Object.values(App.ddragon?.runesById || {})[0] || null;
      const sampleSub = App.ddragon?.runeStylesById?.[8200] || Object.values(App.ddragon?.runeStylesById || {})[1] || null;
      playCaptureCinematics([
        {
          championId: pick.id,
          name: pick.name,
          playerName: forceShiny ? 'ShinyHunter#EUW' : 'TestAdversaire#EUW',
          kills: 3,
          isShiny: forceShiny,
          wasResurrected: false,
          rolls: [
            { rollNumber: 1, value: 5.4, success: false, nearMiss: true },
            { rollNumber: 2, value: forceShiny ? 0.37 : 2.37, success: true, isShiny: forceShiny }
          ],
          runes: sampleKeystone ? { primaryPerks: [sampleKeystone], subStyle: sampleSub } : null
        }
      ]);
    };

    document.getElementById('btnTestCaptureAnim').onclick = () => triggerTestCapture(false);
    document.getElementById('btnTestShinyAnim').onclick = () => triggerTestCapture(true);

    const triggerOverlayTest = async (kind) => {
      try {
        const res = await api('/api/overlay/test', {
          method: 'POST',
          body: JSON.stringify({ kind })
        });
        if (res.shownNative) {
          showToast('Notification envoyée sur ton écran (haut-centre) !', 'success');
        } else {
          showToast("Active l'overlay in-game dans les paramètres pour l'afficher sur ton écran.", 'info');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    document.getElementById('setOverlayVolume').oninput = (e) => {
      document.getElementById('overlayVolumeLabel').textContent = `${e.target.value}%`;
    };

    const previewOverlaySound = async (kind) => {
      try {
        await api('/api/overlay/sound-test', {
          method: 'POST',
          body: JSON.stringify({
            captureSoundTheme: document.getElementById('setCaptureSoundTheme').value,
            overlayVolume: Number(document.getElementById('setOverlayVolume').value),
            kind
          })
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    document.getElementById('btnTestSoundCapture').onclick = () => previewOverlaySound('captured');
    document.getElementById('btnTestSoundShiny').onclick = () => previewOverlaySound('shiny');
    document.getElementById('btnTestOverlayHud').onclick = () => triggerOverlayTest('captured');
    document.getElementById('btnSettingsTestOverlayCapture').onclick = () => triggerOverlayTest('captured');
    document.getElementById('btnSettingsTestOverlayShiny').onclick = () => triggerOverlayTest('shiny');
    document.getElementById('btnSettingsTestOverlayNearMiss').onclick = () => triggerOverlayTest('nearmiss');
    document.getElementById('btnSettingsTestOverlayHud').onclick = () => triggerOverlayTest('hud_preview');
    document.getElementById('btnSettingsTestOverlayNemesis').onclick = () => triggerOverlayTest('nemesis');
    document.getElementById('btnSettingsTestOverlayChampWarn').onclick = () => triggerOverlayTest('champ_warn');
    document.getElementById('btnTestDeathAnim').onclick = () => {
      closeModal('simulateModal');
      const alive = Object.values(App.state?.roster || {}).filter((c) => c.status === 'alive');
      const pick = alive[0] || { championId: 'MissFortune', name: 'Miss Fortune', wins: 3, losses: 0, capturedAt: Date.now() - 3600000 };
      playDeathCinematic({
        championId: pick.championId,
        name: pick.name,
        nickname: pick.nickname || '',
        wins: pick.wins || 3,
        losses: (pick.losses || 0) + 1,
        capturedAt: pick.capturedAt,
        diedAt: Date.now(),
        kda: { kills: 6, deaths: 7, assists: 5 },
        queueName: 'Test KO'
      });
    };

    // Simulate submit
    document.getElementById('simulateForm').onsubmit = async (e) => {
      e.preventDefault();
      const win = document.getElementById('simOutcome').value === 'win';
      const playedChampionId = document.getElementById('simPlayedChamp').value;
      const enemyKills = [];
      document.querySelectorAll('.sim-enemy-row').forEach((row) => {
        const championId = row.querySelector('.sim-enemy-champ').value;
        const kills = Number(row.querySelector('.sim-enemy-kills').value) || 0;
        if (championId && kills > 0) enemyKills.push({ championId, kills });
      });

      try {
        const res = await api('/api/match/manual', {
          method: 'POST',
          body: JSON.stringify({ win, playedChampionId, enemyKills })
        });
        App.state = res.state;
        renderAll();
        closeModal('simulateModal');
        if (res.matchRecord) enqueueReveals([res.matchRecord]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Settings submit
    document.getElementById('settingsForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/settings', {
          method: 'POST',
          body: JSON.stringify({
            captureChance: Number(document.getElementById('setCaptureChance').value) || 5,
            winsPerRandomUnlock: Number(document.getElementById('setWinsMilestone').value) || 5,
            captureOnDefeat: document.getElementById('setCaptureOnDefeat').checked,
            includeCoop: document.getElementById('setIncludeCoop').checked,
            includeCustom: document.getElementById('setIncludeCustom').checked,
            ignoreRemakes: document.getElementById('setIgnoreRemakes').checked,
            onlyOwnedForRandomUnlock: document.getElementById('setOnlyOwned').checked,
            soundEnabled: document.getElementById('setSoundEnabled').checked,
            overlayEnabled: document.getElementById('setOverlayEnabled').checked,
            overlayHudEnabled: document.getElementById('setOverlayHudEnabled').checked,
            overlayChampSelectAlert: document.getElementById('setOverlayChampSelect').checked,
            overlayNemesisAlert: document.getElementById('setOverlayNemesis').checked,
            overlayMode: document.getElementById('setOverlayMode').value,
            captureSoundTheme: document.getElementById('setCaptureSoundTheme').value,
            overlayVolume: Number(document.getElementById('setOverlayVolume').value),
            lockfilePath: document.getElementById('setLockfilePath').value,
            riotApiKey: document.getElementById('setRiotKey').value,
            riotGameName: document.getElementById('setRiotName').value,
            riotTagLine: document.getElementById('setRiotTag').value,
            riotRegion: document.getElementById('setRiotRegion').value
          })
        });
        App.state = res.state;
        renderAll();
        closeModal('settingsModal');
        showToast('Paramètres enregistrés !', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Reset Run
    document.getElementById('btnResetRun').onclick = async () => {
      const starterChampionId = document.getElementById('resetStarterSelect').value || 'MissFortune';
      const starterName = champAsset(starterChampionId).name;
      if (!confirm(`Recommencer une nouvelle run Nuzlocke avec ${starterName} en starter ?`)) {
        return;
      }
      try {
        const res = await api('/api/run/reset', {
          method: 'POST',
          body: JSON.stringify({ starterChampionId })
        });
        App.state = res.state;
        renderAll();
        closeModal('settingsModal');
        showToast(`Nouvelle run lancée avec ${starterName} !`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Escape closes modals
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (DeathCine.active) {
          closeDeathCinematic();
          return;
        }
        if (CaptureCine.active) {
          closeCaptureCinematic();
          return;
        }
        ['championModal', 'revealModal', 'importModal', 'simulateModal', 'settingsModal', 'rescueModal'].forEach((id) => {
          if (!document.getElementById(id).classList.contains('hidden')) {
            closeModal(id);
          }
        });
      }
    });
  }

  // ---------- Bootstrap ----------
  async function init() {
    try {
      const data = await api('/api/bootstrap');
      App.state = data.state;
      App.status = data.status;
      App.ddragon = data.ddragon;
      App.championsById = {};
      for (const c of App.ddragon.championsList || []) {
        App.championsById[c.id] = c;
      }
      wireEvents();
      renderAll();
      connectSSE();
    } catch (err) {
      showToast(`Erreur au chargement : ${err.message}`, 'error');
    }
  }

  init();
})();
