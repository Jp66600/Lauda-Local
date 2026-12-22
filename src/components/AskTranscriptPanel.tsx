import React, { useEffect, useId, useRef, useState } from 'react';
import type { TranscriptAnswer, TranscriptChatMessage } from '../types';
import { api, buttonClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { CopyButton } from './ActionButtons';

export const QUICK_QUESTIONS = [
  ['Tarefas por pessoa', 'Liste as tarefas por pessoa, com responsáveis, prazos explícitos e evidências.'],
  ['Decisões tomadas', 'Quais decisões foram tomadas? Diferencie decisões de propostas e cite evidências.'],
  ['Rascunho de e-mail de follow-up', 'Escreva um rascunho de e-mail de follow-up com decisões e próximos passos, citando evidências.'],
  ['Riscos e pendências', 'Quais riscos e pendências foram mencionados? Cite as evidências.'],
] as const;

type Turn = { question: string; result: TranscriptAnswer };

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
  const panelId = useId();
  const modelListId = useId();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [model, setModel] = useState(desktop.prefs.ollama_model || desktop.prefs.options.ollama_model || '');
  const [models, setModels] = useState<string[]>([]);
  const [discoveredEndpoint, setDiscoveredEndpoint] = useState('');
  const [sessions, setSessions] = useState<Record<string, Turn[]>>({});
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const active = useRef(false);
  const generation = useRef(0);
  const mounted = useRef(true);
  const turns = sessions[dataPath] || [];
  const busy = Boolean(pending || desktop.task || desktop.queue.activeId || desktop.queue.running);
  const configuredEndpoint = desktop.prefs.options.ollama_host || '';
  const endpoint = configuredEndpoint || discoveredEndpoint;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    generation.current++;
    setQuestion(''); setStatus(''); setError('');
    return () => {
      generation.current++;
      if (active.current) void api().cancelTask().catch(() => {});
    };
  }, [dataPath]);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    setDiscoveredEndpoint('');
    void api().listOllamaModels?.().then(result => {
      if (!stale) {
        setModels(result.models || []);
        const host = result.diagnosis?.endpoint?.host;
        if (typeof host === 'string') setDiscoveredEndpoint(host);
      }
    }).catch(() => { if (!stale && !configuredEndpoint) setError('Não foi possível verificar o destino do Ollama. Configure o endpoint em Configurações → Resumo e IA.'); });
    return () => { stale = true; };
  }, [open, configuredEndpoint]);

  async function ask(text: string) {
    if (active.current || busy || !text.trim() || !model.trim() || !endpoint) return;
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
        data_path: path, question: text.trim(), model: model.trim(), history,
      });
      if (!mounted.current || generation.current !== gen) return;
      if (result.ok && result.answer) {
        setSessions(previous => {
          // At most 20 works × 6 answers, in memory for this visit to Results.
          const next = { ...previous, [path]: [...(previous[path] || []), { question: text.trim(), result }].slice(-6) };
          const keys = Object.keys(next);
          if (keys.length > 20) delete next[keys.find(key => key !== path)!];
          return next;
        });
        setQuestion(''); setStatus('Resposta pronta.');
      } else if (result.cancelled) setStatus(String(result.message || 'Consulta cancelada.'));
      else { setStatus(''); setError(String(result.error || 'O Ollama não retornou uma resposta. Confira o modelo e o endpoint nas Configurações.')); }
    } catch (err) {
      if (mounted.current && generation.current === gen) { setStatus(''); setError(String(err)); }
    } finally {
      active.current = false;
      if (mounted.current) { setPending(false); setCancelling(false); }
    }
  }

  async function cancel() {
    setCancelling(true);
    try {
      if (!await api().cancelTask()) setStatus('A consulta já encerrou.');
    } catch (err) { setError(String(err)); setCancelling(false); }
  }

  return <aside aria-label="Pergunte à Transcrição" className="rounded-xl border border-lauda-line bg-lauda-surface/50 p-3 text-xs">
    <button type="button" className={buttonClass} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>Perguntar sobre este trabalho</button>
    <div id={panelId} hidden={!open} className="mt-3 space-y-3">
      <p className="text-lauda-inkSoft">Usa um modelo de texto (Ollama) para ler a transcrição e responder perguntas. O modelo Whisper já transformou o áudio em texto.</p>
      <p className="break-all text-lauda-inkSoft">Modelo: {model || 'selecione abaixo'} · Endpoint: {endpoint || 'verificando destino configurado...'}. O texto dos trechos será enviado a esse endereço.</p>
      <label className="block">Modelo de texto instalado<input aria-label="Modelo para perguntas" list={modelListId} className={fieldClass} maxLength={256} value={model} disabled={pending} onChange={event => setModel(event.target.value)} /></label>
      <datalist id={modelListId}>{models.map(name => <option key={name} value={name} />)}</datalist>
      <div className="flex flex-wrap gap-2">{QUICK_QUESTIONS.map(([label, text]) => <button key={label} type="button" className={buttonClass} disabled={busy || !model.trim() || !endpoint} onClick={() => void ask(text)}>{label}</button>)}</div>
      <form onSubmit={event => { event.preventDefault(); void ask(question); }} className="space-y-2">
        <label className="block">Sua pergunta<textarea aria-label="Pergunta sobre a transcrição" className={fieldClass} value={question} maxLength={2000} rows={3} disabled={pending} onChange={event => setQuestion(event.target.value)} /></label>
        <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy || !question.trim() || !model.trim() || !endpoint}>Perguntar</button>{pending && <button type="button" className={buttonClass} disabled={cancelling} onClick={() => void cancel()}>{cancelling ? 'Cancelando consulta...' : 'Cancelar consulta'}</button>}</div>
      </form>
      <p className="text-lauda-inkSoft">Respostas de IA podem conter erros. Confira as evidências. Em trabalhos longos, a consulta seleciona trechos relevantes e pode omitir outros.</p>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="text-lauda-danger">{error}</p>}
      {turns.length > 0 && <>
        <div className="flex flex-wrap items-center justify-between gap-2"><p>Histórico desta visita a Resultados, separado por trabalho. Não é salvo na transcrição.</p><button type="button" className={buttonClass} disabled={pending} onClick={() => setSessions(previous => { const next = { ...previous }; delete next[dataPath]; return next; })}>Limpar conversa</button></div>
        <ol aria-label="Conversa sobre este trabalho" className="max-h-[60vh] space-y-3 overflow-auto">{turns.map((turn, index) => <li key={index} className="space-y-2 rounded-lg border border-lauda-line p-3">
          <h3 className="font-bold break-words">{turn.question}</h3>
          <AnswerText result={turn.result} onSeek={onSeek} />
          <p className="break-all text-lauda-inkSoft">{turn.result.model} · {turn.result.endpoint} · {turn.result.selected_segments}/{turn.result.total_segments} trechos{turn.result.partial_context ? ' · Contexto parcial: resposta limitada aos trechos consultados.' : ''}</p>
          <CopyButton text={turn.result.answer || ''} label="Copiar resposta" />
        </li>)}</ol>
      </>}
    </div>
  </aside>;
}
