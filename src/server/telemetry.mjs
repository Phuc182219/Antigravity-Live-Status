import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanUserPrompt, readJson, readSettings, summarizeToolArgs } from './storage.mjs';
import { readRoadmap } from './roadmap.mjs';
import { scanPhotos } from './photos.mjs';

function getBrainRoot() {
  return process.env.ANTIGRAVITY_BRAIN_DIR
    ? path.resolve(process.env.ANTIGRAVITY_BRAIN_DIR)
    : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}
const transcriptCache = new Map();

export function formatModelName(raw) {
  if (!raw || typeof raw !== 'string') return 'Antigravity';
  const s = raw.trim().toLowerCase();
  if (!s || s === 'auto') return 'Auto';
  if (s.includes('carbon')) {
    const level = s.includes('xhigh')
      ? ' (Extra)'
      : s.includes('high')
        ? ' (High)'
        : s.includes('low')
          ? ' (Low)'
          : s.includes('medium')
            ? ' (Medium)'
            : '';
    return `Gemini 4 Carbon${level}`;
  }
  if (s.includes('neon')) {
    const level = s.includes('xhigh')
      ? ' (Extra)'
      : s.includes('high')
        ? ' (High)'
        : s.includes('low')
          ? ' (Low)'
          : s.includes('medium')
            ? ' (Medium)'
            : '';
    return `Gemini 4 Neon${level}`;
  }
  if (s.includes('hydrogen')) {
    const level = s.includes('xhigh')
      ? ' (Extra)'
      : s.includes('high')
        ? ' (High)'
        : s.includes('low')
          ? ' (Low)'
          : s.includes('medium')
            ? ' (Medium)'
            : '';
    return `Gemini 4 Hydrogen${level}`;
  }
  if (s.includes('orchestrator')) return 'Orchestrator';
  if (s === 'flash_lite') return 'Flash Lite';
  if (s === 'flash') return 'Flash';
  if (s === 'pro') return 'Pro';
  return raw;
}

export function unwrapArgValue(val) {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed) return '';
  const first = trimmed[0];
  if (
    first === '"' ||
    first === '[' ||
    first === '{' ||
    trimmed === 'true' ||
    trimmed === 'false' ||
    trimmed === 'null' ||
    /^-?\d+(\.\d+)?$/.test(trimmed)
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return val;
    }
  }
  return val;
}

export function unwrapArgs(rawArgs) {
  if (!rawArgs || typeof rawArgs !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    out[k] = unwrapArgValue(v);
  }
  return out;
}

export function classifyRole(roleOrType = '') {
  const s = String(roleOrType).toLowerCase();
  if (s.includes('browser') || s.includes('web') || s.includes('ui')) return 'browser';
  if (s.includes('research') || s.includes('search') || s.includes('explor') || s.includes('audit')) {
    return 'research';
  }
  if (s.includes('test') || s.includes('verif') || s.includes('qa') || s.includes('debug')) return 'tester';
  if (s.includes('image') || s.includes('design') || s.includes('art') || s.includes('icon')) return 'artist';
  if (s.includes('plan') || s.includes('arch') || s.includes('lead') || s.includes('review')) return 'planner';
  if (s.includes('code') || s.includes('impl') || s.includes('build') || s.includes('fix') || s.includes('dev')) {
    return 'coder';
  }
  return 'allround';
}

export function classifyToolCategory(toolName = '') {
  const t = String(toolName).toLowerCase();
  if (t === 'write_file' || t === 'edit_file') return 'code';
  if (t === 'run_command' || t === 'manage_task') return 'command';
  if (t === 'read_file') return 'read';
  if (t === 'search_web' || t === 'search_marketplace') return 'web';
  if (t.includes('browser')) return 'browser';
  if (t === 'invoke_subagent' || t === 'send_message' || t === 'run_workflow' || t === 'swarm') return 'team';
  if (t === 'ask_question') return 'ask';
  if (t === 'update_steps' || t === 'update_focus' || t === 'exit_plan_mode' || t === 'enter_plan_mode') {
    return 'plan';
  }
  return 'general';
}

