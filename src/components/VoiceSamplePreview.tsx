import React, { useEffect, useRef, useState } from 'react';
import { api, buttonClass } from '../desktop';

/** Player da amostra escolhida. O áudio fica só na memória e é descartado ao desmontar. */
export const VoiceSamplePreview: React.FC<{ sourcePath: string }> = ({ sourcePath }) => {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const player = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    let active = true;
    let created = '';
    setUrl('');
    setFailed(false);
    void (async () => {
      try {
        const clip = await api().readVoiceSample!(sourcePath);
        if (!active) return;
        if (!clip) { setFailed(true); return; }
        created = URL.createObjectURL(new Blob([new Uint8Array(clip.bytes)], { type: clip.mimeType }));
        setUrl(created);
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [sourcePath, attempt]);

  useEffect(() => {
    const audio = player.current;
    return () => audio?.pause();
  }, [url]);

  return (
    <div className="space-y-2 rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs">
      <p className="break-all font-semibold">{sourcePath.split(/[\\/]/).pop()}</p>
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-lauda-danger">
          <span className="min-w-0 flex-1">Não foi possível tocar esta amostra. O arquivo pode estar danificado ou sem áudio.</span>
          <button type="button" className={buttonClass} onClick={() => setAttempt(value => value + 1)}>Tentar novamente</button>
        </div>
      ) : url ? (
        <audio ref={player} controls src={url} aria-label="Ouvir amostra de voz" className="h-10 w-full" onError={() => setFailed(true)} />
      ) : (
        <p role="status">Preparando a amostra…</p>
      )}
    </div>
  );
};
