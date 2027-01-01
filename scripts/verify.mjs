import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildDashboardState } from '../src/server/telemetry.mjs';
import { approvePhase, readRoadmap } from '../src/server/roadmap.mjs';
import { saveSettings } from '../src/server/storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeSamplePng(width = 32, height = 32) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const idx = y * stride + 1 + x * 4;
      raw[idx] = (x * 8) & 255;
      raw[idx + 1] = (y * 8) & 255;
      raw[idx + 2] = ((x + y) * 5) & 255;
      raw[idx + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 0 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function setupFixtures(tmpRoot) {
  const tempBrain = path.join(tmpRoot, 'brain');
  const tempData = path.join(tmpRoot, 'data');
  const tempWs = path.join(tmpRoot, 'sample-workspace');
  const convId = '00000000-0000-4000-8000-000000000001';

  fs.mkdirSync(tempData, { recursive: true });
  fs.mkdirSync(tempWs, { recursive: true });

  const transcriptPath = path.join(tempBrain, convId, '.system_generated', 'logs', 'transcript.jsonl');
  fs.mkdirSync(path.dirname(transcriptPath), { recursive: true });
  const nowIso = new Date().toISOString();
  const lines = [
    JSON.stringify({
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: nowIso,
      content: '<USER_REQUEST>\nVerify Live Status telemetry\n</USER_REQUEST>',
    }),
    JSON.stringify({
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: nowIso,
      model: 'gemini-4-carbon-high',
      input_tokens: 12000,
      cache_read_tokens: 48000,
      output_tokens: 900,
      tool_calls: [
        {
          name: 'update_focus',
          args: { focus: '"Verifying portable telemetry"' },
        },
      ],
    }),
  ];
  fs.writeFileSync(transcriptPath, `${lines.join('\n')}\n`, 'utf8');

  const pngBuf = makeSamplePng(32, 32);
  assert.ok(pngBuf.length > 300, 'Expected synthetic PNG > 300 bytes');
  fs.writeFileSync(path.join(tempWs, 'preview.png'), pngBuf);

  return { tempBrain, tempData, tempWs, convId };
}

function runHook(payload, tempData, tempBrain) {
  const start = performance.now();
  const res = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'track.mjs')], {
    cwd: ROOT,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      ...process.env,
      PLUGIN_DATA: tempData,
      ANTIGRAVITY_BRAIN_DIR: tempBrain,
      LIVE_STATUS_NO_POINTER: '1',
    },
  });
  const ms = Math.round(performance.now() - start);
  return { ...res, ms };
}