function parseTimestamp(iso) {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function parseCompletedAtFromContent(content) {
  if (typeof content !== 'string') return 0;
  const match = content.match(/Completed At:\s*([^\n]+)/);
  if (!match) return 0;
  return parseTimestamp(match[1].trim());
}

function inferWorkspaceFromPath(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  if (!filePath.startsWith('/')) return '';
  if (filePath.includes('/.gemini/')) return '';
  const dir = path.dirname(filePath);
  let cur = dir;
  const home = os.homedir();
  for (let i = 0; i < 6; i += 1) {
    if (!cur || cur === '/' || cur === home) break;
    if (
      fs.existsSync(path.join(cur, '.git')) ||
      fs.existsSync(path.join(cur, 'package.json')) ||
      fs.existsSync(path.join(cur, 'README.md'))
    ) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return fs.existsSync(dir) && dir !== '/' && dir !== home ? dir : '';
}

export function parseTranscriptFile(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
  let st;
  try {
    st = fs.statSync(transcriptPath);
  } catch {
    return null;
  }

  const cached = transcriptCache.get(transcriptPath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.summary;
  }

  let rawText = '';
  try {
    rawText = fs.readFileSync(transcriptPath, 'utf8');
  } catch {
    return null;
  }

  const lines = rawText.split('\n');
  const events = [];
  const calls = [];
  const subagents = [];
  const spawnedChildIds = new Set();
  const stepTimestamps = new Map();

  let model = '';
  let focus = '';
  let lastPrompt = '';
  let lastReplyText = '';
  let latestSteps = [];
  let turnStartedAt = 0;
  let lastActivityAt = 0;
  let lastStepType = '';
  let lastToolName = '';
  let pendingToolCalls = 0;
  let editedAfterLastCommand = false;
  let lastCommandFailed = false;
  let inferredWorkspace = '';
  let latestContextTokens = 0;

  let convInputTokens = 0;
  let convCacheReadTokens = 0;
  let convOutputTokens = 0;
  let convTurns = 0;
  let convModelCalls = 0;

  const pendingSubagentCalls = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }

    const ts = parseTimestamp(obj.created_at) || st.mtimeMs;
    if (ts > lastActivityAt) lastActivityAt = ts;
    lastStepType = String(obj.type || '');

    if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT') {
      convTurns += 1;
      turnStartedAt = ts;
      const cleaned = cleanUserPrompt(obj.content);
      if (cleaned) lastPrompt = cleaned;
      pendingToolCalls = 0;
      events.push({ ts, kind: 'turn', model: model || 'auto' });
      continue;
    }

    if (obj.source === 'MODEL' && (obj.model || obj.input_tokens || obj.output_tokens || obj.tool_calls)) {
      const inTok = Number(obj.input_tokens || 0);
      const cacheTok = Number(obj.cache_read_tokens || 0);
      const outTok = Number(obj.output_tokens || 0);
      if (obj.model) model = String(obj.model);

      if (inTok > 0 || cacheTok > 0 || outTok > 0) {
        convModelCalls += 1;
        convInputTokens += inTok;
        convCacheReadTokens += cacheTok;
        convOutputTokens += outTok;
        latestContextTokens = inTok + cacheTok;
        events.push({
          ts,
          kind: 'model',
          model: model || 'auto',
          inputTokens: inTok,
          cacheReadTokens: cacheTok,
          outputTokens: outTok,
        });
      }

      if (typeof obj.content === 'string' && obj.content.trim()) {
        lastReplyText = obj.content.trim();
      }

      const tcs = Array.isArray(obj.tool_calls) ? obj.tool_calls : [];
      if (tcs.length > 0) {
        pendingToolCalls = tcs.length;
        for (const tc of tcs) {
          const name = String(tc?.name || 'tool');
          const args = unwrapArgs(tc?.args);
          lastToolName = name;

          if (name === 'update_focus' && typeof args.focus === 'string' && args.focus.trim()) {
            focus = args.focus.trim();
          }

          if (name === 'update_steps' && Array.isArray(args.steps)) {
            latestSteps = args.steps.map((s) => {
              const title = String(s?.title || '').trim();
              const status = String(s?.status || 'pending');
              const existing = stepTimestamps.get(title) || {};
              if (status === 'in_progress' && !existing.startedAt) existing.startedAt = ts;
              if ((status === 'done' || status === 'failed' || status === 'skipped') && !existing.endedAt) {
                if (!existing.startedAt) existing.startedAt = ts;
                existing.endedAt = ts;
              }
              stepTimestamps.set(title, existing);
              return {
                title,
                status,
                startedAt: existing.startedAt || 0,
                endedAt: existing.endedAt || 0,
              };
            });
          }

          if (name === 'read_file' || name === 'write_file' || name === 'edit_file') {
            if (!inferredWorkspace && typeof args.Path === 'string') {
              const ws = inferWorkspaceFromPath(args.Path);
              if (ws) inferredWorkspace = ws;
            }
          }
          if (name === 'write_file' || name === 'edit_file') {
            editedAfterLastCommand = true;
          }
          if (name === 'run_command') {
            editedAfterLastCommand = false;
          }

          const detail = summarizeToolArgs(name, args);
          const callRec = {
            id: `step_${obj.step_index}_${calls.length}`,
            tool: name,
            detail,
            startedAt: ts,
            endedAt: 0,
            state: 'running',
          };
          calls.push(callRec);

          if (name === 'invoke_subagent') {
            const sub = {
              id: callRec.id,
              role: String(args.Role || args.TypeName || 'Subagent'),
              typeName: String(args.TypeName || 'self'),
              model: String(args.Model || model || ''),
              task: String(args.Prompt || '').slice(0, 280),
              startedAt: ts,
              endedAt: 0,
              state: 'running',
              childConversationId: '',
            };
            subagents.push(sub);
            pendingSubagentCalls.push(sub);
          }
        }
      } else {
        pendingToolCalls = 0;
      }
      continue;
    }

    if (obj.type === 'GENERIC' && obj.source === 'MODEL') {
      const completedAt = parseCompletedAtFromContent(obj.content) || ts;
      const exitCode = typeof obj.exit_code === 'number' ? obj.exit_code : 0;

      const openCall = calls.find((c) => c.state === 'running');
      if (openCall) {
        openCall.endedAt = completedAt;
        openCall.state = exitCode !== 0 ? 'error' : 'ok';
        if (openCall.tool === 'run_command') {
          lastCommandFailed = exitCode !== 0;
        }
      }
      if (pendingToolCalls > 0) pendingToolCalls -= 1;

      if (pendingSubagentCalls.length > 0 && typeof obj.content === 'string') {
        const uuidMatch = obj.content.match(
          /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
        );
        if (uuidMatch) {
          const nextSub = pendingSubagentCalls.shift();
          nextSub.childConversationId = uuidMatch[0];
          spawnedChildIds.add(uuidMatch[0]);
        }
      }
    }
  }

  const summary = {
    transcriptPath,
    mtimeMs: st.mtimeMs,
    model,
    focus,
    lastPrompt,
    lastReplyText,
    steps: latestSteps,
    calls: calls.slice(-25),
    subagents: subagents.slice(-16),
    spawnedChildIds: [...spawnedChildIds],
    turnStartedAt,
    lastActivityAt,
    lastStepType,
    lastToolName,
    pendingToolCalls,
    editedAfterLastCommand,
    lastCommandFailed,
    inferredWorkspace,
    latestContextTokens,
    tokens: {
      inputTokens: convInputTokens,
      cacheReadTokens: convCacheReadTokens,
      outputTokens: convOutputTokens,
      totalTokens: convInputTokens + convCacheReadTokens + convOutputTokens,
    },
    turns: convTurns,
    modelCalls: convModelCalls,
    events,
  };

  transcriptCache.set(transcriptPath, { mtimeMs: st.mtimeMs, size: st.size, summary });
  return summary;
}

