const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DATA_DIR = path.join(__dirname, '..', 'data');
const ICONS_DIR = path.join(DATA_DIR, 'icons');
const SOUNDS_DIR = path.join(DATA_DIR, 'sounds');
const OVERLAY_SCRIPT = path.join(__dirname, 'overlay.ps1');

let overlayProc = null;
let overlayEnabled = true;

function ensureDirs() {
  for (const d of [DATA_DIR, ICONS_DIR, SOUNDS_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
}

// Pure Node.js PCM WAV synthesizer (supports sine, triangle, square 8-bit chiptune!)
function buildWavBuffer(notes, volumeScale = 0.75, sampleRate = 22050) {
  const totalSec = notes.reduce((max, n) => Math.max(max, n.start + n.dur), 0) + 0.06;
  const numSamples = Math.ceil(totalSec * sampleRate);
  const pcm = Buffer.alloc(numSamples * 2);
  const volMult = Math.max(0, Math.min(1, Number(volumeScale)));

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const n of notes) {
      if (t >= n.start && t <= n.start + n.dur) {
        const localT = t - n.start;
        const env = Math.min(1, localT / 0.012) * Math.exp((-(n.decay || 3.8) * localT) / n.dur);
        const phase = 2 * Math.PI * n.freq * localT;
        let wave = 0;
        if (n.wave === 'square') {
          // Retro 8-bit Pokémon chiptune square wave (softened slightly)
          wave = (Math.sin(phase) >= 0 ? 0.65 : -0.65) + Math.sin(phase) * 0.25;
        } else if (n.wave === 'triangle') {
          wave = (2 / Math.PI) * Math.asin(Math.sin(phase));
        } else {
          // Rich Hextech crystalline harmonic
          wave = Math.sin(phase) * 0.68 + Math.sin(phase * 2) * 0.22 + Math.sin(phase * 3) * 0.1;
        }
        val += wave * env * (n.vol || 0.28) * volMult;
      }
    }
    const clamped = Math.max(-1, Math.min(1, val));
    pcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

function getSoundNotes(theme, kind) {
  if (theme === 'silent') return null;

  // Capture / Shiny / Resurrected themes
  if (kind === 'captured' || kind === 'resurrected') {
    if (theme === 'pokemon') {
      // Classic 8-bit Pokémon caught fanfare vibe!
      return [
        { freq: 523.25, start: 0.0, dur: 0.11, wave: 'square', vol: 0.2, decay: 2.2 },
        { freq: 523.25, start: 0.12, dur: 0.11, wave: 'square', vol: 0.2, decay: 2.2 },
        { freq: 523.25, start: 0.24, dur: 0.11, wave: 'square', vol: 0.2, decay: 2.2 },
        { freq: 659.25, start: 0.36, dur: 0.16, wave: 'square', vol: 0.22, decay: 2.0 },
        { freq: 587.33, start: 0.54, dur: 0.14, wave: 'square', vol: 0.2, decay: 2.0 },
        { freq: 783.99, start: 0.7, dur: 0.52, wave: 'square', vol: 0.24, decay: 2.5 },
        { freq: 392.0, start: 0.7, dur: 0.52, wave: 'triangle', vol: 0.22, decay: 2.5 }
      ];
    }
    if (theme === 'arcade') {
      // Jackpot / Power-up arcade sweep
      return [
        { freq: 440, start: 0.0, dur: 0.08, wave: 'triangle', vol: 0.3 },
        { freq: 554.37, start: 0.07, dur: 0.08, wave: 'triangle', vol: 0.3 },
        { freq: 659.25, start: 0.14, dur: 0.08, wave: 'triangle', vol: 0.3 },
        { freq: 880, start: 0.21, dur: 0.14, wave: 'square', vol: 0.22 },
        { freq: 1108.73, start: 0.32, dur: 0.14, wave: 'square', vol: 0.22 },
        { freq: 1318.5, start: 0.43, dur: 0.45, wave: 'sine', vol: 0.34, decay: 3.0 }
      ];
    }
    // Default 'hextech'
    return [
      { freq: 523.25, start: 0.0, dur: 0.16, vol: 0.28 },
      { freq: 659.25, start: 0.1, dur: 0.16, vol: 0.28 },
      { freq: 783.99, start: 0.2, dur: 0.22, vol: 0.3 },
      { freq: 1046.5, start: 0.32, dur: 0.54, vol: 0.34 }
    ];
  }

  if (kind === 'shiny') {
    if (theme === 'pokemon') {
      return [
        { freq: 1046.5, start: 0.0, dur: 0.09, wave: 'square', vol: 0.2 },
        { freq: 1318.5, start: 0.07, dur: 0.09, wave: 'square', vol: 0.2 },
        { freq: 1567.98, start: 0.14, dur: 0.09, wave: 'square', vol: 0.2 },
        { freq: 2093.0, start: 0.21, dur: 0.22, wave: 'square', vol: 0.22 },
        { freq: 1567.98, start: 0.36, dur: 0.1, wave: 'square', vol: 0.18 },
        { freq: 2093.0, start: 0.46, dur: 0.55, wave: 'square', vol: 0.24, decay: 2.5 }
      ];
    }
    if (theme === 'arcade') {
      return [
        { freq: 587.33, start: 0.0, dur: 0.08, wave: 'triangle', vol: 0.28 },
        { freq: 783.99, start: 0.06, dur: 0.08, wave: 'triangle', vol: 0.28 },
        { freq: 1046.5, start: 0.12, dur: 0.1, wave: 'square', vol: 0.2 },
        { freq: 1318.5, start: 0.19, dur: 0.12, wave: 'square', vol: 0.22 },
        { freq: 1567.98, start: 0.27, dur: 0.16, wave: 'sine', vol: 0.3 },
        { freq: 2093.0, start: 0.38, dur: 0.62, wave: 'sine', vol: 0.34, decay: 2.6 }
      ];
    }
    return [
      { freq: 783.99, start: 0.0, dur: 0.14, vol: 0.26 },
      { freq: 987.77, start: 0.08, dur: 0.14, vol: 0.26 },
      { freq: 1174.66, start: 0.16, dur: 0.18, vol: 0.28 },
      { freq: 1567.98, start: 0.24, dur: 0.26, vol: 0.3 },
      { freq: 2093.0, start: 0.36, dur: 0.6, vol: 0.32 }
    ];
  }

  if (kind === 'milestone') {
    return [
      { freq: 440, start: 0.0, dur: 0.14, vol: 0.28 },
      { freq: 554.37, start: 0.11, dur: 0.14, vol: 0.28 },
      { freq: 659.25, start: 0.22, dur: 0.18, vol: 0.3 },
      { freq: 880, start: 0.34, dur: 0.55, vol: 0.34 }
    ];
  }

  if (kind === 'nemesis') {
    return [
      { freq: 220, start: 0.0, dur: 0.22, wave: 'triangle', vol: 0.28 },
      { freq: 207.65, start: 0.18, dur: 0.25, wave: 'triangle', vol: 0.28 },
      { freq: 196.0, start: 0.38, dur: 0.42, wave: 'triangle', vol: 0.3 }
    ];
  }

  if (kind === 'nearmiss') {
    return [
      { freq: 440.0, start: 0.0, dur: 0.12, vol: 0.22 },
      { freq: 370.0, start: 0.11, dur: 0.24, vol: 0.2 }
    ];
  }

  if (kind === 'champ_warn') {
    return [
      { freq: 310, start: 0.0, dur: 0.12, wave: 'square', vol: 0.16 },
      { freq: 245, start: 0.13, dur: 0.18, wave: 'square', vol: 0.16 }
    ];
  }

  return null;
}

function getOrGenerateSoundFile(theme = 'hextech', volumePct = 75, kind = 'captured') {
  ensureDirs();
  const safeTheme = ['hextech', 'pokemon', 'arcade', 'silent'].includes(theme) ? theme : 'hextech';
  const clampedVol = Math.max(0, Math.min(100, Math.round(Number(volumePct) || 0)));
  if (safeTheme === 'silent' || clampedVol === 0) return null;

  const notes = getSoundNotes(safeTheme, kind);
  if (!notes) return null;

  const fileName = `${safeTheme}_${kind}_v${clampedVol}.wav`;
  const filePath = path.join(SOUNDS_DIR, fileName);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, buildWavBuffer(notes, clampedVol / 100));
  }
  return filePath;
}

