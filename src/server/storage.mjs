import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const DEFAULT_ORDER = ['agents', 'steps', 'limits', 'ideas', 'photo', 'way'];

export const DEFAULT_SETTINGS = {
  order: [...DEFAULT_ORDER],
  chimes: true,
  language: 'auto',
  tokenBudget5h: 2_500_000,
  tokenBudget7d: 15_000_000,
  showEmptyRoadmap: false,
};

export const DEFAULT_DATA_DIR = path.join(
  os.homedir(),
  '.gemini',
  'antigravity',
  'plugin-data',
  'live-status',
);

const POINTER_FILE = path.join(DEFAULT_DATA_DIR, 'pointer.txt');

function isUsablePath(val) {
  if (!val || typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.includes('${PLUGIN_DATA}') || trimmed.includes('$PLUGIN_DATA')) {
    return false;
  }
  return true;
}

export function resolveDataDir(argv = process.argv) {
  let argDir = '';
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--data-dir=')) {
      argDir = token.slice('--data-dir='.length);
      break;
    }
    if (token === '--data-dir' && argv[i + 1]) {
      argDir = argv[i + 1];
      break;
    }
  }

  let chosen = '';
  const explicitArg = isUsablePath(argDir);
  const envDir = isUsablePath(process.env.PLUGIN_DATA) ? process.env.PLUGIN_DATA.trim() : '';

  if (explicitArg) {
    chosen = path.resolve(argDir.trim());
  } else if (envDir) {
    chosen = path.resolve(envDir);
  } else {
    try {
      if (fs.existsSync(POINTER_FILE)) {
        const pointed = fs.readFileSync(POINTER_FILE, 'utf8').trim();
        if (isUsablePath(pointed)) {
          chosen = path.resolve(pointed);
        }
      }
    } catch {
      // Ignore pointer read failure and use default.
    }
    if (!chosen) {
      chosen = DEFAULT_DATA_DIR;
    }
  }

  ensureDirs(chosen);

  if (
    process.env.LIVE_STATUS_NO_POINTER !== '1' &&
    (explicitArg || envDir) &&
    chosen !== DEFAULT_DATA_DIR
  ) {
    try {
      fs.mkdirSync(DEFAULT_DATA_DIR, { recursive: true });
      fs.writeFileSync(POINTER_FILE, `${chosen}\n`, 'utf8');
    } catch {
      // Non-fatal.
    }
  }

  return chosen;
}

export function ensureDirs(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'conversations'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'thumbs'), { recursive: true });
}

export function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function sanitizeOrder(order) {
  if (!Array.isArray(order)) return [...DEFAULT_ORDER];
  const valid = [];
  for (const id of order) {
    if (DEFAULT_ORDER.includes(id) && !valid.includes(id)) {
      valid.push(id);
    }
  }
  for (const id of DEFAULT_ORDER) {
    if (!valid.includes(id)) valid.push(id);
  }
  return valid;
}

export function readSettings(dataDir) {
  const stored = readJson(path.join(dataDir, 'settings.json'), {});
  const lang = ['auto', 'en', 'de', 'vi'].includes(stored.language) ? stored.language : 'auto';
  return {
    order: sanitizeOrder(stored.order),
    chimes: typeof stored.chimes === 'boolean' ? stored.chimes : DEFAULT_SETTINGS.chimes,
    language: lang,
    tokenBudget5h:
      typeof stored.tokenBudget5h === 'number' && stored.tokenBudget5h >= 100_000
        ? Math.round(stored.tokenBudget5h)
        : DEFAULT_SETTINGS.tokenBudget5h,
    tokenBudget7d:
      typeof stored.tokenBudget7d === 'number' && stored.tokenBudget7d >= 500_000
        ? Math.round(stored.tokenBudget7d)
        : DEFAULT_SETTINGS.tokenBudget7d,
    showEmptyRoadmap: Boolean(stored.showEmptyRoadmap),
  };
}

