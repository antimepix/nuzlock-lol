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

// Generate crisp PCM WAV chimes in pure Node.js (zero dependencies!)
function buildWavBuffer(notes, sampleRate = 22050) {
  const totalSec = notes.reduce((max, n) => Math.max(max, n.start + n.dur), 0) + 0.05;
  const numSamples = Math.ceil(totalSec * sampleRate);
  const pcm = Buffer.alloc(numSamples * 2);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const n of notes) {
      if (t >= n.start && t <= n.start + n.dur) {
        const localT = t - n.start;
        const env = Math.min(1, localT / 0.015) * Math.exp((-3.8 * localT) / n.dur);
        const wave = Math.sin(2 * Math.PI * n.freq * localT) * 0.7 + Math.sin(4 * Math.PI * n.freq * localT) * 0.25;
        val += wave * env * (n.vol || 0.28);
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
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

function ensureSoundFiles() {
  ensureDirs();
  const files = {
    capture: [
      { freq: 523.25, start: 0.0, dur: 0.16, vol: 0.28 },
      { freq: 659.25, start: 0.1, dur: 0.16, vol: 0.28 },
      { freq: 783.99, start: 0.2, dur: 0.22, vol: 0.3 },
      { freq: 1046.5, start: 0.32, dur: 0.52, vol: 0.34 }
    ],
    shiny: [
      { freq: 783.99, start: 0.0, dur: 0.14, vol: 0.26 },
      { freq: 987.77, start: 0.08, dur: 0.14, vol: 0.26 },
      { freq: 1174.66, start: 0.16, dur: 0.18, vol: 0.28 },
      { freq: 1567.98, start: 0.24, dur: 0.26, vol: 0.3 },
      { freq: 2093.0, start: 0.36, dur: 0.6, vol: 0.32 }
    ],
    nearmiss: [
      { freq: 440.0, start: 0.0, dur: 0.12, vol: 0.22 },
      { freq: 370.0, start: 0.11, dur: 0.24, vol: 0.2 }
    ]
  };

  for (const [name, notes] of Object.entries(files)) {
    const filePath = path.join(SOUNDS_DIR, `${name}.wav`);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, buildWavBuffer(notes));
    }
  }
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
  ensureSoundFiles();

  try {
    overlayProc = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', OVERLAY_SCRIPT],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true
      }
    );

    overlayProc.stderr.on('data', () => {
      // Silently ignore minor stderr noise
    });

    overlayProc.on('exit', () => {
      overlayProc = null;
    });

    return true;
  } catch {
    overlayProc = null;
    return false;
  }
}

function stopOverlay() {
  if (!overlayProc) return;
  try {
    const b64 = Buffer.from(JSON.stringify({ cmd: 'quit' }), 'utf8').toString('base64');
    overlayProc.stdin.write(`${b64}\n`);
  } catch {}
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

async function showOverlayAlert({ kind, tag, title, subtitle, championId, iconUrl, soundEnabled = true, durationMs = null }) {
  if (!overlayEnabled || process.platform !== 'win32') return false;
  if (!overlayProc || overlayProc.killed) {
    startOverlay();
    // Wait briefly for WPF window to initialize on first launch
    await new Promise((r) => setTimeout(r, 450));
  }
  if (!overlayProc || !overlayProc.stdin || overlayProc.killed) return false;

  const iconPath = await ensureChampionIcon(championId, iconUrl);
  let soundPath = null;
  if (soundEnabled) {
    ensureSoundFiles();
    if (kind === 'shiny') soundPath = path.join(SOUNDS_DIR, 'shiny.wav');
    else if (kind === 'captured' || kind === 'resurrected') soundPath = path.join(SOUNDS_DIR, 'capture.wav');
    else if (kind === 'nearmiss') soundPath = path.join(SOUNDS_DIR, 'nearmiss.wav');
  }

  const payload = {
    kind: kind || 'captured',
    tag: tag || 'CHAMPION CAPTURE !',
    title: title || 'Champion',
    subtitle: subtitle || '',
    iconPath,
    soundPath,
    durationMs
  };

  try {
    const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    overlayProc.stdin.write(`${b64}\n`);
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
  showOverlayAlert
};
