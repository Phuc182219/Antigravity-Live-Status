import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  '.next',
  'target',
  '.gemini',
  '.system_generated',
  '.cache',
  'Pods',
  'DerivedData',
]);

const FORBIDDEN_ROOT_NAMES = new Set(['Library', 'Desktop', 'Downloads', 'Documents', 'Applications']);

function mimeForExt(ext) {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

export function isSafeWorkspaceToScan(workspacePath) {
  if (!workspacePath || typeof workspacePath !== 'string') return false;
  try {
    const resolved = path.resolve(workspacePath);
    const home = path.resolve(os.homedir());
    if (resolved === '/' || resolved === home) return false;
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return false;
    const rel = path.relative(home, resolved);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
      const parts = rel.split(path.sep).filter(Boolean);
      if (parts.length === 1 && FORBIDDEN_ROOT_NAMES.has(parts[0])) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function readImageDimensions(filePath) {
  let fd = -1;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(65536);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead < 24) return { width: 0, height: 0 };

    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // GIF
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    // WEBP
    if (
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP' &&
      bytesRead >= 30
    ) {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X') {
        const w = 1 + buf.readUIntLE(24, 3);
        const h = 1 + buf.readUIntLE(27, 3);
        return { width: w, height: h };
      }
      if (chunk === 'VP8 ' && bytesRead >= 30) {
        const w = buf.readUInt16LE(26) & 0x3fff;
        const h = buf.readUInt16LE(28) & 0x3fff;
        return { width: w, height: h };
      }
      if (chunk === 'VP8L' && bytesRead >= 25) {
        const bits = buf.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < bytesRead) {
        if (buf[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = buf[offset + 1];
        if (marker === 0xd8 || marker === 0x01) {
          offset += 2;
          continue;
        }
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = buf.readUInt16BE(offset + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          return {
            height: buf.readUInt16BE(offset + 5),
            width: buf.readUInt16BE(offset + 7),
          };
        }
        if (segLen < 2) break;
        offset += 2 + segLen;
      }
    }
  } catch {
    // Ignore parse error.
  } finally {
    if (fd >= 0) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }
  return { width: 0, height: 0 };
}

function walkImages(rootDir, maxDepth, sourceLabel, results, budget) {
  if (!rootDir || !fs.existsSync(rootDir)) return;
  const stack = [{ dir: rootDir, depth: 0 }];

  while (stack.length > 0 && budget.visited < budget.maxEntries) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      budget.visited += 1;
      if (budget.visited > budget.maxEntries) break;

      const name = entry.name;
      if (name.startsWith('.') && name !== '.agents') continue;

      const full = path.join(dir, name);
      if (entry.isDirectory()) {
        if (depth < maxDepth && !SKIP_DIRS.has(name) && !name.endsWith('.app') && !name.endsWith('.xcassets')) {
          stack.push({ dir: full, depth: depth + 1 });
        }
      } else if (entry.isFile()) {
        const ext = path.extname(name).toLowerCase();
        if (!IMAGE_EXTS.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size <= 256) continue;
          results.push({
            path: full,
            name,
            relPath: path.relative(rootDir, full),
            source: sourceLabel,
            mtimeMs: st.mtimeMs,
            sizeBytes: st.size,
            ext,
          });
        } catch {
          // Ignore stat error.
        }
      }
    }
  }
}

function makeThumbnailDataUrl(filePath, mtimeMs, sizeBytes, maxPx, maxRawBytes, dataDir) {
  const ext = path.extname(filePath).toLowerCase();
  try {
    if (sizeBytes <= maxRawBytes) {
      const b64 = fs.readFileSync(filePath).toString('base64');
      return `data:${mimeForExt(ext)};base64,${b64}`;
    }

    if (process.platform === 'darwin' && fs.existsSync('/usr/bin/sips')) {
      const key = crypto
        .createHash('sha1')
        .update(`${filePath}:${mtimeMs}:${maxPx}`)
        .digest('hex')
        .slice(0, 16);
      const thumbDir = path.join(dataDir, 'thumbs');
      fs.mkdirSync(thumbDir, { recursive: true });
      const thumbPath = path.join(thumbDir, `${key}.jpg`);

      if (!fs.existsSync(thumbPath)) {
        execFileSync(
          '/usr/bin/sips',
          ['-s', 'format', 'jpeg', '-s', 'formatOptions', '75', '-Z', String(maxPx), filePath, '--out', thumbPath],
          { stdio: 'ignore', timeout: 2500 },
        );
      }
      if (fs.existsSync(thumbPath)) {
        const thumbBuf = fs.readFileSync(thumbPath);
        if (thumbBuf.length <= 780 * 1024) {
          return `data:image/jpeg;base64,${thumbBuf.toString('base64')}`;
        }
      }
    }
  } catch {
    // Fall through to empty preview if sips or read fails.
  }
  return '';
}

