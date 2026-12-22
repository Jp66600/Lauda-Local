import type { EditableSubtitle, OutputSpeechWord, SubtitlePreferences, VideoSubtitleStyle } from '../../electron/contracts';
import { CUE_STYLE_FIELDS } from '../../electron/video-style';

export function formatVideoTime(seconds: number): string {
  const ms = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds * 1000 : 0));
  return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

export function hasReadingWarning(cue: { text: string; speaker: string | null; start: number; end: number; subtitle_preferences?: SubtitlePreferences }): boolean {
  const span = cue.end - cue.start;
  return Array.from((cue.speaker ? `[${cue.speaker}] ` : '') + cue.text).length / Math.max(0.001, span) > (cue.subtitle_preferences?.target_cps ?? 20) || span < 0.8 || span > 6;
}

export function splitSubtitleForDisplay(cue: EditableSubtitle, sourceWords: OutputSpeechWord[] = []): EditableSubtitle[] {
  const maximum = cue.subtitle_preferences?.max_words;
  const tokens = cue.text.trim().split(/\s+/);
  if (!maximum || tokens.length <= maximum) return [cue];
  const words = sourceWords.filter(word => word.word.trim());
  let timed = words.length === tokens.length && words.every((word, i) => word.word.trim() === tokens[i]);
  let previous = cue.start;
  for (const word of words) {
    if (!(Number.isFinite(word.start) && Number.isFinite(word.end) && previous <= word.start && word.start < word.end && word.end <= cue.end)) timed = false;
    previous = word.end;
  }
  const boundaries = [cue.start];
  for (let i = maximum; i < tokens.length; i += maximum) boundaries.push(timed ? (words[i - 1].end + words[i].start) / 2 : cue.start + (cue.end - cue.start) * i / tokens.length);
  boundaries.push(cue.end);
  return Array.from({ length: boundaries.length - 1 }, (_, i) => ({ ...cue, start: boundaries[i], end: boundaries[i + 1], text: tokens.slice(i * maximum, (i + 1) * maximum).join(' ') }));
}
export function cueStyleFromPreset(style: VideoSubtitleStyle): Partial<VideoSubtitleStyle> {
  return Object.fromEntries([...CUE_STYLE_FIELDS].map(key => [key, style[key]]));
}

/** Uma cor por pessoa, na ordem em que aparece. O passo áureo afasta os tons vizinhos; derivar do nome deixava "Ana" e "Bia" iguais. */
export function speakerColors(cues: { speaker: string | null }[]): Map<string, string> {
  const colors = new Map<string, string>();
  for (const { speaker } of cues) if (speaker && !colors.has(speaker)) colors.set(speaker, `hsl(${Math.round(210 + colors.size * 137.508) % 360} 65% 83%)`);
  return colors;
}
