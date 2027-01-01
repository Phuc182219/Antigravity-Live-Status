import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function loadTsModule(tsPath, tmpDir, name) {
  const res = await esbuild.build({
    entryPoints: [tsPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
  });
  const out = path.join(tmpDir, `${name}.mjs`);
  fs.writeFileSync(out, res.outputFiles[0].text, 'utf8');
  return import(pathToFileURL(out).href);
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Could not find Chrome/Chromium binary. Set CHROME_PATH and re-run.');
}

const AUTH_MOCKUP_SVG = `
<svg viewBox="0 0 420 150" width="420" height="150" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="ag1" x1="0" y1="0" x2="420" y2="150" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#172554"/>
    </linearGradient>
    <linearGradient id="ag2" x1="0" y1="0" x2="180" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#34d399"/>
    </linearGradient>
  </defs>
  <rect width="420" height="150" fill="url(#ag1)"/>
  <rect x="14" y="14" width="392" height="24" rx="6" fill="#1e293b" stroke="#334155"/>
  <circle cx="28" cy="26" r="4" fill="#ef4444"/>
  <circle cx="42" cy="26" r="4" fill="#f59e0b"/>
  <circle cx="56" cy="26" r="4" fill="#10b981"/>
  <text x="76" y="30" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="10.5" font-weight="600">OAuth2 Token Refresh Flow — Session Lock</text>
  <!-- Nodes -->
  <rect x="22" y="54" width="96" height="44" rx="8" fill="#1e293b" stroke="#38bdf8" stroke-width="1.5"/>
  <text x="34" y="72" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700">Client Request</text>
  <text x="34" y="87" fill="#38bdf8" font-family="monospace" font-size="9">401 expired</text>

  <line x1="118" y1="76" x2="152" y2="76" stroke="url(#ag2)" stroke-width="2.5"/>
  <polygon points="150,71 160,76 150,81" fill="#34d399"/>

  <rect x="162" y="50" width="106" height="52" rx="8" fill="#1e293b" stroke="#34d399" stroke-width="1.5"/>
  <text x="174" y="69" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700">Singleflight Lock</text>
  <text x="174" y="83" fill="#34d399" font-family="monospace" font-size="9">1 refresh / key</text>
  <text x="174" y="95" fill="#94a3b8" font-family="monospace" font-size="8.5">backoff: 250ms</text>

  <line x1="268" y1="76" x2="300" y2="76" stroke="#a78bfa" stroke-width="2.5"/>
  <polygon points="298,71 308,76 298,81" fill="#a78bfa"/>

  <rect x="310" y="54" width="88" height="44" rx="8" fill="#1e293b" stroke="#a78bfa" stroke-width="1.5"/>
  <text x="322" y="72" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700">Token Store</text>
  <text x="322" y="87" fill="#a78bfa" font-family="monospace" font-size="9">200 rotated</text>

  <!-- Latency sparkline footer -->
  <rect x="22" y="112" width="376" height="24" rx="6" fill="#0b1220" stroke="#1e293b"/>
  <text x="32" y="128" fill="#34d399" font-family="monospace" font-size="9.5">✓ 18/18 auth tests passing</text>
  <text x="275" y="128" fill="#94a3b8" font-family="monospace" font-size="9.5">p95 refresh: 41ms</text>
</svg>
`;

const LOBBY_HUD_SVG = `
<svg viewBox="0 0 420 150" width="420" height="150" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="lg1" x1="0" y1="0" x2="420" y2="150" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0d1321"/>
      <stop offset="100%" stop-color="#1e1b4b"/>
    </linearGradient>
    <linearGradient id="lgFill" x1="0" y1="60" x2="0" y2="128" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
    </linearGradient>
  </defs>
  <rect width="420" height="150" fill="url(#lg1)"/>
  <!-- Header bar -->
  <rect x="14" y="14" width="392" height="26" rx="6" fill="#1e293b" stroke="#334155"/>
  <circle cx="28" cy="27" r="4.5" fill="#34d399"/>
  <text x="40" y="31" fill="#f1f5f9" font-family="system-ui,sans-serif" font-size="11" font-weight="700">MATCHMAKING LOBBY · REGION US-WEST</text>
  <rect x="336" y="19" width="60" height="16" rx="8" fill="#065f46"/>
  <text x="348" y="30" fill="#6ee7b7" font-family="monospace" font-size="9.5" font-weight="700">24 ms</text>
  <!-- Left metrics -->
  <rect x="14" y="48" width="132" height="88" rx="8" fill="#111827" stroke="#334155"/>
  <text x="24" y="66" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600">SQUAD SYNC</text>
  <text x="24" y="88" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="18" font-weight="800">4 / 4</text>
  <text x="24" y="104" fill="#34d399" font-family="monospace" font-size="9">● WebSocket OK</text>
  <text x="24" y="119" fill="#fbbf24" font-family="monospace" font-size="9">tick: 60.0 Hz</text>
  <!-- Latency graph -->
  <rect x="156" y="48" width="250" height="88" rx="8" fill="#111827" stroke="#334155"/>
  <text x="168" y="65" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600">RTT LATENCY (LIVE TELEMETRY)</text>
  <line x1="168" y1="84" x2="394" y2="84" stroke="#1e293b" stroke-dasharray="3 3"/>
  <line x1="168" y1="104" x2="394" y2="104" stroke="#1e293b" stroke-dasharray="3 3"/>
  <polygon points="168,124 168,104 202,98 236,101 270,89 304,95 338,91 372,94 394,88 394,124" fill="url(#lgFill)"/>
  <polyline points="168,104 202,98 236,101 270,89 304,95 338,91 372,94 394,88" fill="none" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="394" cy="88" r="3.5" fill="#34d399"/>
</svg>
`;

function svgDataUrl(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg.trim(), 'utf8').toString('base64')}`;
}

function cardHead(title, badge, extra = '') {
  return `
    <div class="card-head">
      <div class="card-title-wrap">
        <span class="card-title">${title}</span>
        ${badge ? `<span class="card-badge">${badge}</span>` : ''}
      </div>
      <div class="card-actions">
        ${extra}
        <button class="icon-btn arrow-btn">↑</button>
        <button class="icon-btn arrow-btn">↓</button>
      </div>
    </div>
  `;
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-status-preview-'));
  try {
    const { renderMascotStage } = await loadTsModule(
      path.join(ROOT, 'src', 'ui', 'mascot.ts'),
      tmpDir,
      'mascot',
    );
    const { renderTradeFigure } = await loadTsModule(
      path.join(ROOT, 'src', 'ui', 'figures.ts'),
      tmpDir,
      'figures',
    );
    const stylesCss = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'styles.css'), 'utf8');

    const leftColumn = `
      <div class="showcase-col">
        <div class="col-label">Solo Agent · Coding &amp; Context Pills</div>
        <div class="panel-frame">
          <div class="app-shell">
            <header class="stage-card">
              ${renderMascotStage({ phase: 'tool', toolCategory: 'code', activeSubagents: 0 })}
              <div class="stage-bar">
                <div class="stage-left">
                  <span class="phase-pill phase-tool"><span class="phase-dot"></span><span>Working</span></span>
                  <span class="clock-pill">42s</span>
                  <span class="model-chip">Gemini 4 Carbon (High)</span>
                </div>
                <div class="toolbar">
                  <button class="icon-btn">🔔</button>
                  <button class="icon-btn">♪</button>
                  <button class="icon-btn">EN</button>
                  <button class="icon-btn">↺</button>
                </div>
              </div>
            </header>

            <section class="card">
              ${cardHead('Agents &amp; Crew', '1')}
              <div class="agent-row">
                <div class="agent-main">
                  ${renderTradeFigure('coder', 'working')}
                  <div class="agent-info">
                    <div class="agent-top">
                      <span class="agent-name">Lead Agent</span>
                      <span class="agent-meta">42s · ~18s left</span>
                    </div>
                    <div class="agent-doing">Refactoring OAuth token refresh and session cache</div>
                    <div class="bar-track"><div class="bar-fill amber" style="width: 68%"></div></div>
                  </div>
                </div>
              </div>
            </section>

            <section class="card">
              ${cardHead('Steps &amp; Activity', '2/4')}
              <button class="link-btn">Collapse completed</button>
              <div class="step-list">
                <div class="step-row done"><span class="step-left"><span class="step-mark mark-done">✓</span><span class="step-text">Inspect auth middleware and session store</span></span><span class="dur">14s</span></div>
                <div class="step-row done"><span class="step-left"><span class="step-mark mark-done">✓</span><span class="step-text">Add refresh lock and retry backoff</span></span><span class="dur">19s</span></div>
                <div class="step-row in_progress"><span class="step-left"><span class="step-mark mark-in_progress">●</span><span class="step-text">Update integration tests for expired tokens</span></span><span class="dur">9s</span></div>
                <div class="step-row pending"><span class="step-left"><span class="step-mark mark-pending">○</span><span class="step-text">Run full auth test suite</span></span></div>
              </div>
            </section>

            <section class="card">
              ${cardHead('Usage &amp; Pace', '86% cached', '<button class="icon-btn arrow-btn">⚙</button>')}
              <div class="usage-block">
                <div class="usage-top"><strong>5 Hours</strong><span>8.40M / 15.00M (56%)</span></div>
                <div class="bar-track"><div class="bar-fill green" style="width: 56%"></div></div>
                <div class="usage-sub"><span>Pace: 2.80M/h · 64 calls</span><span>Drops in 3h 25m</span></div>
              </div>
              <div class="usage-block">
                <div class="usage-top"><strong>7 Days</strong><span>41.20M / 100.00M (41%)</span></div>
                <div class="bar-track"><div class="bar-fill green" style="width: 41%"></div></div>
                <div class="usage-sub"><span>6.10M fresh + 35.10M cache</span><span>38 turns</span></div>
              </div>
              <div class="model-chips">
                <span class="tiny-chip">Gemini 4 Carbon (High) · 4.90M</span>
                <span class="tiny-chip">Gemini 4 Neon (High) · 2.30M</span>
                <span class="tiny-chip">Gemini 4 Hydrogen · 1.20M</span>
              </div>
              <div class="empty-note">Local transcript telemetry · Plan quota in Settings → Models &amp; Usage</div>
            </section>

            <section class="card">
              ${cardHead('Suggestions', '3')}
              <div class="empty-note">Click suggestions to attach as context pills to your next prompt.</div>
              <div class="idea-list">
                <button class="idea-chip picked">
                  <span class="idea-check">☑</span>
                  <span class="idea-body">
                    <span>Add clock-skew unit test for 30s token expiry</span>
                    <span class="idea-src">Workspace</span>
                  </span>
                </button>
                <button class="idea-chip">
                  <span class="idea-check">☐</span>
                  <span class="idea-body">
                    <span>Benchmark concurrent refresh requests under load</span>
                    <span class="idea-src">Plan</span>
                  </span>
                </button>
                <button class="idea-chip">
                  <span class="idea-check">☐</span>
                  <span class="idea-body">
                    <span>Verify logout revokes refresh cookie cleanly</span>
                    <span class="idea-src">Checklist</span>
                  </span>
                </button>
              </div>
              <div class="idea-footer">
                <span>1 attached to prompt</span>
                <div class="toolbar">
                  <button class="icon-btn">Clear</button>
                  <button class="primary-btn">Send now</button>
                </div>
              </div>
            </section>

            <section class="card">
              ${cardHead('Project Pictures', '1/4')}
              <div class="photo-frame">
                <img src="${svgDataUrl(AUTH_MOCKUP_SVG)}" alt="auth-flow-preview.png" />
              </div>
              <div class="photo-bar">
                <button class="icon-btn arrow-btn">‹</button>
                <span class="photo-meta"><strong>auth-flow-preview.png</strong> · 1280×720 · 2m ago</span>
                <button class="icon-btn arrow-btn">›</button>
              </div>
            </section>

            <footer class="panel-footer">
              <span>auth-service · 0-token telemetry</span>
              <span class="link-btn">Roadmap template</span>
            </footer>
          </div>
        </div>
      </div>
    `;

    const rightColumn = `
      <div class="showcase-col">
        <div class="col-label">Full Agent Crew · Subagents &amp; Road Map</div>
        <div class="panel-frame">
          <div class="app-shell">
            <header class="stage-card">
              ${renderMascotStage({ phase: 'tool', toolCategory: 'command', activeSubagents: 3 })}
              <div class="stage-bar">
                <div class="stage-left">
                  <span class="phase-pill phase-tool"><span class="phase-dot"></span><span>Working</span></span>
                  <span class="clock-pill">2m 15s</span>
                  <span class="model-chip">Gemini 4 Neon (High)</span>
                </div>
                <div class="toolbar">
                  <button class="icon-btn">🔔</button>
                  <button class="icon-btn">♪</button>
                  <button class="icon-btn">EN</button>
                  <button class="icon-btn">↺</button>
                </div>
              </div>
            </header>

            <div class="approval-banner">
              <div class="approval-text">
                <span class="approval-kicker">Phase waiting for review</span>
                <span class="approval-name">Phase 2: Multiplayer Sync</span>
              </div>
              <button class="primary-btn">Approve &amp; Continue</button>
            </div>

            <section class="card">
              ${cardHead('Agents &amp; Crew', '+3 subagents')}
              <div class="agent-row">
                <div class="agent-main">
                  ${renderTradeFigure('planner', 'thinking')}
                  <div class="agent-info">
                    <div class="agent-top">
                      <span class="agent-name">Lead Agent</span>
                      <span class="agent-meta">2m 15s · ~35s left</span>
                    </div>
                    <div class="agent-doing">Coordinating multiplayer state sync &amp; UI audit</div>
                    <div class="bar-track"><div class="bar-fill purple" style="width: 74%"></div></div>
                  </div>
                </div>
              </div>
              <div class="agent-row">
                <div class="agent-main">
                  ${renderTradeFigure('research', 'working')}
                  <div class="agent-info">
                    <div class="agent-top">
                      <span class="agent-name">Code Researcher</span>
                      <span class="agent-meta">1m 04s · ~15s left</span>
                    </div>
                    <div class="agent-doing">Auditing WebSocket reconnect edge cases</div>
                    <div class="bar-track"><div class="bar-fill amber" style="width: 82%"></div></div>
                  </div>
                </div>
              </div>
              <div class="agent-row">
                <div class="agent-main">
                  ${renderTradeFigure('browser', 'working')}
                  <div class="agent-info">
                    <div class="agent-top">
                      <span class="agent-name">UI Verifier</span>
                      <span class="agent-meta">48s · ~20s left</span>
                    </div>
                    <div class="agent-doing">Testing lobby latency overlay on localhost:5173</div>
                    <div class="bar-track"><div class="bar-fill amber" style="width: 64%"></div></div>
                  </div>
                </div>
              </div>
              <div class="agent-row">
                <div class="agent-main">
                  ${renderTradeFigure('artist', 'done')}
                  <div class="agent-info">
                    <div class="agent-top">
                      <span class="agent-name">Sprite Artist</span>
                      <span class="agent-meta">31s</span>
                    </div>
                    <div class="agent-doing">Generated rank badge icons (128×128)</div>
                    <div class="bar-track"><div class="bar-fill green" style="width: 100%"></div></div>
                  </div>
                </div>
              </div>
            </section>

            <section class="card">
              ${cardHead('Road Map', '6–9h left')}
              <div class="roadmap-goal">Ship playable v1.0 release</div>
              <div class="phase-list">
                <div class="phase-item done">
                  <div class="phase-top"><strong>Phase 1: Core Engine</strong><span class="phase-tag done">done</span></div>
                </div>
                <div class="phase-item review">
                  <div class="phase-top"><strong>Phase 2: Multiplayer Sync</strong><span class="phase-tag review">review · 2–3h</span></div>
                  <div><button class="primary-btn">Approve &amp; Continue</button></div>
                </div>
                <div class="phase-item running">
                  <div class="phase-top"><strong>Phase 3: Matchmaking &amp; HUD</strong><span class="phase-tag running">running · 4–6h</span></div>
                  <div class="phase-steps">
                    <span class="phase-step-pill done">✓ Lobby UI</span>
                    <span class="phase-step-pill done">✓ Ping graph</span>
                    <span class="phase-step-pill">○ Replay viewer</span>
                  </div>
                </div>
                <div class="phase-item open">
                  <div class="phase-top"><strong>Phase 4: Launch Build</strong><span class="phase-tag open">open · 2–3h</span></div>
                </div>
              </div>
            </section>

            <section class="card">
              ${cardHead('Project Pictures', '2/6')}
              <div class="photo-frame">
                <img src="${svgDataUrl(LOBBY_HUD_SVG)}" alt="lobby-hud-v2.png" />
              </div>
              <div class="photo-bar">
                <button class="icon-btn arrow-btn">‹</button>
                <span class="photo-meta"><strong>lobby-hud-v2.png</strong> · 1440×900 · 38s ago</span>
                <button class="icon-btn arrow-btn">›</button>
              </div>
            </section>

            <footer class="panel-footer">
              <span>nebula-arena · 0-token telemetry</span>
              <span>docs/roadmap.json</span>
            </footer>
          </div>
        </div>
      </div>
    `;

    const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <title>Antigravity Live Status Preview</title>
  <style>
    ${stylesCss}
    *, *::before, *::after { animation: none !important; transition: none !important; }
    .anim-packet { transform: translateX(14px); opacity: 1; }
    html, body {
      background: radial-gradient(circle at 20% 0%, #162033 0%, #090c12 60%, #06080d 100%);
      min-height: 100vh;
    }
    .showcase-wrap {
      width: 1040px;
      margin: 0 auto;
      padding: 22px 24px 26px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      align-items: start;
    }
    .showcase-col {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .col-label {
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #94a3b8;
      padding-left: 6px;
    }
    .panel-frame {
      background: #0f1117;
      border: 1px solid rgba(148, 163, 184, 0.22);
      border-radius: 16px;
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.45);
      overflow: hidden;
    }
    .app-shell {
      padding: 12px 12px 14px;
    }
    .photo-frame {
      min-height: 145px;
      max-height: 165px;
    }
    .photo-frame img {
      width: 100%;
      height: auto;
      max-height: 165px;
    }
  </style>
</head>
<body>
  <main class="showcase-wrap">
    ${leftColumn}
    ${rightColumn}
  </main>
</body>
</html>
`;

    const tmpHtml = path.join(tmpDir, 'preview.html');
    fs.writeFileSync(tmpHtml, html, 'utf8');

    const outPath = path.join(ROOT, 'images', 'live-status.png');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const chrome = findChrome();
    execFileSync(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        '--force-device-scale-factor=2',
        '--window-size=1040,1240',
        `--screenshot=${outPath}`,
        pathToFileURL(tmpHtml).href,
      ],
      { stdio: 'pipe', timeout: 20000 },
    );

    const st = fs.statSync(outPath);
    console.log(`Rendered ${outPath} (${st.size} bytes)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