async function ensureChampionIcon(championId, iconUrl) {
  if (!championId || !iconUrl) return null;
  ensureDirs();
  const safeId = String(championId).replace(/[^a-zA-Z0-9_-]/g, '');
  const localPath = path.join(ICONS_DIR, `${safeId}.png`);
  if (fs.existsSync(localPath)) return localPath;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(iconUrl, { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const arrBuf = await res.arrayBuffer();
    fs.writeFileSync(localPath, Buffer.from(arrBuf));
    return localPath;
  } catch {
    return null;
  }
}

function startOverlay() {
  if (process.platform !== 'win32') return false;
  if (overlayProc && !overlayProc.killed) return true;
  ensureDirs();

  try {
    overlayProc = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', OVERLAY_SCRIPT],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true
      }
    );

    overlayProc.stderr.on('data', () => {});
    overlayProc.on('exit', () => {
      overlayProc = null;
    });

    return true;
  } catch {
    overlayProc = null;
    return false;
  }
}

function sendOverlayCommand(obj) {
  if (!overlayProc || !overlayProc.stdin || overlayProc.killed) return false;
  try {
    const b64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
    overlayProc.stdin.write(`${b64}\n`);
    return true;
  } catch {
    return false;
  }
}

function stopOverlay() {
  if (!overlayProc) return;
  sendOverlayCommand({ cmd: 'quit' });
  try {
    overlayProc.kill();
  } catch {}
  overlayProc = null;
}

