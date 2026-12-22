import type { OutputDataSummary, OutputSpeechSegment, VoiceMatch } from '../types';

const MEDIA_EXT_RE = /\.(wav|mp3|m4a|aac|flac|ogg|opus|wma|aiff|aif|mp4|mkv|webm|mov|avi|m4v|mpg|mpeg|wmv|ts)$/i;

export function cleanWorkTitle(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  if (!trimmed) return 'Transcrição';
  return trimmed.replace(MEDIA_EXT_RE, '').trim() || trimmed;
}

export function formatCleanClock(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
}

export interface GroupedSpeechTurn {
  start: number;
  end: number;
  speaker: string;
  text: string;
}

export function resolveSpeakerDisplay(
  speaker: string | null | undefined,
  voiceMatches?: VoiceMatch[],
): string {
  const raw = speaker?.trim();
  if (!raw) return 'Sem falante atribuído';
  const match = voiceMatches?.find(item => item.speaker === raw);
  if (!match) return raw;
  if (match.reviewed_name?.trim()) return match.reviewed_name.trim();
  if (match.status === 'confirmed' && match.name?.trim()) return match.name.trim();
  if (match.status === 'suggestion' && match.name?.trim()) return `${raw} (possível: ${match.name.trim()})`;
  return match.label?.trim() || `Convidado / ${raw}`;
}

export function groupSpeechSegments(
  segments: OutputSpeechSegment[],
  maxGapSeconds = 2.0,
  maxChars = 700,
  voiceMatches?: VoiceMatch[],
): GroupedSpeechTurn[] {
  const grouped: GroupedSpeechTurn[] = [];
  for (const seg of segments) {
    const text = seg.text ?? '';
    const speaker = resolveSpeakerDisplay(seg.speaker, voiceMatches);
    const start = Number.isFinite(seg.start) ? seg.start : 0;
    const end = Number.isFinite(seg.end) ? seg.end : start;
    const prev = grouped[grouped.length - 1];
    if (prev && prev.speaker === speaker && start - prev.end <= maxGapSeconds) {
      const needsSpace = Boolean(prev.text && text && !/\s$/.test(prev.text) && !/^\s/.test(text));
      const combinedLen = prev.text.length + (needsSpace ? 1 : 0) + text.length;
      if (combinedLen <= maxChars) {
        prev.text = `${prev.text}${needsSpace ? ' ' : ''}${text}`;
        prev.end = Math.max(prev.end, end);
        continue;
      }
    }
    grouped.push({ start, end, speaker, text });
  }
  return grouped;
}

export const SUMMARY_STYLE_LABELS: Record<string, string> = {
  executivo: 'Resumo executivo',
  ata: 'Ata de reunião',
  aula: 'Aula / Estudo',
};

/** Nome do template do usuário ou do estilo embutido que gerou o resumo. */
export function summaryStyleLabel(summary?: OutputDataSummary['summary'] | null): string {
  return summary?.template_name || (summary?.style ? SUMMARY_STYLE_LABELS[summary.style] ?? '' : '');
}

export function buildMeetingMinutesMarkdown(params: {
  title: string;
  date?: string;
  duration?: number;
  language?: string;
  speakerStats?: [string, number][];
  summary?: OutputDataSummary['summary'] | null;
  segments?: OutputSpeechSegment[];
  voiceMatches?: VoiceMatch[];
}): string {
  const title = cleanWorkTitle(params.title);
  const lines: string[] = [`# ${title}`, ''];

  const meta: string[] = [];
  if (params.date) {
    const parsed = new Date(params.date);
    meta.push(`**Data:** ${Number.isNaN(parsed.getTime()) ? params.date : parsed.toLocaleString('pt-BR')}`);
  }
  if (typeof params.duration === 'number' && params.duration > 0) {
    meta.push(`**Duração:** ${formatCleanClock(params.duration)}`);
  }
  if (params.language) {
    meta.push(`**Idioma:** ${params.language}`);
  }
  if (meta.length) {
    lines.push(meta.join(' · '), '');
  }

  const speakers = params.speakerStats ?? [];
  if (speakers.length > 0) {
    const totalSpoken = speakers.reduce((acc, [, secs]) => acc + Math.max(0, secs), 0);
    lines.push('## Participantes', '');
    for (const [name, secs] of speakers) {
      const pct = totalSpoken > 0 ? ` (${((secs / totalSpoken) * 100).toFixed(1).replace('.', ',')}%)` : '';
      lines.push(`- **${name}** — ${formatCleanClock(secs)}${pct}`);
    }
    lines.push('');
  }

  const summary = params.summary;
  if (summary?.available) {
    const styleLabel = summaryStyleLabel(summary);
    lines.push(`## ${styleLabel || 'Resumo'}`, '');
    if (summary.summary.trim()) {
      lines.push(summary.summary.trim(), '');
    }
    if (summary.topics.length > 0) {
      lines.push('### Tópicos principais', '');
      for (const topic of summary.topics) lines.push(`- ${topic}`);
      lines.push('');
    }
    if (summary.action_items.length > 0) {
      lines.push('### Itens de ação', '');
      for (const action of summary.action_items) lines.push(`- [ ] ${action}`);
      lines.push('');
    }
    if (summary.quotes.length > 0) {
      lines.push('### Citações', '');
      for (const quote of summary.quotes) lines.push(`> ${quote}`);
      lines.push('');
    }
  }

  const grouped = groupSpeechSegments(params.segments ?? [], 2.0, 700, params.voiceMatches).filter(t => t.text.trim().length > 0);
  if (grouped.length > 0) {
    lines.push('## Falas', '');
    for (const turn of grouped) {
      lines.push(`\`${formatCleanClock(turn.start)} – ${formatCleanClock(turn.end)}\` **${turn.speaker}**: ${turn.text.trim()}`, '');
    }
  }

  return `${lines.join('\n').trim()}\n`;
}
