import React, { useEffect, useState } from 'react';
import { useVoiceLibrary } from '../voiceProfiles';
import type { OutputSpeechSegment, VoiceLibrary, VoiceMatch } from '../types';
import { useDesktop, Field, Toggle, cardClass, fieldClass, buttonClass } from '../desktop';

interface Props {
  dataPath: string; segments: OutputSpeechSegment[]; indices: number[]; dirty: boolean; busy: boolean;
  matches: VoiceMatch[]; onRename(from: string, to: string): void; onCorrect(from: string): void;
}
export const VoiceLearningPanel: React.FC<Props> = ({ dataPath, segments, indices, dirty, busy, matches, onRename, onCorrect }) => {
  const desktop = useDesktop();
  const voices = useVoiceLibrary();
  const [personId, setPersonId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const selectionKey = indices.join(',');
  const queueBusy = !!desktop.queue.activeId || (desktop.queue.running && !desktop.queue.paused);
  useEffect(() => { setConfirmed(false); }, [dataPath, selectionKey, dirty]);
  const person = voices.library.people.find(p => p.id === personId);
  const selected = indices.map(index => ({ index, ...segments[index] }));
  const seconds = selected.reduce((sum, segment) => sum + segment.end-segment.start, 0);
  const valid = selected.length > 0 && selected.length <= 20 && seconds <= 60 && selected.every(s => s.speaker && s.end-s.start >= 0.6 && s.end-s.start <= 30) && new Set(selected.map(s => s.speaker)).size === 1;
  async function learn() {
    if (!person || !confirmed || !valid || dirty || busy || queueBusy || desktop.task) return;
    const result = await desktop.runTask('voice-profiles', { operation: 'learn-result', id: person.id, data_path: dataPath, confirmed: true,
      expected_segments: selected.map(s => ({ index: s.index, start: s.start, end: s.end, text: s.text, speaker: s.speaker || null })) });
    if (result.ok) { voices.setLibrary(result.library as VoiceLibrary); setConfirmed(false); }
    setMessage(String(result.message || result.error || ''));
  }
  return <section aria-label="Identificação e aprendizado de voz" className={`${cardClass} !p-4 text-xs`}>
    <h3 className="font-bold">Identificação e aprendizado de voz</h3>
    {matches.length > 0 && <ul className="space-y-3">{matches.map(match => <li key={match.speaker} className="rounded-lg border border-lauda-line p-3">
      <p>{match.speaker}: <strong>{match.reviewed_name || match.label}</strong> · {match.review_status ? `Revisão: ${match.review_status}` : match.status === 'confirmed' ? 'Correspondência automática' : match.status === 'suggestion' ? `Sugestão: ${match.name}` : 'Convidado'}</p>
      <p>Similaridade cosseno: {match.similarity.toFixed(3)} (não é probabilidade de identidade).</p>
      <div className="mt-2 flex flex-wrap gap-2">{match.status === 'suggestion' && match.name && !match.review_status && <button type="button" className={buttonClass} disabled={busy} onClick={() => onRename(match.label, match.name!)}>Aceitar sugestão: {match.name}</button>}
        <button type="button" className={buttonClass} disabled={busy} onClick={() => onCorrect(match.reviewed_name || match.label)}>Corrigir identificação de {match.speaker}</button></div>
    </li>)}</ul>}
    <p>Após ouvir e salvar a revisão, selecione até 20 trechos de um único falante, com até 60 segundos no total (0,6 a 30 s por trecho). O aprendizado altera o perfil para novos jobs; não renomeia falas nem modifica itens já na fila.</p>
    <Field label="Pessoa para associar voz"><select aria-label="Pessoa para associar voz" className={fieldClass} value={personId} onChange={e => { setPersonId(e.target.value); setConfirmed(false); }}><option value="">Selecione uma pessoa</option>{voices.library.people.map(p => <option key={p.id} value={p.id}>{p.name} ({p.samples} amostras)</option>)}</select></Field>
    <Toggle label="Ouvi e revisei os trechos: uma única voz limpa, sem sobreposição" checked={confirmed} onChange={setConfirmed} />
    <p role="status">{queueBusy ? 'Aguarde a fila terminar ou pause-a para associar voz.' : dirty ? 'Salve as edições antes de associar voz.' : `${selected.length} trecho(s), ${seconds.toFixed(1)} segundos selecionados.`} {voices.error} {message}</p>
    <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={busy || queueBusy || !!desktop.task || voices.loading || dirty || !person || !confirmed || !valid} onClick={() => void learn()}>Associar voz ao perfil de {person?.name || 'uma pessoa'}</button><button type="button" className={buttonClass} disabled={voices.loading} onClick={() => void voices.refresh().catch(desktop.error)}>Atualizar pessoas</button></div>
  </section>;
};