export function saveSettings(dataDir, patch = {}) {
  const current = readSettings(dataDir);
  const next = { ...current };
  if (patch.resetOrder === true) {
    next.order = [...DEFAULT_ORDER];
  } else if (Array.isArray(patch.order)) {
    next.order = sanitizeOrder(patch.order);
  }
  if (typeof patch.chimes === 'boolean') next.chimes = patch.chimes;
  if (['auto', 'en', 'de', 'vi'].includes(patch.language)) next.language = patch.language;
  if (typeof patch.tokenBudget5h === 'number' && Number.isFinite(patch.tokenBudget5h)) {
    next.tokenBudget5h = Math.max(100_000, Math.round(patch.tokenBudget5h));
  }
  if (typeof patch.tokenBudget7d === 'number' && Number.isFinite(patch.tokenBudget7d)) {
    next.tokenBudget7d = Math.max(500_000, Math.round(patch.tokenBudget7d));
  }
  if (typeof patch.showEmptyRoadmap === 'boolean') {
    next.showEmptyRoadmap = patch.showEmptyRoadmap;
  }
  writeJsonAtomic(path.join(dataDir, 'settings.json'), next);
  return next;
}

export function playChime(kind, pluginRoot, dataDir, force = false) {
  try {
    if (process.platform !== 'darwin') return false;
    const settings = readSettings(dataDir);
    if (!force && !settings.chimes) return false;

    const now = Date.now();
    const debouncePath = path.join(dataDir, 'last_chime.json');
    if (!force) {
      const prev = readJson(debouncePath, { at: 0 });
      if (now - Number(prev.at || 0) < 2500) {
        return false;
      }
      writeJsonAtomic(debouncePath, { at: now, kind });
    }

    const customSound = path.join(
      pluginRoot,
      'assets',
      'sounds',
      kind === 'ask' ? 'ask.wav' : 'done.wav',
    );
    const fallbackSound =
      kind === 'ask' ? '/System/Library/Sounds/Tink.aiff' : '/System/Library/Sounds/Glass.aiff';
    const soundPath = fs.existsSync(customSound) ? customSound : fallbackSound;
    if (!fs.existsSync(soundPath)) return false;

    const child = spawn('/usr/bin/afplay', [soundPath], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export function cleanUserPrompt(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const match = raw.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  const text = (match ? match[1] : raw)
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 240);
}

export function summarizeToolArgs(name, args) {
  if (!args || typeof args !== 'object') return '';
  const pick = (keys) => {
    for (const k of keys) {
      const v = args[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  };

  if (name === 'run_command') {
    return (pick(['toolSummary', 'CommandLine']) || 'Running command').slice(0, 120);
  }
  if (name === 'read_file' || name === 'write_file' || name === 'edit_file') {
    const p = pick(['Path', 'path']);
    return p ? path.basename(p) : name;
  }
  if (name === 'update_focus') {
    return pick(['focus']).slice(0, 120);
  }
  if (name === 'update_steps') {
    const list = Array.isArray(args.steps) ? args.steps : [];
    const active = list.find((s) => s?.status === 'in_progress');
    return active?.title ? String(active.title).slice(0, 120) : `${list.length} steps`;
  }
  if (name === 'invoke_subagent') {
    const role = pick(['Role', 'TypeName']) || 'Subagent';
    const prompt = pick(['Prompt']);
    return prompt ? `${role}: ${prompt.slice(0, 80)}` : role;
  }
  if (name === 'search_web') {
    return pick(['query']).slice(0, 120);
  }
  if (name === 'ask_question') {
    const first = Array.isArray(args.questions) ? args.questions[0]?.question : '';
    return typeof first === 'string' ? first.slice(0, 120) : 'Waiting for user input';
  }
  const anyVal = pick(['query', 'Prompt', 'Message', 'Description', 'Path', 'focus']);
  return anyVal.slice(0, 120);
}

export function recordTypicalDuration(dataDir, bucket, key, ms) {
  if (!Number.isFinite(ms) || ms <= 0 || ms > 3_600_000) return;
  const typicalPath = path.join(dataDir, 'typical.json');
  const data = readJson(typicalPath, { tools: {}, roles: {}, turns: [] });
  if (bucket === 'turns') {
    const arr = Array.isArray(data.turns) ? data.turns : [];
    arr.push(Math.round(ms));
    data.turns = arr.slice(-15);
  } else {
    const map = data[bucket] && typeof data[bucket] === 'object' ? data[bucket] : {};
    const arr = Array.isArray(map[key]) ? map[key] : [];
    arr.push(Math.round(ms));
    map[key] = arr.slice(-15);
    data[bucket] = map;
  }
  writeJsonAtomic(typicalPath, data);
}
