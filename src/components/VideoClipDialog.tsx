import { useRef, useState } from 'react';
import { api, buttonClass, cardClass, fieldClass, primaryClass } from '../desktop';
import { formatMediaClock } from './mediaSyncModel';
import { OpenFolderButton } from './ActionButtons';

export interface VideoClipOptions {
  name: string;
  margin: number;
  burn_subtitles: boolean;
  output_dir?: string;
}

export function VideoClipDialog({ start, end, duration, onExport }: {
  start: number;
  end: number;
  duration: number;
  onExport(options: VideoClipOptions): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [margin, setMargin] = useState('0');
  const [burn, setBurn] = useState(true);
  const [folder, setFolder] = useState<string>();
  const [error, setError] = useState('');
  const padding = Number(margin);
  const clipStart = Math.max(0, start - padding);
  const clipEnd = Math.min(duration, end + padding);

  function open() {
    setName('Clipe ' + formatMediaClock(start).replaceAll(':', '-'));
    setError('');
    dialog.current?.showModal();
  }
  async function chooseFolder() {
    setError('');
    try {
      const selected = await api().selectFolder();
      if (selected) setFolder(selected);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }
  return <>
    <button type="button" className={buttonClass} onClick={open}>Exportar clipe deste trecho</button>
    <dialog ref={dialog} aria-labelledby="clip-dialog-title" className={cardClass + ' w-[min(28rem,90vw)] text-sm text-lauda-ink'}>
      <form className="space-y-3" onSubmit={event => {
        event.preventDefault();
        dialog.current?.close();
        onExport({ name, margin: padding, burn_subtitles: burn, output_dir: folder });
      }}>
        <h3 id="clip-dialog-title" className="font-semibold">Exportar clipe MP4</h3>
        <label className="block">Nome do clipe<input autoFocus required maxLength={128} className={fieldClass} value={name} onChange={event => setName(event.target.value)} /></label>
        <label className="block">Margem antes e depois (s)<input type="number" required min={0} max={10} step={0.1} className={fieldClass} value={margin} onChange={event => setMargin(event.target.value)} /></label>
        {clipEnd > clipStart && <p className="text-xs">{clipStart.toFixed(3)} s a {clipEnd.toFixed(3)} s do vídeo · {(clipEnd - clipStart).toFixed(3)} s</p>}
        <label className="block">Legendas no clipe<select className={fieldClass} value={burn ? 'burned' : 'clean'} onChange={event => setBurn(event.target.value === 'burned')}>
          <option value="burned">Com legendas gravadas</option>
          <option value="clean">Vídeo limpo (sem legenda)</option>
        </select></label>
        <div className="space-y-2">
          <p className="break-all text-xs">{folder || 'Destino padrão · Clipes/ na pasta do trabalho'}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={() => void chooseFolder()}>Escolher pasta</button>
            {folder && <>
              <OpenFolderButton path={folder} onError={value => setError(value instanceof Error ? value.message : String(value))} />
              <button type="button" className={buttonClass} onClick={() => setFolder(undefined)}>Usar pasta padrão</button>
            </>}
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={buttonClass} onClick={() => dialog.current?.close()}>Voltar</button>
          <button type="submit" className={primaryClass} disabled={!name.trim() || clipEnd <= clipStart}>Exportar clipe</button>
        </div>
      </form>
    </dialog>
  </>;
}
