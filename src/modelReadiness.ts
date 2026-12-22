import type { AsrModelCompatibility, EnvironmentReport, JobOptions, OllamaServiceState } from './types';

export const TRANSCRIPTION_ROLE = 'Ouve o áudio/vídeo e transforma a fala em texto e legendas.';
export const TEXT_MODEL_ROLE = 'Lê o texto já transcrito para criar resumos, nomear arquivos e pastas, responder perguntas e mapear assuntos.';

// Opções que mudam qual modelo/motor está sendo avaliado. As demais apenas revalidam o ambiente,
// sem descartar o status que já está na tela.
const MODEL_OPTION_KEYS = ['model', 'device', 'compute_type', 'processing_profile', 'models_dir', 'limits',
  'ollama_device', 'ollama_host', 'ollama_fallback_model', 'ollama_allow_fallback'] as const;

export function modelSelectionKey(options: Partial<JobOptions> & { ollama_model?: string }): string {
  return JSON.stringify([options.ollama_model, ...MODEL_OPTION_KEYS.map(key => options[key])]);
}

const ENGINE_NOT_READY = 'O motor de transcrição não está pronto. Reinstale o Lauda Local ou escolha outro dispositivo na visualização Avançada.';
const DIARIZATION_NOT_READY = 'A identificação de quem fala ainda não está instalada. Desative “Identificar quem fala” ou veja como instalar na visualização Avançada.';
const PLAIN_PENDING: Record<string, string> = {
  'ffmpeg/ffprobe': 'Falta o componente que lê áudio e vídeo (FFmpeg). Sem ele nenhum arquivo é processado: reinstale o Lauda Local ou instale o FFmpeg.',
  'Vídeo legendado (libass/fontes)': 'Este computador não consegue gravar legendas no vídeo. Desmarque o vídeo legendado ou reinstale o Lauda Local.',
  'Interface compilada': 'A instalação do Lauda Local está incompleta. Reinstale o aplicativo.',
  'Espaço para resultados': 'Não há espaço ou acesso na pasta de saída. Libere espaço ou escolha outra pasta.',
  'Espaço para pesos ASR': 'Não há espaço ou acesso na pasta dos modelos. Libere espaço no disco.',
  'Diarização': DIARIZATION_NOT_READY, 'pyannote.audio': DIARIZATION_NOT_READY, speechbrain: DIARIZATION_NOT_READY,
  'Motor ASR': ENGINE_NOT_READY, 'Aceleração ASR': ENGINE_NOT_READY, 'faster-whisper': ENGINE_NOT_READY, ctranslate2: ENGINE_NOT_READY,
  'onnxruntime-directml': ENGINE_NOT_READY, 'optimum-onnx': ENGINE_NOT_READY,
  'Pesos ASR': 'O modelo de transcrição precisa ser baixado. Use “Baixar modelo” na etapa 1.',
  Ollama: 'A IA de texto não está disponível. Veja a etapa 2 ou continue apenas com a transcrição.',
  'Modelo Ollama instalado': 'O modelo de texto precisa ser baixado. Veja a etapa 2 ou continue apenas com a transcrição.',
};

/** Pendências obrigatórias em linguagem simples, sem repetir a mesma orientação. */
export function describePending(environment: EnvironmentReport | null | undefined): string[] {
  const pending = (environment?.checks ?? []).filter(check => check.required && !check.ok);
  return [...new Set(pending.map(check => PLAIN_PENDING[check.item] ?? `${check.item}: ${check.fix || check.reason || 'confira antes de processar.'}`))];
}

export interface ModelReadiness {
  state: 'ready' | 'download' | 'unavailable' | 'incompatible' | 'unknown';
  label: string;
  message: string;
  device: string;
}

export interface TextModelDiagnosis extends OllamaServiceState {
  available?: boolean;
  models?: string[];
  endpoint?: { local: boolean };
  loaded?: { model: string; device: string }[];
}

const unknown = (): ModelReadiness => ({
  state: 'unknown', label: 'Não verificado', message: 'Verifique os modelos antes de iniciar.', device: 'Dispositivo ainda não verificado.',
});