async function testHooks({ tempData, tempBrain, tempWs }) {
  // Mute chimes during automated test run
  saveSettings(tempData, { chimes: false });

  const convId = 'test-conv-live-status';
  const base = {
    conversationId: convId,
    workspacePaths: [tempWs],
    cwd: tempWs,
    modelName: 'gemini-4-carbon-high',
    lastUserInput: '<USER_REQUEST>\nBuild Live Status\n</USER_REQUEST>',
  };

  const cases = [
    { ...base, hookEventName: 'SessionStart' },
    { ...base, hookEventName: 'PreInvocation', invocationNum: 0 },
    {
      ...base,
      hookEventName: 'PreToolUse',
      toolCall: { id: 'tc_1', name: 'update_focus', args: { focus: 'Verifying live hooks' } },
    },
    {
      ...base,
      hookEventName: 'PreToolUse',
      toolCall: {
        id: 'tc_2',
        name: 'update_steps',
        args: {
          steps: [
            { title: 'Build bundle', status: 'done' },
            { title: 'Run checks', status: 'in_progress' },
            { title: 'Finish', status: 'pending' },
          ],
        },
      },
    },
    {
      ...base,
      hookEventName: 'PreToolUse',
      toolCall: {
        id: 'tc_3',
        name: 'invoke_subagent',
        args: { Role: 'Code Reviewer', TypeName: 'research', Prompt: 'Audit hooks.json' },
      },
    },
    {
      ...base,
      hookEventName: 'PostToolUse',
      toolCall: { id: 'tc_1', name: 'update_focus', args: {} },
    },
    { ...base, hookEventName: 'PostInvocation', invocationNum: 0 },
    { ...base, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
  ];

  let maxMs = 0;
  for (const ev of cases) {
    const out = runHook(ev, tempData, tempBrain);
    maxMs = Math.max(maxMs, out.ms);
    assert.equal(out.status, 0, `Hook ${ev.hookEventName} exited ${out.status}: ${out.stderr}`);
    const parsed = JSON.parse(out.stdout.trim());
    if (ev.hookEventName === 'Stop') {
      assert.deepEqual(parsed, { decision: 'allow' });
    } else {
      assert.deepEqual(parsed, {});
    }
    assert.equal('injectSteps' in parsed, false, 'Hook must never injectSteps');
  }

  const saved = JSON.parse(
    fs.readFileSync(path.join(tempData, 'conversations', `${convId}.json`), 'utf8'),
  );
  assert.equal(saved.focus, 'Verifying live hooks');
  assert.equal(saved.steps.length, 3);
  assert.equal(saved.subagents.length, 1);
  assert.equal(saved.phase, 'ready');
  console.log(`PASS hooks (${cases.length} events, max ${maxMs}ms)`);
}

async function testTranscriptAndPhotos({ tempData, tempWs, convId }) {
  const st = buildDashboardState({
    dataDir: tempData,
    conversationId: convId,
    workspacePath: tempWs,
  });

  assert.equal(st.usage.fiveHour.totalTokens, 60900, 'Expected exact 5h synthetic tokens');
  assert.equal(st.usage.sevenDay.totalTokens, 60900, 'Expected exact 7d synthetic tokens');
  assert.equal(st.usage.fiveHour.cacheHitPct, 80, 'Expected 80% cache hit ratio');
  assert.equal(st.leadAgent.model, 'Gemini 4 Carbon (High)');
  assert.equal(st.leadAgent.doing, 'Verifying portable telemetry');
  assert.ok(st.photos.items.length >= 1, 'Expected at least 1 workspace image');
  const pic = st.photos.items.find((p) => p.name === 'preview.png');
  assert.ok(pic, 'Expected preview.png in sample workspace');
  assert.equal(pic.width, 32);
  assert.equal(pic.height, 32);
  assert.ok(
    st.photos.previewDataUrl.startsWith('data:image/png;base64,'),
    'Expected valid data:image/png preview URL',
  );
  console.log(
    `PASS transcript+photos (model=${st.leadAgent.model}, 5h=${st.usage.fiveHour.totalTokens} tok, photos=${st.photos.items.length})`,
  );
}

async function testRoadmap({ tempWs }) {
  const rmFile = path.join(tempWs, 'docs', 'roadmap.json');
  fs.mkdirSync(path.dirname(rmFile), { recursive: true });
  fs.writeFileSync(
    rmFile,
    JSON.stringify(
      {
        goal: 'Demo milestone',
        phases: [
          { name: 'Phase 1: Init', state: 'done' },
          { name: 'Phase 2: Core', state: 'review', hours: [1, 2] },
          { name: 'Phase 3: Release', state: 'open', hours: [2, 3] },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );

  const before = readRoadmap(tempWs);
  assert.ok(before, 'Expected roadmap to load');
  assert.equal(before.reviewPhaseIndex, 1);

  const res = approvePhase(tempWs, 1);
  assert.equal(res.approvedName, 'Phase 2: Core');
  assert.equal(res.nextPhaseName, 'Phase 3: Release');
  assert.equal(res.roadmap.phases[1].state, 'done');
  assert.equal(res.roadmap.phases[2].state, 'running');
  assert.equal(res.roadmap.reviewPhaseIndex, -1);
  console.log('PASS roadmap approval round-trip');
}

async function testMcpServer({ tempData, tempBrain, tempWs, convId }) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'src', 'server', 'index.mjs'), `--data-dir=${tempData}`],
    env: {
      ...process.env,
      ANTIGRAVITY_BRAIN_DIR: tempBrain,
      LIVE_STATUS_NO_POINTER: '1',
    },
  });
  const client = new Client({ name: 'verify-client', version: '1.0.0' }, { capabilities: {} });

  await client.connect(transport);
  try {
    const resources = await client.listResources();
    const appRes = resources.resources.find((r) => r.uri === 'ui://live-status/app.html');
    assert.ok(appRes, 'Missing ui://live-status/app.html resource');
    assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await client.readResource({ uri: 'ui://live-status/app.html' });
    const html = readRes.contents[0]?.text || '';
    assert.ok(html.includes('<div id="app">') && html.length > 5000, 'Bundled HTML looks incomplete');

    const tools = await client.listTools();
    const openTool = tools.tools.find((t) => t.name === 'open_live_status');
    assert.ok(openTool, 'Missing open_live_status tool');
    const eps = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    assert.ok(eps.some((e) => e.type === 'aux_pane'), 'Missing aux_pane entrypoint');
    assert.ok(eps.some((e) => e.type === 'global'), 'Missing global entrypoint');

    for (const appOnlyName of [
      'app_get_state',
      'app_save_settings',
      'app_get_photo',
      'app_approve_roadmap',
    ]) {
      const t = tools.tools.find((x) => x.name === appOnlyName);
      assert.ok(t, `Missing ${appOnlyName}`);
      assert.deepEqual(t._meta?.ui?.visibility, ['app'], `${appOnlyName} must be app-only`);
    }

    const openCall = await client.callTool({ name: 'open_live_status', arguments: {} });
    const openBytes = Buffer.byteLength(JSON.stringify(openCall), 'utf8');
    assert.ok(openBytes < 500_000, `open_live_status result too large: ${openBytes} bytes`);
    assert.ok(openCall.structuredContent?.leadAgent, 'Missing structuredContent.leadAgent');

    const pollCall = await client.callTool({
      name: 'app_get_state',
      arguments: {
        conversationId: convId,
        workspacePath: tempWs,
      },
    });
    const pollBytes = Buffer.byteLength(JSON.stringify(pollCall), 'utf8');
    assert.ok(pollBytes < 500_000, `app_get_state result too large: ${pollBytes} bytes`);
    assert.ok(pollCall.structuredContent?.photos?.items?.length >= 1);

    console.log(
      `PASS mcp-server (html=${html.length}B, open=${openBytes}B, poll=${pollBytes}B, tools=${tools.tools.length})`,
    );
  } finally {
    await client.close();
  }
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'live-status-verify-'));
  try {
    const ctx = setupFixtures(tmpRoot);
    process.env.ANTIGRAVITY_BRAIN_DIR = ctx.tempBrain;
    process.env.LIVE_STATUS_NO_POINTER = '1';

    await testHooks(ctx);
    await testTranscriptAndPhotos(ctx);
    await testRoadmap(ctx);
    await testMcpServer(ctx);
    console.log('ALL VERIFICATION CHECKS PASSED');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
