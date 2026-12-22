import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HardDrive, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { CheckpointDeletePreview, CheckpointEntry, CheckpointListResponse } from '../types';
import { api, buttonClass, cardClass, primaryClass, useDesktop } from '../desktop';
import { OpenFolderButton } from './ActionButtons';
import { handleLinearKeyNavigation, syncModalDialog } from '../accessibility';
import { MediaFileName } from './MediaFileName';
import { decimalPt } from '../format';

export function formatCheckpointBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${decimalPt(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${decimalPt(bytes / 1024 ** 2)} MB`;
  return `${decimalPt(bytes / 1024 ** 3, 2)} GB`;
}

export function formatCheckpointAge(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 60) return `${Math.max(0, Math.floor(seconds))} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`;
  const days = Math.floor(seconds / 86400);
  return `${days} dia${days === 1 ? '' : 's'}`;
}

export const CheckpointsPanel: React.FC = () => {
  const desktop = useDesktop();
  const [data, setData] = useState<CheckpointListResponse>({ root: '', totalBytes: 0, expiredCount: 0, items: [] });
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [preview, setPreview] = useState<CheckpointDeletePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const tableBodyRef = useRef<HTMLTableSectionElement | null>(null);

  const busy = !!desktop.task || !!desktop.queue.activeId || desktop.queue.running || deleting;
  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  async function refresh() {
    if (typeof window === 'undefined' || !window.laudaAPI?.listCheckpoints) return;
    setLoading(true);
    try {
      const next = await api().listCheckpoints();
      setData(next);
      const valid = new Set(next.items.map(item => item.key));
      setSelectedKeys(prev => prev.filter(key => valid.has(key)));
    } catch (error) {
      desktop.error(error);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [desktop.queue.activeId, desktop.queue.items.length]);

  useEffect(() => {
    syncModalDialog(dialogRef.current, Boolean(preview));
  }, [preview]);

  function toggleKey(key: string) {
    setSelectedKeys(prev => (prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]));
  }

  function selectAll() {
    setSelectedKeys(data.items.map(item => item.key));
  }

  function selectExpired() {
    setSelectedKeys(data.items.filter(item => item.expired || item.corrupted).map(item => item.key));
  }

  function clearSelection() {
    setSelectedKeys([]);
  }

  async function openPreview() {
    if (selectedKeys.length === 0) return;
    try {
      const next = await api().previewDeleteCheckpoints(selectedKeys);
      setPreview(next);
    } catch (error) {
      desktop.error(error);
    }
  }

  function closePreview() {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
      if (dialog.open) dialog.close();
    }
    setPreview(null);
  }

  async function confirmDelete() {
    if (!preview || preview.keys.length === 0) return;
    setDeleting(true);
    try {
      const result = await api().deleteCheckpoints(preview.keys);
      closePreview();
      if (result.errors.length > 0) {
        desktop.error(result.errors.join(' | '));
      }
      desktop.notify(
        `${result.deletedKeys.length} ponto(s) de retomada removido(s) (${formatCheckpointBytes(result.freedBytes)} liberados). Originais e resultados foram preservados.`,
      );
      await refresh();
    } catch (error) {
      desktop.error(error);
    } finally {
      setDeleting(false);
    }
  }

  function renderDetails(item: CheckpointEntry): string {
    const parts: string[] = [];
    if (item.hasWav) parts.push(`WAV ${formatCheckpointBytes(item.wavBytes)}`);
    if (item.hasAsrWindows) parts.push('janelas ASR');
    if (item.segmentsCount > 0) parts.push(`${item.segmentsCount} trecho(s)`);
    if (item.attempts > 0) parts.push(`${item.attempts} tentativa(s)`);
    return parts.join(' · ') || `${item.fileCount} arquivo(s)`;
  }

  return (
    <section className={cardClass} aria-labelledby="checkpoints-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="checkpoints-heading" className="flex items-center gap-2 text-sm font-bold">
            <HardDrive size={16} aria-hidden="true" />
            Pontos de retomada (Checkpoints)
          </h2>
          <p className="mt-1 text-xs text-lauda-inkSoft">
            Checkpoints ficam somente na pasta do perfil e permitem retomar trabalhos interrompidos sem refazer o áudio.
            Pontos com mais de 7 dias expiram automaticamente. Limpar aqui nunca apaga mídias originais nem laudos/legendas gerados.
          </p>
        </div>
        <button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh()}>
          <RefreshCw size={14} aria-hidden="true" />
          Atualizar
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs">
        <div className="space-y-0.5">
          <p className="font-semibold">
            {data.items.length} checkpoint(s) · Espaço ocupado: {formatCheckpointBytes(data.totalBytes)}
            {data.expiredCount > 0 ? ` · ${data.expiredCount} vencido(s) (> 7 dias)` : ''}
          </p>
          {data.root && <p className="break-all text-[11px] text-lauda-inkSoft select-text">Pasta: {data.root}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <OpenFolderButton path={data.root} context="dos pontos de retomada" />
          <button type="button" className={buttonClass} disabled={!data.items.length} onClick={selectAll}>
            Selecionar todos
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={!data.items.some(item => item.expired || item.corrupted)}
            onClick={selectExpired}
          >
            Selecionar vencidos / corrompidos
          </button>
          <button type="button" className={buttonClass} disabled={!selectedKeys.length} onClick={clearSelection}>
            Limpar seleção
          </button>
          <button
            type="button"
            className={primaryClass}
            disabled={selectedKeys.length === 0 || busy}
            onClick={() => void openPreview()}
          >
            <Trash2 size={14} aria-hidden="true" />
            Pré-visualizar limpeza ({selectedKeys.length})
          </button>
        </div>
      </div>

      <div tabIndex={0} role="region" aria-labelledby="checkpoints-table-caption" className="overflow-auto">
        <table className="w-full text-left text-xs">
          <caption id="checkpoints-table-caption" className="sr-only">
            Lista de pontos de retomada salvos no perfil com espaço ocupado e idade
          </caption>
          <thead className="border-b border-lauda-line text-lauda-inkSoft">
            <tr>
              <th scope="col" className="p-3 font-semibold">Selecionar</th>
              <th scope="col" className="p-3 font-semibold">Arquivo / Chave</th>
              <th scope="col" className="p-3 font-semibold">Etapa e conteúdo</th>
              <th scope="col" className="p-3 font-semibold">Modelo / Dispositivo</th>
              <th scope="col" className="p-3 font-semibold">Espaço</th>
              <th scope="col" className="p-3 font-semibold">Idade</th>
            </tr>
          </thead>
          <tbody ref={tableBodyRef}>
            {data.items.map(item => {
              const checked = selectedSet.has(item.key);
              return (
                <tr key={item.key} className={`border-b border-lauda-line ${checked ? 'bg-lauda-surface' : ''}`}>
                  <td className="p-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-teal-600"
                      aria-label={`Selecionar checkpoint de ${item.sourceName} (${item.stage}, ${item.key.slice(0, 8)})`}
                      checked={checked}
                      onKeyDown={event => handleLinearKeyNavigation(event, tableBodyRef.current, 'input[type="checkbox"]', 'vertical')}
                      onChange={() => toggleKey(item.key)}
                    />
                  </td>
                  <td className="max-w-xs p-3">
                    <MediaFileName name={item.sourceName} title={item.sourcePath || item.sourceName} truncate className="block" />
                    <p className="truncate text-[11px] text-lauda-inkSoft" title={item.directory}>
                      {item.key}
                    </p>
                  </td>
                  <td className="p-3">
                    <p className="font-semibold">
                      {item.stage}
                      {item.corrupted ? ' (corrompido/incompleto)' : ''}
                    </p>
                    <p className="text-[11px] text-lauda-inkSoft">{renderDetails(item)}</p>
                  </td>
                  <td className="p-3">
                    {item.model || '—'} · {item.device || '—'}
                  </td>
                  <td className="whitespace-nowrap p-3 font-semibold">{formatCheckpointBytes(item.sizeBytes)}</td>
                  <td className="whitespace-nowrap p-3">
                    <span>{formatCheckpointAge(item.ageSeconds)}</span>
                    {item.expired && (
                      <span className="ml-2 rounded bg-lauda-danger/15 px-1.5 py-0.5 text-[10px] font-semibold text-lauda-danger">
                        Vencido
                      </span>
                    )}
                    {item.inActiveQueue && (
                      <span className="ml-2 rounded bg-lauda-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-lauda-accent">
                        Na fila
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!data.items.length && (
          <p className="p-6 text-center text-xs text-lauda-inkSoft">
            Nenhum ponto de retomada salvo no perfil atual.
          </p>
        )}
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="checkpoint-preview-title"
        onClose={closePreview}
        className="w-full max-w-2xl rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink shadow-xl"
      >
        {preview && (
          <div className="space-y-4">
            <h1 id="checkpoint-preview-title" className="text-base font-bold">
              Confirmar exclusão seletiva de checkpoints
            </h1>
            <div className="flex items-start gap-2 rounded-lg border border-lauda-accent/40 bg-lauda-accent/10 p-3 text-xs">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-lauda-accent" aria-hidden="true" />
              <p>{preview.preservedNote}</p>
            </div>
            {preview.inQueueCount > 0 && (
              <p role="alert" className="rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs text-lauda-danger">
                Atenção: {preview.inQueueCount} checkpoint(s) selecionado(s) pertencem a arquivos atualmente na fila. Ao apagá-los,
                esses trabalhos começarão do início no próximo processamento.
              </p>
            )}
            <p className="text-xs font-semibold">
              {preview.items.length} ponto(s) selecionado(s) · Espaço total a liberar: {formatCheckpointBytes(preview.totalBytes)}
            </p>
            <ul className="max-h-64 space-y-2 overflow-auto rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs">
              {preview.items.map(item => (
                <li key={item.key} className="border-b border-lauda-line pb-2 last:border-b-0 last:pb-0">
                  <p className="font-semibold">
                    <MediaFileName name={item.sourceName} /> — {formatCheckpointBytes(item.sizeBytes)} · idade {formatCheckpointAge(item.ageSeconds)} · etapa {item.stage}
                  </p>
                  <p className="break-all text-[11px] text-lauda-inkSoft">Pasta temporária: {item.directory}</p>
                  <p className="text-[11px] text-lauda-inkSoft">Arquivos: {item.files.join(', ') || 'vazio'}</p>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" data-dialog-initial-focus className={buttonClass} onClick={closePreview}>
                Cancelar
              </button>
              <button
                type="button"
                className={primaryClass}
                disabled={preview.keys.length === 0 || deleting}
                onClick={() => void confirmDelete()}
              >
                Confirmar exclusão dos checkpoints
              </button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
};
