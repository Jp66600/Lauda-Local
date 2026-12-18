import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Volume2, X, Save, RotateCcw } from 'lucide-react';
import type { Density, OutputSpeechSegment, TaskResult, VoiceMatch } from '../types';
import { VoiceLearningPanel } from './VoiceLearningPanel';
import { api, buttonClass, cardClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { formatSpokenClockRange } from '../accessibility';
import {
  assignSpeakerToSelection,
  collectSpeakerCounts,
  computeSegmentEdits,
  isSegmentModified,
  renameSpeakerInDrafts,
  type DraftSegment,
} from './transcriptEditorModel';

interface ActiveClip {
  index: number;
  start: number;
  end: number;
  speaker: string;
  url: string;
}

interface Props {
  voiceMatches?: VoiceMatch[];
  fileName: string;
  dataPath: string;
  segments: OutputSpeechSegment[];
  drafts: DraftSegment[];
  page: number;
  pageSize: number;
  mediaAvailable?: boolean;
  initialIncludeVtt: boolean;
  density: Density;
  busy: boolean;
  onDraftsChange(next: DraftSegment[]): void;
  onDiscardAll(): void;
  onSaveSuccess(result: TaskResult): Promise<void>;
}

function clock(seconds: number) {
  return new Date(Math.max(0, seconds) * 1000).toISOString().slice(11, 19);
}

function isImeConfirmKey(event: React.KeyboardEvent<HTMLInputElement>): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

export const TranscriptEditor: React.FC<Props> = ({
  fileName,
  dataPath,
  segments,
  drafts,
  page,
  pageSize,
  mediaAvailable,
  initialIncludeVtt,
  density,
  busy,
  onDraftsChange,
  onDiscardAll,
  onSaveSuccess,
  voiceMatches = [],
}) => {
  const desktop = useDesktop();
  const baseId = useId();
  const speakerListId = `${baseId}-speakers`;
  const renameFromId = `${baseId}-rename-from`;
  const renameToId = `${baseId}-rename-to`;
  const batchSpeakerId = `${baseId}-batch-speaker`;
  const includeVttId = `${baseId}-include-vtt`;
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(() => new Set());
  const [renameFrom, setRenameFrom] = useState('');
  const [renameTo, setRenameTo] = useState('');
  const [batchSpeaker, setBatchSpeaker] = useState('');
  const [includeVtt, setIncludeVtt] = useState(initialIncludeVtt);
  const [saving, setSaving] = useState(false);
  const [editorMessage, setEditorMessage] = useState('');

  const [activeClip, setActiveClip] = useState<ActiveClip | null>(null);
  const [loadingClip, setLoadingClip] = useState(false);
  const [clipError, setClipError] = useState('');

  useEffect(() => {
    setIncludeVtt(initialIncludeVtt);
  }, [initialIncludeVtt, dataPath]);

  useEffect(() => {
    setSelectedIndices(new Set());
    setEditorMessage('');
    setClipError('');
    setActiveClip(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, [dataPath]);

  useEffect(() => {
    return () => {
      setActiveClip(prev => {
        if (prev) URL.revokeObjectURL(prev.url);
        return null;
      });
    };
  }, []);

  useEffect(() => {
    if (!activeClip || !audioRef.current) return;
    audioRef.current.currentTime = 0;
    void audioRef.current.play().catch(() => {
      // Reprodução automática pode ser bloqueada fora de gesto direto; controles nativos seguem disponíveis.
    });
  }, [activeClip?.url]);

  const speakerCounts = useMemo(() => collectSpeakerCounts(drafts), [drafts]);
  const pendingEdits = useMemo(() => computeSegmentEdits(segments, drafts), [segments, drafts]);

  useEffect(() => {
    if (!speakerCounts.length) {
      setRenameFrom('');
      return;
    }
    if (!speakerCounts.some(entry => entry.speaker === renameFrom)) {
      setRenameFrom(speakerCounts[0].speaker);
    }
  }, [speakerCounts, renameFrom]);

  const totalPages = Math.max(1, Math.ceil(drafts.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pageStart = safePage * pageSize;
  const pagedDrafts = useMemo(
    () => drafts.slice(pageStart, pageStart + pageSize),
    [drafts, pageStart, pageSize],
  );

  const allPageSelected = pagedDrafts.length > 0 && pagedDrafts.every(item => selectedIndices.has(item.index));

  function toggleSegmentSelection(index: number) {
    setSelectedIndices(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function toggleSelectPage() {
    setSelectedIndices(prev => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const item of pagedDrafts) next.delete(item.index);
      } else {
        for (const item of pagedDrafts) next.add(item.index);
      }
      return next;
    });
  }

  function selectAllSegments() {
    setSelectedIndices(new Set(drafts.map(item => item.index)));
  }

  function clearSelection() {
    setSelectedIndices(new Set());
  }

  function updateDraft(index: number, patch: Partial<Pick<DraftSegment, 'text' | 'speaker'>>) {
    onDraftsChange(drafts.map(item => (item.index === index ? { ...item, ...patch } : item)));
  }

  function restoreDraft(index: number) {
    const orig = segments[index];
    if (!orig) return;
    updateDraft(index, { text: orig.text, speaker: orig.speaker || '' });
    setEditorMessage(`Trecho ${index + 1} restaurado.`);
  }

  function applyGlobalRename() {
    const target = renameTo.trim();
    if (!renameFrom) {
      setEditorMessage('Não há falante selecionado para renomear.');
      return;
    }
    if (!target) {
      setEditorMessage('Informe o novo nome do falante antes de renomear.');
      return;
    }
    const { next, changed } = renameSpeakerInDrafts(drafts, renameFrom, target);
    if (!changed) {
      setEditorMessage(`Nenhuma alteração aplicada para ${renameFrom}.`);
      return;
    }
    onDraftsChange(next);
    setRenameTo('');
    setEditorMessage(`Falante "${renameFrom}" renomeado para "${target}" em ${changed} trecho(s).`);
  }

  function applyBatchSpeaker() {
    if (selectedIndices.size === 0) {
      setEditorMessage('Selecione ao menos um trecho para trocar o falante em lote.');
      return;
    }
    const { next, changed } = assignSpeakerToSelection(drafts, selectedIndices, batchSpeaker);
    onDraftsChange(next);
    const label = batchSpeaker.trim() ? `"${batchSpeaker.trim()}"` : 'sem falante';
    setEditorMessage(
      changed > 0
        ? `Falante alterado para ${label} em ${changed} trecho(s) selecionado(s).`
        : `Os trechos selecionados já estavam como ${label}.`,
    );
  }

  function closeClip() {
    setClipError('');
    setActiveClip(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }

  async function playSegment(index: number) {
    const segment = drafts[index];
    if (!segment) return;
    const loader = api().readAudioClip;
    if (!loader) {
      setClipError('Reprodução de trechos indisponível nesta sessão.');
      return;
    }
    setLoadingClip(true);
    setClipError('');
    try {
      const clip = await loader(dataPath, segment.start, segment.end);
      const bufferCopy = new Uint8Array(clip.bytes);
      const blob = new Blob([bufferCopy], { type: clip.mimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      setActiveClip(prev => {
        if (prev) URL.revokeObjectURL(prev.url);
        return {
          index,
          start: clip.start,
          end: clip.end,
          speaker: segment.speaker.trim() || 'Sem falante',
          url,
        };
      });
    } catch (error) {
      setClipError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingClip(false);
    }
  }

  async function saveEdits() {
    if (saving || busy) return;
    if (pendingEdits.length === 0 && !includeVtt) {
      setEditorMessage('Nenhuma alteração pendente para salvar.');
      return;
    }
    setSaving(true);
    setEditorMessage('');
    try {
      const result = await desktop.runTask('edit-transcript', {
        data_path: dataPath,
        expected_segment_count: segments.length,
        edits: pendingEdits,
        include_vtt: includeVtt,
        density,
      });
      if (!result.ok) {
        setEditorMessage(String(result.error || result.message || 'Falha ao salvar a transcrição.'));
        return;
      }
      await onSaveSuccess(result);
      setEditorMessage(String(result.message || 'Transcrição salva e saídas regeneradas.'));
    } catch (error) {
      desktop.error(error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <datalist id={speakerListId}>
        {speakerCounts.map(entry => (
          <option key={entry.speaker} value={entry.speaker} />
        ))}
      </datalist>
      <VoiceLearningPanel dataPath={dataPath} segments={segments} indices={[...selectedIndices].sort((a,b) => a-b)} dirty={pendingEdits.length > 0} busy={busy || saving} matches={voiceMatches}
        onRename={(from, to) => { const { next, changed } = renameSpeakerInDrafts(drafts, from, to); onDraftsChange(next); setEditorMessage(`${changed} trecho(s) atualizados. Salve para confirmar a identificação.`); }}
        onCorrect={from => { setRenameFrom(from); setRenameTo(''); document.getElementById(renameToId)?.focus(); }} />

      <section aria-label="Ferramentas de edição da transcrição" className={`${cardClass} !p-4 text-xs`}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <fieldset className="space-y-2 rounded-lg border border-lauda-line p-3">
            <legend className="px-1 font-semibold text-lauda-ink">Renomear falante em toda a transcrição</legend>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-36 flex-1 space-y-1">
                <label htmlFor={renameFromId} className="block font-semibold text-lauda-inkSoft">
                  Falante atual
                </label>
                <select
                  id={renameFromId}
                  className={`${fieldClass} !py-1.5 !text-xs`}
                  value={renameFrom}
                  disabled={speakerCounts.length === 0}
                  onChange={event => setRenameFrom(event.target.value)}
                >
                  {speakerCounts.length === 0 ? (
                    <option value="">Nenhum falante atribuído</option>
                  ) : (
                    speakerCounts.map(entry => (
                      <option key={entry.speaker} value={entry.speaker}>
                        {entry.speaker} ({entry.count})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="min-w-40 flex-1 space-y-1">
                <label htmlFor={renameToId} className="block font-semibold text-lauda-inkSoft">
                  Novo nome
                </label>
                <input
                  id={renameToId}
                  type="text"
                  className={`${fieldClass} !py-1.5 !text-xs`}
                  placeholder="Ex.: Maria Silva"
                  value={renameTo}
                  onChange={event => setRenameTo(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      if (isImeConfirmKey(event)) return;
                      applyGlobalRename();
                    }
                  }}
                />
              </div>
              <button
                type="button"
                className={buttonClass}
                disabled={speakerCounts.length === 0}
                onClick={applyGlobalRename}
              >
                Renomear falante
              </button>
            </div>
          </fieldset>

          <fieldset className="space-y-2 rounded-lg border border-lauda-line p-3">
            <legend className="px-1 font-semibold text-lauda-ink">Atribuir falante em lote</legend>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={buttonClass} onClick={toggleSelectPage}>
                {allPageSelected ? 'Desmarcar página' : 'Selecionar página'}
              </button>
              <button type="button" className={buttonClass} onClick={selectAllSegments}>
                Selecionar todos ({drafts.length})
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={selectedIndices.size === 0}
                onClick={clearSelection}
              >
                Limpar seleção ({selectedIndices.size})
              </button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-44 flex-1 space-y-1">
                <label htmlFor={batchSpeakerId} className="block font-semibold text-lauda-inkSoft">
                  Falante para {selectedIndices.size} selecionado(s)
                </label>
                <input
                  id={batchSpeakerId}
                  type="text"
                  list={speakerListId}
                  className={`${fieldClass} !py-1.5 !text-xs`}
                  placeholder="Nome do falante (vazio limpa)"
                  value={batchSpeaker}
                  onChange={event => setBatchSpeaker(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      if (isImeConfirmKey(event)) return;
                      applyBatchSpeaker();
                    }
                  }}
                />
              </div>
              <button
                type="button"
                className={buttonClass}
                disabled={selectedIndices.size === 0}
                onClick={applyBatchSpeaker}
              >
                Aplicar aos selecionados
              </button>
            </div>
          </fieldset>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-lauda-line pt-3">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-lauda-ink">
              {pendingEdits.length > 0
                ? `${pendingEdits.length} trecho(s) com alteração pendente`
                : 'Nenhuma alteração pendente'}
            </span>
            <div className="flex items-center gap-2">
              <input
                id={includeVttId}
                type="checkbox"
                className="h-4 w-4 cursor-pointer accent-teal-600"
                checked={includeVtt}
                onChange={event => setIncludeVtt(event.target.checked)}
              />
              <label htmlFor={includeVttId} className="cursor-pointer text-xs text-lauda-ink">
                Também gerar/atualizar .vtt
              </label>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={pendingEdits.length === 0 || saving}
              onClick={() => {
                onDiscardAll();
                setEditorMessage('Alterações pendentes descartadas.');
              }}
            >
              <RotateCcw aria-hidden="true" size={13} />
              Descartar alterações
            </button>
            <button
              type="button"
              className={primaryClass}
              disabled={saving || busy}
              onClick={() => void saveEdits()}
            >
              <Save aria-hidden="true" size={13} />
              {saving ? 'Salvando e regenerando...' : 'Salvar e regerar saídas'}
            </button>
          </div>
        </div>

        {mediaAvailable === false && (
          <p role="status" className="text-[11px] text-lauda-inkSoft">
            Arquivo de mídia original não encontrado no disco; edição de texto/falantes e regeneração continuam disponíveis.
          </p>
        )}
        {editorMessage && (
          <p role="status" className="text-xs font-medium text-lauda-accent">
            {editorMessage}
          </p>
        )}
      </section>

      {(loadingClip || clipError || activeClip) && (
        <section aria-label="Mini-player do trecho" className={`${cardClass} !p-3 text-xs`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {activeClip ? (
              <p className="font-semibold text-lauda-ink">
                Ouvindo trecho {activeClip.index + 1} ·{' '}
                <span aria-hidden="true">{clock(activeClip.start)} — {clock(activeClip.end)}</span>
                <span className="sr-only">{formatSpokenClockRange(activeClip.start, activeClip.end)}</span>
                {' · '}
                {activeClip.speaker}
              </p>
            ) : (
              <p className="font-semibold text-lauda-ink">Player do trecho</p>
            )}
            <button
              type="button"
              className={buttonClass}
              aria-label="Fechar player do trecho"
              onClick={closeClip}
            >
              <X aria-hidden="true" size={13} />
              Fechar player
            </button>
          </div>
          {loadingClip && <p role="status" className="text-lauda-inkSoft">Carregando áudio do trecho...</p>}
          {clipError && <p role="status" className="text-lauda-danger">{clipError}</p>}
          {activeClip && (
            <audio
              ref={audioRef}
              controls
              src={activeClip.url}
              className="w-full"
              aria-label={`Áudio do trecho ${activeClip.index + 1}`}
            />
          )}
        </section>
      )}

      <section
        tabIndex={0}
        aria-label={`Editor de trechos de ${fileName}`}
        className="min-h-80 max-h-[65vh] overflow-auto rounded-xl border border-lauda-line bg-lauda-paper p-4 select-text"
      >
        <ol aria-label={`Trechos editáveis de ${fileName}`} className="space-y-4">
          {pagedDrafts.map(draft => {
            const orig = segments[draft.index];
            const modified = isSegmentModified(orig, draft);
            const checkId = `${baseId}-seg-check-${draft.index}`;
            const speakerInputId = `${baseId}-seg-speaker-${draft.index}`;
            const textInputId = `${baseId}-seg-text-${draft.index}`;
            return (
              <li
                key={draft.index}
                className={`space-y-2 rounded-lg border p-3 ${
                  modified ? 'border-lauda-accent bg-lauda-surface/50' : 'border-lauda-line'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3">
                    <input
                      id={checkId}
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-teal-600"
                      checked={selectedIndices.has(draft.index)}
                      aria-label={`Selecionar trecho ${draft.index + 1} (${clock(draft.start)} a ${clock(draft.end)})`}
                      onChange={() => toggleSegmentSelection(draft.index)}
                    />
                    <label htmlFor={checkId} className="cursor-pointer font-mono text-lauda-inkSoft">
                      <span className="font-semibold text-lauda-ink">#{draft.index + 1}</span>{' '}
                      <span aria-hidden="true">{clock(draft.start)} — {clock(draft.end)}</span>
                      <span className="sr-only">{formatSpokenClockRange(draft.start, draft.end)}</span>
                    </label>
                    {modified && (
                      <span className="rounded bg-lauda-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-lauda-accent">
                        Editado
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={mediaAvailable === false || loadingClip}
                      aria-label={`Ouvir trecho ${draft.index + 1} de ${clock(draft.start)} até ${clock(draft.end)}`}
                      onClick={() => void playSegment(draft.index)}
                    >
                      <Volume2 aria-hidden="true" size={13} />
                      Ouvir
                    </button>
                    {modified && (
                      <button
                        type="button"
                        className={buttonClass}
                        aria-label={`Restaurar trecho ${draft.index + 1}`}
                        onClick={() => restoreDraft(draft.index)}
                      >
                        Restaurar
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[200px_1fr]">
                  <div className="space-y-1">
                    <label htmlFor={speakerInputId} className="block text-[11px] font-semibold text-lauda-inkSoft">
                      Falante do trecho {draft.index + 1}
                    </label>
                    <input
                      id={speakerInputId}
                      type="text"
                      list={speakerListId}
                      className={`${fieldClass} !py-1.5 !text-xs`}
                      placeholder="Sem falante"
                      value={draft.speaker}
                      onChange={event => updateDraft(draft.index, { speaker: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor={textInputId} className="block text-[11px] font-semibold text-lauda-inkSoft">
                      Fala do trecho {draft.index + 1}
                    </label>
                    <textarea
                      id={textInputId}
                      rows={2}
                      className={`${fieldClass} !py-1.5 !text-sm leading-relaxed`}
                      value={draft.text}
                      onChange={event => updateDraft(draft.index, { text: event.target.value })}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
};