export function describeTranscriptionReadiness(
  selected: AsrModelCompatibility | undefined,
  environment: EnvironmentReport | undefined,
  options: Partial<JobOptions>,
): ModelReadiness {
  if (!selected || !environment) return unknown();
  const cpuOnly = options.processing_profile === 'cpu_only' || options.device === 'cpu';
  const device = cpuOnly || selected.expected_device === 'cpu'
    ? 'CPU: processamento no processador — pode levar mais tempo.'
    : `GPU suportada: processamento previsto na sua placa de vídeo (${selected.expected_device === 'cuda' ? 'CUDA' : selected.expected_device === 'vulkan' ? 'Vulkan' : 'DirectML'}).`;
  const failedEngine = environment.checks.some(check => !check.ok && check.required &&
    ['Motor ASR', 'faster-whisper', 'ctranslate2', 'onnxruntime-directml', 'optimum-onnx'].includes(check.item));
  if (failedEngine) return { state: 'unavailable', label: 'Motor indisponível', message: 'O motor de transcrição precisa de atenção. Abra os detalhes do ambiente ou escolha outro dispositivo.', device: 'Dispositivo indisponível para esta seleção.' };
  if (!cpuOnly && options.device === 'vulkan' && selected.expected_device !== 'vulkan') {
    return { state: 'incompatible', label: 'Incompatível com a seleção', message: 'A placa de vídeo ainda não está pronta para este modelo. Configure a aceleração ou selecione CPU.', device: 'GPU solicitada ainda indisponível.' };
  }
  const weights = environment.checks.find(check => check.item === 'Pesos ASR');
  if (!selected.installed || weights?.ok === false) {
    return { state: 'download', label: 'Precisa baixar', message: `Baixe o modelo de transcrição ${selected.model} antes de iniciar.`, device };
  }
  return { state: 'ready', label: 'Pronto', message: 'Modelo de transcrição instalado. O dispositivo será confirmado durante o processamento.', device };
}

// Só :latest é um alias implícito; tags e nomes de repositórios distintos não são equivalentes.
export function sameTextModel(left: string, right: string): boolean {
  const normalize = (name: string) => name.trim().toLowerCase().replace(/:latest$/, '');
  return normalize(left) === normalize(right);
}

// Mantém a resolução de nomes de summarize._resolve_model: uma família sem tag
// pode usar uma versão instalada, enquanto um pedido com tag precisa ser exato.
export function resolveTextModel(wanted: string, installed: string[]): string | undefined {
  if (installed.includes(wanted)) return wanted;
  if (wanted.includes(':')) return undefined;
  if (installed.includes(`${wanted}:latest`)) return `${wanted}:latest`;
  return installed.find(name => name.split(':')[0] === wanted);
}

export function describeTextModelReadiness(
  model: string,
  diagnosis: TextModelDiagnosis | null | undefined,
  options: Partial<JobOptions>,
): ModelReadiness {
  if (!diagnosis) return unknown();
  const serviceReady = diagnosis.available || (diagnosis.status_code === 'service_stopped' && diagnosis.can_start_local);
  if (!serviceReady) return {
    state: 'unavailable', label: 'Serviço indisponível',
    message: diagnosis.status_code === 'not_installed'
      ? 'Instale o Ollama em Configurações ou continue apenas com a transcrição.'
      : 'Não foi possível acessar a IA de texto. Verifique em Configurações ou continue apenas com a transcrição.',
    device: 'Dispositivo ainda não verificado.',
  };
  if (!Array.isArray(diagnosis.models)) return unknown();
  const resolved = resolveTextModel(model, diagnosis.models);
  if (!resolved) {
    const fallback = options.ollama_allow_fallback !== false && options.ollama_fallback_model
      ? resolveTextModel(options.ollama_fallback_model, diagnosis.models) : undefined;
    return {
      state: 'download', label: 'Precisa baixar', message: `O modelo de texto ${model} não está instalado. Baixe-o ou escolha um modelo instalado.${fallback ? ` A reserva instalada ${fallback} poderá ser usada conforme a política salva.` : ''}`,
      device: 'Dispositivo será confirmado após instalar o modelo.',
    };
  }
  const cpuOnly = options.processing_profile === 'cpu_only' || options.ollama_device === 'cpu';
  const loaded = diagnosis.loaded?.find(item => item.model === resolved);
  let device = 'Automático: CPU ou GPU conforme suporte da IA de texto; confirmado durante o processamento.';
  if (diagnosis.endpoint?.local === false) device = 'Processamento no servidor configurado; a placa deste computador não determina a aceleração.';
  else if (cpuOnly) device = 'CPU: processamento no processador — pode levar mais tempo.';
  else if (loaded?.device === 'gpu') device = 'GPU: modelo carregado na placa de vídeo; a inferência será confirmada durante o processamento.';
  else if (loaded?.device === 'misto') device = 'GPU e CPU: carga compartilhada observada; confirmada durante o processamento.';
  else if (loaded?.device === 'cpu') device = 'CPU: modelo carregado no processador; o modo automático pode reavaliar ao processar.';
  return { state: 'ready', label: 'Pronto', message: `Modelo de texto instalado${resolved !== model ? ` (${resolved})` : ''}. A carga será conferida ao usar a IA.`, device };
}
