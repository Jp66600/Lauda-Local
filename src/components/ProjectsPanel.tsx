import React, { useEffect, useId, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { ProjectLibrary, ProjectReplacement } from '../types';
import { useDesktop, Field, cardClass, fieldClass, buttonClass, dangerClass, primaryClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { useVoiceLibrary } from '../voiceProfiles';
import { formatKeywordsInput, parseKeywordsInput, useProjectLibrary } from '../projects';
import { ProjectDossierExporter } from './ProjectDossierExporter';
import { useDiscardGuard, useReportDirty } from './DiscardGuard';
import { RecordList, countLabel, deleteRowClass } from './RecordList';

export const ProjectsPanel: React.FC<{ onDirtyChange?(dirty: boolean): void }> = ({ onDirtyChange }) => {
  const desktop = useDesktop();
  const { library, setLibrary, error, loading, refresh } = useProjectLibrary();
  const voices = useVoiceLibrary();

  const [projectId, setProjectId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [replacements, setReplacements] = useState<ProjectReplacement[]>([]);
  const [meetingPresetId, setMeetingPresetId] = useState('');
  const [dossierProjectId, setDossierProjectId] = useState('');
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const deleteTitleId = useId();
  const nameInput = useRef<HTMLInputElement>(null);

  const queueBusy = !!desktop.queue.activeId || (desktop.queue.running && !desktop.queue.paused);
  const busy = loading || !!desktop.task || queueBusy;

  useEffect(() => syncModalDialog(dialogRef.current, !!pendingDelete), [pendingDelete]);

  useEffect(() => {
    if (!library.projects.length) {
      setDossierProjectId('');
      return;
    }
    if (projectId && library.projects.some(p => p.id === projectId)) {
      setDossierProjectId(projectId);
      return;
    }
    setDossierProjectId(old => (old && library.projects.some(p => p.id === old) ? old : library.projects[0].id));
  }, [library.projects, projectId]);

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

  const saved = library.projects.find(p => p.id === projectId);
  const pairsKey = (pairs: ProjectReplacement[]) => JSON.stringify(pairs.filter(pair => pair.wrong || pair.right).map(pair => [pair.wrong, pair.right]));
  const dirty = name !== (saved?.name || '')
    || description !== (saved?.description || '')
    || keywordsText !== formatKeywordsInput(saved?.keywords)
    || pairsKey(replacements) !== pairsKey(saved?.replacements || [])
    || meetingPresetId !== (saved?.meeting_preset_id || '');
  useReportDirty(dirty, onDirtyChange);
  const { guard, dialog: discardDialog } = useDiscardGuard('O que você digitou neste projeto ainda não foi salvo e será perdido.');
  const openProject = (id: string) => guard(dirty && (!id || id !== projectId), () => {
    if (!id || id !== projectId) selectProject(id);
    nameInput.current?.focus();
  });

  function presetDetail(id: string | null): string {
    if (!id) return 'Sem preset vinculado';
    const preset = voices.library.presets.find(item => item.id === id);
    if (preset) return `Preset: ${preset.name}`;
    return voices.loading || voices.error ? 'Preset vinculado' : 'Preset indisponível';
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

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <RecordList
          title="Projetos"
          items={library.projects.map(project => ({
            id: project.id,
            name: project.name,
            description: project.description,
            details: [
              countLabel(project.keywords.length, 'keyword', 'keywords'),
              countLabel(project.replacements.length, 'correção', 'correções'),
              presetDetail(project.meeting_preset_id),
            ],
            actions: (
              <>
                <button
                  type="button"
                  className={buttonClass}
                  aria-label={`Editar projeto ${project.name}`}
                  onClick={() => openProject(project.id)}
                >
                  <Pencil aria-hidden="true" size={13} />
                  Editar
                </button>
                <button
                  type="button"
                  className={deleteRowClass}
                  title="Excluir"
                  aria-label={`Excluir projeto ${project.name}`}
                  disabled={busy}
                  onClick={() => setPendingDelete({ id: project.id, name: project.name })}
                >
                  <Trash2 aria-hidden="true" size={14} />
                </button>
              </>
            ),
          }))}
          editingId={projectId}
          loading={loading}
          empty="Nenhum projeto cadastrado."
          searchLabel="Buscar projeto"
          newLabel="Novo projeto"
          onNew={() => openProject('')}
        />

        <form aria-label="Dados do projeto" className="min-w-0 space-y-4" onSubmit={event => void saveProject(event)}>
          <h3 className="break-words text-xs font-bold">
            {projectId ? `Editando ${saved?.name || 'projeto'}` : 'Novo projeto'}
          </h3>
          <Field label="Nome do projeto">
            <input
              ref={nameInput}
              aria-label="Nome do projeto"
              required
              maxLength={128}
              placeholder="Ex.: Lybber, Cliente ACME, Curso Python"
              className={fieldClass}
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </Field>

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
            {projectId && (
              <button type="button" className={buttonClass} onClick={() => selectProject('')}>
                Cancelar edição
              </button>
            )}
          </div>
        </form>
      </div>

      {library.projects.length > 0 && (() => {
        const activeDossier = library.projects.find(p => p.id === dossierProjectId) || library.projects[0];
        return (
          <ProjectDossierExporter
            projectId={activeDossier.id}
            projectName={activeDossier.name}
            projects={library.projects.map(p => ({ id: p.id, name: p.name }))}
            onSelectProject={setDossierProjectId}
            compact
          />
        );
      })()}

      {/* O evento close chega atrasado: se o diálogo já reabriu para outro item, não pode fechá-lo. */}
      <dialog
        ref={dialogRef}
        aria-labelledby={deleteTitleId}
        onCancel={() => setPendingDelete(null)}
        onClose={() => { if (!dialogRef.current?.open) setPendingDelete(null); }}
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
          <button type="button" className={dangerClass} disabled={busy} onClick={() => void confirmDelete()}>
            Confirmar exclusão
          </button>
        </div>
      </dialog>
      {discardDialog}
    </section>
  );
};
