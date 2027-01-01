import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function writeWav(filePath, notes, durationSec) {
  const sampleRate = 44100;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM
  buf.writeUInt16LE(1, 20); // Linear PCM
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    let sample = 0;
    for (const n of notes) {
      if (t < n.start || t > n.start + n.dur) continue;
      const lt = t - n.start;
      const env = Math.min(1, lt / 0.012) * Math.exp(-lt * n.decay);
      sample += Math.sin(2 * Math.PI * n.freq * lt) * env * n.gain;
      sample += Math.sin(2 * Math.PI * n.freq * 2 * lt) * env * (n.gain * 0.22);
    }
    const clamped = Math.max(-0.92, Math.min(0.92, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
}

async function build() {
  // 1. Generate clean original chimes (done.wav & ask.wav)
  const soundsDir = path.join(ROOT, 'assets', 'sounds');
  writeWav(
    path.join(soundsDir, 'done.wav'),
    [
      { freq: 523.25, start: 0.0, dur: 0.32, decay: 9, gain: 0.28 }, // C5
      { freq: 783.99, start: 0.08, dur: 0.34, decay: 8, gain: 0.26 }, // G5
      { freq: 1046.5, start: 0.16, dur: 0.28, decay: 9, gain: 0.2 }, // C6
    ],
    0.45,
  );
  writeWav(
    path.join(soundsDir, 'ask.wav'),
    [
      { freq: 659.25, start: 0.0, dur: 0.2, decay: 11, gain: 0.26 }, // E5
      { freq: 880.0, start: 0.12, dur: 0.22, decay: 10, gain: 0.28 }, // A5
    ],
    0.36,
  );

  // 2. Bundle frontend UI into single self-contained HTML
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'ui', 'app.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    write: false,
  });

  const jsCode = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const cssCode = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'styles.css'), 'utf8');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Live Status</title>
  <style>${cssCode}</style>
</head>
<body>
  <div id="app"></div>
  <div id="lightbox-slot"></div>
  <div id="toast-slot"></div>
  <script>${jsCode}</script>
</body>
</html>
`;

  const distDir = path.join(ROOT, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  const outPath = path.join(distDir, 'app.html');
  fs.writeFileSync(outPath, html, 'utf8');

  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes >= 1_000_000) {
    throw new Error(`dist/app.html too large (${bytes} bytes >= 1 MiB)`);
  }
  console.log(`Built dist/app.html (${bytes} bytes) and audio chimes in assets/sounds/`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
