import type { JobOptions, QueueControlState, QueueSchedule, QueueState } from '../types';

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
    ? ['summarize', 'title'].includes(active.stage)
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
    const errorCount = queue.items.filter(item => item.status === 'error').length;
    const cancelledCount = queue.items.filter(item => item.status === 'cancelled').length;

    if (queue.stopped) {
      return {
        headerLabel: 'Fila parada',
        detail: `Execução parada e encerrada (${doneCount} concluído(s), ${errorCount} com erro, ${cancelledCount} cancelado(s)). Checkpoints em disco permanecem disponíveis para retomar itens cancelados.`,
        primaryActionLabel: 'Iniciar fila',
        isResuming: false,
        isWarning: false,
        activeHint,
      };
    }
    if (errorCount === 0 && cancelledCount === 0) {
      return {
        headerLabel: 'Fila concluída',
        detail: `Todos os ${doneCount} arquivo(s) da fila foram concluídos.`,
        primaryActionLabel: 'Iniciar fila',
        isResuming: false,
        isWarning: false,
        activeHint,
      };
    }
    return {
      headerLabel: 'Fila encerrada',
      detail: `Fila encerrada: ${doneCount} concluído(s), ${errorCount} com erro, ${cancelledCount} cancelado(s). Use Retomar para reprocessar com as opções capturadas e checkpoints salvos.`,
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
  if (options.auto_title) parts.push(!options.summarize && options.ollama_model ? `título (${options.ollama_model})` : 'título');
  if (options.limits) parts.push(`CPU ${options.limits.cpu_percent}% / GPU ${options.limits.gpu_percent}%`);
  if (options.postprocess_from) parts.push('pós-processamento de JSON salvo');
  return parts.join(' · ');
}
