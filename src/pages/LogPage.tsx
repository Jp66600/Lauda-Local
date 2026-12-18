import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { CopyButton, OpenFolderButton } from '../components/ActionButtons';
import type { LogCursor } from '../types';
import { api, useDesktop, buttonClass, fieldClass, cardClass } from '../desktop';

export const MAX_LOG_CHARS = 512 * 1024;
export const LOG_PAGE_LINES = 400;

export function appendLogTail(current: string, delta: string, reset?: boolean, maxChars = MAX_LOG_CHARS): string {
  const combined = reset ? delta : delta ? `${current}${delta}` : current;
  if (combined.length <= maxChars) return combined;
  const sliced = combined.slice(-maxChars);
  const firstBreak = sliced.indexOf('\n');
  return firstBreak >= 0 ? sliced.slice(firstBreak + 1) : sliced;
}

export const LogPage: React.FC = () => {
  const desktop = useDesktop();
  const [logs, setLogs] = useState({ lauda: '', main: '', worker: '' });
  const cursorRef = useRef<LogCursor | undefined>(undefined);
  const [source, setSource] = useState('worker');
  const [level, setLevel] = useState('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [live, setLive] = useState(true);
  const [pageOffsetFromEnd, setPageOffsetFromEnd] = useState(0);

  async function refresh(incremental = true) {
    try {
      const response = await api().getLogs(incremental ? cursorRef.current : undefined);
      cursorRef.current = response.cursor;
      if (incremental && response.changed === false) return;
      if (response.laudaDelta !== undefined || response.mainDelta !== undefined || response.workerDelta !== undefined) {
        setLogs(prev => ({
          lauda: appendLogTail(prev.lauda, response.laudaDelta || '', response.laudaReset),
          main: appendLogTail(prev.main, response.mainDelta || '', response.mainReset),
          worker: appendLogTail(prev.worker, response.workerDelta || '', response.workerReset),
        }));
      } else {
        setLogs({ lauda: response.appLog || '', main: '', worker: response.workerLog || '' });
      }
    } catch (error) {
      desktop.error(error);
    }
  }

  useEffect(() => {
    void refresh(false);
    if (!live) return;
    const timer = setInterval(() => void refresh(true), 2000);
    return () => clearInterval(timer);
  }, [live]);

  const text = useMemo(() => {
    if (source === 'worker') return logs.worker;
    return [logs.lauda, logs.main].filter(Boolean).join('\n');
  }, [source, logs]);

  const lines = useMemo(() => {
    const needle = deferredSearch.toLowerCase();
    return text.split('\n').filter(line => (
      (!needle || line.toLowerCase().includes(needle))
      && (level === 'all' || (level === 'error' ? /ERROR|CRITICAL/.test(line) : /WARN|ERROR|CRITICAL/.test(line)))
    ));
  }, [text, deferredSearch, level]);

  useEffect(() => { setPageOffsetFromEnd(0); }, [source, level, deferredSearch]);

  const totalPages = Math.max(1, Math.ceil(lines.length / LOG_PAGE_LINES));
  const safeOffset = Math.min(pageOffsetFromEnd, totalPages - 1);
  const visibleSlice = useMemo(() => {
    if (lines.length <= LOG_PAGE_LINES) return lines;
    const end = Math.max(0, lines.length - safeOffset * LOG_PAGE_LINES);
    const start = Math.max(0, end - LOG_PAGE_LINES);
    return lines.slice(start, end);
  }, [lines, safeOffset]);

  return (
    <div className={`${cardClass} mx-auto max-w-6xl`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold">Logs</h2>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={live} onChange={event => setLive(event.target.checked)} />
            Atualizar ao vivo
          </label>
          <button type="button" className={buttonClass} onClick={() => void refresh(false)}>Atualizar</button>
          <CopyButton label="Copiar registro" text={lines.join('\n')} />
          <OpenFolderButton label="Abrir pasta dos logs" open={() => api().openLogsFolder()} />
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <select aria-label="Fonte do registro" className={`${fieldClass} !w-auto`} value={source} onChange={event => setSource(event.target.value)}>
          <option value="worker">Motor de processamento</option>
          <option value="app">Aplicativo / supervisor</option>
        </select>
        <select aria-label="Filtrar nível" className={`${fieldClass} !w-auto`} value={level} onChange={event => setLevel(event.target.value)}>
          <option value="all">Todos os níveis</option>
          <option value="warning">Avisos e erros</option>
          <option value="error">Somente erros</option>
        </select>
        <input aria-label="Procurar no registro" className={`${fieldClass} min-w-48 flex-1`} placeholder="Procurar no registro..." value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      {lines.length > LOG_PAGE_LINES && (
        <nav aria-label="Paginação do registro" className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lauda-inkSoft">
          <span>Exibindo {visibleSlice.length} de {lines.length} linhas da cauda</span>
          <div className="flex items-center gap-2">
            <button type="button" className={buttonClass} disabled={safeOffset >= totalPages - 1} onClick={() => setPageOffsetFromEnd(safeOffset + 1)}>Mais antigas</button>
            <button type="button" className={buttonClass} disabled={safeOffset === 0} onClick={() => setPageOffsetFromEnd(safeOffset - 1)}>Mais recentes</button>
            {safeOffset > 0 && <button type="button" className={buttonClass} onClick={() => setPageOffsetFromEnd(0)}>Ir para o fim</button>}
          </div>
        </nav>
      )}
      <div className="rounded-lg bg-lauda-surface p-4">
        {!visibleSlice.some(Boolean) && <FileText aria-hidden="true" className="mx-auto mt-4 text-lauda-accent" />}
        <pre tabIndex={0} aria-label="Conteúdo do registro" className="max-h-[65vh] overflow-auto whitespace-pre-wrap break-words p-2 font-mono text-xs leading-relaxed select-text empty:min-h-12">{visibleSlice.join('\n') || 'Ainda não há linhas para este filtro.'}</pre>
        {!lines.some(Boolean) && (search || level !== 'all') && <button type="button" className={buttonClass} onClick={() => { setSearch(''); setLevel('all'); }}>Limpar filtros</button>}
      </div>
    </div>
  );
};
