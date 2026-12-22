import type { OutputSpeechSegment, ProjectReplacement, TranscriptSegmentEdit } from '../types';

export interface DraftSegment {
  index: number;
  id?: number;
  start: number;
  end: number;
  speaker: string;
  text: string;
}

export interface SearchOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
}

export interface SearchMatch {
  segmentIndex: number;
  start: number;
  end: number;
  text: string;
}

export interface GlossaryRulePreview {
  wrong: string;
  right: string;
  count: number;
}

export interface GlossaryApplyResult {
  next: DraftSegment[];
  totalReplacements: number;
  segmentsChanged: number;
  perRule: GlossaryRulePreview[];
}

export function normalizeSpeakerValue(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function createDraftSegments(segments: OutputSpeechSegment[]): DraftSegment[] {
  return segments.map((seg, index) => ({
    index,
    ...(typeof seg.id === 'number' ? { id: seg.id } : {}),
    start: seg.start,
    end: seg.end,
    speaker: seg.speaker || '',
    text: seg.text,
  }));
}

export function collectSpeakerCounts(drafts: DraftSegment[]): { speaker: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const seg of drafts) {
    const speaker = normalizeSpeakerValue(seg.speaker);
    if (!speaker) continue;
    counts.set(speaker, (counts.get(speaker) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([speaker, count]) => ({ speaker, count }))
    .sort((a, b) => b.count - a.count || a.speaker.localeCompare(b.speaker));
}

export function isSegmentModified(base: OutputSpeechSegment | undefined, draft: DraftSegment | undefined): boolean {
  if (!base || !draft) return false;
  return (
    draft.text.trim() !== base.text.trim() ||
    normalizeSpeakerValue(draft.speaker) !== normalizeSpeakerValue(base.speaker)
  );
}

export function computeSegmentEdits(
  base: OutputSpeechSegment[],
  drafts: DraftSegment[],
): TranscriptSegmentEdit[] {
  const edits: TranscriptSegmentEdit[] = [];
  const count = Math.min(base.length, drafts.length);
  for (let i = 0; i < count; i++) {
    const orig = base[i];
    const draft = drafts[i];
    const nextText = draft.text.trim();
    const origText = orig.text.trim();
    const nextSpeaker = normalizeSpeakerValue(draft.speaker);
    const origSpeaker = normalizeSpeakerValue(orig.speaker);
    const textChanged = nextText !== origText;
    const speakerChanged = nextSpeaker !== origSpeaker;
    if (!textChanged && !speakerChanged) continue;
    edits.push({
      index: i,
      ...(typeof orig.id === 'number' ? { id: orig.id } : {}),
      ...(textChanged ? { text: nextText } : {}),
      ...(speakerChanged ? { speaker: nextSpeaker } : {}),
    });
  }
  return edits;
}

export function renameSpeakerInDrafts(
  drafts: DraftSegment[],
  fromSpeaker: string,
  toSpeaker: string,
): { next: DraftSegment[]; changed: number } {
  const source = normalizeSpeakerValue(fromSpeaker);
  if (!source) return { next: drafts, changed: 0 };
  const target = normalizeSpeakerValue(toSpeaker) || '';
  let changed = 0;
  const next = drafts.map(seg => {
    if (normalizeSpeakerValue(seg.speaker) !== source) return seg;
    if (seg.speaker.trim() === target) return seg;
    changed++;
    return { ...seg, speaker: target };
  });
  return { next: changed > 0 ? next : drafts, changed };
}

export function assignSpeakerToSelection(
  drafts: DraftSegment[],
  selectedIndices: Set<number>,
  toSpeaker: string,
): { next: DraftSegment[]; changed: number } {
  if (selectedIndices.size === 0) return { next: drafts, changed: 0 };
  const target = normalizeSpeakerValue(toSpeaker) || '';
  let changed = 0;
  const next = drafts.map(seg => {
    if (!selectedIndices.has(seg.index)) return seg;
    if ((normalizeSpeakerValue(seg.speaker) || '') === target) return seg;
    changed++;
    return { ...seg, speaker: target };
  });
  return { next: changed > 0 ? next : drafts, changed };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildSearchRegex(query: string, options: SearchOptions = {}): RegExp | null {
  if (!query) return null;
  const escaped = escapeRegex(query);
  const startWord = /^[\p{L}\p{N}_]/u.test(query);
  const endWord = /[\p{L}\p{N}_]$/u.test(query);
  const prefix = options.wholeWord && startWord ? '(?<![\\p{L}\\p{N}_])' : '';
  const suffix = options.wholeWord && endWord ? '(?![\\p{L}\\p{N}_])' : '';
  const flags = options.matchCase ? 'gu' : 'giu';
  return new RegExp(`${prefix}${escaped}${suffix}`, flags);
}

export function findTranscriptMatches(
  drafts: DraftSegment[],
  query: string,
  options: SearchOptions = {},
): { matches: SearchMatch[]; segmentCount: number } {
  const regex = buildSearchRegex(query, options);
  if (!regex) return { matches: [], segmentCount: 0 };
  const matches: SearchMatch[] = [];
  let segmentCount = 0;
  for (const draft of drafts) {
    regex.lastIndex = 0;
    let segHas = false;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(draft.text)) !== null) {
      if (m[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      if (!segHas) {
        segHas = true;
        segmentCount++;
      }
      matches.push({
        segmentIndex: draft.index,
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
      });
    }
  }
  return { matches, segmentCount };
}

export function replaceSingleMatch(
  drafts: DraftSegment[],
  match: SearchMatch,
  replacement: string,
): { next: DraftSegment[]; changed: boolean } {
  const target = drafts.find(d => d.index === match.segmentIndex);
  if (!target) return { next: drafts, changed: false };
  const before = target.text.slice(0, match.start);
  const found = target.text.slice(match.start, match.end);
  const after = target.text.slice(match.end);
  if (found !== match.text) return { next: drafts, changed: false };
  const updatedText = before + replacement + after;
  if (updatedText === target.text) return { next: drafts, changed: false };
  return {
    next: drafts.map(d => (d.index === match.segmentIndex ? { ...d, text: updatedText } : d)),
    changed: true,
  };
}

export function replaceAllMatches(
  drafts: DraftSegment[],
  query: string,
  replacement: string,
  options: SearchOptions = {},
): { next: DraftSegment[]; replacements: number; segmentsChanged: number } {
  const regex = buildSearchRegex(query, options);
  if (!regex) return { next: drafts, replacements: 0, segmentsChanged: 0 };
  let replacements = 0;
  let segmentsChanged = 0;
  const next = drafts.map(draft => {
    regex.lastIndex = 0;
    let countInSeg = 0;
    const updated = draft.text.replace(regex, matched => {
      if (matched === replacement) return matched;
      countInSeg++;
      return replacement;
    });
    if (countInSeg === 0 || updated === draft.text) return draft;
    replacements += countInSeg;
    segmentsChanged++;
    return { ...draft, text: updated };
  });
  return { next: segmentsChanged > 0 ? next : drafts, replacements, segmentsChanged };
}

export function applyGlossaryCorrections(
  drafts: DraftSegment[],
  rules: ProjectReplacement[],
): GlossaryApplyResult {
  const sorted = [...rules]
    .filter(r => r.wrong.trim() && r.right.trim())
    .sort((a, b) => b.wrong.length - a.wrong.length);
  if (sorted.length === 0) {
    return { next: drafts, totalReplacements: 0, segmentsChanged: 0, perRule: [] };
  }
  const compiled = sorted.map(rule => ({
    wrong: rule.wrong,
    right: rule.right,
    regex: buildSearchRegex(rule.wrong, { matchCase: false, wholeWord: true }),
    count: 0,
  }));
  let totalReplacements = 0;
  let segmentsChanged = 0;
  const next = drafts.map(draft => {
    let text = draft.text;
    let segChanged = false;
    for (const entry of compiled) {
      if (!entry.regex) continue;
      entry.regex.lastIndex = 0;
      text = text.replace(entry.regex, matched => {
        if (matched === entry.right) return matched;
        entry.count++;
        totalReplacements++;
        segChanged = true;
        return entry.right;
      });
    }
    if (!segChanged || text === draft.text) return draft;
    segmentsChanged++;
    return { ...draft, text };
  });
  return {
    next: segmentsChanged > 0 ? next : drafts,
    totalReplacements,
    segmentsChanged,
    perRule: compiled.map(({ wrong, right, count }) => ({ wrong, right, count })),
  };
}

export function previewGlossaryCorrections(
  drafts: DraftSegment[],
  rules: ProjectReplacement[],
): GlossaryApplyResult {
  return applyGlossaryCorrections(drafts, rules);
}

export function splitTextWithHighlights(
  text: string,
  query: string,
  options: SearchOptions = {},
): { text: string; match: boolean }[] {
  const regex = buildSearchRegex(query, options);
  if (!regex || !text) return [{ text, match: false }];
  const parts: { text: string; match: boolean }[] = [];
  let cursor = 0;
  regex.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    if (m[0].length === 0) {
      regex.lastIndex++;
      continue;
    }
    if (m.index > cursor) parts.push({ text: text.slice(cursor, m.index), match: false });
    parts.push({ text: m[0], match: true });
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false });
  return parts.length > 0 ? parts : [{ text, match: false }];
}
