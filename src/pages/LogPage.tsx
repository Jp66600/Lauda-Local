import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, Loader2, RefreshCw } from 'lucide-react';
import { CopyButton, OpenFolderButton } from '../components/ActionButtons';
import type { LogCursor } from '../types';
import { api, useDesktop, buttonClass, fieldClass, cardClass } from '../desktop';
import { emptyLogTail, filterLogLines, LOG_FILE_NAMES, LOG_PAGE_LINES, logLines, logLinesText, updateLogTail } from '../logView';
export { appendLogTail, MAX_LOG_CHARS, LOG_PAGE_LINES } from '../logView';

const FILTERED_EXPORT_HINT = 'Exporta todas as páginas da visão filtrada atual, sem números de linha.';
const COMPLETE_EXPORT_HINT = 'Exporta o arquivo completo da fonte selecionada, sem filtros nem limite de cauda.';

export const LogPage: React.FC = () => {
  const desktop = useDesktop();
  const [logs, setLogs] = useState({ lauda: emptyLogTail(), main: emptyLogTail(), worker: emptyLogTail() });
  const cursorRef = useRef<LogCursor | undefined>(undefined);
  const refreshing = useRef(false);
  const [source, setSource] = useState<'worker' | 'app'>('worker');
  const [level, setLevel] = useState('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [live, setLive] = useState(true);
  const [pageOffsetFromEnd, setPageOffsetFromEnd] = useState(0);
  const [exportingScope, setExportingScope] = useState<'filtered' | 'complete' | null>(null);
  const [savedPath, setSavedPath] = useState('');
  const exporting = exportingScope !== null;

  async function exportLog(scope: 'filtered' | 'complete') {
    setExportingScope(scope);
    try {
      const result = await api().exportLog(scope === 'complete' ? { source, scope } : { source, scope, text: logLinesText(lines, source) });
      if (!result.canceled && result.filePath) {
        setSavedPath(result.filePath);
        desktop.notify(`Log exportado para ${result.filePath}`);
      }
    } catch (error) { desktop.error(error); }
    finally { setExportingScope(null); }
  }

  async function refresh(incremental = true) {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const response = await api().getLogs(incremental ? cursorRef.current : undefined);
      cursorRef.current = response.cursor;
      if (incremental && response.changed === false) return;
      if (response.laudaDelta !== undefined || response.mainDelta !== undefined || response.workerDelta !== undefined) {
        setLogs(prev => ({
          lauda: updateLogTail(prev.lauda, response.laudaDelta || '', response.laudaReset, response.positions?.lauda),
          main: updateLogTail(prev.main, response.mainDelta || '', response.mainReset, response.positions?.main),
          worker: updateLogTail(prev.worker, response.workerDelta || '', response.workerReset, response.positions?.worker),
        }));
      } else {
        setLogs({ lauda: { ...emptyLogTail(), text: response.appLog || '' }, main: emptyLogTail(), worker: { ...emptyLogTail(), text: response.workerLog || '' } });
      }
    } catch (error) {
      desktop.error(error);
    } finally { refreshing.current = false; }
  }

  useEffect(() => {
    void refresh(false);
    if (!live) return;
    const timer = setInterval(() => void refresh(true), 2000);
    return () => clearInterval(timer);
  }, [live]);

  const sourceLines = useMemo(() => {
    if (source === 'worker') return logLines('worker', logs.worker);
    return [...logLines('lauda', logs.lauda), ...logLines('main', logs.main)];
  }, [source, logs]);

  const lines = useMemo(() => filterLogLines(sourceLines, deferredSearch, level), [sourceLines, deferredSearch, level]);
  const truncated = source === 'worker' ? logs.worker.truncated : logs.lauda.truncated || logs.main.truncated;

  useEffect(() => { setPageOffsetFromEnd(0); }, [source, level, deferredSearch]);

  const totalPages = Math.max(1, Math.ceil(lines.length / LOG_PAGE_LINES));
  const safeOffset = Math.min(pageOffsetFromEnd, totalPages - 1);
  const visibleSlice = useMemo(() => {
    if (lines.length <= LOG_PAGE_LINES) return lines;
    const end = Math.max(0, lines.length - safeOffset * LOG_PAGE_LINES);
    const start = Math.max(0, end - LOG_PAGE_LINES);
    return lines.slice(start, end);
  }, [lines, safeOffset]);

  const hasActiveFilter = Boolean(deferredSearch || level !== 'all');
  const filteredExportLabel = hasActiveFilter ? `Exportar filtrado (${lines.length})` : 'Exportar filtrado';

  return (
    <div className={`${cardClass} mx-auto max-w-6xl`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold">Logs</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="mr-1 flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={live} onChange={event => setLive(event.target.checked)} />
            Atualizar ao vivo
          </label>
          <button type="button" className={buttonClass} onClick={() => void refresh(false)}>
            <RefreshCw size={14} aria-hidden="true" />
            Atualizar
          </button>
          <CopyButton label="Copiar" text={logLinesText(lines, source)} />
          <button
            type="button"
            className={buttonClass}
            disabled={exporting || !lines.length}
            title={FILTERED_EXPORT_HINT}
            aria-description={FILTERED_EXPORT_HINT}
            onClick={() => void exportLog('filtered')}
          >
            {exportingScope === 'filtered' ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Download size={14} aria-hidden="true" />}
            {exportingScope === 'filtered' ? 'Exportando…' : filteredExportLabel}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={exporting}
            title={COMPLETE_EXPORT_HINT}
            aria-description={COMPLETE_EXPORT_HINT}
            onClick={() => void exportLog('complete')}
          >
            {exportingScope === 'complete' ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Download size={14} aria-hidden="true" />}
            {exportingScope === 'complete' ? 'Exportando…' : 'Exportar completo'}
          </button>
          <OpenFolderButton label="Abrir pasta" context="dos logs" open={() => api().openLogsFolder()} />
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <select aria-label="Fonte do registro" className={`${fieldClass} !w-auto`} value={source} onChange={event => setSource(event.target.value as 'worker' | 'app')}>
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
      {savedPath && <div role="status" className="flex flex-wrap items-center gap-2 text-xs"><span className="break-all">Log salvo em {savedPath}</span><button type="button" className={buttonClass} onClick={() => void api().revealPath(savedPath).catch(desktop.error)}>Revelar na pasta</button></div>}
      {truncated && <p className="text-xs text-lauda-inkSoft">Exibindo somente a cauda dos logs. Os números correspondem às linhas dos arquivos originais; exporte o arquivo completo para obter os registros anteriores.</p>}
      {source === 'app' && <p className="text-xs text-lauda-inkSoft">A numeração é independente em lauda.log e electron-main.log.</p>}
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
        {!visibleSlice.length && <FileText aria-hidden="true" className="mx-auto mt-4 text-lauda-accent" />}
        <div tabIndex={0} role="region" aria-label="Conteúdo do registro" className="max-h-[65vh] overflow-auto p-2 font-mono text-xs leading-relaxed select-text">
          {visibleSlice.length ? visibleSlice.map((line, index) => <React.Fragment key={`${line.file}-${line.lineNumber}`}>
            {source === 'app' && (index === 0 || visibleSlice[index - 1].file !== line.file) && <h3 className="my-2 font-bold">{LOG_FILE_NAMES[line.file]}</h3>}
            <div className="grid grid-cols-[max-content_minmax(0,1fr)]" data-log-file={line.file} data-log-line={line.lineNumber}>
              <span aria-hidden="true" data-line-number={line.lineNumber} title={`${LOG_FILE_NAMES[line.file]}: linha ${line.lineNumber}`} className="w-[9ch] select-none border-r border-lauda-line/60 pr-3 text-right font-mono tabular-nums text-lauda-inkSoft before:content-[attr(data-line-number)]" />
              <div className="min-h-[1lh] min-w-0 whitespace-pre-wrap break-words pl-3 select-text">{line.text}</div>
            </div>
          </React.Fragment>) : 'Ainda não há linhas para este filtro.'}
        </div>
        {!lines.length && (search || level !== 'all') && <button type="button" className={buttonClass} onClick={() => { setSearch(''); setLevel('all'); }}>Limpar filtros</button>}
      </div>
    </div>
  );
};
