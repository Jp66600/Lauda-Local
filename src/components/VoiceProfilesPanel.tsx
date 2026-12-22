import React, { useEffect, useRef, useState } from 'react';
import type { VoiceLibrary } from '../types';
import { api, useDesktop, Field, cardClass, fieldClass, buttonClass, primaryClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { useVoiceLibrary } from '../voiceProfiles';
import { SubtitlePreferenceFields, preferenceValues, validPreferenceValues } from './SubtitlePreferenceFields';

export const VoiceProfilesPanel: React.FC = () => {
  const desktop = useDesktop();
  const { library, setLibrary, error, loading, refresh } = useVoiceLibrary();
  const [personId, setPersonId] = useState(''), [personName, setPersonName] = useState('');
  const [personWords, setPersonWords] = useState(''), [personCps, setPersonCps] = useState('');
  const [presetId, setPresetId] = useState(''), [presetName, setPresetName] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [pending, setPending] = useState<{ operation: string; id: string; name: string; source_path?: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // Mesmo critério do processo principal: operações de manutenção só com a fila ociosa ou pausada.
  const queueBusy = !!desktop.queue.activeId || (desktop.queue.running && !desktop.queue.paused);
  const busy = loading || !!desktop.task || queueBusy;
  useEffect(() => syncModalDialog(dialog.current, !!pending), [pending]);
  async function change(payload: Record<string, unknown>) {
    const result = await desktop.runTask('voice-profiles', payload);
    if (!result.ok) return false;
    setLibrary(result.library as VoiceLibrary);
    desktop.notify(String(result.message || 'Banco de voz atualizado.'));
    return true;
  }
  async function importSample() {
    try {
      const source = await api().selectFile([{ name: 'Amostra de voz', extensions: ['wav','mp3','m4a','flac','ogg','mp4','mkv'] }]);
      if (source) setPending({ operation: 'learn-sample', id: personId, name: personName, source_path: source });
    } catch (value) { desktop.error(value); }
  }
  async function confirm() {
    if (!pending) return;
    const { name: _name, ...payload } = pending;
    setPending(null);
    if (await change({ ...payload, ...(pending.operation === 'learn-sample' ? { confirmed: true } : {}) })) {
      if (pending.operation === 'delete-person') { setPersonId(''); setPersonName(''); setPersonWords(''); setPersonCps(''); setMembers(m => m.filter(id => id !== pending.id)); }
      if (pending.operation === 'delete-preset') { setPresetId(''); setPresetName(''); setMembers([]); }
    }
  }
  const selectedPerson = library.people.find(person => person.id === personId);
  return <section aria-label="Pessoas e presets de reunião" className={cardClass}>
    <div className="flex flex-wrap justify-between gap-2"><h2 className="text-sm font-bold">Pessoas e presets de reunião</h2><button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh().catch(desktop.error)}>Atualizar pessoas e presets</button></div>
    <p className="text-xs text-lauda-inkSoft">Perfis locais guardam vetores de voz e estatísticas de ritmo revisadas, sem cópia do áudio. Nomes do preset ajudam o contexto e podem ser enviados ao endpoint Ollama configurado. Correspondências são estimativas; revise antes de usar. Alterações valem para novos itens da fila.</p>
    {error && <p role="alert" className="text-xs">{error}</p>}
    {queueBusy && <p role="status" className="text-xs text-lauda-inkSoft">Aguarde a fila ou a operação em andamento terminar para alterar pessoas e presets.</p>}
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); void change({ operation: 'save-person', ...(personId ? { id: personId } : {}), name: personName, subtitle_preferences: preferenceValues(personWords, personCps) }).then(ok => { if (ok) { setPersonId(''); setPersonName(''); setPersonWords(''); setPersonCps(''); } }); }}>
        <Field label="Pessoa para editar"><select aria-label="Pessoa para editar" className={fieldClass} value={personId} onChange={event => { const id = event.target.value; setPersonId(id); const person = library.people.find(p => p.id === id); setPersonName(person?.name || ''); setPersonWords(String(person?.subtitle_preferences?.max_words ?? '')); setPersonCps(String(person?.subtitle_preferences?.target_cps ?? '')); }}><option value="">Nova pessoa</option>{library.people.map(p => <option key={p.id} value={p.id}>{p.name} ({p.samples} amostras)</option>)}</select></Field>
        <Field label="Nome da pessoa"><input aria-label="Nome da pessoa" required maxLength={128} className={fieldClass} value={personName} onChange={e => setPersonName(e.target.value)} /></Field>
        {selectedPerson?.speech_rhythm && <p className="text-xs text-lauda-inkSoft">Ritmo de fala aprendido: {selectedPerson.speech_rhythm.mean_cps.toFixed(1)} CPS, em {selectedPerson.speech_rhythm.samples} amostra(s) revisada(s). É um indício secundário, com tolerância à variação.</p>}
        <div className="text-xs [&_label]:font-semibold [&_input]:mt-1.5 [&_input]:font-normal"><SubtitlePreferenceFields prefix="voice-person" words={personWords} cps={personCps} onWords={setPersonWords} onCps={setPersonCps} /></div>
        <div className="flex flex-wrap gap-2"><button className={primaryClass} disabled={busy || !validPreferenceValues(personWords, personCps)}>Salvar pessoa</button><button type="button" className={buttonClass} disabled={busy || !personId} onClick={() => setPending({ operation: 'delete-person', id: personId, name: personName })}>Excluir pessoa</button><button type="button" className={buttonClass} disabled={busy || !personId} onClick={() => void importSample()}>Importar amostra de voz</button></div>
      </form>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); void change({ operation: 'save-preset', ...(presetId ? { id: presetId } : {}), name: presetName, person_ids: members }).then(ok => { if (ok) { setPresetId(''); setPresetName(''); setMembers([]); } }); }}>
        <Field label="Preset para editar"><select aria-label="Preset para editar" className={fieldClass} value={presetId} onChange={event => { const id = event.target.value, preset = library.presets.find(p => p.id === id); setPresetId(id); setPresetName(preset?.name || ''); setMembers(preset?.person_ids || []); }}><option value="">Novo preset</option>{library.presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Nome do preset"><input aria-label="Nome do preset" required maxLength={128} className={fieldClass} value={presetName} onChange={e => setPresetName(e.target.value)} /></Field>
        <fieldset className="max-h-48 space-y-1 overflow-auto"><legend className="text-xs font-semibold">Participantes esperados</legend>{!library.people.length && <p className="text-xs text-lauda-inkSoft">Cadastre pessoas antes de montar um preset.</p>}{library.people.map(p => <label key={p.id} className="flex min-h-7 items-center gap-2 text-xs"><input type="checkbox" checked={members.includes(p.id)} onChange={e => setMembers(m => e.target.checked ? [...m, p.id] : m.filter(id => id !== p.id))} />{p.name}{!p.samples && ' — sem amostra de voz'}</label>)}</fieldset>
        <div className="flex flex-wrap gap-2"><button className={primaryClass} disabled={busy || !members.length}>Salvar preset</button><button type="button" className={buttonClass} disabled={busy || !presetId} onClick={() => setPending({ operation: 'delete-preset', id: presetId, name: presetName })}>Excluir preset</button></div>
      </form>
    </div>
    <dialog ref={dialog} aria-labelledby="voice-confirm-title" onCancel={() => setPending(null)} onClose={() => setPending(null)} className="max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-6 text-lauda-ink backdrop:bg-black/50">
      <h3 id="voice-confirm-title" className="font-bold">{pending?.operation === 'learn-sample' ? 'Confirmar amostra revisada' : `Excluir ${pending?.name || ''}?`}</h3>
      <p className="my-4 text-sm">{pending?.operation === 'learn-sample' ? `Confirme que ouviu os primeiros 30 segundos e que há somente a voz limpa de ${pending.name}, sem sobreposição. O aprendizado usa pesos ECAPA já instalados e guarda apenas o vetor.` : 'A exclusão remove referências nos presets; presets vazios também são removidos. Itens já capturados na fila e resultados anteriores são preservados.'}</p>
      <div className="flex justify-end gap-2"><button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setPending(null)}>Cancelar</button><button type="button" className={primaryClass} disabled={busy} onClick={() => void confirm()}>{pending?.operation === 'learn-sample' ? 'Confirmar voz revisada' : 'Confirmar exclusão'}</button></div>
    </dialog>
  </section>;
};