function listBrainConversations() {
  const brainRoot = getBrainRoot();
  if (!fs.existsSync(brainRoot)) return [];
  const entries = [];
  let dirs;
  try {
    dirs = fs.readdirSync(brainRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const tPath = path.join(brainRoot, d.name, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      if (fs.existsSync(tPath)) {
        const st = fs.statSync(tPath);
        entries.push({
          conversationId: d.name,
          transcriptPath: tPath,
          artifactDirectoryPath: path.join(brainRoot, d.name),
          mtimeMs: st.mtimeMs,
        });
      }
    } catch {
      // Ignore inaccessible dir.
    }
  }

  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return entries;
}

function computeRollingUsage(brainConvs, now, settings) {
  const cutoff7d = now - 7 * 86_400_000;
  const cutoff5h = now - 5 * 3_600_000;

  const emptyBucket = () => ({
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    nonCachedTokens: 0,
    cacheHitPct: 0,
    turns: 0,
    modelCalls: 0,
    perModel: {},
    oldestEventTs: 0,
  });

  const fiveHour = emptyBucket();
  const sevenDay = emptyBucket();

  for (const conv of brainConvs) {
    if (conv.mtimeMs < cutoff7d) continue;
    const parsed = parseTranscriptFile(conv.transcriptPath);
    if (!parsed) continue;

    for (const ev of parsed.events) {
      if (ev.ts < cutoff7d) continue;
      const targets = ev.ts >= cutoff5h ? [fiveHour, sevenDay] : [sevenDay];
      for (const b of targets) {
        if (!b.oldestEventTs || ev.ts < b.oldestEventTs) b.oldestEventTs = ev.ts;
        if (ev.kind === 'turn') {
          b.turns += 1;
        } else if (ev.kind === 'model') {
          b.modelCalls += 1;
          b.inputTokens += ev.inputTokens;
          b.cacheReadTokens += ev.cacheReadTokens;
          b.outputTokens += ev.outputTokens;
          const total = ev.inputTokens + ev.cacheReadTokens + ev.outputTokens;
          b.totalTokens += total;
          b.nonCachedTokens += ev.inputTokens + ev.outputTokens;
          const label = formatModelName(ev.model);
          b.perModel[label] = (b.perModel[label] || 0) + total;
        }
      }
    }
  }

  for (const [bucket, budget, windowMs] of [
    [fiveHour, settings.tokenBudget5h, 5 * 3_600_000],
    [sevenDay, settings.tokenBudget7d, 7 * 86_400_000],
  ]) {
    const promptTotal = bucket.inputTokens + bucket.cacheReadTokens;
    bucket.cacheHitPct = promptTotal > 0 ? Math.round((bucket.cacheReadTokens / promptTotal) * 100) : 0;
    bucket.budgetTokens = budget;
    bucket.percentUsed = Math.min(100, Math.round((bucket.totalTokens / Math.max(1, budget)) * 100));
    bucket.rollsOffAt = bucket.oldestEventTs ? bucket.oldestEventTs + windowMs : 0;
    const elapsedHrs = bucket.oldestEventTs
      ? Math.max(0.25, (now - bucket.oldestEventTs) / 3_600_000)
      : 1;
    bucket.hourlyPace = Math.round(bucket.totalTokens / elapsedHrs);
    bucket.topModels = Object.entries(bucket.perModel)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, tokens]) => ({ name, tokens }));
  }

  return { fiveHour, sevenDay };
}

