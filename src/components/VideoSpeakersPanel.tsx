import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Users, Volume2, X, Check } from 'lucide-react';
import type { Density, OutputSpeechSegment, TaskResult } from '../types';
import { api, buttonClass, cardClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { collectSpeakerCounts, createDraftSegments } from './transcriptEditorModel';
import { formatElapsedClock } from './queueState';

interface Props {
  dataPath: string;
  segments: OutputSpeechSegment[];
  mediaAvailable?: boolean;
  includeVtt: boolean;
  density: Density;
  busy: boolean;
  onUpdated(result: TaskResult): Promise<void>;
}

interface SampleClip {
  speaker: string;
  start: number;
  end: number;
  url: string;
}

export const VideoSpeakersPanel: React.FC<Props> = ({
  dataPath,
  segments,
  mediaAvailable,
  includeVtt,
  density,
  busy,
  onUpdated,
}) => {
  const desktop = useDesktop();
  const speakerStats = useMemo(() => collectSpeakerCounts(createDraftSegments(segments)), [segments]);
  const [draftNames, setDraftNames] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [panelMsg, setPanelMsg] = useState('');
  const [clip, setClip] = useState<SampleClip | null>(null);
  const [loadingSpeaker, setLoadingSpeaker] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const entry of speakerStats) initial[entry.speaker] = entry.speaker;
    setDraftNames(initial);
  }, [speakerStats]);

  useEffect(() => {
    setPanelMsg('');
    setClip(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, [dataPath]);

  useEffect(() => () => {
    setClip(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!clip || !audioRef.current) return;
    audioRef.current.currentTime = 0;
    void audioRef.current.play().catch(() => {});
  }, [clip?.url]);

  const speakerDetails = useMemo(() => {
    return speakerStats.map(stat => {
      const matching = segments.filter(s => (s.speaker || '').trim() === stat.speaker);
      const totalSeconds = matching.reduce((acc, seg) => acc + Math.max(0, seg.end - seg.start), 0);
      const sampleSeg = matching.find(s => s.end - s.start >= 0.8) || matching[0];
      return { ...stat, totalSeconds, sampleSeg };
    });
  }, [speakerStats, segments]);

  const pendingRenames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const entry of speakerStats) {
      const nextName = (draftNames[entry.speaker] ?? '').trim();
      if (nextName && nextName !== entry.speaker) {
        map[entry.speaker] = nextName;
      }
    }
    return map;
  }, [speakerStats, draftNames]);

  const hasChanges = Object.keys(pendingRenames).length > 0;

  if (speakerDetails.length === 0) return null;

  async function playSample(speaker: string, seg?: OutputSpeechSegment) {
    if (!seg) return;
    const loader = api().readAudioClip;
    if (!loader) {
      setPanelMsg('Reprodução de amostra indisponível nesta sessão.');
      return;
    }
    setLoadingSpeaker(speaker);
    setPanelMsg('');
    try {
      const end = Math.min(seg.end, seg.start + 12);
      const res = await loader(dataPath, seg.start, end > seg.start ? end : seg.end);
      const blob = new Blob([new Uint8Array(res.bytes)], { type: res.mimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      setClip(prev => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { speaker, start: res.start, end: res.end, url };
      });
    } catch (error) {
      setPanelMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingSpeaker(null);
    }
  }

  async function applySpeakerNames() {
    if (!hasChanges || saving || busy) return;
    setSaving(true);
    setPanelMsg('');
    try {
      const result = await desktop.runTask('edit-transcript', {
        data_path: dataPath,
        expected_segment_count: segments.length,
        speaker_renames: pendingRenames,
        include_vtt: includeVtt,
        density,
      });
      if (!result.ok) {
        setPanelMsg(String(result.error || result.message || 'Não foi possível aplicar os nomes.'));
        return;
      }
      await onUpdated(result);
      setPanelMsg('Nomes aplicados e saídas atualizadas.');
    } catch (error) {
      setPanelMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Falantes deste vídeo" className={`${cardClass} !p-4 text-xs`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users aria-hidden="true" size={15} className="text-lauda-accent shrink-0" />
          <h4 className="font-bold text-lauda-ink">Falantes deste vídeo ({speakerDetails.length})</h4>
        </div>
        <button
          type="button"
          className={primaryClass}
          disabled={!hasChanges || saving || busy}
          onClick={() => void applySpeakerNames()}
        >
          <Check aria-hidden="true" size={13} />
          {saving ? 'Aplicando...' : 'Aplicar nomes e atualizar saídas'}
        </button>
      </div>
      <p className="text-[11px] text-lauda-inkSoft">
        Ouça uma amostra de cada voz detectada e informe os nomes reais. Ao aplicar, todas as saídas geradas são atualizadas sem refazer a transcrição.
      </p>

      {clip && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-lauda-line bg-lauda-surface px-3 py-2">
          <span className="font-semibold text-lauda-ink">
            Amostra: {clip.speaker} ({formatElapsedClock(clip.start)}–{formatElapsedClock(clip.end)})
          </span>
          <audio ref={audioRef} controls src={clip.url} className="h-8 max-w-xs flex-1" />
          <button
            type="button"
            aria-label="Fechar amostra de áudio"
            className={buttonClass}
            onClick={() => setClip(prev => { if (prev) URL.revokeObjectURL(prev.url); return null; })}
          >
            <X aria-hidden="true" size={13} />
          </button>
        </div>
      )}

      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {speakerDetails.map(entry => {
          const inputId = `video-speaker-${entry.speaker.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
          return (
            <li
              key={entry.speaker}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-lauda-line bg-lauda-surface/50 p-2.5"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={inputId} className="font-semibold text-lauda-ink truncate">
                    {entry.speaker}
                  </label>
                  <span className="text-[11px] text-lauda-inkSoft">
                    {entry.count} fala(s) · {formatElapsedClock(entry.totalSeconds)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id={inputId}
                    aria-label={`Nome para ${entry.speaker}`}
                    className={`${fieldClass} !py-1 !text-xs flex-1 min-w-0`}
                    value={draftNames[entry.speaker] ?? ''}
                    placeholder="Nome do participante"
                    disabled={saving || busy}
                    onChange={event => {
                      const val = event.target.value;
                      setDraftNames(old => ({ ...old, [entry.speaker]: val }));
                    }}
                  />
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={!entry.sampleSeg || mediaAvailable === false || loadingSpeaker === entry.speaker}
                    title={mediaAvailable === false ? 'Mídia original não encontrada para ouvir amostra.' : `Ouvir trecho de ${entry.speaker}`}
                    onClick={() => void playSample(entry.speaker, entry.sampleSeg)}
                  >
                    <Volume2 aria-hidden="true" size={13} />
                    {loadingSpeaker === entry.speaker ? 'Abrindo...' : 'Ouvir amostra'}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {panelMsg && <p role="status" className="text-xs text-lauda-accent">{panelMsg}</p>}
    </section>
  );
};
