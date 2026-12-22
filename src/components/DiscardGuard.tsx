import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { buttonClass, dangerClass } from '../desktop';
import { syncModalDialog } from '../accessibility';

/** Pede confirmação antes de uma ação que apagaria um formulário ainda não salvo. */
export function useDiscardGuard(message: string) {
  const [pending, setPending] = useState<{ run(): void } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => syncModalDialog(dialogRef.current, !!pending), [pending]);

  const guard = useCallback((dirty: boolean, run: () => void) => {
    if (dirty) setPending({ run });
    else run();
  }, []);

  function discard() {
    const run = pending?.run;
    // Fecha antes de agir: o diálogo devolve o foco ao fechar e tiraria o foco dado pela ação.
    dialogRef.current?.close();
    setPending(null);
    run?.();
  }

  const dialog = (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={() => setPending(null)}
      onClose={() => { if (!dialogRef.current?.open) setPending(null); }}
      className="max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink backdrop:bg-black/50"
    >
      <h3 id={titleId} className="font-bold">Descartar alterações não salvas?</h3>
      <p className="my-4 text-sm">{message}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setPending(null)}>Continuar editando</button>
        <button type="button" className={dangerClass} onClick={discard}>Descartar alterações</button>
      </div>
    </dialog>
  );
  return { guard, dialog };
}

/** Informa a página enquanto houver rascunho; desmontar o formulário limpa o aviso. */
export function useReportDirty(dirty: boolean, onDirtyChange?: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
}
