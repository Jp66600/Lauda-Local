import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Download, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import type { HistoryImportMode, HistoryImportPreview, HistoryItem } from '../types';
import { api, useDesktop, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
import { CheckpointsPanel } from '../components/CheckpointsPanel';
import { MigrationPanel } from '../components/MigrationPanel';

const HISTORY_PAGE_SIZE = 100;
const DEFAULT_RETENTION = 60;
const percent = (value?: number) => (value === undefined || value === null ? '—' : `${Math.round(value * 100)}%`);

export const FilesPage: React.FC = () => {
  const desktop = useDesktop();
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [warnings, setWarnings] = useState(false);
  const [selected, setSelected] = useState<HistoryItem | null>(null);
  const [page, setPage] = useState(0);
  const savedRetention = typeof desktop.prefs.history_max_entries === 'number' ? desktop.prefs.history_max_entries : DEFAULT_RETENTION;
  const [retentionInput, setRetentionInput] = useState<string>(String(savedRetention));
  const [retentionConfirm, setRetentionConfirm] = useState<{ nextLimit: number; willRemove: number } | null>(null);
  const [importPreview, setImportPreview] = useState<HistoryImportPreview | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [message, setMessage] = useState('');

  const clearDialogRef = useRef<HTMLDialogElement | null>(null);
  const retentionDialogRef = useRef<HTMLDialogElement | null>(null);
  const importDialogRef = useRef<HTMLDialogElement | null>(null);

  const busy = !!desktop.queue.activeId || desktop.queue.running || !!desktop.task;

  useEffect(() => {
    setRetentionInput(String(savedRetention));
  }, [savedRetention]);

  async function refresh() {
    if (typeof window === 'undefined' || !window.laudaAPI?.getHistory) return;
    try {
      setHistory(await api().getHistory());
    } catch (error) {
      desktop.error(error);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    const dialog = clearDialogRef.current;
    if (!dialog) return;
    if (clearConfirmOpen && !dialog.open) dialog.showModal();
    else if (!clearConfirmOpen && dialog.open) {
      dialog.close();
      dialog.returnValue = '';
    }
  }, [clearConfirmOpen]);

  useEffect(() => {
    const dialog = retentionDialogRef.current;
    if (!dialog) return;
    if (retentionConfirm && !dialog.open) dialog.showModal();
    else if (!retentionConfirm && dialog.open) {
      dialog.close();
      dialog.returnValue = '';
    }
  }, [retentionConfirm]);

  useEffect(() => {
    const dialog = importDialogRef.current;
    if (!dialog) return;
    if (importPreview && !dialog.open) dialog.showModal();
    else if (!importPreview && dialog.open) {
      dialog.close();
      dialog.returnValue = '';
    }
  }, [importPreview]);

  const filtered = useMemo(() => {
    const term = deferredSearch.toLowerCase();
    return history.filter(
      item =>
        `${item.name} ${item.path}`.toLowerCase().includes(term) &&
        (!warnings || item.status === 'erro' || (item.coverage !== undefined && item.coverage < 0.9)),
    );
  }, [history, deferredSearch, warnings]);

  useEffect(() => {
    setPage(0);
  }, [deferredSearch, warnings, history]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / HISTORY_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visible = useMemo(
    () => filtered.slice(safePage * HISTORY_PAGE_SIZE, (safePage + 1) * HISTORY_PAGE_SIZE),
    [filtered, safePage],
  );

  async function confirmClearHistory() {
    try {
      await api().clearHistory();
      setHistory([]);
      setSelected(null);
      setClearConfirmOpen(false);
      setMessage('Histórico limpo. Os arquivos gerados, mídias originais e checkpoints permaneceram intactos.');
    } catch (error) {
      desktop.error(error);
    }
  }

  async function applyRetention(limit: number, applyNow: boolean) {
    try {
      const result = await api().setHistoryRetention(limit, applyNow);
      await desktop.save({ history_max_entries: result.limit });
      setRetentionConfirm(null);
      if (applyNow) await refresh();
      const limitLabel = result.limit === 0 ? 'sem limite' : `${result.limit} registro(s)`;
      setMessage(
        result.removed > 0
          ? `Retenção atualizada para ${limitLabel}. ${result.removed} registro(s) mais antigo(s) saíram apenas do histórico.`
          : `Retenção atualizada para ${limitLabel}.`,
      );
    } catch (error) {
      desktop.error(error);
    }
  }

  function handleSaveRetention(event: React.FormEvent) {
    event.preventDefault();
    const parsed = Number(retentionInput.trim());
    if (!Number.isInteger(parsed) || (parsed !== 0 && (parsed < 1 || parsed > 5000))) {
      desktop.error('Informe um limite inteiro entre 1 e 5000 (ou 0 para sem limite).');
      return;
    }
    if (parsed > 0 && history.length > parsed) {
      setRetentionConfirm({ nextLimit: parsed, willRemove: history.length - parsed });
      return;
    }
    void applyRetention(parsed, false);
  }

  async function handleExport() {
    setMessage('');
    try {
      const result = await api().exportHistory();
      if (result.canceled) return;
      setMessage(`Histórico exportado com ${result.count ?? 0} registro(s) em ${result.filePath}.`);
    } catch (error) {
      desktop.error(error);
    }
  }

  async function handleStartImport() {
    setMessage('');
    try {
      const result = await api().previewHistoryImport();
      if (result.canceled || !result.preview) return;
      setImportPreview(result.preview);
    } catch (error) {
      desktop.error(error);
    }
  }

  async function handleConfirmImport(mode: HistoryImportMode) {
    if (!importPreview) return;
    try {
      const result = await api().importHistory(importPreview.filePath, mode);
      setImportPreview(null);
      await refresh();
      setMessage(
        `Histórico importado (${mode === 'merge' ? 'mesclagem' : 'substituição'}): ${result.added} adicionado(s), ${result.duplicates} repetido(s)` +
          (result.trimmed > 0 ? `, ${result.trimmed} cortado(s) pelo limite de retenção` : '') +
          `. Total atual: ${result.total}.`,
      );
    } catch (error) {
      desktop.error(error);
    }
  }

  const open = (targetPath: string, reveal = false) => {
    void (reveal ? api().revealPath(targetPath) : api().openPath(targetPath)).catch(desktop.error);
  };

  const retentionSummary = savedRetention === 0 ? 'sem limite' : `até ${savedRetention} registros (padrão: 60)`;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <section className={cardClass} aria-labelledby="history-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="history-heading" className="text-sm font-bold">Histórico de trabalhos</h2>
            <p className="mt-1 text-xs text-lauda-inkSoft">
              Guardado: {history.length} registro(s) · Política atual: {retentionSummary}. Quando atinge o limite, os mais antigos
              saem automaticamente apenas desta lista; mídias originais e resultados gerados nunca são apagados.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={() => void refresh()}>
              <RefreshCw size={14} aria-hidden="true" />
              Atualizar
            </button>
            <button type="button" className={buttonClass} onClick={() => void handleExport()}>
              <Download size={14} aria-hidden="true" />
              Exportar JSON
            </button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void handleStartImport()}>
              <Upload size={14} aria-hidden="true" />
              Importar JSON
            </button>
            <button type="button" className={buttonClass} disabled={busy || !history.length} onClick={() => setClearConfirmOpen(true)}>
              Limpar histórico
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveRetention} className="flex flex-wrap items-end gap-3 rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs">
          <div className="min-w-56 flex-1 space-y-1">
            <label htmlFor="history-retention-input" className="block font-semibold">
              Limite de retenção do histórico (1 a 5000, ou 0 = sem limite)
            </label>
            <input
              id="history-retention-input"
              type="number"
              min={0}
              max={5000}
              className={`${fieldClass} max-w-44`}
              value={retentionInput}
              onChange={event => setRetentionInput(event.target.value)}
            />
          </div>
          <button type="submit" className={buttonClass} disabled={busy}>
            Salvar retenção
          </button>
        </form>

        <div className="flex items-center gap-3">
          <input
            aria-label="Buscar no histórico"
            className={fieldClass}
            placeholder="Procurar por nome ou caminho..."
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          <label className="flex shrink-0 gap-2 text-xs">
            <input type="checkbox" checked={warnings} onChange={event => setWarnings(event.target.checked)} />
            Com avisos
          </label>
        </div>

        {filtered.length > HISTORY_PAGE_SIZE && (
          <div className="flex items-center justify-between text-[11px] text-lauda-inkSoft">
            <span>
              Mostrando {safePage * HISTORY_PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * HISTORY_PAGE_SIZE)} de {filtered.length} registros
            </span>
            <div className="flex gap-2">
              <button type="button" className={buttonClass} disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                Anterior
              </button>
              <button type="button" className={buttonClass} disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>
                Próxima
              </button>
            </div>
          </div>
        )}

        <div tabIndex={0} role="region" aria-labelledby="history-table-caption" className="overflow-auto">
          <table className="w-full text-left text-xs">
            <caption id="history-table-caption" className="sr-only">
              Trabalhos concluídos ou com falha registrados no histórico
            </caption>
            <thead className="border-b border-lauda-line text-lauda-inkSoft">
              <tr>
                {['Quando', 'Arquivo', 'Duração', 'Modelo', 'Velocidade', 'Cobertura', 'Situação'].map(label => (
                  <th key={label} scope="col" className="p-3 font-semibold">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((item, index) => (
                <tr
                  key={`${item.processed_at}-${index}`}
                  className={`cursor-pointer border-b border-lauda-line hover:bg-lauda-surface ${selected === item ? 'bg-lauda-surface' : ''}`}
                  onClick={() => setSelected(item)}
                >
                  <td className="whitespace-nowrap p-3">{item.processed_at ? new Date(item.processed_at).toLocaleString('pt-BR') : '—'}</td>
                  <td className="max-w-xs truncate p-3" title={item.path}>
                    <button type="button" className="text-left font-semibold" onClick={() => setSelected(item)}>
                      {item.name || item.path}
                    </button>
                  </td>
                  <td className="p-3">{item.duration_seconds ? `${Math.round(item.duration_seconds / 60)} min` : '—'}</td>
                  <td className="p-3">{item.model || '—'}</td>
                  <td className="p-3">{item.realtime_factor ? `${item.realtime_factor.toFixed(1)}×` : '—'}</td>
                  <td className="p-3">{percent(item.coverage)}</td>
                  <td className={`p-3 ${item.status === 'erro' ? 'text-lauda-danger' : 'text-lauda-accent'}`}>
                    {item.status === 'erro' ? 'Erro' : 'Concluído'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && <p className="p-6 text-center text-xs text-lauda-inkSoft">Nenhum trabalho encontrado.</p>}
        </div>

        {selected && (
          <div className="space-y-3 rounded-lg border border-lauda-line bg-lauda-surface p-4 text-xs">
            <strong>{selected.name}</strong>
            <p className="break-all select-text text-lauda-inkSoft">{selected.path}</p>
            <p>
              CPU/GPU: {selected.device || '—'} · Cobertura: {percent(selected.coverage)} · Confiança média:{' '}
              {selected.confidence?.toFixed(2) ?? '—'}
            </p>
            {selected.detail && <p className="select-text text-lauda-danger">{selected.detail}</p>}
            <div className="flex flex-wrap gap-2">
              {selected.report_path && (
                <button type="button" className={buttonClass} onClick={() => open(selected.report_path!)}>
                  Abrir laudo
                </button>
              )}
              {selected.transcript_path && (
                <button type="button" className={buttonClass} onClick={() => open(selected.transcript_path!)}>
                  Abrir transcrição
                </button>
              )}
              {selected.report_path && (
                <button type="button" className={buttonClass} onClick={() => open(selected.report_path!, true)}>
                  Mostrar arquivo na pasta
                </button>
              )}
              {selected.output_dir && (
                <button type="button" className={buttonClass} onClick={() => open(selected.output_dir)}>
                  Abrir pasta de saída
                </button>
              )}
            </div>
          </div>
        )}

        {message && (
          <p role="status" className="text-xs text-lauda-accent">
            {message}
          </p>
        )}

        <dialog
          ref={clearDialogRef}
          aria-labelledby="clear-history-title"
          onClose={() => setClearConfirmOpen(false)}
          className="w-full max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink shadow-xl"
        >
          <div className="space-y-4">
            <h1 id="clear-history-title" className="text-base font-bold">
              Limpar histórico de trabalhos?
            </h1>
            <p className="text-xs text-lauda-inkSoft">
              Esta ação apaga apenas os {history.length} registro(s) da lista de histórico. Os arquivos gerados, originais e
              pontos de retomada permanecerão intactos no disco.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" autoFocus className={buttonClass} onClick={() => setClearConfirmOpen(false)}>
                Cancelar
              </button>
              <button type="button" className={primaryClass} onClick={() => void confirmClearHistory()}>
                Limpar somente o histórico
              </button>
            </div>
          </div>
        </dialog>

        <dialog
          ref={retentionDialogRef}
          aria-labelledby="retention-confirm-title"
          onClose={() => setRetentionConfirm(null)}
          className="w-full max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink shadow-xl"
        >
          {retentionConfirm && (
            <div className="space-y-4">
              <h1 id="retention-confirm-title" className="text-base font-bold">
                Novo limite menor que o histórico atual
              </h1>
              <p className="text-xs text-lauda-inkSoft">
                Há {history.length} registro(s) no histórico e o novo limite é {retentionConfirm.nextLimit}. Aplicar agora removerá{' '}
                {retentionConfirm.willRemove} registro(s) mais antigo(s) apenas desta lista. Nenhum arquivo de saída ou mídia
                original será apagado.
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" autoFocus className={buttonClass} onClick={() => setRetentionConfirm(null)}>
                  Cancelar
                </button>
                <button type="button" className={buttonClass} onClick={() => void applyRetention(retentionConfirm.nextLimit, false)}>
                  Salvar e aplicar depois
                </button>
                <button type="button" className={primaryClass} onClick={() => void applyRetention(retentionConfirm.nextLimit, true)}>
                  Aplicar agora (remover {retentionConfirm.willRemove})
                </button>
              </div>
            </div>
          )}
        </dialog>

        <dialog
          ref={importDialogRef}
          aria-labelledby="import-history-title"
          onClose={() => setImportPreview(null)}
          className="w-full max-w-xl rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink shadow-xl"
        >
          {importPreview && (
            <div className="space-y-4">
              <h1 id="import-history-title" className="text-base font-bold">
                Prévia da importação de histórico
              </h1>
              <div className="flex items-start gap-2 rounded-lg border border-lauda-accent/40 bg-lauda-accent/10 p-3 text-xs">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-lauda-accent" aria-hidden="true" />
                <p>Importar altera apenas a lista do histórico; arquivos de saída e mídias originais nunca são modificados.</p>
              </div>
              <div className="space-y-1 rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs">
                <p className="break-all font-semibold">Arquivo: {importPreview.filePath}</p>
                <p>
                  Encontrados: {importPreview.totalInFile} registro(s) · Histórico atual: {importPreview.currentCount} · Limite de
                  retenção atual: {importPreview.retentionLimit === 0 ? 'sem limite' : importPreview.retentionLimit}
                </p>
                <p>
                  <strong>Mesclar:</strong> +{importPreview.mergeNewCount} novo(s), {importPreview.mergeDuplicateCount} já
                  existente(s), total final {importPreview.mergeResultCount}
                  {importPreview.mergeTrimmedCount > 0 ? ` (${importPreview.mergeTrimmedCount} cortado(s) pelo limite)` : ''}.
                </p>
                <p>
                  <strong>Substituir:</strong> total final {importPreview.replaceResultCount}
                  {importPreview.replaceTrimmedCount > 0 ? ` (${importPreview.replaceTrimmedCount} cortado(s) pelo limite)` : ''}.
                </p>
                {importPreview.sampleNames.length > 0 && (
                  <p className="text-[11px] text-lauda-inkSoft">Amostra: {importPreview.sampleNames.join(', ')}</p>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" autoFocus className={buttonClass} onClick={() => setImportPreview(null)}>
                  Cancelar
                </button>
                <button type="button" className={buttonClass} onClick={() => void handleConfirmImport('replace')}>
                  Substituir histórico atual
                </button>
                <button type="button" className={primaryClass} onClick={() => void handleConfirmImport('merge')}>
                  Mesclar com o atual
                </button>
              </div>
            </div>
          )}
        </dialog>
      </section>

      <CheckpointsPanel />
      <MigrationPanel />
    </div>
  );
};
