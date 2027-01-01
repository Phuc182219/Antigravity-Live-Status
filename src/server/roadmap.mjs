import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeJsonAtomic } from './storage.mjs';

function normalizeState(raw) {
  const s = String(raw || 'open').trim().toLowerCase();
  if (s === 'done' || s === 'fertig' || s === 'completed') return 'done';
  if (s === 'review' || s === 'abnahme' || s === 'approval') return 'review';
  if (s === 'running' || s === 'läuft' || s === 'in_progress' || s === 'active') return 'running';
  return 'open';
}

export function getRoadmapPath(workspacePath) {
  if (!workspacePath || typeof workspacePath !== 'string') return '';
  return path.join(workspacePath, 'docs', 'roadmap.json');
}

export function readRoadmap(workspacePath) {
  const filePath = getRoadmapPath(workspacePath);
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const rawPhases = Array.isArray(raw.phases)
      ? raw.phases
      : Array.isArray(raw.stretches)
        ? raw.stretches
        : [];
    const phases = rawPhases.map((p, index) => {
      const state = normalizeState(p?.state);
      const hours =
        Array.isArray(p?.hours) &&
        p.hours.length >= 2 &&
        Number.isFinite(Number(p.hours[0])) &&
        Number.isFinite(Number(p.hours[1]))
          ? [Number(p.hours[0]), Number(p.hours[1])]
          : null;
      const steps = Array.isArray(p?.steps)
        ? p.steps.map((st) => ({
            name: String(st?.name || st?.title || ''),
            done: Boolean(st?.done ?? st?.isDone),
          }))
        : [];
      return {
        index,
        name: String(p?.name || `Phase ${index + 1}`),
        state,
        hours,
        steps,
      };
    });

    let remainingMin = 0;
    let remainingMax = 0;
    let hasHours = false;
    let doneCount = 0;
    let reviewPhaseIndex = -1;

    for (const phase of phases) {
      if (phase.state === 'done') {
        doneCount += 1;
      } else {
        if (phase.state === 'review' && reviewPhaseIndex === -1) {
          reviewPhaseIndex = phase.index;
        }
        if (phase.hours) {
          hasHours = true;
          remainingMin += phase.hours[0];
          remainingMax += phase.hours[1];
        }
      }
    }

    return {
      path: filePath,
      fileUri: pathToFileURL(filePath).href,
      goal: String(raw.goal || ''),
      phases,
      doneCount,
      totalCount: phases.length,
      reviewPhaseIndex,
      remainingHours: hasHours ? [remainingMin, remainingMax] : null,
    };
  } catch {
    return null;
  }
}

export function approvePhase(workspacePath, phaseIndex) {
  const filePath = getRoadmapPath(workspacePath);
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('docs/roadmap.json not found in workspace');
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const key = Array.isArray(raw.phases) ? 'phases' : Array.isArray(raw.stretches) ? 'stretches' : null;
  if (!key) throw new Error('roadmap.json has no phases array');

  const list = raw[key];
  const idx = Number(phaseIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) {
    throw new Error(`Invalid phaseIndex: ${phaseIndex}`);
  }

  const usesGerman = list.some((p) =>
    ['fertig', 'abnahme', 'läuft', 'offen'].includes(String(p?.state || '').toLowerCase()),
  );
  const doneWord = usesGerman ? 'fertig' : 'done';
  const runningWord = usesGerman ? 'läuft' : 'running';

  const approvedName = String(list[idx]?.name || `Phase ${idx + 1}`);
  list[idx] = { ...list[idx], state: doneWord };

  const hasRunning = list.some((p) => normalizeState(p?.state) === 'running');
  let nextPhaseName = '';
  if (!hasRunning) {
    for (let i = idx + 1; i < list.length; i += 1) {
      if (normalizeState(list[i]?.state) === 'open') {
        list[i] = { ...list[i], state: runningWord };
        nextPhaseName = String(list[i]?.name || `Phase ${i + 1}`);
        break;
      }
    }
  }

  writeJsonAtomic(filePath, raw);
  return {
    approvedName,
    nextPhaseName,
    roadmap: readRoadmap(workspacePath),
  };
}
