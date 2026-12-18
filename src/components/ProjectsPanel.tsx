import React, { useEffect, useId, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ProjectLibrary, ProjectReplacement } from '../types';
import { useDesktop, Field, cardClass, fieldClass, buttonClass, primaryClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { useVoiceLibrary } from '../voiceProfiles';
import { formatKeywordsInput, parseKeywordsInput, useProjectLibrary } from '../projects';

export const ProjectsPanel: React.FC = () => {
  const desktop = useDesktop();
  const { library, setLibrary, error, loading, refresh } = useProjectLibrary();
  const voices = useVoiceLibrary();

  const [projectId, setProjectId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [replacements, setReplacements] = useState<ProjectReplacement[]>([]);
  const [meetingPresetId, setMeetingPresetId] = useState('');
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const deleteTitleId = useId();

  const queueBusy = !!desktop.queue.activeId || (desktop.queue.running && !desktop.queue.paused);
  const busy = loading || !!desktop.task || queueBusy;

  useEffect(() => syncModalDialog(dialogRef.current, !!pendingDelete), [pendingDelete]);

  function selectProject(id: string) {
    setProjectId(id);
    const found = library.projects.find(p => p.id === id);
    if (!found) {
      setName('');
      setDescription('');
      setKeywordsText('');
      setReplacements([]);
      setMeetingPresetId('');
      return;
    }
    setName(found.name);
    setDescription(found.description);
    setKeywordsText(formatKeywordsInput(found.keywords));
    setReplacements(found.replacements.map(pair => ({ ...pair })));
    setMeetingPresetId(found.meeting_preset_id || '');
  }

  async function saveProject(event: React.FormEvent) {
    event.preventDefault();
    const cleanReplacements = replacements
      .map(pair => ({ wrong: pair.wrong.trim(), right: pair.right.trim() }))
      .filter(pair => pair.wrong || pair.right);
    if (cleanReplacements.some(pair => !pair.wrong || !pair.right)) {
      desktop.error('Preencha os dois lados ("Errado" e "Certo") em cada par de correção.');
      return;
    }
    const result = await desktop.runTask('projects', {
      operation: 'save-project',
      ...(projectId ? { id: projectId } : {}),
      name: name.trim(),
      description: description.trim(),
      keywords: parseKeywordsInput(keywordsText),
      replacements: cleanReplacements,
      meeting_preset_id: meetingPresetId || null,
    });
    if (!result.ok) return;
    if (result.project_library) {
      setLibrary(result.project_library as ProjectLibrary);
    }
    desktop.notify(String(result.message || 'Projeto salvo.'));
    selectProject('');
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    const result = await desktop.runTask('projects', {
      operation: 'delete-project',
      id: target.id,
    });
    if (!result.ok) return;
    if (result.project_library) {
      setLibrary(result.project_library as ProjectLibrary);
    }
    desktop.notify(String(result.message || 'Projeto excluído.'));
    if (projectId === target.id) selectProject('');
  }

  return (
    <section aria-label="Projetos e glossário de keywords" className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold">Projetos e glossário de keywords</h2>
        <button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh().catch(desktop.error)}>
          Atualizar projetos
        </button>
      </div>
      <p className="text-xs text-lauda-inkSoft">
        Cadastre projetos com nomes próprios, siglas e pares de correção repetitivos. As keywords entram no contexto inicial do Whisper (dentro do orçamento de tokens), mapeiam menções em cada trabalho e agilizam a revisão no editor.
      </p>
      {error && <p role="alert" className="text-xs text-lauda-danger">{error}</p>}
      {queueBusy && (
        <p role="status" className="text-xs text-lauda-inkSoft">
          Aguarde a fila ou a operação em andamento terminar para alterar projetos.
        </p>
      )}

      <form className="space-y-4" onSubmit={event => void saveProject(event)}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Projeto para editar">
            <select
              aria-label="Projeto para editar"
              className={fieldClass}
              value={projectId}
              onChange={event => selectProject(event.target.value)}
            >
              <option value="">Novo projeto</option>
              {library.projects.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.keywords.length} keywords)
                </option>
              ))}
            </select>
          </Field>
          <Field label="Nome do projeto">
            <input
              aria-label="Nome do projeto"
              required
              maxLength={128}
              placeholder="Ex.: Lybber, Cliente ACME, Curso Python"
              className={fieldClass}
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Descrição do projeto" hint="Opcional; ajuda no resumo e na identificação do projeto.">
            <input
              aria-label="Descrição do projeto"
              maxLength={1000}
              placeholder="Ex.: Reuniões semanais de produto e alinhamento"
              className={fieldClass}
              value={description}
              onChange={event => setDescription(event.target.value)}
            />
          </Field>
          <Field label="Preset de reunião vinculado (opcional)" hint="Seleciona automaticamente os participantes habituais em Novo trabalho.">
            <select
              aria-label="Preset de reunião vinculado (opcional)"
              className={fieldClass}
              value={meetingPresetId}
              onChange={event => setMeetingPresetId(event.target.value)}
            >
              <option value="">Nenhum preset vinculado</option>
              {meetingPresetId && !voices.library.presets.some(p => p.id === meetingPresetId) && (
                <option value={meetingPresetId}>Preset indisponível ({meetingPresetId})</option>
              )}
              {voices.library.presets.map(preset => (
                <option key={preset.id} value={preset.id}>{preset.name}</option>
              ))}
            </select>
          </Field>
        </div>

        <Field
          label="Keywords e nomes próprios (glossário)"
          hint="Separe por vírgula, ponto e vírgula ou quebra de linha. Enviadas ao initial_prompt do Whisper e rastreadas nas menções."
        >
          <textarea
            aria-label="Keywords e nomes próprios (glossário)"
            rows={3}
            className={fieldClass}
            placeholder="Ex.: Lybber, Dashfull, KPI, Giordano, API REST"
            value={keywordsText}
            onChange={event => setKeywordsText(event.target.value)}
          />
        </Field>

        <fieldset className="space-y-2 rounded-lg border border-lauda-line p-3">
          <legend className="px-1 text-xs font-semibold text-lauda-ink">
            Pares de correção automática no Editor (errado → certo)
          </legend>
          {replacements.length === 0 && (
            <p className="text-xs text-lauda-inkSoft">
              Nenhum par configurado. Exemplo: &quot;Líber&quot; → &quot;Lybber&quot;.
            </p>
          )}
          <div className="space-y-2">
            {replacements.map((pair, idx) => (
              <div key={idx} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <input
                  aria-label={`Termo errado ${idx + 1}`}
                  className={`${fieldClass} !py-1.5 !text-xs`}
                  placeholder="Errado (ex.: Líber)"
                  maxLength={128}
                  value={pair.wrong}
                  onChange={event => {
                    const value = event.target.value;
                    setReplacements(old => old.map((entry, i) => (i === idx ? { ...entry, wrong: value } : entry)));
                  }}
                />
                <input
                  aria-label={`Termo certo ${idx + 1}`}
                  className={`${fieldClass} !py-1.5 !text-xs`}
                  placeholder="Certo (ex.: Lybber)"
                  maxLength={128}
                  value={pair.right}
                  onChange={event => {
                    const value = event.target.value;
                    setReplacements(old => old.map((entry, i) => (i === idx ? { ...entry, right: value } : entry)));
                  }}
                />
                <button
                  type="button"
                  className={buttonClass}
                  aria-label={`Remover par de correção ${idx + 1}`}
                  onClick={() => setReplacements(old => old.filter((_, i) => i !== idx))}
                >
                  <Trash2 aria-hidden="true" size={13} />
                  Remover
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className={buttonClass}
            onClick={() => setReplacements(old => [...old, { wrong: '', right: '' }])}
          >
            <Plus aria-hidden="true" size={13} />
            Adicionar par de correção
          </button>
        </fieldset>

        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy || !name.trim()}>
            Salvar projeto
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={busy || !projectId}
            onClick={() => setPendingDelete({ id: projectId, name })}
          >
            Excluir projeto
          </button>
        </div>
      </form>

      <dialog
        ref={dialogRef}
        aria-labelledby={deleteTitleId}
        onCancel={() => setPendingDelete(null)}
        onClose={() => setPendingDelete(null)}
        className="max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink backdrop:bg-black/50"
      >
        <h3 id={deleteTitleId} className="font-bold">
          Excluir projeto {pendingDelete?.name || ''}?
        </h3>
        <p className="my-4 text-sm">
          A exclusão remove o projeto da lista local; snapshots já capturados na fila e resultados anteriores preservam seus dados originais.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setPendingDelete(null)}>
            Cancelar
          </button>
          <button type="button" className={primaryClass} disabled={busy} onClick={() => void confirmDelete()}>
            Confirmar exclusão
          </button>
        </div>
      </dialog>
    </section>
  );
};