export function scanPhotos({ workspacePath, artifactDirectoryPath, selectedPhotoPath, dataDir }) {
  const raw = [];
  const budget = { visited: 0, maxEntries: 2500 };

  if (isSafeWorkspaceToScan(workspacePath)) {
    walkImages(path.resolve(workspacePath), 4, 'workspace', raw, budget);
  }
  if (artifactDirectoryPath && fs.existsSync(artifactDirectoryPath)) {
    walkImages(path.resolve(artifactDirectoryPath), 3, 'artifact', raw, budget);
  }

  const dedup = new Map();
  for (const item of raw) {
    if (!dedup.has(item.path)) dedup.set(item.path, item);
  }

  const sorted = [...dedup.values()]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 12)
    .map((item) => {
      const dims = readImageDimensions(item.path);
      return {
        path: item.path,
        name: item.name,
        relPath: item.relPath,
        source: item.source,
        mtimeMs: item.mtimeMs,
        sizeBytes: item.sizeBytes,
        width: dims.width,
        height: dims.height,
        fileUri: pathToFileURL(item.path).href,
      };
    });

  let activePhoto = sorted[0] || null;
  if (selectedPhotoPath) {
    const found = sorted.find((p) => p.path === selectedPhotoPath);
    if (found) activePhoto = found;
  }

  let previewDataUrl = '';
  if (activePhoto) {
    previewDataUrl = makeThumbnailDataUrl(
      activePhoto.path,
      activePhoto.mtimeMs,
      activePhoto.sizeBytes,
      640,
      450 * 1024,
      dataDir,
    );
  }

  return {
    items: sorted,
    selectedPath: activePhoto ? activePhoto.path : '',
    previewDataUrl,
  };
}

export function getFullPhoto(photoPath, allowedRoots, dataDir) {
  if (!photoPath || typeof photoPath !== 'string') {
    throw new Error('Missing photo path');
  }
  const realTarget = fs.realpathSync(photoPath);
  const ext = path.extname(realTarget).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) {
    throw new Error('Unsupported image format');
  }

  const validRoots = [];
  for (const root of allowedRoots) {
    if (!root) continue;
    try {
      if (fs.existsSync(root)) validRoots.push(fs.realpathSync(root));
    } catch {
      // Ignore invalid root.
    }
  }
  const brainDir = process.env.ANTIGRAVITY_BRAIN_DIR
    ? path.resolve(process.env.ANTIGRAVITY_BRAIN_DIR)
    : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  try {
    if (fs.existsSync(brainDir)) validRoots.push(fs.realpathSync(brainDir));
  } catch {
    // Ignore.
  }

  const isAllowed = validRoots.some(
    (root) => realTarget === root || realTarget.startsWith(root + path.sep),
  );
  if (!isAllowed) {
    throw new Error('Requested photo path is outside allowed workspace and artifact directories');
  }

  const st = fs.statSync(realTarget);
  const dims = readImageDimensions(realTarget);
  const dataUrl = makeThumbnailDataUrl(realTarget, st.mtimeMs, st.sizeBytes, 1400, 750 * 1024, dataDir);

  return {
    path: realTarget,
    name: path.basename(realTarget),
    fileUri: pathToFileURL(realTarget).href,
    dataUrl,
    width: dims.width,
    height: dims.height,
    mtimeMs: st.mtimeMs,
    sizeBytes: st.sizeBytes,
  };
}