function setEnabled(enabled) {
  overlayEnabled = Boolean(enabled);
  if (overlayEnabled) {
    startOverlay();
  } else {
    stopOverlay();
  }
}

function isRunning() {
  return Boolean(overlayProc && !overlayProc.killed);
}

async function ensureOverlayReady() {
  if (!overlayEnabled || process.platform !== 'win32') return false;
  if (!overlayProc || overlayProc.killed) {
    startOverlay();
    await new Promise((r) => setTimeout(r, 480));
  }
  return Boolean(overlayProc && overlayProc.stdin && !overlayProc.killed);
}

async function showOverlayAlert({
  kind,
  tag,
  title,
  subtitle,
  championId,
  iconUrl,
  soundEnabled = true,
  captureSoundTheme = 'hextech',
  overlayVolume = 75,
  durationMs = null
}) {
  const ready = await ensureOverlayReady();
  if (!ready) return false;

  const iconPath = await ensureChampionIcon(championId, iconUrl);
  const soundPath = soundEnabled ? getOrGenerateSoundFile(captureSoundTheme, overlayVolume, kind) : null;

  return sendOverlayCommand({
    cmd: 'alert',
    kind: kind || 'captured',
    tag: tag || 'CHAMPION CAPTURE !',
    title: title || 'Champion',
    subtitle: subtitle || '',
    iconPath,
    soundPath,
    durationMs
  });
}

async function updateMiniHud({ visible, aliveCount, winsMod, winsStep, lastLife, playedChamp, killLines }) {
  if (!overlayEnabled || process.platform !== 'win32') return false;
  if (!visible) {
    if (!isRunning()) return true;
    return sendOverlayCommand({ cmd: 'hud', visible: false });
  }
  const ready = await ensureOverlayReady();
  if (!ready) return false;

  return sendOverlayCommand({
    cmd: 'hud',
    visible: true,
    aliveCount: Number(aliveCount) || 0,
    winsMod: Number(winsMod) || 0,
    winsStep: Number(winsStep) || 5,
    lastLife: Boolean(lastLife),
    playedChamp: playedChamp || '',
    killLines: Array.isArray(killLines) ? killLines.slice(0, 6) : []
  });
}

async function playPreviewSound({ captureSoundTheme = 'hextech', overlayVolume = 75, kind = 'captured' }) {
  if (process.platform !== 'win32') return false;
  const soundPath = getOrGenerateSoundFile(captureSoundTheme, overlayVolume, kind);
  if (!soundPath) return false;

  // If overlay is running, let it play cleanly without spawning a new process
  if (isRunning()) {
    return sendOverlayCommand({ cmd: 'sound', soundPath });
  }

  // Otherwise play directly via one-shot PowerShell SoundPlayer
  try {
    spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-WindowStyle',
        'Hidden',
        '-Command',
        `[System.Media.SoundPlayer]::new('${soundPath.replace(/'/g, "''")}').PlaySync()`
      ],
      { windowsHide: true, stdio: 'ignore' }
    );
    return true;
  } catch {
    return false;
  }
}

process.on('exit', stopOverlay);
process.on('SIGINT', () => {
  stopOverlay();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopOverlay();
  process.exit(0);
});

module.exports = {
  startOverlay,
  stopOverlay,
  setEnabled,
  isRunning,
  showOverlayAlert,
  updateMiniHud,
  playPreviewSound
};
