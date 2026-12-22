import React, { useState } from 'react';
import { Languages } from 'lucide-react';
import { buttonClass, cardClass, fieldClass, useDesktop } from '../desktop';
import { TRANSLATION_LANGUAGES, type SubtitleTranslationStatus, type TranslationFormat, type TranslationLanguage, type TranslationMode } from '../../electron/subtitle-translation';

const FORMATS: { id: TranslationFormat; label: string }[] = [
  { id: 'srt', label: 'SRT' },
  { id: 'vtt', label: 'VTT' },
  { id: 'txt', label: 'Transcrição (TXT)' },
  { id: 'mp4', label: 'Vídeo legendado (MP4)' },
];

export function languageName(code?: string): string {
  return (code && TRANSLATION_LANGUAGES[code as TranslationLanguage]) || code || 'idioma original';
}

function describe(status: SubtitleTranslationStatus): string {
  if (status.stale) return 'a transcrição mudou depois desta tradução; traduza de novo';
  return status.translated < status.total
    ? `incompleta, ${status.translated} de ${status.total} legendas; traduza de novo para continuar`
    : `${status.total} legendas`;
}

type Props = {
  dataPath: string;
  sourceLanguage?: string;
  translations?: SubtitleTranslationStatus[];
  hasVideo: boolean;
  /** Há edição de transcrição não salva. */
  dirty: boolean;
  onDone: () => Promise<void>;
};

export const TranslateSubtitlesPanel: React.FC<Props> = ({ dataPath, sourceLanguage, translations = [], hasVideo, dirty, onDone }) => {
  const desktop = useDesktop();
  const options = (Object.entries(TRANSLATION_LANGUAGES) as [TranslationLanguage, string][]).filter(([code]) => code !== sourceLanguage);
  const [picked, setPicked] = useState<TranslationLanguage | ''>('');
  const [mode, setMode] = useState<TranslationMode>('translated');
  const [formats, setFormats] = useState<TranslationFormat[]>(['srt']);
  const [failure, setFailure] = useState('');
  const language = picked && picked !== sourceLanguage ? picked : options[0][0];
  const chosen = formats.filter(item => item !== 'mp4' || hasVideo);
  const busy = Boolean(desktop.task || desktop.queue.activeId || desktop.queue.running);
  const running = desktop.task?.action === 'translate-subtitles';

  async function translate() {
    setFailure('');
    try {
      const result = await desktop.runTask('translate-subtitles', { data_path: dataPath, language, mode, formats: chosen });
      if (result.ok || result.cancelled) desktop.notify(String(result.message || 'Legendas traduzidas.'));
      else setFailure(String(result.error || 'Não foi possível traduzir as legendas.'));
      // Uma falha parcial também guarda progresso no trabalho.
      await onDone();
    } catch (error) { desktop.error(error); }
  }

  return (
    <section aria-label="Traduzir legendas" className={`${cardClass} space-y-3 text-xs`}>
      <div>
        <h3 className="text-sm font-bold">Traduzir legendas</h3>
        <p className="text-lauda-inkSoft">Usa a IA de texto deste computador. Cada legenda mantém o tempo e o falante; os arquivos originais não mudam. Modelos pequenos erram mais: confira nomes, datas e números.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 font-semibold text-lauda-inkSoft">
          <span className="block">Traduzir para</span>
          <select aria-label="Idioma da tradução" className={`${fieldClass} !w-auto min-w-40`} value={language} disabled={busy} onChange={event => setPicked(event.target.value as TranslationLanguage)}>
            {options.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label className="space-y-1 font-semibold text-lauda-inkSoft">
          <span className="block">Modo</span>
          <select aria-label="Modo da tradução" className={`${fieldClass} !w-auto min-w-40`} value={mode} disabled={busy} onChange={event => setMode(event.target.value as TranslationMode)}>
            <option value="translated">Somente traduzido</option>
            <option value="bilingual">Bilíngue (original + tradução)</option>
          </select>
        </label>
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1" disabled={busy}>
          <legend className="font-semibold text-lauda-inkSoft">Arquivos</legend>
          {FORMATS.filter(item => item.id !== 'mp4' || hasVideo).map(item => (
            <label key={item.id} className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className="h-4 w-4 accent-teal-600"
                checked={formats.includes(item.id)}
                onChange={event => setFormats(old => event.target.checked ? [...old, item.id] : old.filter(id => id !== item.id))}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <button type="button" className={buttonClass} disabled={busy || dirty || !chosen.length} onClick={() => void translate()}>
          <Languages aria-hidden="true" size={13} />
          {running ? 'Traduzindo…' : 'Traduzir legendas'}
        </button>
      </div>
      {mode === 'bilingual' && formats.includes('txt') && <p className="text-lauda-inkSoft">A transcrição em TXT sai somente traduzida.</p>}
      {dirty && <p className="text-lauda-inkSoft">Salve ou descarte as alterações da transcrição antes de traduzir.</p>}
      {failure && <p role="alert" className="text-lauda-danger">{failure}</p>}
      {translations.length > 0 && (
        <ul aria-label="Traduções deste trabalho" className="space-y-1 text-lauda-inkSoft">
          {translations.map(item => <li key={item.language}><strong className="text-lauda-ink">{languageName(item.language)}</strong>: {describe(item)}</li>)}
        </ul>
      )}
    </section>
  );
};
