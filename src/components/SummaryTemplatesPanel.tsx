import React, { useEffect, useId, useRef, useState } from 'react';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import type { SummaryTemplate, SummaryTemplateLibrary } from '../types';
import { useDesktop, Field, cardClass, fieldClass, buttonClass, primaryClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { BUILTIN_STYLES, MAX_TEMPLATE_INSTRUCTIONS, useSummaryTemplates } from '../summaryTemplates';

type Draft = { id: string; name: string; description: string; instructions: string };

export const SummaryTemplatesPanel: React.FC = () => {
  const desktop = useDesktop();
  const { library, setLibrary, error, loading, refresh } = useSummaryTemplates();
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState('');
  const [pendingDelete, setPendingDelete] = useState<SummaryTemplate | null>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const editTitleId = useId();
  const saveErrorId = useId();
  const deleteTitleId = useId();
  const queueBusy = !!desktop.queue.activeId || (desktop.queue.running && !desktop.queue.paused);
  const busy = loading || !!desktop.task || queueBusy;

  // Abrir, digitar ou fechar encerra o aviso da tentativa anterior.
  function setDraft(next: Draft | null) { setSaveError(''); setDraftState(next); }

  useEffect(() => syncModalDialog(editDialog.current, !!draft), [draft]);
  useEffect(() => syncModalDialog(deleteDialog.current, !!pendingDelete), [pendingDelete]);

  function copyName(base: string) {
    const taken = new Set(library.templates.map(item => item.name.toLocaleLowerCase('pt-BR')));
    let name = `${base} (cópia)`.slice(0, 128);
    for (let n = 2; taken.has(name.toLocaleLowerCase('pt-BR')); n++) name = `${base.slice(0, 110)} (cópia ${n})`;
    return name;
  }

  function applyLibrary(result: Record<string, unknown>, fallback: string) {
    if (result.summary_template_library) setLibrary(result.summary_template_library as SummaryTemplateLibrary);
    desktop.notify(String(result.message || fallback));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setSaveError('');
    const result = await desktop.runTask('summary-templates', {
      operation: 'save-template',
      ...(draft.id ? { id: draft.id } : {}),
      name: draft.name.trim(),
      description: draft.description.trim(),
      instructions: draft.instructions.trim(),
    });
    // O formulário só fecha quando o texto foi mesmo gravado.
    if (!result.ok) {
      // O aviso geral do app fica atrás do diálogo modal: aqui o erro aparece junto do formulário.
      desktop.error('');
      if (!result.cancelled) setSaveError(String(result.error || result.message || 'Não foi possível salvar o template.'));
      return;
    }
    applyLibrary(result, 'Template de resumo salvo.');
    setDraft(null);
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    const result = await desktop.runTask('summary-templates', { operation: 'delete-template', id: target.id });
    if (result.ok) applyLibrary(result, 'Template excluído.');
  }

  return (
    <section aria-label="Templates de resumo" className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold">Templates de resumo</h2>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => setDraft({ id: '', name: '', description: '', instructions: '' })}>
          <Plus aria-hidden="true" size={14} />Novo template
        </button>
      </div>
      <p className="text-xs text-lauda-inkSoft">
        Escreva como você quer o resumo. Os templates aparecem em Estilo do resumo, em Novo trabalho e em Resultados.
      </p>
      {error && <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-lauda-danger"><span>{error}</span><button type="button" className={buttonClass} onClick={() => void refresh().catch(() => {})}>Tentar novamente</button></div>}
      {queueBusy && <p role="status" className="text-xs text-lauda-inkSoft">Aguarde a fila terminar para alterar templates.</p>}
      <ul className="divide-y divide-lauda-line text-xs">
        {library.templates.map(item => (
          <li key={item.id} className="flex flex-wrap items-center gap-2 py-2">
            <div className="min-w-0 flex-1"><strong className="block break-words">{item.name}</strong><span className="block break-words text-lauda-inkSoft">{item.description || item.instructions.split('\n')[0].slice(0, 140)}</span></div>
            <button type="button" className={buttonClass} aria-label={`Editar ${item.name}`} disabled={busy} onClick={() => setDraft({ ...item })}><Pencil aria-hidden="true" size={13} />Editar</button>
            <button type="button" className={buttonClass} aria-label={`Duplicar ${item.name}`} disabled={busy} onClick={() => setDraft({ ...item, id: '', name: copyName(item.name) })}><Copy aria-hidden="true" size={13} />Duplicar</button>
            <button type="button" className={buttonClass} aria-label={`Excluir ${item.name}`} disabled={busy} onClick={() => setPendingDelete(item)}><Trash2 aria-hidden="true" size={13} />Excluir</button>
          </li>
        ))}
        {BUILTIN_STYLES.map(item => (
          <li key={item.id} className="flex flex-wrap items-center gap-2 py-2">
            <div className="min-w-0 flex-1"><strong className="block">{item.name}</strong><span className="block text-lauda-inkSoft">{item.description} Estilo do Lauda, somente leitura.</span></div>
            <button type="button" className={buttonClass} aria-label={`Duplicar ${item.name}`} disabled={busy} onClick={() => setDraft({ id: '', name: copyName(item.name), description: item.description, instructions: item.instructions })}><Copy aria-hidden="true" size={13} />Duplicar</button>
          </li>
        ))}
      </ul>

      <dialog ref={editDialog} aria-labelledby={editTitleId} onCancel={event => { event.preventDefault(); if (!desktop.task) setDraft(null); }} className="w-full max-w-xl rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink backdrop:bg-black/50">
        {draft && <form className="space-y-4" aria-describedby={saveError ? saveErrorId : undefined} onSubmit={event => void save(event)}>
          <h3 id={editTitleId} className="font-bold">{draft.id ? 'Editar template' : 'Novo template'}</h3>
          <Field label="Nome"><input data-dialog-initial-focus aria-label="Nome do template" required maxLength={128} className={fieldClass} placeholder="Ex.: Entrevista de usuário" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></Field>
          <Field label="Descrição (opcional)"><input aria-label="Descrição do template" maxLength={300} className={fieldClass} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></Field>
          <Field label="Instruções" hint={`O que destacar, o que ignorar e o tom do texto. ${draft.instructions.length}/${MAX_TEMPLATE_INSTRUCTIONS}`}>
            <textarea aria-label="Instruções do template" required rows={7} maxLength={MAX_TEMPLATE_INSTRUCTIONS} className={fieldClass} placeholder="Ex.: Liste dores citadas pela pessoa entrevistada, com a frase original de cada uma." value={draft.instructions} onChange={event => setDraft({ ...draft, instructions: event.target.value })} />
          </Field>
          {saveError && <p id={saveErrorId} role="alert" className="break-words rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs text-lauda-danger">{saveError}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={buttonClass} disabled={!!desktop.task} onClick={() => setDraft(null)}>Cancelar</button>
            <button type="submit" className={primaryClass} disabled={busy || !draft.name.trim() || !draft.instructions.trim()}>Salvar template</button>
          </div>
        </form>}
      </dialog>

      <dialog ref={deleteDialog} aria-labelledby={deleteTitleId} onCancel={() => setPendingDelete(null)} className="max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink backdrop:bg-black/50">
        <h3 id={deleteTitleId} className="font-bold">Excluir o template {pendingDelete?.name || ''}?</h3>
        <p className="my-3 text-sm">Resumos prontos e trabalhos já na fila não mudam. As instruções não podem ser recuperadas depois.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setPendingDelete(null)}>Cancelar</button>
          <button type="button" className={primaryClass} onClick={() => void confirmDelete()}>Excluir template</button>
        </div>
      </dialog>
    </section>
  );
};
