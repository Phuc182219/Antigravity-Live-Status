import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanUserPrompt,
  playChime,
  readJson,
  recordTypicalDuration,
  resolveDataDir,
  summarizeToolArgs,
  writeJsonAtomic,
} from '../src/server/storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');

function sanitizeId(id) {
  return String(id || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function mergeSteps(prevSteps, nextSteps, now) {
  const prevByTitle = new Map();
  for (const s of Array.isArray(prevSteps) ? prevSteps : []) {
    if (s && s.title) prevByTitle.set(s.title, s);
  }
  return nextSteps.map((s) => {
    const title = String(s?.title || '').trim();
    const status = String(s?.status || 'pending');
    const old = prevByTitle.get(title);
    let startedAt = old?.startedAt;
    let endedAt = old?.endedAt;
    if (status === 'in_progress' && !startedAt) startedAt = now;
    if ((status === 'done' || status === 'skipped' || status === 'failed') && !endedAt) {
      if (!startedAt) startedAt = now;
      endedAt = now;
    }
    return { title, status, startedAt, endedAt };
  });
}

function run() {
  let payload = {};
  try {
    const raw = fs.readFileSync(0, 'utf8');
    if (raw && raw.trim()) {
      payload = JSON.parse(raw);
    }
  } catch {
    payload = {};
  }

  const event = String(payload?.hookEventName || '');

  try {
    const dataDir = resolveDataDir(process.argv);
    const now = Date.now();
    const convId = String(payload?.conversationId || '').trim();

    if (convId) {
      const convPath = path.join(dataDir, 'conversations', `${sanitizeId(convId)}.json`);
      const state = readJson(convPath, {
        conversationId: convId,
        workspacePaths: [],
        cwd: '',
        transcriptPath: '',
        artifactDirectoryPath: '',
        modelName: '',
        phase: 'ready',
        focus: '',
        lastPrompt: '',
        turnStartedAt: 0,
        turnEndedAt: 0,
        calls: [],
        steps: [],
        subagents: [],
        updatedAt: 0,
      });

      if (Array.isArray(payload.workspacePaths) && payload.workspacePaths.length > 0) {
        state.workspacePaths = payload.workspacePaths;
      }
      if (typeof payload.cwd === 'string' && payload.cwd) state.cwd = payload.cwd;
      if (typeof payload.transcriptPath === 'string' && payload.transcriptPath) {
        state.transcriptPath = payload.transcriptPath;
      }
      if (typeof payload.artifactDirectoryPath === 'string' && payload.artifactDirectoryPath) {
        state.artifactDirectoryPath = payload.artifactDirectoryPath;
      }
      if (typeof payload.modelName === 'string' && payload.modelName) {
        state.modelName = payload.modelName;
      }

      if (event === 'SessionStart') {
        state.phase = 'ready';
        state.sessionStartedAt = state.sessionStartedAt || now;
      } else if (event === 'PreInvocation') {
        if (Number(payload.invocationNum) === 0 || !state.turnStartedAt) {
          state.turnStartedAt = now;
          state.turnEndedAt = 0;
          const prompt = cleanUserPrompt(payload.lastUserInput);
          if (prompt) state.lastPrompt = prompt;
        }
        state.phase = 'thinking';
      } else if (event === 'PreToolUse') {
        const tc = payload.toolCall || {};
        const toolName = String(tc.name || 'tool');
        const toolId = String(tc.id || `call_${now}`);
        const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
        const detail = summarizeToolArgs(toolName, args);

        if (toolName === 'ask_question') {
          state.phase = 'waiting_user';
          playChime('ask', PLUGIN_ROOT, dataDir, false);
        } else {
          state.phase = 'tool';
        }

        if (toolName === 'update_focus' && typeof args.focus === 'string' && args.focus.trim()) {
          state.focus = args.focus.trim();
        }
        if (toolName === 'update_steps' && Array.isArray(args.steps)) {
          state.steps = mergeSteps(state.steps, args.steps, now);
        }
        if (toolName === 'invoke_subagent') {
          const list = Array.isArray(state.subagents) ? state.subagents : [];
          const existing = list.find((a) => a.id === toolId);
          if (!existing) {
            list.push({
              id: toolId,
              role: String(args.Role || args.TypeName || 'Subagent'),
              typeName: String(args.TypeName || 'self'),
              model: String(args.Model || state.modelName || ''),
              task: String(args.Prompt || '').slice(0, 280),
              startedAt: now,
              state: 'running',
            });
            state.subagents = list.slice(-16);
          }
        }

        const calls = Array.isArray(state.calls) ? state.calls : [];
        const existingCall = calls.find((c) => c.id === toolId);
        if (existingCall) {
          existingCall.detail = detail || existingCall.detail;
          existingCall.state = 'running';
        } else {
          calls.push({
            id: toolId,
            tool: toolName,
            detail,
            startedAt: now,
            state: 'running',
          });
        }
        state.calls = calls.slice(-25);
      } else if (event === 'PostToolUse') {
        const tc = payload.toolCall || {};
        const toolName = String(tc.name || 'tool');
        const toolId = String(tc.id || '');
        const calls = Array.isArray(state.calls) ? state.calls : [];
        const match =
          calls.find((c) => toolId && c.id === toolId) ||
          [...calls].reverse().find((c) => c.tool === toolName && c.state === 'running');
        if (match) {
          match.endedAt = now;
          match.state = payload.error ? 'error' : 'ok';
          recordTypicalDuration(dataDir, 'tools', toolName, now - Number(match.startedAt || now));
        }
        state.phase = 'thinking';
      } else if (event === 'PostInvocation') {
        // Keep current phase; timestamp refreshed below.
      } else if (event === 'Stop') {
        const reason = String(payload.terminationReason || 'NO_TOOL_CALL');
        state.terminationReason = reason;
        state.fullyIdle = payload.fullyIdle !== false;
        state.turnEndedAt = now;
        state.phase = reason === 'ERROR' ? 'error' : 'ready';
        if (state.turnStartedAt > 0 && now > state.turnStartedAt) {
          recordTypicalDuration(dataDir, 'turns', 'turn', now - state.turnStartedAt);
        }
        if (reason !== 'USER_CANCELED') {
          playChime('done', PLUGIN_ROOT, dataDir, false);
        }
      }

      state.updatedAt = now;
      writeJsonAtomic(convPath, state);

      const primaryWorkspace =
        (Array.isArray(state.workspacePaths) && state.workspacePaths[0]) || state.cwd || '';
      if (primaryWorkspace || !fs.existsSync(path.join(dataDir, 'active.json'))) {
        writeJsonAtomic(path.join(dataDir, 'active.json'), {
          conversationId: convId,
          workspacePath: primaryWorkspace,
          transcriptPath: state.transcriptPath,
          artifactDirectoryPath: state.artifactDirectoryPath,
          updatedAt: now,
        });
      }
    }
  } catch {
    // Always fail open and emit strict protojson stdout.
  }

  if (event === 'Stop') {
    process.stdout.write('{"decision":"allow"}\n');
  } else {
    process.stdout.write('{}\n');
  }
}

run();
