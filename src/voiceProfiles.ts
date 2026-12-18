import { useEffect, useState } from 'react';
import { api } from './desktop';
import type { MeetingPreset, VoiceLibrary } from './types';

export function useVoiceLibrary() {
  const [library, setLibrary] = useState<VoiceLibrary>({ version: 1, people: [], presets: [] });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  async function refresh() {
    setLoading(true);
    try {
      const next = await api().getVoiceProfiles();
      setLibrary(next); setError(''); return next;
    } catch (value) {
      setError(value instanceof Error ? value.message : String(value));
      throw value;
    } finally { setLoading(false); }
  }
  useEffect(() => { void refresh().catch(() => {}); }, []);
  return { library, setLibrary, error, loading, refresh };
}
export function captureMeeting(library: VoiceLibrary, id: string): MeetingPreset | null {
  if (!id) return null;
  const preset = library.presets.find(p => p.id === id);
  if (!preset) throw new Error('O preset foi removido. Atualize a lista e escolha novamente.');
  return structuredClone({ id: preset.id, name: preset.name, participants: library.people.filter(p => preset.person_ids.includes(p.id)) });
}
