import type { VideoSubtitleStyle } from './contracts.js';

export const VIDEO_POSITIONS = ['bottom', 'middle', 'top'] as const;
export const VIDEO_ALIGNMENTS = ['left', 'center', 'right'] as const;

export const KNOWN_VIDEO_PROFILE_IDS = [
  'auto',
  'mp4_h264',
  'mp4_h264_hq',
  'mp4_hevc',
  'mkv_h264',
  'mkv_hevc',
  'mp4_h264_amf',
  'mp4_h264_nvenc',
  'mp4_h264_qsv',
] as const;

export const AUDIO_ONLY_EXTENSIONS = new Set([
  '.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wma', '.aiff',
]);

export const DEFAULT_VIDEO_STYLE: VideoSubtitleStyle = {
  position: 'bottom',
  alignment: 'center',
  margin_x_pct: 5,
  margin_y_pct: 6,
  font_family: 'Segoe UI',
  bold: false,
  italic: false,
  font_size: 48,
  min_font_size: 24,
  text_color: '#FFFFFF',
  outline_color: '#000000',
  outline_width: 3,
  shadow_color: '#000000',
  shadow_depth: 1.5,
  bg_color: '#0B0F17',
  bg_opacity: 65,
  box_padding: 12,
  line_spacing: 6,
  letter_spacing: 0,
  max_lines: 2,
  show_speaker: true,
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_KEYS = new Set(Object.keys(DEFAULT_VIDEO_STYLE));

function checkNum(value: unknown, name: string, low: number, high: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) {
    throw new Error(`Valor inválido em ${name} (esperado entre ${low} e ${high}).`);
  }
  if (integer && !Number.isInteger(value)) {
    throw new Error(`${name} deve ser um número inteiro.`);
  }
  return integer ? value : Math.round(value * 100) / 100;
}

function checkColor(value: unknown, name: string): string {
  if (typeof value !== 'string' || !HEX_COLOR_RE.test(value.trim())) {
    throw new Error(`Cor inválida em ${name}: use formato #RRGGBB.`);
  }
  return value.trim().toUpperCase();
}

export const CUE_STYLE_FIELDS = new Set<keyof VideoSubtitleStyle>([
  'position', 'alignment', 'font_family', 'font_size', 'bold', 'italic', 'text_color',
  'bg_color', 'bg_opacity', 'outline_color', 'outline_width', 'show_speaker',
  'margin_x_pct', 'margin_y_pct', 'shadow_color', 'shadow_depth',
]);

export function normalizeCueStyle(raw: unknown): Partial<VideoSubtitleStyle> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Personalização inválida.');
  const keys = Object.keys(raw);
  if (keys.some(key => !CUE_STYLE_FIELDS.has(key as keyof VideoSubtitleStyle))) throw new Error('Campo de personalização inválido.');
  const style = normalizeVideoStyle({ min_font_size: 10, ...raw });
  return Object.fromEntries(keys.map(key => [key, style[key as keyof VideoSubtitleStyle]]));
}

export function normalizeVideoStyle(raw: unknown): VideoSubtitleStyle {
  if (raw === undefined || raw === null) return { ...DEFAULT_VIDEO_STYLE };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Estilo de vídeo inválido: esperado objeto.');
  }
  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw new Error(`Campo desconhecido no estilo de vídeo: ${key}.`);
    }
  }
  const merged = { ...DEFAULT_VIDEO_STYLE, ...input } as Record<string, unknown>;
  if (!VIDEO_POSITIONS.includes(merged.position as any)) {
    throw new Error(`Posição vertical inválida: ${String(merged.position)}.`);
  }
  if (!VIDEO_ALIGNMENTS.includes(merged.alignment as any)) {
    throw new Error(`Alinhamento horizontal inválido: ${String(merged.alignment)}.`);
  }
  if (
    typeof merged.font_family !== 'string' ||
    !merged.font_family.trim() ||
    merged.font_family.length > 128 ||
    /[\0\r\n]/.test(merged.font_family)
  ) {
    throw new Error('Família de fonte inválida.');
  }
  for (const flag of ['bold', 'italic', 'show_speaker'] as const) {
    if (typeof merged[flag] !== 'boolean') {
      throw new Error(`Booleano inválido no estilo de vídeo: ${flag}.`);
    }
  }
  const fontSize = checkNum(merged.font_size, 'font_size', 12, 140);
  const minFontSize = checkNum(merged.min_font_size, 'min_font_size', 10, 120);
  if (minFontSize > fontSize) {
    throw new Error('O tamanho mínimo da fonte não pode ser maior que o tamanho principal.');
  }
  return {
    position: merged.position as VideoSubtitleStyle['position'],
    alignment: merged.alignment as VideoSubtitleStyle['alignment'],
    margin_x_pct: checkNum(merged.margin_x_pct, 'margin_x_pct', 1, 45),
    margin_y_pct: checkNum(merged.margin_y_pct, 'margin_y_pct', 1, 45),
    font_family: merged.font_family.trim(),
    bold: merged.bold as boolean,
    italic: merged.italic as boolean,
    font_size: fontSize,
    min_font_size: minFontSize,
    text_color: checkColor(merged.text_color, 'text_color'),
    outline_color: checkColor(merged.outline_color, 'outline_color'),
    outline_width: checkNum(merged.outline_width, 'outline_width', 0, 12),
    shadow_color: checkColor(merged.shadow_color, 'shadow_color'),
    shadow_depth: checkNum(merged.shadow_depth, 'shadow_depth', 0, 12),
    bg_color: checkColor(merged.bg_color, 'bg_color'),
    bg_opacity: checkNum(merged.bg_opacity, 'bg_opacity', 0, 100, true),
    box_padding: checkNum(merged.box_padding, 'box_padding', 0, 32),
    line_spacing: checkNum(merged.line_spacing, 'line_spacing', 0, 32),
    letter_spacing: checkNum(merged.letter_spacing, 'letter_spacing', 0, 12),
    max_lines: checkNum(merged.max_lines, 'max_lines', 1, 6, true),
    show_speaker: merged.show_speaker as boolean,
  };
}
