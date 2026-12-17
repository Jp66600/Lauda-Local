import type { OutputSpeechSegment, TranscriptSegmentEdit } from '../types';

export interface DraftSegment {
  index: number;
  id?: number;
  start: number;
  end: number;
  speaker: string;
  text: string;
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
