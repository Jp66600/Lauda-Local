import { useEffect, useState } from 'react';
import type { SubtitlePreferences, VoiceLibrary } from '../../electron/contracts';
import { buttonClass, fieldClass, useDesktop } from '../desktop';
import { useVoiceLibrary } from '../voiceProfiles';
import { preferenceValues, SubtitlePreferenceFields, validPreferenceValues } from './SubtitlePreferenceFields';

export function SpeakerSubtitlePreferences({ speaker, preferences, onApply, disabled }: {
  speaker: string | null; preferences: SubtitlePreferences; onApply(preferences: SubtitlePreferences): void; disabled: boolean;
}) {
  const desktop = useDesktop();
  const voices = useVoiceLibrary();
  const [words, setWords] = useState('');
  const [cps, setCps] = useState('');
  const [personId, setPersonId] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => { setWords(String(preferences.max_words ?? '')); setCps(String(preferences.target_cps ?? '')); }, [speaker, preferences.max_words, preferences.target_cps]);
  useEffect(() => setMessage(''), [speaker]);
  useEffect(() => { setPersonId(voices.library.people.find(person => person.name === speaker)?.id || ''); }, [speaker, voices.loading]);
  const person = voices.library.people.find(person => person.id === personId);
  const valid = validPreferenceValues(words, cps);
  async function savePerson() {
    if (!person || !valid) return;
    const result = await desktop.runTask('voice-profiles', { operation: 'save-person', id: person.id, name: person.name, subtitle_preferences: preferenceValues(words, cps) });
    if (result.ok) { voices.setLibrary(result.library as VoiceLibrary); setMessage(`Preferência salva no cadastro de ${person.name}. Itens já na fila são preservados.`); }
  }
  return <details open className="space-y-2 border-y border-lauda-line py-2" data-testid="speaker-subtitle-preferences">
    <summary className="cursor-pointer font-semibold">Legendas de {speaker || 'Sem falante'}</summary>
    <SubtitlePreferenceFields prefix="editor-person" words={words} cps={cps} onWords={setWords} onCps={setCps} />
    <p className="text-lauda-inkSoft">Vale para todas as falas desta pessoa neste vídeo. A divisão mantém os limites do trecho; sem tempos de palavras compatíveis, os tempos internos são estimados. Revise os alertas de leitura.</p>
    <button type="button" className={buttonClass} disabled={disabled || !valid} onClick={() => { onApply(preferenceValues(words, cps)); setMessage('Aplicado no rascunho. Use Salvar e regerar saídas para gravar no vídeo.'); }}>Aplicar às falas desta pessoa</button>
    <label className="block">Cadastro da pessoa<select aria-label="Cadastro para preferências de legenda" className={fieldClass} disabled={voices.loading || disabled} value={personId} onChange={e => setPersonId(e.target.value)}><option value="">Escolher pessoa cadastrada</option>{voices.library.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
    {person?.speech_rhythm && <p className="text-lauda-inkSoft">Ritmo aprendido: {person.speech_rhythm.mean_cps.toFixed(1)} CPS · {person.speech_rhythm.samples} amostra(s) revisada(s). Indício secundário à voz.</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={buttonClass} disabled={!person || disabled} onClick={() => { const prefs = person?.subtitle_preferences || {}; setWords(String(prefs.max_words ?? '')); setCps(String(prefs.target_cps ?? '')); onApply(prefs); setMessage('Preferência do cadastro aplicada ao rascunho deste vídeo.'); }}>Usar preferência salva</button>
      <button type="button" className={buttonClass} disabled={!person || !valid || disabled} onClick={() => { void savePerson().catch(desktop.error); }}>Salvar preferência no cadastro</button>
    </div>
    {voices.error && <p role="status">Não foi possível carregar as pessoas. <button type="button" className={buttonClass} onClick={() => { void voices.refresh().catch(desktop.error); }}>Tentar carregar pessoas</button></p>}
    {message && <p role="status">{message}</p>}
  </details>;
}
