import React, { useEffect, useId, useRef, useState } from 'react';
import { api, useDesktop, Field, Toggle, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { OpenFolderButton } from './ActionButtons';

export const MigrationPanel: React.FC = () => {
  const desktop = useDesktop();
  const [oldRoot, setOldRoot] = useState('');
  const [newRoot, setNewRoot] = useState(desktop.outputDir);
  const [media, setMedia] = useState<string[]>([]);
  const [autoTitle, setAutoTitle] = useState(false);
  const [moveOriginal, setMoveOriginal] = useState(false);
  const [preview, setPreview] = useState<{ token: string; count: number; lines: string[] } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [message, setMessage] = useState('');
  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);
  const oldRootId = useId();
  const newRootId = useId();

  useEffect(() => {
    syncModalDialog(confirmDialogRef.current, confirmOpen);
  }, [confirmOpen]);

  const invalidate = () => { setPreview(null); setConfirmOpen(false); setMessage(''); };

  async function choose(which: 'old' | 'new' | 'media') {
    try {
      const folder = await api().selectFolder();
      if (!folder) return;
      invalidate();
      if (which === 'old') setOldRoot(folder);
      else if (which === 'new') setNewRoot(folder);
      else setMedia(old => [...new Set([...old, folder])]);
    } catch (error) {
      desktop.error(error);
    }
  }

  async function plan() {
    setPreview(null);
    setConfirmOpen(false);
    setMessage('');
    const result = await desktop.runTask('plan-migration', {
      old_root: oldRoot,
      new_root: newRoot,
      media_dirs: media,
      auto_title: autoTitle,
      move_original: moveOriginal,
      options: { ...desktop.prefs.options, ollama_model: desktop.prefs.ollama_model },
    });
    if (result.ok) setPreview({ token: String(result.planToken), count: Number(result.count), lines: result.lines as string[] });
  }

  async function applyConfirmed() {
    if (!preview) return;
    setConfirmOpen(false);
    const result = await desktop.runTask('apply-migration', { planToken: preview.token });
    setMessage((result.lines as string[] || []).join('\n'));
    if (result.ok) desktop.notify(String(result.message || 'Trabalhos reorganizados.'));
    setPreview(null);
  }

  const busy = !!desktop.task || !!desktop.queue.activeId || desktop.queue.running;
  return (
    <details className={cardClass}>
      <summary className="cursor-pointer text-sm font-bold">Reorganizar trabalhos antigos</summary>
      <p className="text-xs text-lauda-inkSoft">
        Gere uma prévia para organizar saídas antigas em pastas por assunto e data. Nada é alterado ao gerar a prévia. As cópias antigas são preservadas; originais só serão movidos se você marcar essa opção.
      </p>
      <div className="mt-4 space-y-4">
        <Field label="Pasta antiga de saída" inputId={oldRootId}>
          <div className="flex flex-wrap gap-2">
            <input id={oldRootId} className={`${fieldClass} min-w-48 flex-1 !w-auto`} value={oldRoot} onChange={event => { setOldRoot(event.target.value); invalidate(); }} />
            <button type="button" className={buttonClass} onClick={() => void choose('old')}>Escolher</button>
            <OpenFolderButton path={oldRoot} context="antiga de saída" />
          </div>
        </Field>
        <Field label="Destino Lauda-Transcrições" inputId={newRootId}>
          <div className="flex flex-wrap gap-2">
            <input id={newRootId} className={`${fieldClass} min-w-48 flex-1 !w-auto`} value={newRoot} onChange={event => { setNewRoot(event.target.value); invalidate(); }} />
            <button type="button" className={buttonClass} onClick={() => void choose('new')}>Escolher</button>
            <OpenFolderButton path={newRoot} context="de destino da reorganização" />
          </div>
        </Field>
        <div className="space-y-2 text-xs">
          <button type="button" className={buttonClass} onClick={() => void choose('media')}>Adicionar pasta dos originais</button>
          {media.map(folder => (
            <div key={folder} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 break-all select-text">{folder}</span>
              <OpenFolderButton path={folder} context={`dos originais em ${folder}`} />
              <button
                type="button"
                aria-label={`Remover pasta ${folder}`}
                className={buttonClass}
                onClick={() => { setMedia(old => old.filter(value => value !== folder)); invalidate(); }}
              >
                Remover
              </button>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Toggle label="Nomear pastas pelo assunto" checked={autoTitle} onChange={value => { setAutoTitle(value); invalidate(); }} hint="Consulta o modelo Ollama local. Sem ele, usa o nome do arquivo." />
          <Toggle label="Mover os originais encontrados" checked={moveOriginal} onChange={value => { setMoveOriginal(value); invalidate(); }} hint="A prévia mostra cada original que mudará de pasta." />
        </div>
        <button type="button" className={buttonClass} disabled={!oldRoot || !newRoot || busy} onClick={() => void plan()}>Gerar prévia</button>
        {preview && (
          <div className="space-y-3">
            <p className="text-xs font-semibold">{preview.count} trabalho(s) na prévia</p>
            <pre tabIndex={0} aria-label="Prévia da reorganização" className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-lauda-surface p-3 text-xs select-text">
              {preview.lines.join('\n') || 'Nenhum trabalho encontrado.'}
            </pre>
            <button type="button" className={primaryClass} disabled={!preview.count || busy} onClick={() => setConfirmOpen(true)}>
              Aplicar esta prévia
            </button>
          </div>
        )}
        {message && <pre aria-label="Detalhes da reorganização" tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap text-xs select-text">{message}</pre>}
      </div>

      <dialog
        ref={confirmDialogRef}
        aria-labelledby="migration-confirm-title"
        onClose={() => setConfirmOpen(false)}
        className="w-full max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink shadow-xl"
      >
        <div className="space-y-4">
          <h1 id="migration-confirm-title" className="text-base font-bold">
            Confirmar reorganização de trabalhos antigos
          </h1>
          <p className="text-xs text-lauda-inkSoft">
            Aplicar exatamente esta prévia? Os arquivos de saída serão reorganizados e as cópias antigas serão preservadas.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setConfirmOpen(false)}>
              Cancelar
            </button>
            <button type="button" className={primaryClass} onClick={() => void applyConfirmed()}>
              Confirmar reorganização
            </button>
          </div>
        </div>
      </dialog>
    </details>
  );
};