function median(arr, fallback) {
  if (!Array.isArray(arr) || arr.length === 0) return fallback;
  const sorted = [...arr].filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return fallback;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function buildSmartSuggestions({ steps, roadmap, parsed, phase }) {
  const ideas = [];
  const seen = new Set();
  const push = (id, text, from, role, kind, param = '') => {
    const clean = String(text || '').trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    ideas.push({ id, text: clean, from, role, kind, param });
  };

  if (roadmap && roadmap.reviewPhaseIndex >= 0) {
    const p = roadmap.phases[roadmap.reviewPhaseIndex];
    push(
      'roadmap_review',
      `Review and approve "${p.name}" to continue`,
      'Roadmap',
      'planner',
      'roadmap_review',
      p.name,
    );
  } else if (roadmap) {
    const nextOpen = roadmap.phases.find((p) => p.state === 'open');
    if (nextOpen) {
      push(
        'roadmap_next',
        `Start next roadmap phase: ${nextOpen.name}`,
        'Roadmap',
        'planner',
        'roadmap_next',
        nextOpen.name,
      );
    }
  }

  const nextPendingStep = steps.find((s) => s.status === 'pending');
  if (nextPendingStep) {
    push(
      'next_step',
      `Continue with step: ${nextPendingStep.title}`,
      'Plan',
      'planner',
      'next_step',
      nextPendingStep.title,
    );
  }

  if (parsed?.lastCommandFailed || phase === 'error') {
    push(
      'fix_error',
      'Diagnose and fix the last failed command',
      'Diagnostics',
      'tester',
      'fix_error',
    );
  }

  if (parsed?.editedAfterLastCommand) {
    push(
      'run_tests',
      'Run verification checks on the recently modified files',
      'Workspace',
      'tester',
      'run_tests',
    );
  }

  if (parsed?.latestContextTokens > 120_000) {
    push(
      'summarize_progress',
      'Summarize progress and decisions so far before continuing',
      'Context',
      'research',
      'summarize_progress',
    );
  }

  if (parsed?.lastReplyText) {
    const lines = parsed.lastReplyText.split('\n');
    for (const line of lines) {
      const m = line.match(/^\s*(?:[-*]|\d+\.)\s+\*{0,2}([^*\n]{12,95})\*{0,2}/);
      if (m && ideas.length < 5) {
        const candidate = m[1].trim();
        if (/^(next|run|open|test|verify|try|add|update|check|review)/i.test(candidate)) {
          push(`reply_${ideas.length}`, candidate, 'Latest reply', 'allround', 'latest_reply', candidate);
        }
      }
    }
  }

  if (ideas.length < 3) {
    push(
      'review_edge_cases',
      'Review edge cases and verify the changes end-to-end',
      'Checklist',
      'coder',
      'review_edge_cases',
    );
  }

  return ideas.slice(0, 5);
}

export function buildDashboardState({ dataDir, conversationId, workspacePath, selectedPhotoPath }) {
  const now = Date.now();
  const settings = readSettings(dataDir);
  const typical = readJson(path.join(dataDir, 'typical.json'), { tools: {}, roles: {}, turns: [] });
  const brainConvs = listBrainConversations();

  // Identify child subagent conversation IDs from recent brain transcripts.
  const childIds = new Set();
  for (const conv of brainConvs.slice(0, 12)) {
    const p = parseTranscriptFile(conv.transcriptPath);
    if (p) {
      for (const cid of p.spawnedChildIds) childIds.add(cid);
    }
  }

  const activePointer = readJson(path.join(dataDir, 'active.json'), null);

  let targetConvId = String(conversationId || '').trim();
  if (!targetConvId && activePointer?.conversationId) {
    const activeHookAge = now - Number(activePointer.updatedAt || 0);
    const newestTop = brainConvs.find((c) => !childIds.has(c.conversationId)) || brainConvs[0];
    if (newestTop && newestTop.mtimeMs > Number(activePointer.updatedAt || 0) + 5000 && activeHookAge > 15_000) {
      targetConvId = newestTop.conversationId;
    } else {
      targetConvId = activePointer.conversationId;
    }
  }
  if (!targetConvId) {
    const newestTop = brainConvs.find((c) => !childIds.has(c.conversationId)) || brainConvs[0];
    targetConvId = newestTop ? newestTop.conversationId : '';
  }

  const safeId = targetConvId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const hookState = targetConvId
    ? readJson(path.join(dataDir, 'conversations', `${safeId}.json`), null)
    : null;

  const brainRoot = getBrainRoot();
  const transcriptPath =
    hookState?.transcriptPath ||
    (targetConvId
      ? path.join(brainRoot, targetConvId, '.system_generated', 'logs', 'transcript.jsonl')
      : '');
  const artifactDirectoryPath =
    hookState?.artifactDirectoryPath ||
    (targetConvId ? path.join(brainRoot, targetConvId) : '');

  const parsed = transcriptPath ? parseTranscriptFile(transcriptPath) : null;

  const resolvedWorkspace =
    (typeof workspacePath === 'string' && workspacePath.trim()) ||
    (Array.isArray(hookState?.workspacePaths) && hookState.workspacePaths[0]) ||
    hookState?.cwd ||
    (activePointer?.conversationId === targetConvId ? activePointer.workspacePath : '') ||
    parsed?.inferredWorkspace ||
    activePointer?.workspacePath ||
    '';

  // Merge calls & steps (prefer hookState when fresher than transcript mtime).
  const hookFresher = Boolean(hookState && hookState.updatedAt >= (parsed?.mtimeMs || 0) - 500);
  const steps =
    hookFresher && Array.isArray(hookState?.steps) && hookState.steps.length > 0
      ? hookState.steps
      : parsed?.steps || hookState?.steps || [];

  const calls =
    hookFresher && Array.isArray(hookState?.calls) && hookState.calls.length > 0
      ? hookState.calls
      : parsed?.calls || hookState?.calls || [];

  const rawModel = (hookFresher ? hookState?.modelName : '') || parsed?.model || hookState?.modelName || 'auto';
  const modelLabel = formatModelName(rawModel);

  const runningCall = [...calls].reverse().find((c) => c.state === 'running');
  const latestCall = calls.length > 0 ? calls[calls.length - 1] : null;
  const focus = (hookFresher ? hookState?.focus : '') || parsed?.focus || hookState?.focus || '';
  const lastPrompt = hookState?.lastPrompt || parsed?.lastPrompt || '';

  // Determine live phase
  let phase = 'ready';
  if (hookFresher && hookState?.phase) {
    phase = hookState.phase;
    if (
      phase === 'ready' &&
      hookState.turnEndedAt > 0 &&
      now - hookState.turnEndedAt < 10_000 &&
      hookState.terminationReason === 'NO_TOOL_CALL'
    ) {
      phase = 'done';
    }
    if ((phase === 'thinking' || phase === 'tool') && now - hookState.updatedAt > 180_000) {
      phase = 'ready';
    }
  } else if (parsed) {
    const age = now - parsed.lastActivityAt;
    if (parsed.lastToolName === 'ask_question' && parsed.pendingToolCalls > 0 && age < 600_000) {
      phase = 'waiting_user';
    } else if (parsed.pendingToolCalls > 0 && age < 120_000) {
      phase = 'tool';
    } else if (parsed.lastStepType === 'USER_INPUT' && age < 120_000) {
      phase = 'thinking';
    } else if (age < 10_000) {
      phase = 'done';
    } else {
      phase = 'ready';
    }
  }

  const turnStartedAt =
    (hookFresher && hookState?.turnStartedAt) || parsed?.turnStartedAt || hookState?.turnStartedAt || 0;
  const turnEndedAt =
    phase === 'ready' || phase === 'done' || phase === 'error'
      ? hookState?.turnEndedAt || parsed?.lastActivityAt || 0
      : 0;
  const elapsedMs = turnStartedAt > 0 ? Math.max(0, (turnEndedAt || now) - turnStartedAt) : 0;

  // Estimate ETA & progress %
  const typicalTurnMs = median(typical.turns, 45_000);
  let etaMs = 0;
  let progressPct = phase === 'done' || phase === 'ready' ? 100 : 12;

  if (phase === 'thinking' || phase === 'tool' || phase === 'waiting_user') {
    if (steps.length >= 2) {
      const doneSteps = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
      const inProg = steps.filter((s) => s.status === 'in_progress').length;
      const effectiveDone = doneSteps + inProg * 0.45;
      progressPct = Math.min(95, Math.max(8, Math.round((effectiveDone / steps.length) * 100)));
      if (doneSteps > 0 && elapsedMs > 2000) {
        const msPerStep = elapsedMs / doneSteps;
        const remainingSteps = Math.max(0.5, steps.length - effectiveDone);
        etaMs = Math.round(msPerStep * remainingSteps);
      } else {
        etaMs = Math.max(5000, Math.round(typicalTurnMs * (1 - progressPct / 100)));
      }
    } else {
      const ratio = elapsedMs / Math.max(15_000, typicalTurnMs);
      progressPct = Math.min(92, Math.max(10, Math.round((1 - Math.exp(-ratio * 1.4)) * 95)));
      etaMs = Math.max(3000, typicalTurnMs - elapsedMs);
    }
  }

  // Merge subagents & enrich with child transcripts/hook states
  const rawSubs = new Map();
  for (const s of parsed?.subagents || []) rawSubs.set(s.id, { ...s });
  for (const s of hookState?.subagents || []) {
    if (!rawSubs.has(s.id)) rawSubs.set(s.id, { ...s });
  }

  const subagents = [...rawSubs.values()].map((sub) => {
    let subDoing = sub.task;
    let subState = sub.state || 'running';
    let subModel = formatModelName(sub.model || rawModel);
    let subTokens = 0;
    let subCalls = [];
    let subEndedAt = sub.endedAt || 0;

    if (sub.childConversationId) {
      const childSafeId = sub.childConversationId.replace(/[^a-zA-Z0-9._-]/g, '_');
      const childHook = readJson(path.join(dataDir, 'conversations', `${childSafeId}.json`), null);
      const childTPath = path.join(
        brainRoot,
        sub.childConversationId,
        '.system_generated',
        'logs',
        'transcript.jsonl',
      );
      const childParsed = parseTranscriptFile(childTPath);

      if (childParsed) {
        subTokens = childParsed.tokens.totalTokens;
        if (childParsed.model) subModel = formatModelName(childParsed.model);
        if (childParsed.focus) subDoing = childParsed.focus;
        else if (childParsed.calls.length > 0) {
          const lastC = childParsed.calls[childParsed.calls.length - 1];
          subDoing = `${lastC.tool}: ${lastC.detail}`;
        }
        subCalls = childParsed.calls.slice(-6);
        if (childParsed.pendingToolCalls === 0 && now - childParsed.lastActivityAt > 15_000) {
          subState = 'done';
          subEndedAt = childParsed.lastActivityAt;
        }
      }
      if (childHook) {
        if (childHook.focus) subDoing = childHook.focus;
        if (childHook.phase === 'ready') {
          subState = 'done';
          subEndedAt = childHook.turnEndedAt || childHook.updatedAt;
        } else if (childHook.phase === 'error') {
          subState = 'error';
          subEndedAt = childHook.turnEndedAt || childHook.updatedAt;
        } else if (now - childHook.updatedAt < 120_000) {
          subState = 'running';
        }
      }
    }

    const subElapsed = sub.startedAt > 0 ? Math.max(0, (subEndedAt || now) - sub.startedAt) : 0;
    const roleKind = classifyRole(`${sub.role} ${sub.typeName}`);
    const typicalRoleMs = median(typical.roles?.[roleKind], 35_000);
    const subEta = subState === 'running' ? Math.max(3000, typicalRoleMs - subElapsed) : 0;
    const subPct =
      subState === 'done'
        ? 100
        : subState === 'error'
          ? 100
          : Math.min(92, Math.max(12, Math.round((subElapsed / Math.max(12_000, typicalRoleMs)) * 90)));

    return {
      id: sub.id,
      childConversationId: sub.childConversationId || '',
      name: sub.role || sub.typeName || 'Subagent',
      role: roleKind,
      typeName: sub.typeName || 'self',
      model: subModel,
      state: subState,
      mood: subState === 'running' ? 'working' : subState === 'error' ? 'error' : 'done',
      doing: subDoing || 'Working...',
      task: sub.task || '',
      startedAt: sub.startedAt || 0,
      endedAt: subEndedAt,
      elapsedMs: subElapsed,
      etaMs: subEta,
      progressPct: subPct,
      tokens: subTokens,
      recentCalls: subCalls,
    };
  });

  const activeTool = runningCall?.tool || (phase === 'tool' ? latestCall?.tool : '') || '';
  const toolCategory =
    phase === 'waiting_user'
      ? 'ask'
      : subagents.some((s) => s.state === 'running') && !activeTool
        ? 'team'
        : classifyToolCategory(activeTool);

  const leadDoing =
    focus ||
    (runningCall ? `${runningCall.tool}: ${runningCall.detail}` : '') ||
    (latestCall && phase !== 'ready' ? `${latestCall.tool}: ${latestCall.detail}` : '') ||
    lastPrompt ||
    'Ready for your next request';

  const leadAgent = {
    id: 'lead',
    name: 'Lead Agent',
    role: toolCategory === 'code' ? 'coder' : toolCategory === 'read' ? 'research' : 'planner',
    model: modelLabel,
    state: phase === 'error' ? 'error' : phase === 'ready' || phase === 'done' ? 'idle' : 'running',
    mood:
      phase === 'tool'
        ? 'working'
        : phase === 'thinking'
          ? 'thinking'
          : phase === 'waiting_user'
            ? 'asking'
            : phase === 'done'
              ? 'done'
              : phase === 'error'
                ? 'error'
                : 'idle',
    doing: leadDoing,
    task: lastPrompt,
    startedAt: turnStartedAt,
    endedAt: turnEndedAt,
    elapsedMs,
    etaMs,
    progressPct,
    tokens: parsed?.tokens?.totalTokens || 0,
    recentCalls: calls.slice(-8).reverse(),
  };

  const usage = computeRollingUsage(brainConvs, now, settings);
  const roadmap = readRoadmap(resolvedWorkspace);
  const photos = scanPhotos({
    workspacePath: resolvedWorkspace,
    artifactDirectoryPath,
    selectedPhotoPath,
    dataDir,
  });
  const suggestions = buildSmartSuggestions({ steps, roadmap, parsed, phase });

  return {
    generatedAt: now,
    conversationId: targetConvId,
    workspacePath: resolvedWorkspace,
    workspaceName: resolvedWorkspace ? path.basename(resolvedWorkspace) : '',
    phase,
    toolCategory,
    model: modelLabel,
    turnStartedAt,
    turnEndedAt,
    elapsedMs,
    etaMs,
    progressPct,
    activeSubagentCount: subagents.filter((s) => s.state === 'running').length,
    leadAgent,
    subagents,
    steps: steps.map((s) => ({
      title: s.title,
      status: s.status,
      durationMs: s.startedAt && s.endedAt ? Math.max(0, s.endedAt - s.startedAt) : s.startedAt ? Math.max(0, now - s.startedAt) : 0,
    })),
    recentCalls: calls
      .slice(-12)
      .reverse()
      .map((c) => ({
        id: c.id,
        tool: c.tool,
        detail: c.detail || c.tool,
        state: c.state,
        durationMs: c.endedAt && c.startedAt ? Math.max(0, c.endedAt - c.startedAt) : c.startedAt ? Math.max(0, now - c.startedAt) : 0,
      })),
    usage,
    suggestions,
    photos,
    roadmap,
    settings,
  };
}
