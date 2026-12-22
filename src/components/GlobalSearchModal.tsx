import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, Sparkles, X, Clock, FolderKanban, User, Calendar } from 'lucide-react';
import type {
  GlobalSearchHit,
  GlobalSearchResponse,
  OpenJobResultTarget,
  TopicGroup,
  TopicMapResponse,
} from '../types';
import { api, buttonClass, cardClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { handleLinearKeyNavigation, syncModalDialog } from '../accessibility';
import { useProjectLibrary } from '../projects';
import { MediaFileName } from './MediaFileName';
import { formatDayPt } from '../format';

export interface GlobalSearchModalProps {
  open: boolean;
  initialTab?: 'search' | 'topics';
  onClose: () => void;
  onSelectResult: (target: OpenJobResultTarget) => void;
}

export function formatSearchClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  initialTab = 'search',
  onClose,
  onSelectResult,
}) => {
  const desktop = useDesktop();
  const projects = useProjectLibrary();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const baseId = useId();
  const modelListId = useId();

  const [tab, setTab] = useState<'search' | 'topics'>(initialTab);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [projectFilter, setProjectFilter] = useState('all');
  const [speakerFilter, setSpeakerFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [searchResult, setSearchResult] = useState<GlobalSearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  const [topicMap, setTopicMap] = useState<TopicMapResponse | null>(null);
  const [topicQuery, setTopicQuery] = useState('');
  const [topicProjectFilter, setTopicProjectFilter] = useState('all');
  const [topicModel, setTopicModel] = useState(() => desktop.prefs.options.ollama_topic_model || '');
  const [installedOllamaModels, setInstalledOllamaModels] = useState<string[]>([]);
  const [forceRemap, setForceRemap] = useState(false);
  const [loadingTopics, setLoadingTopics] = useState(false);
  const [mappingError, setMappingError] = useState('');

  const searchGeneration = useRef(0);
  const busy = Boolean(desktop.task || desktop.queue.activeId || desktop.queue.running);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setTopicModel(prev => prev || desktop.prefs.options.ollama_topic_model || '');
    }
  }, [open, initialTab, desktop.prefs.options.ollama_topic_model]);

  useEffect(() => {
    syncModalDialog(dialogRef.current, open);
  }, [open]);

  const runSearch = useCallback(async () => {
    const fn = api().globalSearch;
    if (!fn) {
      setSearchError('Busca global indisponível nesta sessão.');
      return;
    }
    const gen = ++searchGeneration.current;
    setSearching(true);
    setSearchError('');
    try {
      const res = await fn({
        query: deferredQuery,
        project_id: projectFilter,
        speaker: speakerFilter,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        limit: 80,
        refresh: true,
        ...(desktop.outputDir ? { output_dir: desktop.outputDir } : {}),
      });
      if (searchGeneration.current === gen) {
        setSearchResult(res);
      }
    } catch (err) {
      if (searchGeneration.current === gen) {
        setSearchError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (searchGeneration.current === gen) {
        setSearching(false);
      }
    }
  }, [deferredQuery, projectFilter, speakerFilter, dateFrom, dateTo, desktop.outputDir]);

  useEffect(() => {
    if (!open || tab !== 'search') return;
    const timer = window.setTimeout(() => {
      void runSearch();
    }, 90);
    return () => window.clearTimeout(timer);
  }, [open, tab, runSearch]);

  const loadTopics = useCallback(async () => {
    const fn = api().getTopicMap;
    if (!fn) return;
    setLoadingTopics(true);
    try {
      const res = await fn({
        ...(topicProjectFilter !== 'all' ? { project_id: topicProjectFilter } : {}),
        ...(topicQuery.trim() ? { query: topicQuery.trim() } : {}),
      });
      setTopicMap(res);
    } catch (err) {
      setMappingError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTopics(false);
    }
  }, [topicProjectFilter, topicQuery]);

  useEffect(() => {
    if (!open || tab !== 'topics') return;
    void loadTopics();
  }, [open, tab, loadTopics]);

  useEffect(() => {
    if (!open || tab !== 'topics') return;
    let cancelled = false;
    void api()
      .listOllamaModels?.()
      .then(res => {
        if (!cancelled && Array.isArray(res?.models)) {
          setInstalledOllamaModels(res.models);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects.library.projects) map.set(p.id, p.name);
    for (const p of searchResult?.facets?.projects || []) {
      if (p.id && !map.has(p.id)) map.set(p.id, p.name || p.id);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [projects.library.projects, searchResult?.facets?.projects]);

  const speakerOptions = searchResult?.facets?.speakers || [];
  const hasActiveFilters = Boolean(
    query.trim() || projectFilter !== 'all' || speakerFilter || dateFrom || dateTo,
  );

  function openTarget(dataPath: string, outputDir: string, start: number) {
    onClose();
    onSelectResult({
      dataPath,
      outputDir: outputDir || desktop.outputDir,
      page: 'transcript',
      seekSeconds: Math.max(0, start),
    });
  }

  async function handleGenerateTopics() {
    setMappingError('');
    const result = await desktop.runTask('map-topics', {
      ...(topicModel.trim() ? { topic_model: topicModel.trim() } : {}),
      force: forceRemap,
      ...(desktop.outputDir ? { output_dir: desktop.outputDir } : {}),
    });
    if (result.ok) {
      desktop.notify(String(result.message || 'Mapa de assuntos atualizado.'));
      await loadTopics();
    } else if (!result.cancelled) {
      setMappingError(String(result.error || result.reason || result.message || 'Não foi possível gerar o mapa temático.'));
    }
  }

  function renderHit(hit: GlobalSearchHit, index: number) {
    const clock = formatSearchClock(hit.start);
    return (
      <li key={`${hit.data_path}-${hit.kind}-${hit.segment_index}-${index}`}>
        <button
          type="button"
          data-testid={`global-search-hit-${index}`}
          className="w-full rounded-xl border border-lauda-line bg-lauda-surface/60 p-3 text-left transition-colors hover:border-lauda-accent hover:bg-lauda-paper"
          onClick={() => openTarget(hit.data_path, hit.output_dir, hit.start)}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <strong className="font-semibold"><MediaFileName name={hit.work_title} /></strong>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-lauda-inkSoft">
              {hit.project_name && (
                <span className="inline-flex items-center gap-1 rounded-full border border-lauda-accent/40 bg-lauda-accent/10 px-2 py-0.5 font-medium text-lauda-accent">
                  <FolderKanban aria-hidden="true" size={11} />
                  {hit.project_name}
                </span>
              )}
              {hit.date_day && (
                <span className="inline-flex items-center gap-1">
                  <Calendar aria-hidden="true" size={11} />
                  {formatDayPt(hit.date_day)}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded bg-lauda-paper px-1.5 py-0.5 font-mono font-semibold text-lauda-accent border border-lauda-line">
                <Clock aria-hidden="true" size={11} />
                {clock}
              </span>
            </div>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-lauda-ink">
            {hit.speaker && (
              <span className="mr-1.5 inline-flex items-center gap-1 font-semibold text-lauda-accent">
                <User aria-hidden="true" size={12} />
                {hit.speaker}:
              </span>
            )}
            {hit.snippet_parts.length > 0
              ? hit.snippet_parts.map((part, pIdx) =>
                  part.match ? (
                    <mark
                      key={pIdx}
                      className="rounded bg-lauda-accent/25 px-0.5 font-semibold text-lauda-ink"
                    >
                      {part.text}
                    </mark>
                  ) : (
                    <React.Fragment key={pIdx}>{part.text}</React.Fragment>
                  ),
                )
              : <MediaFileName name={hit.work_title} />}
          </p>
        </button>
      </li>
    );
  }

  function renderTopicGroup(group: TopicGroup, gIdx: number) {
    return (
      <li
        key={group.normalized_key}
        data-testid={`topic-group-${gIdx}`}
        className="rounded-xl border border-lauda-line bg-lauda-surface/50 p-3.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-lauda-ink">{group.topic}</h3>
            {group.anchor_keyword && (
              <span className="rounded-full border border-lauda-accent/40 bg-lauda-accent/10 px-2 py-0.5 text-[11px] font-semibold text-lauda-accent">
                Âncora: {group.anchor_keyword}
              </span>
            )}
            {group.projects.map(proj => (
              <span
                key={proj.id}
                className="rounded-full border border-lauda-line bg-lauda-paper px-2 py-0.5 text-[11px] text-lauda-inkSoft"
              >
                {proj.name}
              </span>
            ))}
          </div>
          <span className="text-xs font-medium text-lauda-inkSoft">
            {group.work_count} trabalho(s) · {group.mention_count} menção(ões)
          </span>
        </div>
        <ul className="space-y-1.5">
          {group.mentions.map((mention, mIdx) => (
            <li key={`${mention.data_path}-${mention.start}-${mIdx}`}>
              <button
                type="button"
                data-testid={`topic-mention-${gIdx}-${mIdx}`}
                className="w-full rounded-lg border border-lauda-line bg-lauda-paper px-3 py-2 text-left text-xs transition-colors hover:border-lauda-accent"
                onClick={() => openTarget(mention.data_path, mention.output_dir, mention.start)}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-lauda-ink">
                    <MediaFileName name={mention.work_title} />
                    {mention.speaker ? ` · ${mention.speaker}` : ''}
                  </span>
                  <span className="font-mono font-semibold text-lauda-accent">
                    [{formatSearchClock(mention.start)}]
                  </span>
                </div>
                <p className="mt-1 text-lauda-inkSoft">{mention.summary || mention.excerpt}</p>
              </button>
            </li>
          ))}
        </ul>
      </li>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      aria-labelledby={titleId}
      className="w-[min(56rem,calc(100vw-2rem))] max-w-none rounded-2xl border border-lauda-line bg-lauda-paper p-0 text-lauda-ink shadow-2xl"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        // A queued close event from the previous opening must not dismiss a reopened modal.
        if (open && !dialogRef.current?.open) onClose();
      }}
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-lauda-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Search aria-hidden="true" size={18} className="text-lauda-accent" />
            <h1 id={titleId} className="text-base font-bold text-lauda-ink">
              Busca global e Mapa de Assuntos
            </h1>
          </div>
          <button
            type="button"
            className={buttonClass}
            aria-label="Fechar busca global"
            onClick={onClose}
          >
            <X aria-hidden="true" size={14} />
            Fechar
          </button>
        </div>

        <div className="border-b border-lauda-line px-5 py-2.5">
          <div
            ref={tabListRef}
            role="tablist"
            aria-label="Modo de pesquisa"
            className="flex flex-wrap gap-2"
          >
            <button
              id={`${baseId}-tab-search`}
              type="button"
              role="tab"
              aria-selected={tab === 'search'}
              aria-controls={`${baseId}-panel-search`}
              tabIndex={tab === 'search' ? 0 : -1}
              className={`${buttonClass} ${tab === 'search' ? '!border-lauda-accent !bg-lauda-accent/10' : ''}`}
              onClick={() => setTab('search')}
              onKeyDown={event => {
                if (handleLinearKeyNavigation(event, tabListRef.current, 'button', 'horizontal')) {
                  setTab(tab === 'search' ? 'topics' : 'search');
                }
              }}
            >
              <Search aria-hidden="true" size={14} />
              Busca instantânea
            </button>
            <button
              id={`${baseId}-tab-topics`}
              type="button"
              role="tab"
              aria-selected={tab === 'topics'}
              aria-controls={`${baseId}-panel-topics`}
              tabIndex={tab === 'topics' ? 0 : -1}
              className={`${buttonClass} ${tab === 'topics' ? '!border-lauda-accent !bg-lauda-accent/10' : ''}`}
              onClick={() => setTab('topics')}
              onKeyDown={event => {
                if (handleLinearKeyNavigation(event, tabListRef.current, 'button', 'horizontal')) {
                  setTab(tab === 'search' ? 'topics' : 'search');
                }
              }}
            >
              <Sparkles aria-hidden="true" size={14} />
              Onde foi falado de quê (IA local)
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-5">
          {tab === 'search' && (
            <section
              id={`${baseId}-panel-search`}
              role="tabpanel"
              aria-labelledby={`${baseId}-tab-search`}
              className="space-y-4"
            >
              <div className="space-y-2.5">
                <input
                  type="search"
                  data-dialog-initial-focus
                  aria-label="Pesquisar em todas as transcrições"
                  placeholder="Buscar palavra, frase exata (&quot;como está&quot;), assunto ou keyword..."
                  className={fieldClass}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <select
                    aria-label="Filtrar busca por projeto"
                    className={`${fieldClass} !text-xs`}
                    value={projectFilter}
                    onChange={e => setProjectFilter(e.target.value)}
                  >
                    <option value="all">Todos os projetos</option>
                    <option value="__none__">Sem projeto</option>
                    {projectOptions.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filtrar busca por falante"
                    className={`${fieldClass} !text-xs`}
                    value={speakerFilter}
                    onChange={e => setSpeakerFilter(e.target.value)}
                  >
                    <option value="">Todos os falantes</option>
                    {speakerOptions.map(spk => (
                      <option key={spk} value={spk}>
                        {spk}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-xs text-lauda-inkSoft">
                    <span className="shrink-0">De:</span>
                    <input
                      type="date"
                      aria-label="Data inicial"
                      className={`${fieldClass} !py-1.5 !text-xs`}
                      value={dateFrom}
                      onChange={e => setDateFrom(e.target.value)}
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-lauda-inkSoft">
                    <span className="shrink-0">Até:</span>
                    <input
                      type="date"
                      aria-label="Data final"
                      className={`${fieldClass} !py-1.5 !text-xs`}
                      value={dateTo}
                      onChange={e => setDateTo(e.target.value)}
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-lauda-inkSoft">
                  <p role="status" data-testid="global-search-status">
                    {searching
                      ? 'Pesquisando no índice local...'
                      : searchResult
                        ? `${searchResult.total_hits} resultado(s) em ${searchResult.indexed_works} trabalho(s) · ${searchResult.elapsed_ms.toFixed(1)} ms`
                        : 'Digite para pesquisar em todas as transcrições (100% offline).'}
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => {
                        setQuery('');
                        setProjectFilter('all');
                        setSpeakerFilter('');
                        setDateFrom('');
                        setDateTo('');
                      }}
                    >
                      Limpar filtros
                    </button>
                  )}
                </div>
              </div>

              {searchError && (
                <p role="alert" className="rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs text-lauda-ink">
                  {searchError}
                </p>
              )}

              {searchResult && searchResult.hits.length > 0 ? (
                <ul className="space-y-2.5" aria-label="Resultados da busca global">
                  {searchResult.hits.map((hit, idx) => renderHit(hit, idx))}
                </ul>
              ) : (
                !searching &&
                searchResult && (
                  <div className={`${cardClass} text-center text-xs text-lauda-inkSoft`}>
                    <p>
                      {searchResult.indexed_works === 0
                        ? 'Nenhum trabalho transcrito encontrado ainda nas pastas conhecidas.'
                        : 'Nenhum trecho corresponde aos critérios informados.'}
                    </p>
                  </div>
                )
              )}
            </section>
          )}

          {tab === 'topics' && (
            <section
              id={`${baseId}-panel-topics`}
              role="tabpanel"
              aria-labelledby={`${baseId}-tab-topics`}
              className="space-y-4"
            >
              <div className="rounded-xl border border-lauda-line bg-lauda-surface/50 p-3.5 space-y-3 text-xs">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-48 flex-1 space-y-1">
                    <span className="block font-semibold text-lauda-ink">
                      Modelo de texto dedicado (Ollama local)
                    </span>
                    <input
                      list={modelListId}
                      aria-label="Modelo de texto dedicado para mapa de assuntos"
                      placeholder="Automático (modelo leve instalado)"
                      className={`${fieldClass} !py-1.5 !text-xs`}
                      value={topicModel}
                      onChange={e => setTopicModel(e.target.value)}
                    />
                  </label>
                  <datalist id={modelListId}>
                    {installedOllamaModels.map(m => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                  <label className="inline-flex items-center gap-1.5 py-1.5 text-xs text-lauda-inkSoft">
                    <input
                      type="checkbox"
                      checked={forceRemap}
                      onChange={e => setForceRemap(e.target.checked)}
                    />
                    Reprocessar todos
                  </label>
                  <button
                    type="button"
                    className={primaryClass}
                    disabled={busy}
                    onClick={() => void handleGenerateTopics()}
                  >
                    <Sparkles aria-hidden="true" size={14} />
                    Gerar / Atualizar mapa
                  </button>
                </div>
                <p className="text-[11px] text-lauda-inkSoft">
                  Lê apenas as transcrições salvas (sem vídeo nem Whisper), usa keywords dos Projetos como âncoras e não baixa modelos automaticamente.
                  {busy ? ' Aguarde a fila ou operação ativa concluir para executar.' : ''}
                </p>
              </div>

              {mappingError && (
                <div role="alert" className="rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs text-lauda-ink">
                  {mappingError}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <input
                  type="search"
                  aria-label="Filtrar assuntos mapeados"
                  placeholder="Filtrar assuntos ou reuniões..."
                  className={`${fieldClass} min-w-44 flex-1 !py-1.5 !text-xs`}
                  value={topicQuery}
                  onChange={e => setTopicQuery(e.target.value)}
                />
                <select
                  aria-label="Filtrar mapa de assuntos por projeto"
                  className={`${fieldClass} !w-auto !py-1.5 !text-xs`}
                  value={topicProjectFilter}
                  onChange={e => setTopicProjectFilter(e.target.value)}
                >
                  <option value="all">Todos os projetos</option>
                  <option value="__none__">Sem projeto</option>
                  {projectOptions.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <p role="status" className="text-xs text-lauda-inkSoft">
                {loadingTopics
                  ? 'Carregando mapa de assuntos...'
                  : topicMap
                    ? `${topicMap.topics_count} assunto(s) mapeado(s) em ${topicMap.works_count} trabalho(s)${topicMap.model ? ` · Modelo: ${topicMap.model}` : ''}`
                    : 'Mapa de assuntos ainda não gerado.'}
              </p>

              {topicMap && topicMap.topics.length > 0 ? (
                <ul className="space-y-3" aria-label="Assuntos mapeados entre trabalhos">
                  {topicMap.topics.map((group, idx) => renderTopicGroup(group, idx))}
                </ul>
              ) : (
                !loadingTopics && (
                  <div className={`${cardClass} text-center text-xs text-lauda-inkSoft`}>
                    <p>
                      Nenhum assunto mapeado ainda. Clique em <strong>Gerar / Atualizar mapa</strong> quando desejar analisar suas transcrições com o modelo de texto local.
                    </p>
                  </div>
                )
              )}
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
};
