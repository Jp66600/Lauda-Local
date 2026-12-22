import React, { useEffect, useId, useRef, useState } from 'react';
import type { TranscriptAnswer, TranscriptChatMessage, TranscriptChatTurn } from '../types';
import { api, buttonClass, dangerClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { countLabel } from '../format';
import { resolveTextModel } from '../modelReadiness';
import { CopyButton } from './ActionButtons';

export const QUICK_QUESTIONS = [
  ['Tarefas por pessoa', 'Liste as tarefas por pessoa, com responsáveis, prazos explícitos e evidências.'],
  ['Decisões tomadas', 'Quais decisões foram tomadas? Diferencie decisões de propostas e cite evidências.'],
  ['Rascunho de e-mail de follow-up', 'Escreva um rascunho de e-mail de follow-up com decisões e próximos passos, citando evidências.'],
  ['Riscos e pendências', 'Quais riscos e pendências foram mencionados? Cite as evidências.'],
] as const;

const EMBED_ONLY_PREFIXES = [
  'nomic-embed-text',
  'mxbai-embed-large',
  'all-minilm',
  'bge-',
  'snowflake-arctic-embed',
  'embeddinggemma',
];

function isChatCapableModel(name: string): boolean {
  const shortName = name.trim().toLowerCase().split('/').pop() || '';
  return Boolean(shortName) && !EMBED_ONLY_PREFIXES.some(prefix => shortName.startsWith(prefix));
}

function formatTurnTimestamp(value: string): string {
  if (!value) return '';
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleString('pt-BR');
}

function formatAskError(raw: string, advanced: boolean): string {
  if (advanced) return raw;
  return raw
    .replace(/,\s*modelo instalado e endpoint em Configurações/gi, ' e o modelo instalado em Configurações')
    .replace(/\bendpoint\b/gi, 'conexão local')
    .replace(/\bservidor\b/gi, 'Ollama');
}

export function AnswerText({ result, onSeek }: { result: TranscriptAnswer; onSeek(seconds: number): void }) {
  const citations = new Map((result.citations || []).map(c => [c.timestamp, c.seconds]));
  return <p className="whitespace-pre-wrap break-words text-sm select-text">{(result.answer || '').split(/(\[\d{2,}:\d{2}(?::\d{2})?\])/g).map((part, index) => {
    const seconds = citations.get(part.slice(1, -1));
    return seconds !== undefined && /^\[/.test(part)
      ? <button key={index} type="button" className="inline-flex min-h-6 items-center rounded px-1 font-semibold text-lauda-accent underline" aria-label={`Ir para ${part}`} onClick={() => onSeek(seconds)}>{part}</button>
      : <React.Fragment key={index}>{part}</React.Fragment>;
  })}</p>;
}

export function AskTranscriptPanel({ dataPath, onSeek }: { dataPath: string; onSeek(seconds: number): void }) {
  const desktop = useDesktop();
  const advanced = desktop.prefs.ui_mode === 'advanced';
  const panelId = useId();
  const modelListId = useId();
  const configuredModel = desktop.prefs.ollama_model || desktop.prefs.options.ollama_model || '';
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [model, setModel] = useState(configuredModel);
  const [models, setModels] = useState<string[]>([]);
  const [modelsChecked, setModelsChecked] = useState(false);
  const [diagnosisStatus, setDiagnosisStatus] = useState('');
  const [diagnosisCanStartLocal, setDiagnosisCanStartLocal] = useState(false);
  const [discoveredEndpoint, setDiscoveredEndpoint] = useState('');
  const [sessions, setSessions] = useState<Record<string, TranscriptChatTurn[]>>({});
  const [clearingHistory, setClearingHistory] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const clearDialog = useRef<HTMLDialogElement>(null);
  const clearTitleId = useId();
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const active = useRef(false);
  const generation = useRef(0);
  const mounted = useRef(true);
  const manualModel = useRef(false);
  const turns = sessions[dataPath] || [];
  const busy = Boolean(pending || clearingHistory || desktop.task || desktop.queue.activeId || desktop.queue.running);
  const configuredEndpoint = desktop.prefs.options.ollama_host || '';
  const endpoint = configuredEndpoint || discoveredEndpoint;
  const chatModels = models.filter(isChatCapableModel);
  const noInstalledModels = modelsChecked && (
    diagnosisStatus === 'not_installed' ||
    (chatModels.length === 0 && ['ready', 'service_stopped'].includes(diagnosisStatus))
  );
  const hasExternalConnectionError = modelsChecked && ['unreachable_external', 'timeout', 'api_error'].includes(diagnosisStatus);
  const simpleOptions = chatModels.length > 0
    ? chatModels
    : !modelsChecked && model.trim()
      ? [model.trim()]
      : [];
  const simpleSelectValue = chatModels.length > 0
    ? (resolveTextModel(model, chatModels) || chatModels[0])
    : (simpleOptions[0] || '');
  const activeModel = advanced ? model : simpleSelectValue;
  const canAsk = !busy && Boolean(activeModel.trim()) && (advanced ? Boolean(endpoint) : !noInstalledModels);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => syncModalDialog(clearDialog.current, confirmingClear), [confirmingClear]);

  useEffect(() => {
    if (!manualModel.current) {
      setModel(configuredModel);
    }
  }, [configuredModel]);

  useEffect(() => {
    generation.current++;
    setQuestion(''); setStatus(''); setError(''); setConfirmingClear(false);
    let stale = false;
    const getAskHistory = typeof window !== 'undefined' ? window.laudaAPI?.getAskHistory : undefined;
    if (getAskHistory && dataPath) {
      void getAskHistory(dataPath)
        .then(loaded => {
          if (stale || !mounted.current || !Array.isArray(loaded)) return;
          setSessions(previous => ({ ...previous, [dataPath]: loaded }));
        })
        .catch(() => {});
    }
    return () => {
      stale = true;
      generation.current++;
      if (active.current) void api().cancelTask().catch(() => {});
    };
  }, [dataPath]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setDiscoveredEndpoint('');
    void api().listOllamaModels?.().then(result => {
      if (stale || !mounted.current) return;
      const rawModels = Array.isArray(result.models) ? result.models : [];
      const availableChat = rawModels.filter(isChatCapableModel);
      const diag = (result.diagnosis && typeof result.diagnosis === 'object' ? result.diagnosis : {}) as Record<string, any>;
      const statusCode = typeof diag.status_code === 'string' ? diag.status_code : (result.available ? 'ready' : '');
      const recommended = typeof diag.recommendations?.recommended_model === 'string'
        ? resolveTextModel(diag.recommendations.recommended_model, availableChat)
        : undefined;
      const resolvedConfigured = configuredModel ? resolveTextModel(configuredModel, availableChat) : undefined;
      setModels(rawModels);
      setModelsChecked(true);
      setDiagnosisStatus(statusCode);
      setDiagnosisCanStartLocal(Boolean(diag.can_start_local));
      const host = diag.endpoint?.host;
      if (typeof host === 'string') setDiscoveredEndpoint(host);
      if (availableChat.length > 0 && !manualModel.current) {
        const currentResolved = model ? resolveTextModel(model, availableChat) : undefined;
        const picked = currentResolved || resolvedConfigured || recommended || availableChat[0];
        if (picked && picked !== model) setModel(picked);
      } else if (!availableChat.length && !advanced && statusCode === 'not_installed') {
        setModel('');
      }
    }).catch(() => {
      if (!stale && mounted.current) {
        setModelsChecked(true);
        if (!configuredEndpoint) {
          setError(advanced
            ? 'Não foi possível verificar o destino do Ollama. Configure o endpoint em Configurações → Resumo e IA.'
            : 'Não foi possível verificar os modelos de texto agora. Confira em Configurações → Resumo e IA.');
        }
      }
    });
    return () => { stale = true; };
  }, [open, configuredEndpoint, configuredModel, advanced]);

  async function ask(text: string) {
    const trimmed = text.trim();
    const chosenModel = activeModel.trim();
    if (active.current || busy || !trimmed || !chosenModel || (advanced && !endpoint) || (!advanced && noInstalledModels)) return;
    const gen = generation.current;
    const path = dataPath;
    const history: TranscriptChatMessage[] = turns.slice(-4).flatMap(turn => [
      { role: 'user' as const, content: turn.question.slice(0, 4000) },
      { role: 'assistant' as const, content: (turn.result.answer || '').slice(0, 4000) },
    ]);
    active.current = true;
    setPending(true); setCancelling(false); setStatus('Consultando a transcrição...'); setError('');
    try {
      const result: TranscriptAnswer = await desktop.runTask('ask-transcript', {
        data_path: path, question: trimmed, model: chosenModel, history,
      });
      if (!mounted.current || generation.current !== gen) return;
      if (result.ok && result.answer) {
        const savedTurn: TranscriptChatTurn = {
          id: typeof result.turn_id === 'string' && result.turn_id ? result.turn_id : `${Date.now()}`,
          question: trimmed,
          created_at: typeof result.created_at === 'string' ? result.created_at : new Date().toISOString(),
          result,
        };
        setSessions(previous => {
          const next = { ...previous, [path]: [...(previous[path] || []), savedTurn].slice(-20) };
          const keys = Object.keys(next);
          if (keys.length > 20) delete next[keys.find(key => key !== path)!];
          return next;
        });
        setQuestion(''); setStatus('Resposta pronta.');
      } else if (result.cancelled) {
        setStatus(formatAskError(String(result.message || 'Consulta cancelada.'), advanced));
      } else {
        setStatus('');
        setError(formatAskError(
          String(result.error || (advanced
            ? 'O Ollama não retornou uma resposta. Confira o modelo e o endpoint nas Configurações.'
            : 'O Ollama não retornou uma resposta. Confira o modelo instalado nas Configurações.')),
          advanced,
        ));
      }
    } catch (err) {
      if (mounted.current && generation.current === gen) { setStatus(''); setError(formatAskError(String(err), advanced)); }
    } finally {
      active.current = false;
      if (mounted.current) { setPending(false); setCancelling(false); }
    }
  }

  async function cancel() {
    setCancelling(true);
    try {
      if (!await api().cancelTask()) setStatus('A consulta já encerrou.');
    } catch (err) { setError(formatAskError(String(err), advanced)); setCancelling(false); }
  }

  async function clearConversation() {
    setConfirmingClear(false);
    if (pending || clearingHistory) return;
    setClearingHistory(true);
    setError('');
    try {
      await window.laudaAPI?.clearAskHistory?.(dataPath);
      if (!mounted.current) return;
      setSessions(previous => {
        const next = { ...previous };
        delete next[dataPath];
        return next;
      });
      setStatus('Conversa limpa.');
    } catch (err) {
      if (mounted.current) setError(formatAskError(String(err), advanced));
    } finally {
      if (mounted.current) setClearingHistory(false);
    }
  }

  return <aside aria-label="Pergunte à Transcrição" className="rounded-xl border border-lauda-line bg-lauda-surface/50 p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={buttonClass} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>Perguntar sobre este trabalho</button>
      {turns.length > 0 && <span className="rounded-full border border-lauda-line bg-lauda-paper px-2 py-0.5 text-[11px] text-lauda-inkSoft">{turns.length} {turns.length === 1 ? 'pergunta salva' : 'perguntas salvas'}</span>}
    </div>
    <div id={panelId} hidden={!open} className="mt-3 space-y-3">
      <p className="text-lauda-inkSoft">Usa um modelo de texto (Ollama) para ler a transcrição e responder perguntas. O modelo Whisper já transformou o áudio em texto.</p>
      {advanced && <p className="break-all text-lauda-inkSoft">Modelo: {model || 'selecione abaixo'} · Endpoint: {endpoint || 'verificando destino configurado...'}. O texto dos trechos será enviado a esse endereço.</p>}
      {!advanced ? (
        <label className="block space-y-1">
          <span>Modelo de texto instalado</span>
          <select
            aria-label="Modelo para perguntas"
            className={fieldClass}
            value={simpleSelectValue}
            disabled={pending || simpleOptions.length === 0}
            onChange={event => {
              manualModel.current = true;
              setModel(event.target.value);
            }}
          >
            {simpleOptions.length === 0 ? (
              <option value="">Nenhum modelo de texto instalado</option>
            ) : (
              simpleOptions.map(name => (
                <option key={name} value={name}>{name}</option>
              ))
            )}
          </select>
        </label>
      ) : (
        <>
          <label className="block space-y-1">
            <span>Modelo de texto instalado</span>
            <input
              aria-label="Modelo para perguntas"
              list={modelListId}
              className={fieldClass}
              maxLength={256}
              value={model}
              disabled={pending}
              onChange={event => {
                manualModel.current = true;
                setModel(event.target.value);
              }}
            />
          </label>
          <datalist id={modelListId}>{chatModels.map(name => <option key={name} value={name} />)}</datalist>
        </>
      )}
      {!advanced && noInstalledModels && (
        <div role="status" className="space-y-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-xs">
          <p>
            {diagnosisStatus === 'not_installed'
              ? 'O Ollama não está instalado neste computador. Instale o Ollama e baixe um modelo de texto em Configurações → Modelos para fazer perguntas.'
              : 'Nenhum modelo de texto está instalado no Ollama. Baixe um modelo em Configurações → Modelos para fazer perguntas.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {diagnosisStatus === 'not_installed' && typeof window !== 'undefined' && window.laudaAPI?.openOllamaDownload && (
              <button type="button" className={buttonClass} onClick={() => void api().openOllamaDownload().catch(desktop.error)}>Instalar Ollama (site oficial)</button>
            )}
            {desktop.openSettings && (
              <button type="button" className={buttonClass} onClick={() => desktop.openSettings?.('models')}>Abrir Modelos</button>
            )}
          </div>
        </div>
      )}
      {!advanced && !noInstalledModels && hasExternalConnectionError && (
        <div role="status" className="space-y-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-xs">
          <p>A IA de texto não respondeu agora. Confira em Configurações → Resumo e IA.</p>
          {desktop.openSettings && <button type="button" className={buttonClass} onClick={() => desktop.openSettings?.('ollama')}>Abrir Configurações</button>}
        </div>
      )}
      {!advanced && !noInstalledModels && diagnosisStatus === 'service_stopped' && diagnosisCanStartLocal && chatModels.length > 0 && (
        <p className="text-lauda-inkSoft">O Ollama será aberto automaticamente ao enviar a pergunta e fechado ao concluir.</p>
      )}
      <div className="flex flex-wrap gap-2">{QUICK_QUESTIONS.map(([label, text]) => <button key={label} type="button" className={buttonClass} disabled={!canAsk} onClick={() => void ask(text)}>{label}</button>)}</div>
      <form onSubmit={event => { event.preventDefault(); void ask(question); }} className="space-y-2">
        <label className="block space-y-1"><span>Sua pergunta</span><textarea aria-label="Pergunta sobre a transcrição" className={fieldClass} value={question} maxLength={2000} rows={3} disabled={pending} onChange={event => setQuestion(event.target.value)} /></label>
        <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={!canAsk || !question.trim()}>Perguntar</button>{pending && <button type="button" className={buttonClass} disabled={cancelling} onClick={() => void cancel()}>{cancelling ? 'Cancelando consulta...' : 'Cancelar consulta'}</button>}</div>
      </form>
      <p className="text-lauda-inkSoft">Respostas de IA podem conter erros. Confira as evidências. Em trabalhos longos, a consulta seleciona trechos relevantes e pode omitir outros.</p>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="text-lauda-danger">{error}</p>}
      {turns.length > 0 && <>
        <div className="flex flex-wrap items-center justify-between gap-2"><p>Conversa salva neste trabalho (não altera a transcrição).</p><button type="button" className={buttonClass} disabled={pending || clearingHistory} onClick={() => setConfirmingClear(true)}>Limpar conversa</button></div>
        <ol aria-label="Conversa sobre este trabalho" className="max-h-[60vh] space-y-3 overflow-auto">{turns.map((turn, index) => {
          const dateLabel = formatTurnTimestamp(turn.created_at);
          return <li key={turn.id || index} className="space-y-2 rounded-lg border border-lauda-line p-3">
            <h3 className="font-bold break-words">{turn.question}</h3>
            <AnswerText result={turn.result} onSeek={onSeek} />
            <p className="break-all text-lauda-inkSoft">
              {turn.result.model || 'Ollama'}
              {advanced && turn.result.endpoint ? ` · ${turn.result.endpoint}` : ''}
              {dateLabel ? ` · ${dateLabel}` : ''}
              {` · ${turn.result.selected_segments ?? 0}/${turn.result.total_segments ?? 0} trechos`}
              {turn.result.partial_context ? ' · Contexto parcial: resposta limitada aos trechos consultados.' : ''}
            </p>
            <CopyButton text={turn.result.answer || ''} label="Copiar resposta" />
          </li>;
        })}</ol>
      </>}
    </div>
    <dialog ref={clearDialog} aria-labelledby={clearTitleId} onCancel={() => setConfirmingClear(false)} className="max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink backdrop:bg-black/50">
      <h3 id={clearTitleId} className="text-base font-bold">Limpar a conversa deste trabalho?</h3>
      <p className="my-3 text-sm">{countLabel(turns.length, 'pergunta e sua resposta serão apagadas', 'perguntas e suas respostas serão apagadas')} e não podem ser recuperadas. A transcrição não muda.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setConfirmingClear(false)}>Cancelar</button>
        <button type="button" className={dangerClass} onClick={() => void clearConversation()}>Apagar conversa</button>
      </div>
    </dialog>
  </aside>;
}
