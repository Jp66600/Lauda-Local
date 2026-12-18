import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Volume2, Save, RotateCcw, Search, Sparkles, X } from 'lucide-react';
import type { Density, OutputSpeechSegment, ProjectSnapshot, TaskResult, VoiceMatch } from '../types';
import { VoiceLearningPanel } from './VoiceLearningPanel';
import { MediaSyncPlayer, type FallbackClipState, type MediaSyncHandle } from './MediaSyncPlayer';
import { computeAutoScrollTop, findActiveSegmentIndex, findActiveWordIndex } from './mediaSyncModel';
import { api, buttonClass, cardClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { formatSpokenClockRange } from '../accessibility';
import {
  applyGlossaryCorrections,
  assignSpeakerToSelection,
  collectSpeakerCounts,
  computeSegmentEdits,
  findTranscriptMatches,
  isSegmentModified,
  previewGlossaryCorrections,
  renameSpeakerInDrafts,
  replaceAllMatches,
  replaceSingleMatch,
  splitTextWithHighlights,
  type DraftSegment,
} from './transcriptEditorModel';

interface Props {
  voiceMatches?: VoiceMatch[];
  project?: ProjectSnapshot | null;
  fileName: string;
  dataPath: string;
  segments: OutputSpeechSegment[];
  drafts: DraftSegment[];
  page: number;
  pageSize: number;
  onPageChange?(nextPage: number): void;
  mediaAvailable?: boolean;
  initialIncludeVtt: boolean;
  density: Density;
  busy: boolean;
  onDraftsChange(next: DraftSegment[]): void;
  onDiscardAll(): void;
  onSaveSuccess(result: TaskResult): Promise<void>;
  seekRequest?: { seconds: number; token: number; autoplay?: boolean } | null;
  mediaControllerRef?: React.MutableRefObject<MediaSyncHandle | null>;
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
  project = null,
  onPageChange,
  seekRequest,
  mediaControllerRef,
}) => {
  const desktop = useDesktop();
  const baseId = useId();
  const speakerListId = `${baseId}-speakers`;
  const renameFromId = `${baseId}-rename-from`;
  const renameToId = `${baseId}-rename-to`;
  const batchSpeakerId = `${baseId}-batch-speaker`;
  const includeVttId = `${baseId}-include-vtt`;
  const findInputId = `${baseId}-find`;
  const replaceInputId = `${baseId}-replace`;
  const editorScrollRef = useRef<HTMLElement | null>(null);
  const editorControllerRef = useRef<MediaSyncHandle | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const ignoreScrollUntilRef = useRef(0);

  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(() => new Set());
  const [renameFrom, setRenameFrom] = useState('');
  const [renameTo, setRenameTo] = useState('');
  const [batchSpeaker, setBatchSpeaker] = useState('');
  const [includeVtt, setIncludeVtt] = useState(initialIncludeVtt);
  const [saving, setSaving] = useState(false);
  const [editorMessage, setEditorMessage] = useState('');

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const [mediaTime, setMediaTime] = useState(0);
  const [mediaPlaying, setMediaPlaying] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);
  const [streamUnavailable, setStreamUnavailable] = useState(false);
  const [activeClip, setActiveClip] = useState<FallbackClipState | null>(null);
  const [loadingClip, setLoadingClip] = useState(false);
  const [clipError, setClipError] = useState('');

  useEffect(() => {
    setIncludeVtt(initialIncludeVtt);
  }, [initialIncludeVtt, dataPath]);

  useEffect(() => {
    setSelectedIndices(new Set());
    setEditorMessage('');
    setClipError('');
    setMediaTime(0);
    setMediaPlaying(false);
    setAutoFollow(true);
    setStreamUnavailable(false);
    setActiveClip(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
    ignoreScrollUntilRef.current = typeof performance !== 'undefined' ? performance.now() + 300 : 0;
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
    if (!mediaControllerRef) return;
    mediaControllerRef.current = editorControllerRef.current;
    return () => {
      if (mediaControllerRef) mediaControllerRef.current = null;
    };
  });

  const activeSegmentIndex = useMemo(
    () => findActiveSegmentIndex(segments, mediaTime),
    [segments, mediaTime],
  );

  const scrollToActiveSegment = (force = false) => {
    const container = editorScrollRef.current;
    if (!container || activeSegmentIndex < 0) return;
    const target = container.querySelector<HTMLElement>(`[data-segment-index="${activeSegmentIndex}"]`);
    if (!target) return;
    const nextTop = force
      ? Math.max(0, Math.round(target.offsetTop - container.clientHeight * 0.28))
      : computeAutoScrollTop({
          containerScrollTop: container.scrollTop,
          containerClientHeight: container.clientHeight,
          elementOffsetTop: target.offsetTop,
          elementOffsetHeight: target.offsetHeight,
        });
    if (nextTop === null) return;
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    ignoreScrollUntilRef.current = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 550;
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ top: nextTop, behavior: reducedMotion ? 'auto' : 'smooth' });
    } else {
      container.scrollTop = nextTop;
    }
  };

  useEffect(() => {
    if (!autoFollow || activeSegmentIndex < 0) return;
    if (!mediaPlaying && mediaTime === 0) return;
    scrollToActiveSegment(false);
  }, [activeSegmentIndex, autoFollow, mediaPlaying, mediaTime]);

  const speakerCounts = useMemo(() => collectSpeakerCounts(drafts), [drafts]);
  const pendingEdits = useMemo(() => computeSegmentEdits(segments, drafts), [segments, drafts]);

  const searchResult = useMemo(
    () => (findOpen && findQuery ? findTranscriptMatches(drafts, findQuery, { matchCase, wholeWord }) : { matches: [], segmentCount: 0 }),
    [drafts, findOpen, findQuery, matchCase, wholeWord],
  );
  const safeMatchIdx = searchResult.matches.length > 0 ? Math.min(activeMatchIdx, searchResult.matches.length - 1) : 0;
  const activeSearchMatch = searchResult.matches[safeMatchIdx] ?? null;

  const glossaryPreview = useMemo(
    () => (project?.replacements?.length ? previewGlossaryCorrections(drafts, project.replacements) : null),
    [drafts, project],
  );

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery, matchCase, wholeWord, dataPath]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'f' || key === 'h') {
        event.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => {
          if (key === 'h' && findQuery) {
            replaceInputRef.current?.focus();
          } else {
            findInputRef.current?.focus();
            findInputRef.current?.select();
          }
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [findQuery]);

  function focusSegmentMatch(segmentIndex: number) {
    const targetPage = Math.floor(segmentIndex / pageSize);
    if (targetPage !== page && onPageChange) {
      onPageChange(targetPage);
    }
    requestAnimationFrame(() => {
      const container = editorScrollRef.current;
      const target = container?.querySelector<HTMLElement>(`[data-segment-index="${segmentIndex}"]`);
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function stepSearchMatch(delta: number) {
    const count = searchResult.matches.length;
    if (!count) return;
    const nextIdx = (safeMatchIdx + delta + count) % count;
    setActiveMatchIdx(nextIdx);
    focusSegmentMatch(searchResult.matches[nextIdx].segmentIndex);
  }

  function handleReplaceCurrent() {
    if (!activeSearchMatch) {
      setEditorMessage('Nenhuma ocorrência encontrada para substituir.');
      return;
    }
    const { next, changed } = replaceSingleMatch(drafts, activeSearchMatch, replaceText);
    if (!changed) {
      setEditorMessage('O trecho já contém o texto de substituição.');
      return;
    }
    onDraftsChange(next);
    setEditorMessage(`1 ocorrência substituída no trecho #${activeSearchMatch.segmentIndex + 1}.`);
  }

  function handleReplaceAll() {
    if (!findQuery) return;
    const { next, replacements, segmentsChanged } = replaceAllMatches(drafts, findQuery, replaceText, { matchCase, wholeWord });
    if (replacements === 0) {
      setEditorMessage('Nenhuma ocorrência alterada.');
      return;
    }
    onDraftsChange(next);
    setEditorMessage(`${replacements} ocorrência(s) substituída(s) em ${segmentsChanged} trecho(s). Salve para gravar.`);
  }

  function handleApplyProjectGlossary() {
    if (!project?.replacements?.length) return;
    const applied = applyGlossaryCorrections(drafts, project.replacements);
    if (applied.totalReplacements === 0) {
      setEditorMessage('Nenhuma correção pendente do glossário do projeto.');
      return;
    }
    onDraftsChange(applied.next);
    setEditorMessage(
      `Glossário do projeto (${project.name}) aplicado: ${applied.totalReplacements} alteração(ões) em ${applied.segmentsChanged} trecho(s). Salve para gravar.`,
    );
  }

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

  async function playFallbackSegment(index: number) {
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

  function seekToTimestamp(seconds: number, segmentIndex?: number) {
    if (!streamUnavailable && editorControllerRef.current) {
      editorControllerRef.current.seekTo(seconds, { autoplay: true });
      return;
    }
    if (segmentIndex !== undefined) {
      void playFallbackSegment(segmentIndex);
    }
  }

  async function playSegment(index: number) {
    const segment = drafts[index];
    if (!segment) return;
    seekToTimestamp(segment.start, index);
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
            <button
              type="button"
              className={`${buttonClass} ${findOpen ? '!border-lauda-accent !bg-lauda-accent/10' : ''}`}
              aria-pressed={findOpen}
              onClick={() => {
                const nextOpen = !findOpen;
                setFindOpen(nextOpen);
                if (nextOpen) requestAnimationFrame(() => findInputRef.current?.focus());
              }}
            >
              <Search aria-hidden="true" size={13} />
              Localizar / Substituir (Ctrl+H)
            </button>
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

        {findOpen && (
          <section
            aria-label="Localizar e substituir na transcrição"
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                setFindOpen(false);
              }
            }}
            className="space-y-2 rounded-lg border border-lauda-accent/40 bg-lauda-surface/70 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs text-lauda-ink">Localizar e substituir (Ctrl+F / Ctrl+H)</strong>
              <button type="button" className={buttonClass} aria-label="Fechar localizar e substituir" onClick={() => setFindOpen(false)}>
                <X aria-hidden="true" size={13} />
                Fechar
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor={findInputId} className="block text-[11px] font-semibold text-lauda-inkSoft">
                  Localizar
                </label>
                <input
                  id={findInputId}
                  ref={findInputRef}
                  aria-label="Localizar na transcrição"
                  type="text"
                  className={`${fieldClass} !py-1.5 !text-xs`}
                  placeholder="Palavra ou trecho..."
                  value={findQuery}
                  onChange={event => setFindQuery(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      stepSearchMatch(event.shiftKey ? -1 : 1);
                    }
                  }}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={replaceInputId} className="block text-[11px] font-semibold text-lauda-inkSoft">
                  Substituir por
                </label>
                <input
                  id={replaceInputId}
                  ref={replaceInputRef}
                  aria-label="Substituir por"
                  type="text"
                  className={`${fieldClass} !py-1.5 !text-xs`}
                  placeholder="Novo texto..."
                  value={replaceText}
                  onChange={event => setReplaceText(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleReplaceCurrent();
                    }
                  }}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-teal-600"
                    checked={matchCase}
                    onChange={event => setMatchCase(event.target.checked)}
                  />
                  Diferenciar maiúsculas
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-teal-600"
                    checked={wholeWord}
                    onChange={event => setWholeWord(event.target.checked)}
                  />
                  Palavra inteira
                </label>
                {findQuery && (
                  <span role="status" className="text-[11px] font-semibold text-lauda-inkSoft">
                    {searchResult.matches.length > 0
                      ? `${safeMatchIdx + 1} de ${searchResult.matches.length} ocorrência(s) em ${searchResult.segmentCount} trecho(s)`
                      : 'Nenhuma ocorrência encontrada'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" className={buttonClass} disabled={searchResult.matches.length === 0} onClick={() => stepSearchMatch(-1)}>
                  Anterior
                </button>
                <button type="button" className={buttonClass} disabled={searchResult.matches.length === 0} onClick={() => stepSearchMatch(1)}>
                  Próxima
                </button>
                <button type="button" className={buttonClass} disabled={!activeSearchMatch} onClick={handleReplaceCurrent}>
                  Substituir
                </button>
                <button type="button" className={primaryClass} disabled={searchResult.matches.length === 0} onClick={handleReplaceAll}>
                  Substituir todas
                </button>
              </div>
            </div>
          </section>
        )}

        {project && project.replacements.length > 0 && glossaryPreview && (
          <section aria-label="Correções do Glossário do Projeto" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-lauda-line bg-lauda-surface/60 p-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold text-lauda-ink">
                Projeto {project.name} ·{' '}
                {glossaryPreview.totalReplacements > 0
                  ? `Prévia: ${glossaryPreview.totalReplacements} alteração(ões) em ${glossaryPreview.segmentsChanged} trecho(s)`
                  : 'Nenhuma correção pendente do glossário neste rascunho'}
              </p>
              {glossaryPreview.totalReplacements > 0 && (
                <p className="text-[11px] text-lauda-inkSoft">
                  {glossaryPreview.perRule
                    .filter(rule => rule.count > 0)
                    .map(rule => `"${rule.wrong}" → "${rule.right}" (${rule.count}×)`)
                    .join(' · ')}
                </p>
              )}
            </div>
            <button
              type="button"
              className={buttonClass}
              disabled={busy || saving || glossaryPreview.totalReplacements === 0}
              onClick={handleApplyProjectGlossary}
            >
              <Sparkles aria-hidden="true" size={13} />
              Aplicar correções do Glossário do Projeto
            </button>
          </section>
        )}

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

      <MediaSyncPlayer
        dataPath={dataPath}
        mediaAvailable={mediaAvailable}
        segments={segments}
        activeSegmentIndex={activeSegmentIndex}
        autoFollow={autoFollow}
        onAutoFollowChange={next => {
          setAutoFollow(next);
          if (next) scrollToActiveSegment(true);
        }}
        onTimeUpdate={setMediaTime}
        onPlayStateChange={setMediaPlaying}
        onStreamUnavailable={() => setStreamUnavailable(true)}
        controllerRef={editorControllerRef}
        seekRequest={seekRequest}
        fallbackClip={activeClip}
        loadingFallbackClip={loadingClip}
        fallbackClipError={clipError}
        onCloseFallbackClip={closeClip}
        onFallbackPlaybackRequested={idx => void playFallbackSegment(idx)}
      />

      <section
        ref={editorScrollRef}
        tabIndex={0}
        aria-label={`Editor de trechos de ${fileName}`}
        onWheel={() => {
          if (autoFollow) setAutoFollow(false);
        }}
        onTouchStart={() => {
          if (autoFollow) setAutoFollow(false);
        }}
        onScroll={() => {
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (now > ignoreScrollUntilRef.current && autoFollow) setAutoFollow(false);
        }}
        className="min-h-80 max-h-[65vh] overflow-auto rounded-xl border border-lauda-line bg-lauda-paper p-4 select-text"
      >
        <ol aria-label={`Trechos editáveis de ${fileName}`} className="space-y-4">
          {pagedDrafts.map(draft => {
            const orig = segments[draft.index];
            const modified = isSegmentModified(orig, draft);
            const isActive = activeSegmentIndex === draft.index;
            const segMatchCount = findOpen && findQuery
              ? searchResult.matches.filter(m => m.segmentIndex === draft.index).length
              : 0;
            const isSearchFocused = activeSearchMatch?.segmentIndex === draft.index;
            const activeWordIdx = isActive ? findActiveWordIndex(orig?.words, mediaTime) : -1;
            const checkId = `${baseId}-seg-check-${draft.index}`;
            const speakerInputId = `${baseId}-seg-speaker-${draft.index}`;
            const textInputId = `${baseId}-seg-text-${draft.index}`;
            return (
              <li
                key={draft.index}
                data-segment-index={draft.index}
                aria-current={isActive ? 'true' : undefined}
                className={`space-y-2 rounded-lg border p-3 ${
                  isActive
                    ? 'border-l-4 border-l-lauda-accent border-lauda-accent bg-lauda-accent/10'
                    : isSearchFocused
                      ? 'border-amber-500 bg-amber-500/10'
                      : modified
                        ? 'border-lauda-accent bg-lauda-surface/50'
                        : 'border-lauda-line'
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
                    {isActive && (
                      <span className="rounded bg-lauda-accent/20 px-1.5 py-0.5 text-[10px] font-bold text-lauda-accent">
                        Ativa
                      </span>
                    )}
                    {modified && (
                      <span className="rounded bg-lauda-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-lauda-accent">
                        Editado
                      </span>
                    )}
                    {segMatchCount > 0 && (
                      <span className="rounded bg-amber-300/60 px-1.5 py-0.5 text-[10px] font-semibold text-lauda-ink">
                        {segMatchCount} ocorrência(s)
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

                {orig?.words && orig.words.length > 0 && (
                  <div aria-label={`Palavras sincronizadas do trecho ${draft.index + 1}`} className="flex flex-wrap gap-1 rounded-md bg-lauda-surface/70 px-2 py-1 text-xs">
                    {orig.words.map((word, wordIdx) => {
                      const wordActive = isActive && activeWordIdx === wordIdx;
                      const cleanWord = word.word.trim() || word.word;
                      return (
                        <button
                          key={`${draft.index}-ew-${wordIdx}`}
                          type="button"
                          data-word-index={wordIdx}
                          data-active-word={wordActive ? 'true' : undefined}
                          aria-label={`Ir para "${cleanWord}" em ${clock(word.start)}`}
                          onClick={() => seekToTimestamp(word.start, draft.index)}
                          className={`inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded px-1 transition-colors hover:bg-lauda-accent/15 ${
                            wordActive ? 'bg-lauda-accent font-semibold text-lauda-primaryText' : 'text-lauda-inkSoft'
                          }`}
                        >
                          {word.word.trimStart()}
                        </button>
                      );
                    })}
                  </div>
                )}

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
                    {segMatchCount > 0 && (
                      <p aria-label={`Destaques da busca no trecho ${draft.index + 1}`} className="rounded bg-lauda-surface px-2 py-1 text-xs leading-relaxed">
                        {splitTextWithHighlights(draft.text, findQuery, { matchCase, wholeWord }).map((part, pIdx) =>
                          part.match ? (
                            <mark key={pIdx} className="rounded bg-amber-300 px-0.5 text-slate-950">
                              {part.text}
                            </mark>
                          ) : (
                            <React.Fragment key={pIdx}>{part.text}</React.Fragment>
                          ),
                        )}
                      </p>
                    )}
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
