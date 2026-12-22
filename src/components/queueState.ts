import type { JobOptions, OutputDelivery, QueueControlState, QueueItem, QueueSchedule, QueueState } from '../types';
import { MAX_SPEAKER_HINTS, MAX_SPEAKER_HINT_LENGTH } from '../../electron/speaker-hints';

export const WEEKDAY_SHORT_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;
export const WEEKDAY_FULL_NAMES = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'] as const;

export function formatScheduleSummary(schedule: QueueSchedule): string {
  const parts: string[] = [];
  const recurrence = schedule.recurrence ?? 'once';
  if (recurrence === 'daily') {
    parts.push('Todos os dias');
  } else if (recurrence === 'weekly') {
    const days = (schedule.daysOfWeek || []).map(day => WEEKDAY_SHORT_NAMES[day]).filter(Boolean);
    parts.push(days.length ? `Semanal (${days.join(', ')})` : 'Semanal');
  } else {
    parts.push('Uma vez');
  }
  if (schedule.windowEndTime) {
    const d = new Date(schedule.startsAt);
    const startClock = schedule.localStartTime || `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const pauseNote = (schedule.pauseAtWindowEnd ?? true) ? 'pausa no fim' : 'sem pausa automática';
    parts.push(`janela ${startClock} às ${schedule.windowEndTime} (${pauseNote})`);
  }
  if (schedule.requireAcPower) parts.push('somente na tomada');
  if (schedule.requireIdle) parts.push(`ocioso há ${schedule.idleMinutes ?? 5} min`);
  if ((schedule.requireAcPower || schedule.requireIdle) && schedule.pauseWhenConditionsLost === false) {
    parts.push('continua se perder condição');
  }
  return parts.join(' · ');
}

export interface QueueStateDescription {
  headerLabel: string;
  detail: string;
  primaryActionLabel: string;
  isResuming: boolean;
  isWarning: boolean;
  activeHint: string;
}

function resolveControlState(queue: QueueState, activeStatus?: string): QueueControlState {
  if (queue.controlState) return queue.controlState;
  if (queue.paused) return activeStatus && activeStatus !== 'paused' ? 'pause-pending' : 'paused';
  return 'idle';
}

export function describeQueueState(queue: QueueState): QueueStateDescription {
  const active = queue.items.find(item => item.id === queue.activeId);
  const pending = queue.items.filter(item => item.status === 'pending' && item.id !== queue.activeId);
  const controlState = resolveControlState(queue, active?.status);

  const activeHint = active
    ? ['summarize', 'title', 'translation'].includes(active.stage)
      ? 'Ollama executa no servidor: pausar bloqueia os próximos arquivos, enquanto esta etapa continua até o prazo. Cancelar encerra o worker local; a parada no servidor não é confirmada.'
      : active.status === 'paused'
        ? 'Worker congelado em memória (o modelo continua carregado). Fechar o aplicativo cancela este processo e recorre aos checkpoints salvos em disco.'
        : 'Pausar suspende o worker e mantém o ponto atual em memória; fechar o aplicativo recorre aos checkpoints em disco. Reordenar os próximos arquivos não reinicia o atual.'
    : '';

  if (queue.running && !queue.paused) {
    const scheduleDetail = queue.schedule
      ? `Executando dentro do agendamento (${formatScheduleSummary(queue.schedule)}). Pausar fila manualmente encerra a recorrência/janela.`
      : '';
    if (controlState === 'resume-failed') {
      return {
        headerLabel: 'Retomada recusada — tentando novamente',
        detail: `${queue.controlMessage || 'Não consegui retomar o processo; tentando novamente.'} O worker continua pausado em memória; você pode aguardar, pausar novamente ou cancelar.`,
        primaryActionLabel: 'Retomando fila...',
        isResuming: true,
        isWarning: true,
        activeHint,
      };
    }
    if (controlState === 'resume-pending' || active?.status === 'paused') {
      return {
        headerLabel: 'Retomando fila',
        detail: queue.controlMessage || 'Tentando retomar o worker pausado em memória do mesmo ponto.',
        primaryActionLabel: 'Retomando fila...',
        isResuming: true,
        isWarning: false,
        activeHint,
      };
    }
    return {
      headerLabel: 'Em execução',
      detail: scheduleDetail,
      primaryActionLabel: 'Iniciar fila',
      isResuming: false,
      isWarning: false,
      activeHint,
    };
  }

  if (queue.schedule) {
    let detail = 'Fila agendada com opções capturadas e checkpoints salvos em disco para iniciar no horário.';
    if (queue.scheduleWaitReason === 'battery') {
      detail = queue.controlMessage || 'Agendada — aguardando alimentação na tomada para iniciar ou retomar.';
    } else if (queue.scheduleWaitReason === 'idle') {
      detail = queue.controlMessage || `Agendada — aguardando ${queue.schedule.idleMinutes ?? 5} min de ociosidade do computador para iniciar.`;
    } else if (queue.scheduleWaitReason === 'maintenance') {
      detail = 'Agendada — aguardando a operação de manutenção em andamento terminar.';
    } else if (active) {
      if (controlState === 'pause-failed') {
        detail = 'Pausa do atual recusada — próximos aguardando pausados até o horário; atual continua até concluir ou ser cancelado.';
      } else if (controlState === 'pause-pending' || active.status !== 'paused') {
        detail = 'Agendada: solicitando pausa em memória do arquivo atual; os próximos aguardam o horário.';
      } else {
        detail = 'Agendada com pausa em memória confirmada: o worker atual aguarda o horário (fechar o app recorre aos checkpoints em disco).';
      }
    } else if (queue.controlMessage) {
      detail = queue.controlMessage;
    }
    return {
      headerLabel: 'Agendada',
      detail,
      primaryActionLabel: 'Iniciar agora',
      isResuming: false,
      isWarning: controlState === 'pause-failed',
      activeHint,
    };
  }

  if (queue.paused) {
    if (controlState === 'pause-failed') {
      return {
        headerLabel: 'Pausa recusada — próximos aguardando pausados; atual continua',
        detail: queue.controlMessage || 'Não foi possível pausar o atual nesta máquina; próximos aguardando pausados; atual continua rodando. Use Cancelar só o atual ou Cancelar atual e parar.',
        primaryActionLabel: 'Retomar fila',
        isResuming: false,
        isWarning: true,
        activeHint,
      };
    }
    if (controlState === 'pause-pending' || (active && active.status !== 'paused')) {
      return {
        headerLabel: 'Pausa solicitada',
        detail: queue.controlMessage || 'Solicitando pausa em memória do arquivo atual; próximos aguardando pausados.',
        primaryActionLabel: 'Retomar fila',
        isResuming: false,
        isWarning: false,
        activeHint,
      };
    }
    return {
      headerLabel: 'Pausada',
      detail: active && active.status === 'paused'
        ? 'Pausa em memória confirmada: o worker atual está congelado com o modelo carregado (fechar o app usa checkpoints em disco). Os próximos arquivos aguardam pausados.'
        : queue.controlMessage || 'Fila pausada entre arquivos (sem worker em memória): o próximo início retomará os itens pendentes usando os checkpoints salvos em disco.',
      primaryActionLabel: 'Retomar fila',
      isResuming: false,
      isWarning: false,
      activeHint,
    };
  }

  if (active) {
    return {
      headerLabel: queue.stopped ? 'Parando fila...' : 'Cancelando arquivo atual...',
      detail: 'Aguardando o encerramento do worker atual; os próximos arquivos e checkpoints em disco permanecem preservados.',
      primaryActionLabel: 'Iniciar fila',
      isResuming: false,
      isWarning: false,
      activeHint,
    };
  }

  if (pending.length > 0) {
    return {
      headerLabel: queue.stopped ? 'Fila parada' : 'Aguardando início',
      detail: queue.stopped
        ? 'Execução parada pelo usuário. Os arquivos pendentes mantêm suas opções capturadas e checkpoints em disco para o próximo início.'
        : 'Cada item preserva as opções capturadas ao entrar; trabalhos interrompidos retomam pelo último checkpoint salvo em disco.',
      primaryActionLabel: 'Iniciar fila',
      isResuming: false,
      isWarning: false,
      activeHint,
    };
  }

  if (queue.items.length > 0) {
    const doneCount = queue.items.filter(item => item.status === 'done').length;
    const warningCount = queue.items.filter(item => item.status === 'done' && item.outcome === 'warnings').length;
    const doneText = `${doneCount} concluído(s)${warningCount ? `, sendo ${warningCount} com avisos` : ''}`;
    const errorCount = queue.items.filter(item => item.status === 'error').length;
    const cancelledCount = queue.items.filter(item => item.status === 'cancelled').length;

    if (queue.stopped) {
      return {
        headerLabel: 'Fila parada',
        detail: `Execução parada e encerrada (${doneText}, ${errorCount} com erro, ${cancelledCount} cancelado(s)). Checkpoints em disco permanecem disponíveis para retomar itens cancelados.`,
        primaryActionLabel: 'Iniciar fila',
        isResuming: false,
        isWarning: false,
        activeHint,
      };
    }
    if (errorCount === 0 && cancelledCount === 0) {
      return {
        headerLabel: warningCount ? 'Fila concluída com avisos' : 'Fila concluída',
        detail: `Todos os ${doneCount} arquivo(s) da fila foram concluídos${warningCount ? `, sendo ${warningCount} com avisos` : ''}.`,
        primaryActionLabel: 'Iniciar fila',
        isResuming: false,
        isWarning: false,
        activeHint,
      };
    }
    return {
      headerLabel: 'Fila encerrada',
      detail: `Fila encerrada: ${doneText}, ${errorCount} com erro, ${cancelledCount} cancelado(s). Use Tentar novamente ou Retomar para reprocessar com as opções capturadas e checkpoints salvos.`,
      primaryActionLabel: 'Iniciar fila',
      isResuming: false,
      isWarning: errorCount > 0,
      activeHint,
    };
  }

  return {
    headerLabel: 'Aguardando arquivos',
    detail: '',
    primaryActionLabel: 'Iniciar fila',
    isResuming: false,
    isWarning: false,
    activeHint,
  };
}

export function capturedJobOptions(options: JobOptions): JobOptions {
  return {
    processing_profile: 'auto',
    ollama_device: 'auto',
    ...options,
  };
}

export function formatCapturedOptions(options: JobOptions): string {
  const parts: string[] = [];
  if (options.model) parts.push(`modelo ${options.model}`);
  if (options.processing_profile === 'cpu_only') parts.push('perfil Somente CPU');
  else if (options.device) parts.push(`ASR ${options.device}`);
  if (options.language && options.language !== 'auto') parts.push(`idioma ${options.language}`);
  if (options.diarize) parts.push('diarização');
  if (options.summarize) parts.push(options.ollama_model ? `resumo (${options.ollama_model})` : 'resumo');
  if (options.asr_translate) parts.push('áudio direto para inglês');
  if (options.subtitle_translation) parts.push(`legendas em ${options.subtitle_translation.language}${options.subtitle_translation.mode === 'bilingual' ? ' (bilíngue)' : ''}`);
  if (options.auto_title || options.ai_file_naming) parts.push(!options.summarize && options.ollama_model ? `título (${options.ollama_model})` : 'título');
  if (options.limits) parts.push(`CPU ${options.limits.cpu_percent}% / GPU ${options.limits.gpu_percent}%`);
  if (options.speaker_hints?.length) parts.push(`${options.speaker_hints.length} falante(s) esperados`);
  if (options.meeting_preset?.name) parts.push(`preset ${options.meeting_preset.name}`);
  if (options.project_snapshot?.name) parts.push(`projeto ${options.project_snapshot.name}`);
  if (options.postprocess_from) parts.push('pós-processamento de JSON salvo');
  return parts.join(' · ');
}

export function formatElapsedClock(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface StageStep {
  key: 'audio' | 'asr' | 'diarize' | 'summarize' | 'outputs';
  label: string;
  status: 'done' | 'active' | 'pending';
}

export function buildStageSteps(options: JobOptions | undefined, activeStage: string): StageStep[] {
  const steps: { key: StageStep['key']; label: string }[] = [];
  if (options?.retry_video || options?.retry_outputs) {
    steps.push({ key: 'outputs', label: 'Saídas' });
  } else if (options?.postprocess_from) {
    if (options.summarize || options.auto_title || options.ai_file_naming) steps.push({ key: 'summarize', label: 'Resumo' });
    steps.push({ key: 'outputs', label: 'Saídas' });
  } else {
    steps.push({ key: 'audio', label: 'Áudio' });
    steps.push({ key: 'asr', label: 'Transcrição' });
    if (options?.diarize) steps.push({ key: 'diarize', label: 'Falantes' });
    if (options?.summarize || options?.auto_title || options?.ai_file_naming) steps.push({ key: 'summarize', label: 'Resumo' });
    else if (options?.subtitle_translation) steps.push({ key: 'summarize', label: 'Tradução' });
    steps.push({ key: 'outputs', label: 'Saídas' });
  }

  let activeKey: StageStep['key'] = 'audio';
  if (['probe', 'extract', 'vad'].includes(activeStage)) activeKey = 'audio';
  else if (['asr', 'asr_review', 'align'].includes(activeStage)) activeKey = 'asr';
  else if (activeStage === 'diarize') activeKey = 'diarize';
  else if (['summarize', 'title', 'translation'].includes(activeStage)) activeKey = 'summarize';
  else if (['visual', 'render', 'video'].includes(activeStage)) activeKey = 'outputs';

  const activeIdx = Math.max(0, steps.findIndex(step => step.key === activeKey));
  return steps.map((step, idx) => ({
    ...step,
    status: idx < activeIdx ? 'done' : idx === activeIdx ? 'active' : 'pending',
  }));
}

export function deriveEngineLabel(item?: QueueItem): string {
  if (!item) return '';
  if (item.progressMeta?.engine_label) return item.progressMeta.engine_label;
  const opts = item.options;
  if (!opts) return '';
  if (['summarize', 'title', 'translation'].includes(item.stage) && opts.ollama_model) return `Ollama · ${opts.ollama_model}`;
  if (opts.processing_profile === 'cpu_only' || opts.device === 'cpu') {
    return opts.cpu_threads ? `CPU · ${opts.cpu_threads} threads` : 'CPU';
  }
  if (opts.device === 'cuda') return 'NVIDIA · CUDA';
  return 'Automático';
}

export function computeEtaSeconds(item: QueueItem | undefined, elapsedSeconds: number): number | null {
  if (!item || item.status !== 'running') return null;
  if (item.progressMeta?.indeterminate) return null;
  const fraction = Number.isFinite(item.fraction) ? item.fraction : 0;
  if (fraction < 0.05 || fraction >= 0.99 || elapsedSeconds < 4) return null;
  const remaining = Math.round(elapsedSeconds * (1 - fraction) / fraction);
  return Number.isFinite(remaining) && remaining > 0 ? remaining : null;
}

export interface DeliverySummary {
  total: number;
  done: number;
  failed: number;
  skipped: number;
  pending: number;
  summaryText: string;
}

export function summarizeDeliveries(deliveries?: OutputDelivery[]): DeliverySummary {
  const list = deliveries ?? [];
  const done = list.filter(d => d.status === 'done').length;
  const failed = list.filter(d => d.status === 'failed').length;
  const skipped = list.filter(d => d.status === 'skipped').length;
  const pending = list.filter(d => d.status === 'pending').length;
  const total = list.length;
  if (total === 0) return { total, done, failed, skipped, pending, summaryText: 'Sem entregas' };
  const parts = [`${done}/${total} prontas`];
  if (failed > 0) parts.push(`${failed} falhou`);
  if (skipped > 0) parts.push(`${skipped} pulada(s)`);
  return { total, done, failed, skipped, pending, summaryText: parts.join(' · ') };
}

/** Normaliza uma lista sem interpretar pontuação dentro de um nome. */
export function normalizeSpeakerHintsList(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of values) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export function speakerHintsListError(values: readonly string[]): string | null {
  if (values.length > MAX_SPEAKER_HINTS) return `Use no máximo ${MAX_SPEAKER_HINTS} falantes por arquivo.`;
  if (values.some(value => value.length > MAX_SPEAKER_HINT_LENGTH)) return `Cada nome pode ter até ${MAX_SPEAKER_HINT_LENGTH} caracteres.`;
  if (values.some(value => /[\0\r\n]/.test(value))) return 'Use uma única linha por nome, sem caracteres nulos.';
  return null;
}

/** Parser legado para importações de texto; os editores usam normalizeSpeakerHintsList. */
export function parseSpeakerHintsInput(raw: string): string[] {
  return normalizeSpeakerHintsList(raw.split(/[,;\r\n]+/));
}

/** Formatação legada; não usar para editar arrays, pois nomes podem conter vírgulas. */
export function formatSpeakerHintsInput(hints?: string[] | null): string {
  return hints?.length ? hints.join(', ') : '';
}
