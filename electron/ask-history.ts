import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { TranscriptAnswer, TranscriptChatTurn } from './contracts.js';
import { locked, readJson } from './json-store.js';

export const MAX_ASK_HISTORY_TURNS = 20;

export function askHistoryPathFor(dataPath: string): string {
  const resolved = path.resolve(dataPath);
  const dir = path.dirname(resolved);
  const base = path.basename(resolved);
  const stem = base.toLowerCase().endsWith('.data.json')
    ? base.slice(0, -'.data.json'.length) || 'trabalho'
    : path.parse(base).name || 'trabalho';
  const laudaDir = path.basename(dir).toLowerCase() === '.lauda' ? dir : path.join(dir, '.lauda');
  return path.join(laudaDir, `${stem}.ask.json`);
}

function sanitizeTurn(raw: unknown): TranscriptChatTurn | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const question = typeof record.question === 'string' ? record.question.trim().slice(0, 2000) : '';
  const rawResult = record.result;
  if (!question || !rawResult || typeof rawResult !== 'object' || Array.isArray(rawResult)) return null;
  const res = rawResult as Record<string, unknown>;
  const answer = typeof res.answer === 'string' ? res.answer.trim().slice(0, 32000) : '';
  if (!answer) return null;

  const citations = Array.isArray(res.citations)
    ? res.citations
        .slice(0, 200)
        .filter(
          (item): item is { timestamp: string; seconds: number } =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as any).timestamp === 'string' &&
            (item as any).timestamp.trim().length > 0 &&
            typeof (item as any).seconds === 'number' &&
            Number.isFinite((item as any).seconds) &&
            (item as any).seconds >= 0,
        )
        .map(item => ({ timestamp: item.timestamp.trim(), seconds: item.seconds }))
    : [];

  const result: TranscriptAnswer = {
    ok: true,
    answer,
    citations,
    ...(typeof res.model === 'string' && res.model.trim() ? { model: res.model.trim().slice(0, 256) } : {}),
    ...(typeof res.endpoint === 'string' && res.endpoint.trim() ? { endpoint: res.endpoint.trim().slice(0, 256) } : {}),
    ...(typeof res.selected_segments === 'number' && Number.isInteger(res.selected_segments) && res.selected_segments >= 0
      ? { selected_segments: res.selected_segments }
      : {}),
    ...(typeof res.total_segments === 'number' && Number.isInteger(res.total_segments) && res.total_segments >= 0
      ? { total_segments: res.total_segments }
      : {}),
    ...(typeof res.context_tokens === 'number' && Number.isInteger(res.context_tokens) && res.context_tokens >= 0
      ? { context_tokens: res.context_tokens }
      : {}),
    ...(typeof res.partial_context === 'boolean' ? { partial_context: res.partial_context } : {}),
    ...(typeof res.elapsed_seconds === 'number' && Number.isFinite(res.elapsed_seconds)
      ? { elapsed_seconds: res.elapsed_seconds }
      : {}),
  };

  return {
    id: typeof record.id === 'string' && record.id.trim() ? record.id.trim().slice(0, 128) : randomUUID(),
    question,
    created_at: typeof record.created_at === 'string' ? record.created_at.trim().slice(0, 64) : '',
    result,
  };
}

export function readAskHistory(dataPath: string): TranscriptChatTurn[] {
  const historyPath = askHistoryPathFor(dataPath);
  const backupPath = `${historyPath}.bak`;
  if (!fs.existsSync(historyPath) && !fs.existsSync(backupPath)) {
    return [];
  }
  let raw: unknown;
  try {
    raw = readJson(historyPath, { version: 1, turns: [] });
  } catch (error) {
    if (error instanceof Error && error.message.includes('JSON corrompido sem backup válido')) {
      return [];
    }
    throw error;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const rawTurns = (raw as Record<string, unknown>).turns;
  if (!Array.isArray(rawTurns)) return [];
  const turns: TranscriptChatTurn[] = [];
  for (const item of rawTurns) {
    const clean = sanitizeTurn(item);
    if (clean) turns.push(clean);
  }
  return turns.slice(-MAX_ASK_HISTORY_TURNS);
}

export function clearAskHistory(dataPath: string): boolean {
  const historyPath = askHistoryPathFor(dataPath);
  const backupPath = `${historyPath}.bak`;
  if (!fs.existsSync(historyPath) && !fs.existsSync(backupPath)) {
    return false;
  }
  return locked(historyPath, () => {
    fs.rmSync(historyPath, { force: true });
    fs.rmSync(backupPath, { force: true });
    return true;
  });
}
