import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, Pencil, Trash2 } from 'lucide-react';
import type { VoiceLibrary, VoicePerson } from '../types';
import { VOICE_SAMPLE_EXTENSIONS, VOICE_SAMPLE_SECONDS } from '../../electron/voice-sample';
import { api, useDesktop, Field, cardClass, fieldClass, buttonClass, dangerClass, primaryClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { useVoiceLibrary } from '../voiceProfiles';
import { useDiscardGuard, useReportDirty } from './DiscardGuard';
import { RecordList, countLabel, deleteRowClass } from './RecordList';
import { SubtitlePreferenceFields, preferenceValues, validPreferenceValues } from './SubtitlePreferenceFields';
import { VoiceSamplePreview } from './VoiceSamplePreview';

type Preset = VoiceLibrary['presets'][number];
type Pending = { operation: 'delete-person' | 'delete-preset' | 'learn-sample'; id: string; name: string; source_path?: string };

export const VoiceProfilesPanel: React.FC<{ onDirtyChange?(dirty: boolean): void }> = ({ onDirtyChange }) => {
  const desktop = useDesktop();
  const { library, setLibrary, error, loading, refresh } = useVoiceLibrary();
  const [personId, setPersonId] = useState(''), [personName, setPersonName] = useState('');
  const [personWords, setPersonWords] = useState(''), [personCps, setPersonCps] = useState('');
  const [presetId, setPresetId] = useState(''), [presetName, setPresetName] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const personNameInput = useRef<HTMLInputElement>(null);
  const presetNameInput = useRef<HTMLInputElement>(null);
  // Mesmo critério do processo principal: operações de manutenção só com a fila ociosa ou pausada.
  const queueBusy = !!desktop.queue.activeId || (desktop.queue.running && !desktop.queue.paused);
  const busy = loading || !!desktop.task || queueBusy;
  const learning = pending?.operation === 'learn-sample';
  useEffect(() => syncModalDialog(dialog.current, !!pending), [pending]);

  function editPerson(person?: VoicePerson) {
    setPersonId(person?.id || '');
    setPersonName(person?.name || '');
    setPersonWords(String(person?.subtitle_preferences?.max_words ?? ''));
    setPersonCps(String(person?.subtitle_preferences?.target_cps ?? ''));
  }
  function editPreset(preset?: Preset) {
    setPresetId(preset?.id || '');
    setPresetName(preset?.name || '');
    setMembers(preset?.person_ids || []);
  }
  async function change(payload: Record<string, unknown>): Promise<VoiceLibrary | null> {
    const result = await desktop.runTask('voice-profiles', payload);
    if (!result.ok) return null;
    const next = result.library as VoiceLibrary;
    setLibrary(next);
    desktop.notify(String(result.message || 'Banco de voz atualizado.'));
    return next;
  }
  async function savePerson(event: React.FormEvent) {
    event.preventDefault();
    if (await change({ operation: 'save-person', ...(personId ? { id: personId } : {}), name: personName, subtitle_preferences: preferenceValues(personWords, personCps) })) editPerson();
  }
  async function savePreset(event: React.FormEvent) {
    event.preventDefault();
    if (await change({ operation: 'save-preset', ...(presetId ? { id: presetId } : {}), name: presetName, person_ids: members })) editPreset();
  }
  async function importSample(person: VoicePerson) {
    try {
      const source = await api().selectFile([{ name: 'Amostra de voz', extensions: VOICE_SAMPLE_EXTENSIONS }]);
      if (source) setPending({ operation: 'learn-sample', id: person.id, name: person.name, source_path: source });
    } catch (value) { desktop.error(value); }
  }
  async function confirm() {
    if (!pending) return;
    const { name: _name, ...payload } = pending;
    setPending(null);
    const next = await change({ ...payload, ...(learning ? { confirmed: true } : {}) });
    if (!next || learning) return;
    // Só limpa o que deixou de existir: excluir uma linha não descarta a edição de outra.
    if (personId && !next.people.some(person => person.id === personId)) editPerson();
    if (presetId && !next.presets.some(preset => preset.id === presetId)) editPreset();
    else setMembers(old => old.filter(id => next.people.some(person => person.id === id)));
  }

  const selectedPerson = library.people.find(person => person.id === personId);
  const selectedPreset = library.presets.find(preset => preset.id === presetId);
  const personDirty = personName !== (selectedPerson?.name || '')
    || personWords !== String(selectedPerson?.subtitle_preferences?.max_words ?? '')
    || personCps !== String(selectedPerson?.subtitle_preferences?.target_cps ?? '');
  const presetDirty = presetName !== (selectedPreset?.name || '')
    || [...members].sort().join('\n') !== [...(selectedPreset?.person_ids || [])].sort().join('\n');
  useReportDirty(personDirty || presetDirty, onDirtyChange);
  const { guard, dialog: discardDialog } = useDiscardGuard('O que você digitou neste formulário ainda não foi salvo e será perdido.');
  const openPerson = (person?: VoicePerson) => guard(personDirty && (!person || person.id !== personId), () => {
    if (!person || person.id !== personId) editPerson(person);
    personNameInput.current?.focus();
  });
  const openPreset = (preset?: Preset) => guard(presetDirty && (!preset || preset.id !== presetId), () => {
    if (!preset || preset.id !== presetId) editPreset(preset);
    presetNameInput.current?.focus();
  });
  const personLabel = new Map(library.people.map(person => [person.id, person.name]));
  return <section aria-label="Pessoas e presets de reunião" className={cardClass}>
    <div className="flex flex-wrap justify-between gap-2"><h2 className="text-sm font-bold">Pessoas e presets de reunião</h2><button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh().catch(desktop.error)}>Atualizar pessoas e presets</button></div>
    <p className="text-xs text-lauda-inkSoft">Perfis locais guardam vetores de voz e estatísticas de ritmo revisadas, sem cópia do áudio. Nomes do preset ajudam o contexto e podem ser enviados ao endpoint Ollama configurado. Correspondências são estimativas; revise antes de usar. Alterações valem para novos itens da fila.</p>
    {error && <p role="alert" className="text-xs">{error}</p>}
    {queueBusy && <p role="status" className="text-xs text-lauda-inkSoft">Aguarde a fila ou a operação em andamento terminar para alterar pessoas e presets.</p>}

    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <RecordList
        title="Pessoas" items={library.people.map(person => ({
          id: person.id, name: person.name,
          details: [person.samples ? countLabel(person.samples, 'amostra de voz', 'amostras de voz') : 'Sem amostra de voz'],
          actions: <>
            <button type="button" className={buttonClass} aria-label={`Editar pessoa ${person.name}`} onClick={() => openPerson(person)}><Pencil aria-hidden="true" size={13} />Editar</button>
            <button type="button" className={buttonClass} aria-label={`Importar amostra de voz de ${person.name}`} disabled={busy} onClick={() => void importSample(person)}><AudioLines aria-hidden="true" size={13} />Importar amostra</button>
            <button type="button" className={deleteRowClass} title="Excluir" aria-label={`Excluir pessoa ${person.name}`} disabled={busy} onClick={() => setPending({ operation: 'delete-person', id: person.id, name: person.name })}><Trash2 aria-hidden="true" size={14} /></button>
          </>,
        }))}
        editingId={personId} loading={loading} empty="Nenhuma pessoa cadastrada." searchLabel="Buscar pessoa" newLabel="Nova pessoa"
        onNew={() => openPerson()}
      />
      <form aria-label="Dados da pessoa" className="space-y-3" onSubmit={event => void savePerson(event)}>
        <h3 className="break-words text-xs font-bold">{selectedPerson ? `Editando ${selectedPerson.name}` : 'Nova pessoa'}</h3>
        <Field label="Nome da pessoa"><input ref={personNameInput} aria-label="Nome da pessoa" required maxLength={128} className={fieldClass} value={personName} onChange={e => setPersonName(e.target.value)} /></Field>
        {selectedPerson?.speech_rhythm && <p className="text-xs text-lauda-inkSoft">Ritmo de fala aprendido: {selectedPerson.speech_rhythm.mean_cps.toFixed(1)} CPS, em {selectedPerson.speech_rhythm.samples} amostra(s) revisada(s). É um indício secundário, com tolerância à variação.</p>}
        <div className="text-xs [&_label]:font-semibold [&_input]:mt-1.5 [&_input]:font-normal"><SubtitlePreferenceFields prefix="voice-person" words={personWords} cps={personCps} onWords={setPersonWords} onCps={setPersonCps} /></div>
        <div className="flex flex-wrap gap-2"><button className={primaryClass} disabled={busy || !validPreferenceValues(personWords, personCps)}>Salvar pessoa</button>{personId && <button type="button" className={buttonClass} onClick={() => editPerson()}>Cancelar edição</button>}</div>
      </form>
    </div>

    <div className="grid grid-cols-1 gap-5 border-t border-lauda-line pt-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <RecordList
        title="Presets de reunião" items={library.presets.map(preset => ({
          id: preset.id, name: preset.name,
          details: [countLabel(preset.person_ids.length, 'participante', 'participantes'), preset.person_ids.map(id => personLabel.get(id)).filter(Boolean).join(', ')],
          actions: <>
            <button type="button" className={buttonClass} aria-label={`Editar preset ${preset.name}`} onClick={() => openPreset(preset)}><Pencil aria-hidden="true" size={13} />Editar</button>
            <button type="button" className={deleteRowClass} title="Excluir" aria-label={`Excluir preset ${preset.name}`} disabled={busy} onClick={() => setPending({ operation: 'delete-preset', id: preset.id, name: preset.name })}><Trash2 aria-hidden="true" size={14} /></button>
          </>,
        }))}
        editingId={presetId} loading={loading} empty="Nenhum preset cadastrado." searchLabel="Buscar preset" newLabel="Novo preset"
        onNew={() => openPreset()}
      />
      <form aria-label="Dados do preset" className="space-y-3" onSubmit={event => void savePreset(event)}>
        <h3 className="break-words text-xs font-bold">{presetId ? `Editando ${selectedPreset?.name || 'preset'}` : 'Novo preset'}</h3>
        <Field label="Nome do preset"><input ref={presetNameInput} aria-label="Nome do preset" required maxLength={128} className={fieldClass} value={presetName} onChange={e => setPresetName(e.target.value)} /></Field>
        <fieldset className="max-h-48 space-y-1 overflow-auto"><legend className="text-xs font-semibold">Participantes esperados</legend>{!library.people.length && <p className="text-xs text-lauda-inkSoft">Cadastre pessoas antes de montar um preset.</p>}{library.people.map(p => <label key={p.id} className="flex min-h-7 items-center gap-2 text-xs"><input type="checkbox" checked={members.includes(p.id)} onChange={e => setMembers(m => e.target.checked ? [...m, p.id] : m.filter(id => id !== p.id))} />{p.name}{!p.samples && ' — sem amostra de voz'}</label>)}</fieldset>
        <div className="flex flex-wrap gap-2"><button className={primaryClass} disabled={busy || !members.length}>Salvar preset</button>{presetId && <button type="button" className={buttonClass} onClick={() => editPreset()}>Cancelar edição</button>}</div>
      </form>
    </div>

    {/* O evento close chega atrasado: se o diálogo já reabriu para outro item, não pode fechá-lo. */}
    <dialog ref={dialog} aria-labelledby="voice-confirm-title" onCancel={() => setPending(null)} onClose={() => { if (!dialog.current?.open) setPending(null); }} className="w-full max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink backdrop:bg-black/50">
      <h3 id="voice-confirm-title" className="break-words font-bold">{learning ? 'Confirmar amostra revisada' : `Excluir ${pending?.name || ''}?`}</h3>
      <p className="my-4 break-words text-sm">{learning ? `Ouça os primeiros ${VOICE_SAMPLE_SECONDS} segundos e confirme que há somente a voz limpa de ${pending?.name}, sem sobreposição. O aprendizado usa pesos ECAPA já instalados e guarda apenas o vetor.` : pending?.operation === 'delete-preset' ? 'As pessoas do preset continuam cadastradas. Itens já capturados na fila e resultados anteriores são preservados.' : 'A exclusão remove referências nos presets; presets vazios também são removidos. Itens já capturados na fila e resultados anteriores são preservados.'}</p>
      {learning && pending?.source_path && <VoiceSamplePreview sourcePath={pending.source_path} />}
      <div className="mt-4 flex justify-end gap-2"><button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setPending(null)}>Cancelar</button><button type="button" className={learning ? primaryClass : dangerClass} disabled={busy} onClick={() => void confirm()}>{learning ? 'Confirmar voz revisada' : 'Confirmar exclusão'}</button></div>
    </dialog>
    {discardDialog}
  </section>;
};
