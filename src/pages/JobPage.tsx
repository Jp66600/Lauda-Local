import React, { useEffect, useId, useRef, useState } from 'react';
import { OpenFolderButton } from '../components/ActionButtons';
import { Play, Plus, FolderOpen, FileAudio, X, Users, Download } from 'lucide-react';
import type { MediaInputInfo } from '../../electron/contracts';
import { MODEL_LABELS, formatMediaSize } from '../jobGoals';
import type { HardwareInfo, JobOptions, VideoCapabilities, VideoPreset } from '../types';
import { asrBadgeClass, describeAsrBanner, evaluateOllamaModelFit, ollamaFitBadgeClass } from '../hardwareCompatibility';
import { AsrGpuHelp } from '../components/AsrGpuHelp';
import { api, useDesktop, defaults, Field, Toggle, fieldClass, cardClass, buttonClass, iconButtonClass, primaryClass } from '../desktop';
import { handleLinearKeyNavigation, scrollWithin } from '../accessibility';
import { QueuePanel } from '../components/QueuePanel';
import { WatchFoldersPanel } from '../components/WatchFoldersPanel';
import { MediaFileName } from '../components/MediaFileName';
import { EnvironmentPanel } from '../components/EnvironmentPanel';
import { captureMeeting, useVoiceLibrary } from '../voiceProfiles';
import { captureProject, useProjectLibrary } from '../projects';
import { TRANSLATION_LANGUAGES, type TranslationLanguage, type TranslationMode } from '../../electron/subtitle-translation';
import { SummaryStyleSelect } from '../components/SummaryStyleSelect';
import { resolveStyleChoice, styleChoice, useSummaryTemplates } from '../summaryTemplates';
import { formPlan, OutputPlanPicker, withPlan } from '../components/OutputPlanPicker';
import { VideoSubtitleStylePanel } from '../components/VideoSubtitleStylePanel';
import { normalizeSpeakerHintsList, speakerHintsListError } from '../components/queueState';
import { SpeakerHintsListEditor, type SpeakerHintRow } from '../components/SpeakerHintsListEditor';
import { DEFAULT_VIDEO_STYLE } from '../../electron/video-style';
import { describePending, describeTextModelReadiness, describeTranscriptionReadiness, modelSelectionKey, TEXT_MODEL_ROLE, TRANSCRIPTION_ROLE } from '../modelReadiness';
import { ModelReadinessStatus } from '../components/ModelReadinessStatus';
import { TextModelWeightNotice } from '../components/TextModelWeightNotice';
import { formatGb } from '../format';

import { AdvancedOptionsNotice } from '../components/UiModeSelector';

const models = ['tiny','base','small','medium','large-v3-turbo','large-v3','distil-large-v3'];

export const JobPage: React.FC = () => {
  const desktop = useDesktop();
  const advanced = desktop.prefs.ui_mode === 'advanced';
  const voices = useVoiceLibrary();
  const projects = useProjectLibrary();
  const summaryTemplates = useSummaryTemplates();
  const [presetId, setPresetId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [fileSpeakers, setFileSpeakers] = useState<Record<string, { hints: SpeakerHintRow[]; presetId: string; projectId?: string }>>({});
  const [openSpeakerFile, setOpenSpeakerFile] = useState<string | null>(null);
  const [form, setForm] = useState<JobOptions>(() => { const initial: JobOptions = { ...defaults.options, input_path: '', output_dir: '', model: 'small', language: 'auto', device: 'auto', compute_type: 'auto', beam_size: 5, temperature: 0, diarize: false, summarize: false, visual: false, subtitle_density: 'equilibrada' }; return withPlan(initial, formPlan(initial)); });
  const [fileInfo, setFileInfo] = useState<Record<string, MediaInputInfo>>({});
  const queueRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(false);
  const [adding, setAdding] = useState(false);
  const [videoCaps, setVideoCaps] = useState<VideoCapabilities | null>(null);
  const [videoPresets, setVideoPresets] = useState<VideoPreset[]>([]);
  const [videoLayoutValid, setVideoLayoutValid] = useState(true);
  const [videoLayoutError, setVideoLayoutError] = useState('');
  const [hardwareResult, setHardwareResult] = useState<{ key: string; info: HardwareInfo | null } | null>(null);
  const [envRefreshToken, setEnvRefreshToken] = useState(0);
  // Verificação pedida ou tarefa concluída: o status anterior pode ter deixado de valer.
  const [envResetToken, setEnvResetToken] = useState(0);
  const [envChecking, setEnvChecking] = useState(true);
  const environmentRef = useRef<HTMLDivElement>(null);
  const formId = useId();
  const actionHintId = useId();
  const hydrated = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const selectedListRef = useRef<HTMLUListElement | null>(null);
  const outputDirId = useId();
  const outputDirHintId = useId();

  useEffect(() => {
    if (hydrated.current || !desktop.outputDir) return;
    // O snapshot com vetores pertence só ao item da fila; preferências guardam o id escolhido.
    const { meeting_preset: legacyPreset, ...saved } = desktop.prefs.options;
    // Migração: preferências antigas só têm write_*; o plano nasce deles.
    setForm(old => { const merged = { ...old, ...saved, output_plan: saved.output_plan }; return withPlan(merged, formPlan(merged)); });
    setPresetId(desktop.prefs.meeting_preset_id || legacyPreset?.id || '');
    setProjectId(desktop.prefs.project_id || '');
    hydrated.current = true;
  }, [desktop.prefs, desktop.outputDir]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.laudaAPI?.videoAction) return;
    let active = true;
    void api().videoAction({ op: 'capabilities' }).then(res => {
      if (!active) return;
      if (res.capabilities) setVideoCaps(res.capabilities as VideoCapabilities);
      if (Array.isArray(res.presets)) setVideoPresets(res.presets as VideoPreset[]);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const update = <K extends keyof JobOptions,>(key: K, value: JobOptions[K]) => {
    setForm(old => ({ ...old, [key]: value }));
  };
  useEffect(() => {
    if (!desktop.focusQueueToken) return;
    requestAnimationFrame(() => {
      scrollWithin(queueRef.current, document.getElementById('main-content'), 'start');
      queueRef.current?.focus({ preventScroll: true });
    });
  }, [desktop.focusQueueToken]);
  useEffect(() => {
    const incoming = desktop.incomingMedia;
    if (!incoming?.paths.length) return;
    setFiles(old => [...new Set([...old, ...incoming.paths])]);
    desktop.clearIncomingMedia?.(incoming.token);
  }, [desktop.incomingMedia, desktop.clearIncomingMedia]);
  useEffect(() => {
    let current = true;
    if (files.length && window.laudaAPI?.getMediaInfo) void api().getMediaInfo(files).then(items => {
      if (current) setFileInfo(Object.fromEntries(items.map(item => [item.path, item])));
    }).catch(desktop.error);
    return () => { current = false; };
  }, [files]);
  async function addPaths(paths: string[]) {
    try { const found = await api().mediaFromPaths(paths); setFiles(old => [...new Set([...old, ...found])]); if (!found.length && paths.length) desktop.error('Nenhum arquivo de áudio ou vídeo encontrado na pasta.'); }
    catch (error) { desktop.error(error); }
  }
  async function selectFiles() { try { await addPaths(await api().selectFiles()); } catch (error) { desktop.error(error); } }
  async function selectFolder() { try { const folder = await api().selectFolder(); if (folder) await addPaths([folder]); } catch (error) { desktop.error(error); } }
  async function chooseOutput() { try { const folder = await api().selectFolder(); if (folder) update('output_dir', folder); } catch (error) { desktop.error(error); } }
  const plan = formPlan(form);
  const videoEntry = plan.find(entry => entry.content === 'video');
  const wantsVideo = Boolean(videoEntry);
  const environmentOptions = { ...form, input_path: undefined, output_dir: form.output_dir || desktop.outputDir || undefined, limits: desktop.prefs.limits, ollama_model: desktop.prefs.ollama_model, ollama_think: desktop.prefs.ollama_think };
  const environmentKey = `${modelSelectionKey(environmentOptions)}#${envResetToken}`;
  const hwInfo = hardwareResult?.key === environmentKey ? hardwareResult.info : null;
  const asrCompat = hwInfo?.asr_compatibility;
  const selectedAsr = asrCompat?.models.find(item => item.model === form.model);
  const asrBanner = describeAsrBanner(selectedAsr, asrCompat, form);
  const ollamaRecs = hwInfo?.ollama_recommendations;
  const activeOllamaModel = desktop.prefs.ollama_model || 'qwen3:14b';
  const asrStatus = describeTranscriptionReadiness(selectedAsr, hwInfo?.environment, form);
  const ollamaDiagnosis = hwInfo?.environment?.ollama;
  const ollamaStatus = describeTextModelReadiness(activeOllamaModel, ollamaDiagnosis, form);
  const wantsTextModel = Boolean(form.summarize || form.auto_title || form.ai_file_naming || form.subtitle_translation);
  // Turbo e distil só transcrevem: com translate devolveriam o idioma original.
  const audioTranslationBlocked = Boolean(form.asr_translate && /turbo|distil/i.test(form.model));
  const ollamaFit = evaluateOllamaModelFit(activeOllamaModel, ollamaRecs, {
    cpuOnly: form.processing_profile === 'cpu_only' || form.ollama_device === 'cpu',
  });
  const selectedProject = projects.library.projects.find(p => p.id === projectId) || null;
  async function installSelectedAsr() {
    if (!selectedAsr) return;
    const kind = selectedAsr.engine === 'vulkan' ? 'asr-vulkan' : selectedAsr.engine === 'onnx' ? 'asr-onnx' : 'asr-ctranslate2';
    const result = await desktop.runTask('install-model', {
      kind,
      model: selectedAsr.model,
      options: environmentOptions,
      download_limits: desktop.prefs.download_limits,
    });
    if (result.ok) {
      desktop.notify(String(result.message || `Modelo ${selectedAsr.model} instalado.`));
    } else if (result.cancelled) {
      desktop.notify(String(result.message || 'Download cancelado.'));
    }
    setEnvResetToken(value => value + 1);
  }
  async function installSelectedTextModel() {
    await desktop.runTask('install-model', { kind: 'ollama', model: activeOllamaModel, options: environmentOptions, download_limits: desktop.prefs.download_limits });
    setEnvResetToken(value => value + 1);
  }
  useEffect(() => {
    const refresh = () => setEnvRefreshToken(value => value + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  useEffect(() => {
    if (!desktop.task) setEnvResetToken(value => value + 1);
  }, [desktop.task]);
  function handleProjectSelect(nextProjectId: string) {
    setProjectId(nextProjectId);
    const chosen = projects.library.projects.find(p => p.id === nextProjectId);
    if (chosen?.meeting_preset_id && voices.library.presets.some(p => p.id === chosen.meeting_preset_id)) {
      setPresetId(chosen.meeting_preset_id);
    }
  }
  async function enqueue(start: boolean) {
    if (!files.length || !formRef.current?.reportValidity()) return;
    for (const file of files) {
      const error = speakerHintsListError((fileSpeakers[file]?.hints ?? []).map(row => row.value));
      if (error) { desktop.error(error); setOpenSpeakerFile(file); return; }
    }
    if (!plan.length) { desktop.error('Escolha ao menos uma saída para processar.'); return; }
    if (wantsVideo && !videoLayoutValid) {
      desktop.error(videoLayoutError || 'Ajuste o estilo do vídeo legendado antes de iniciar.');
      return;
    }
    setAdding(true);
    try {
      const needsVoiceLib = Boolean(
        (form.diarize && presetId) ||
        files.some(input_path => {
          const ov = fileSpeakers[input_path];
          return Boolean(ov?.presetId && ov.presetId !== '__none__');
        }),
      );
      const needsProjectLib = Boolean(
        projectId ||
        files.some(input_path => {
          const ov = fileSpeakers[input_path];
          return Boolean(ov?.projectId && ov.projectId !== '__none__');
        }),
      );
      const voiceLib = needsVoiceLib ? await voices.refresh() : null;
      const projectLib = needsProjectLib ? await projects.refresh() : null;
      // O template pode ter sido editado ou excluído em Configurações: cada item leva a cópia de agora.
      const summaryStyle = form.summary_template
        ? form.summarize
          ? resolveStyleChoice(styleChoice(form.summary_style, form.summary_template), await summaryTemplates.refresh())
          : { summary_template: null }
        : {};
      const payloads = files.map(input_path => {
        const override = fileSpeakers[input_path];
        const hints = normalizeSpeakerHintsList((override?.hints ?? []).map(row => row.value));
        const chosenPresetId = override?.presetId === '__none__'
          ? ''
          : (override?.presetId || (form.diarize ? presetId : ''));
        const itemPreset = chosenPresetId && voiceLib ? captureMeeting(voiceLib, chosenPresetId) : null;
        const chosenProjectId = override?.projectId === '__none__'
          ? ''
          : (override?.projectId || projectId);
        const itemProject = chosenProjectId && projectLib ? captureProject(projectLib, chosenProjectId) : null;
        return {
          ...form,
          speaker_hints: hints.length ? hints : null,
          meeting_preset: itemPreset,
          project_snapshot: itemProject,
          ...summaryStyle,
          input_path,
          limits: desktop.prefs.limits,
        };
      });
      await desktop.save({ options: { ...form, meeting_preset: null, input_path: undefined }, meeting_preset_id: presetId });
      if (projectId !== (desktop.prefs.project_id || '')) {
        await desktop.save({ project_id: projectId });
      }
      await api().enqueueJobs(payloads);
      setFiles([]);
      setFileSpeakers({});
      setOpenSpeakerFile(null);
      if (start) await api().startQueue();
      requestAnimationFrame(() => { scrollWithin(queueRef.current, document.getElementById('main-content'), 'start'); queueRef.current?.focus({ preventScroll: true }); });
    } catch (error) { desktop.error(error); }
    finally { setAdding(false); }
  }
  async function chooseTextModel(model: string) {
    try { await desktop.save({ ollama_model: model }); desktop.notify(`Modelo de texto alterado para ${model}.`); }
    catch (error) { desktop.error(error); }
  }
  const pendingCount = describePending(hwInfo?.environment).length;
  const textModelSizeGb = ollamaRecs?.catalog.find(item => item.model === activeOllamaModel)?.size_gb;
  const actionHint = !files.length ? 'Selecione arquivos para começar.'
    : !plan.length ? 'Escolha ao menos uma saída.'
      : wantsVideo && !videoLayoutValid ? 'Ajuste o estilo do vídeo legendado.'
        : audioTranslationBlocked ? 'Escolha outro modelo para transcrever direto em inglês.'
        : `${files.length} ${files.length === 1 ? 'arquivo' : 'arquivos'} · ${plan.length} ${plan.length === 1 ? 'saída' : 'saídas'}`;
  const disabled = Boolean(desktop.task) || adding || audioTranslationBlocked || (wantsVideo && !videoLayoutValid);
  return <div className="mx-auto max-w-6xl space-y-3">
    <AdvancedOptionsNotice options={form} />
    <section aria-label="Selecionar arquivos para a fila" onDragOver={event => { event.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); setDrag(false); const paths = [...event.dataTransfer.files].map(file => api().getPathForFile(file)).filter(Boolean); void addPaths(paths); }} className={`rounded-xl border-2 border-dashed p-4 text-center ${drag ? 'border-lauda-accent bg-lauda-accent/10' : 'border-lauda-line bg-lauda-surface'}`}>
      <FileAudio aria-hidden="true" className="mx-auto mb-1 text-lauda-accent" size={24} /><h2 className="font-bold">Arraste arquivos ou uma pasta de áudio e vídeo</h2><p className="mt-1 text-xs text-lauda-inkSoft">Áudio e vídeo, processados neste computador.</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2"><button type="button" className={buttonClass} onClick={() => void selectFiles()}><Plus aria-hidden="true" size={14} />Selecionar arquivos</button><button type="button" className={buttonClass} onClick={() => void selectFolder()}><FolderOpen aria-hidden="true" size={14} />Adicionar pasta</button></div>
    </section>
    {files.length > 0 && <section aria-label="Arquivos selecionados para enfileirar" className={cardClass}><div className="flex flex-wrap items-center justify-between gap-2 text-xs"><strong role="status">{files.length} arquivo(s) selecionado(s)</strong><button type="button" className={buttonClass} onClick={() => { setFiles([]); setFileSpeakers({}); setOpenSpeakerFile(null); }}>Limpar lista de arquivos</button></div><ul ref={selectedListRef} className={`${openSpeakerFile ? 'max-h-72' : 'max-h-24'} overflow-auto divide-y divide-lauda-line`}>{files.map(file => {
      const baseName = file.split(/[\\/]/).pop() || file;
      const ov = fileSpeakers[file] ?? { hints: [], presetId: '', projectId: '' };
      const parsedHints = normalizeSpeakerHintsList(ov.hints.map(row => row.value));
      const hasCustomSpeakers = parsedHints.length > 0 || Boolean(ov.presetId) || Boolean(ov.projectId);
      const isOpen = openSpeakerFile === file;
      return <li className="py-2 text-xs space-y-2" key={file}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <MediaFileName name={baseName} title={file} truncate className="block select-text" />
            <span className="text-lauda-inkSoft">
              {fileInfo[file]?.kind || (/\.(mp3|wav|m4a|flac|aac|ogg|opus|wma|aiff|aif)$/i.test(file) ? 'Áudio' : 'Vídeo')} · {formatMediaSize(fileInfo[file]?.sizeBytes)}
              {hasCustomSpeakers ? ` · ${parsedHints.length ? `${parsedHints.length} falante(s)` : ov.projectId ? 'Personalizado' : 'Preset próprio'}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-expanded={isOpen}
              aria-label={`Falantes deste vídeo para ${baseName}`}
              className={`${buttonClass} ${isOpen || hasCustomSpeakers ? '!border-lauda-accent !text-lauda-accent' : ''}`}
              onClick={() => setOpenSpeakerFile(cur => (cur === file ? null : file))}
            >
              <Users aria-hidden="true" size={13} />
              Falantes deste vídeo
            </button>
            <button
              type="button"
              className={iconButtonClass}
              aria-label={`Remover ${baseName}`}
              title={`Remover ${baseName}`}
              onKeyDown={event => handleLinearKeyNavigation(event, selectedListRef.current, 'button', 'vertical')}
              onClick={() => {
                setFiles(old => old.filter(value => value !== file));
                setFileSpeakers(old => { const next = { ...old }; delete next[file]; return next; });
                if (openSpeakerFile === file) setOpenSpeakerFile(null);
              }}
            >
              <X aria-hidden="true" size={14} />
            </button>
          </div>
        </div>
        {isOpen && (
          <div className="rounded-lg border border-lauda-line bg-lauda-surface/70 p-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <SpeakerHintsListEditor label={<>Falantes esperados (<MediaFileName name={baseName} />)</>} context={baseName} rows={ov.hints}
              onChange={hints => setFileSpeakers(old => ({ ...old, [file]: { ...ov, hints } }))} disabled={adding} />
            <Field label={<>Preset de voz (<MediaFileName name={baseName} />)</>} hint="Opcional; sobrescreve o preset global somente neste vídeo.">
              <select
                aria-label={`Preset de voz de ${baseName}`}
                className={`${fieldClass} !py-1.5 !text-xs`}
                value={ov.presetId}
                onChange={event => {
                  const val = event.target.value;
                  setFileSpeakers(old => ({ ...old, [file]: { ...ov, presetId: val } }));
                }}
              >
                <option value="">Usar padrão selecionado abaixo</option>
                <option value="__none__">Sem preset neste vídeo</option>
                {voices.library.presets.map(preset => (
                  <option key={preset.id} value={preset.id}>{preset.name}</option>
                ))}
              </select>
            </Field>
            <Field label={<>Projeto (<MediaFileName name={baseName} />)</>} hint="Opcional; sobrescreve o projeto global somente neste arquivo.">
              <select
                aria-label={`Projeto de ${baseName}`}
                className={`${fieldClass} !py-1.5 !text-xs`}
                value={ov.projectId || ''}
                onChange={event => {
                  const val = event.target.value;
                  const proj = projects.library.projects.find(p => p.id === val);
                  const nextPreset = !ov.presetId && proj?.meeting_preset_id && voices.library.presets.some(p => p.id === proj.meeting_preset_id)
                    ? proj.meeting_preset_id
                    : ov.presetId;
                  setFileSpeakers(old => ({ ...old, [file]: { ...ov, projectId: val, presetId: nextPreset } }));
                }}
              >
                <option value="">Usar projeto selecionado abaixo</option>
                <option value="__none__">Sem projeto neste arquivo</option>
                {projects.library.projects.map(proj => (
                  <option key={proj.id} value={proj.id}>{proj.name}</option>
                ))}
              </select>
            </Field>
          </div>
        )}
      </li>;
    })}</ul></section>}
    <section className="rounded-xl border border-lauda-line bg-lauda-paper p-3" aria-label="Escolher saídas do trabalho">
      <OutputPlanPicker title="O que você quer fazer?" form={form}
        onChange={next => setForm(old => withPlan(old, next))}
        onToggleZip={value => update('create_zip', value)}
        onEnableFeature={feature => update(feature, true)}
        limitFormats={!advanced} compact videoProfiles={videoCaps?.profiles} selectedFiles={files}
        videoSettings={<>
          <details className="border-t border-lauda-line pt-2.5">
            <summary className="min-h-6 cursor-pointer text-xs font-semibold">
              Personalizar estilo e prévia <span className="font-normal text-lauda-inkSoft">· {form.video_style ? 'Personalizado ou preset salvo' : 'Padrão'} · {form.video_style?.font_family || DEFAULT_VIDEO_STYLE.font_family}</span>
            </summary>
            <div className="mt-3 min-w-0">
              <VideoSubtitleStylePanel
                style={form.video_style ?? DEFAULT_VIDEO_STYLE}
                onChange={nextStyle => update('video_style', nextStyle)}
                selectedFiles={files}
                density={videoEntry?.options.density ?? form.subtitle_density}
                profileId={videoEntry?.options.profile ?? 'auto'}
                outputFormat={(videoEntry?.format === 'mkv' ? 'mkv' : 'mp4')}
                capabilities={videoCaps}
                presets={videoPresets}
                onPresetsChange={setVideoPresets}
                onLayoutValidityChange={(valid, reason) => {
                  setVideoLayoutValid(valid);
                  setVideoLayoutError(reason);
                }}
              />
            </div>
          </details>
          {!videoLayoutValid && <p role="alert" className="mt-2 text-xs text-lauda-danger">{videoLayoutError} Abra Personalizar estilo e prévia para ajustar.</p>}
        </>} />
    </section>
    <form id={formId} ref={formRef} onSubmit={event => { event.preventDefault(); void enqueue(true); }} className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-sm">Como processar os arquivos</h2>
      </div>
      <div ref={environmentRef} tabIndex={-1} className="flex flex-wrap items-start justify-between gap-2">
        <EnvironmentPanel compact refreshToken={envRefreshToken} selectionKey={environmentKey} onLoadingChange={setEnvChecking} options={environmentOptions} advanced={advanced} onHardwareInfo={(info, key) => setHardwareResult({ info, key })} />
        {!!desktop.queue.items.length && <button type="button" className={buttonClass} onClick={() => { scrollWithin(queueRef.current, document.getElementById('main-content'), 'start'); queueRef.current?.focus({ preventScroll: true }); }}>Ver fila ({desktop.queue.items.length}){desktop.queue.running ? ' · Em andamento' : desktop.queue.paused ? ' · Pausada' : ''}</button>}
      </div>
      <Field label="Pasta de saída" inputId={outputDirId} hintId={outputDirHintId} hint="Uma pasta para cada trabalho."><div className="flex flex-wrap gap-2"><input id={outputDirId} aria-describedby={outputDirHintId} required className={`${fieldClass} min-w-0 flex-1 !w-auto`} value={form.output_dir} onChange={event => update('output_dir', event.target.value)} /><button type="button" className={buttonClass} onClick={() => void chooseOutput()}><FolderOpen aria-hidden="true" size={16} />Alterar</button><OpenFolderButton path={form.output_dir || desktop.outputDir} /></div></Field>
      <div className="rounded-lg border border-lauda-line bg-lauda-surface/40 p-3 space-y-2" aria-label="Projeto e glossário">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-52 flex-1">
            <Field
              label="Projeto"
              hint={selectedProject
                ? `${selectedProject.keywords.length} ${selectedProject.keywords.length === 1 ? 'termo' : 'termos'} · ${selectedProject.replacements.length} ${selectedProject.replacements.length === 1 ? 'correção' : 'correções'}${selectedProject.meeting_preset_id ? ' · preset vinculado' : ''}`
                : 'Opcional. Ajuda a reconhecer nomes e termos do projeto, marca onde aparecem e oferece suas correções no editor.'}
            >
              <select aria-label="Projeto" className={fieldClass} value={projectId} onChange={e => handleProjectSelect(e.target.value)}>
                <option value="">Sem projeto</option>
                {projectId && !projects.library.projects.some(p => p.id === projectId) && (
                  <option value={projectId}>Projeto indisponível — atualize a lista</option>
                )}
                {projects.library.projects.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <button type="button" className={buttonClass} disabled={projects.loading} onClick={() => void projects.refresh().catch(desktop.error)}>Atualizar projetos</button>
          {desktop.navigate && <button type="button" className={buttonClass} onClick={() => desktop.openSettings ? desktop.openSettings('projects') : desktop.navigate?.('settings')}>Gerenciar projetos</button>}
        </div>
        {selectedProject && selectedProject.keywords.length > 0 && (
          <p className="text-[11px] text-lauda-inkSoft">
            Termos: {selectedProject.keywords.slice(0, 8).join(', ')}{selectedProject.keywords.length > 8 ? ` (+${selectedProject.keywords.length - 8})` : ''}
          </p>
        )}
        {projects.error && <p role="alert" className="text-xs text-lauda-danger">{projects.error}</p>}
      </div>
      <div className="rounded-lg border border-lauda-line bg-lauda-surface/40 p-3 space-y-3" aria-label="Transcrição (Whisper)">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-lauda-ink">1. Modelo de Transcrição (obrigatório · Whisper)</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedAsr && (
              <>
                <span data-testid="asr-device-badge" className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${asrBadgeClass(selectedAsr.expected_device)}`}>{selectedAsr.expected_device === 'cpu' ? 'Somente CPU' : selectedAsr.device_badge}</span>
                {asrStatus.state === 'download' && (
                  <button
                    type="button"
                    aria-label={`Baixar modelo ${selectedAsr.model}`}
                    className={buttonClass}
                    disabled={!!desktop.task || !!desktop.queue.activeId || desktop.queue.running}
                    onClick={() => void installSelectedAsr()}
                  >
                    <Download aria-hidden="true" size={13} />
                    Baixar modelo
                  </button>
                )}
              </>
            )}
            {desktop.navigate && (
              <button type="button" className={buttonClass} onClick={() => desktop.openSettings ? desktop.openSettings('models') : desktop.navigate?.('settings')}>
                Gerenciar modelos
              </button>
            )}
          </div>
        </div>
        <p className="text-xs text-lauda-inkSoft">{TRANSCRIPTION_ROLE}</p>
        <ModelReadinessStatus status={asrStatus} testId="asr-model-status" checking={envChecking} />
        {asrStatus.state === 'incompatible' && <button type="button" className={buttonClass} onClick={() => update('device', 'cpu')}>Usar processador (CPU)</button>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => setEnvResetToken(value => value + 1)}>Verificar modelos novamente</button>
          {!advanced && form.device === 'cpu' && form.processing_profile !== 'cpu_only' && <button type="button" className={buttonClass} onClick={() => update('device', 'auto')}>Voltar à escolha automática</button>}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Qualidade da transcrição" hint={advanced && selectedAsr ? `Modelo: ${form.model} · ${selectedAsr.device_badge} (~${selectedAsr.est_ram_gb} GB RAM)` : `Modelo: ${form.model}`}><select aria-label="Qualidade da transcrição" className={fieldClass} value={form.model} onChange={event => update('model', event.target.value)}>{models.map(model => { const entry = asrCompat?.models.find(item => item.model === model); return <option key={model} value={model}>{MODEL_LABELS[model]} ({model}){advanced && entry ? ` — ${entry.device_badge}` : ''}</option>; })}</select></Field>
          <Field label="Idioma"><select className={fieldClass} value={form.language || 'auto'} onChange={event => update('language', event.target.value)}>{[['auto','Detectar automaticamente'],['pt','Português'],['en','Inglês'],['es','Espanhol'],['fr','Francês'],['de','Alemão'],['it','Italiano']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        </div>
        {advanced && asrBanner?.showBanner && (
          <div role="status" data-testid="asr-compatibility-banner" className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${asrBanner.tone === 'warning' ? 'border-amber-600/40 bg-amber-500/10' : 'border-lauda-line bg-lauda-paper'}`}>
            <p className="min-w-0 flex-1 text-lauda-ink">{asrBanner.message}</p>
            <div className="flex flex-wrap gap-2">
              {asrBanner.switchTarget && asrBanner.switchLabel && <button type="button" className={buttonClass} onClick={() => update('model', asrBanner.switchTarget!)}>{asrBanner.switchLabel}</button>}
              {asrBanner.secondaryTarget && asrBanner.secondaryLabel && <button type="button" className={buttonClass} onClick={() => update('model', asrBanner.secondaryTarget!)}>{asrBanner.secondaryLabel}</button>}
              {asrBanner.showLimitsShortcut && desktop.navigate && <button type="button" className={buttonClass} onClick={() => desktop.navigate?.('limits')}>Abrir Desempenho</button>}
            </div>
          </div>
        )}
        {advanced && (selectedAsr?.vulkan_supported || selectedAsr?.gpu_state === 'setup_required') && form.processing_profile !== 'cpu_only' && form.device !== 'cpu' && <div className="space-y-2" aria-label="Alternativas de aceleração ASR">
          <p className="text-xs text-lauda-inkSoft">Vulkan · VRAM estimada ~{selectedAsr.vulkan_vram_gb} GB. No modo Automático, o Lauda usa Vulkan em AMD/Intel quando o motor e os pesos estão preparados e cabem nos limites de memória.</p>
          {selectedAsr.gpu_action === 'select_vulkan' && <button type="button" className={buttonClass} onClick={() => update('device', 'vulkan')}>Usar GPU Vulkan</button>}
          {selectedAsr.gpu_action === 'download_vulkan' && <button type="button" className={buttonClass} disabled={!!desktop.task || desktop.queue.running} onClick={() => { void desktop.runTask('install-model', { kind: 'asr-vulkan', model: form.model, options: desktop.prefs.options }).then(() => setEnvResetToken(value => value + 1)); }}>Baixar pesos GGML Vulkan</button>}
          <AsrGpuHelp modelsDir={form.models_dir || desktop.prefs.options.models_dir} />
        </div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Toggle label="Identificar quem fala" checked={form.diarize} onChange={value => update('diarize', value)} hint="Separa a transcrição por voz." />
          <Toggle label="Cenas e miniaturas" checked={form.visual} onChange={value => update('visual', value)} hint="Análise visual leve para arquivos de vídeo." />
          <Toggle label="Mover o arquivo original" checked={!!form.move_original} onChange={value => update('move_original', value)} hint="Depois das saídas prontas, leva a mídia para a pasta do trabalho." />
          {advanced && <Toggle label="Marcar tempo de cada palavra" checked={!!form.word_timestamps} onChange={value => update('word_timestamps', value)} hint="Vulkan oferece tempos experimentais por palavra; DirectML não entrega esse recurso." />}
        </div>
      </div>
      <div className="rounded-lg border border-lauda-line bg-lauda-surface/40 p-3 space-y-3" aria-label="Resumo e título (Ollama)">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-lauda-ink">2. Modelo de Resumo, Títulos e Busca Inteligente (opcional · Ollama)</span>
            <span className="rounded-full border border-lauda-line bg-lauda-paper px-2 py-0.5 text-[11px] font-semibold">{activeOllamaModel}</span>
            {advanced && wantsTextModel && ollamaStatus.state === 'ready' && ollamaFit && <span data-testid="ollama-fit-badge" className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ollamaFitBadgeClass(ollamaFit.fit)}`}>Estimativa de memória: {ollamaFit.fit}</span>}
          </div>
          {desktop.navigate && <button type="button" className={buttonClass} onClick={() => desktop.openSettings ? desktop.openSettings('ollama') : desktop.navigate?.('settings')}>Configurar modelo de texto</button>}
        </div>
        <p className="text-xs text-lauda-inkSoft">{TEXT_MODEL_ROLE}</p>
        {wantsTextModel ? <>
          <ModelReadinessStatus status={ollamaStatus} testId="ollama-model-status" checking={envChecking} />
          {!advanced && <TextModelWeightNotice model={activeOllamaModel} fit={ollamaFit} recommendations={ollamaRecs} onUseRecommended={value => void chooseTextModel(value)} />}
          <div className="flex flex-wrap items-center gap-2">
          {ollamaStatus.state === 'download' && <button type="button" className={buttonClass} disabled={!!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void installSelectedTextModel()}><Download aria-hidden="true" size={13} />Baixar modelo de texto {activeOllamaModel}</button>}
          {ollamaStatus.state === 'download' && textModelSizeGb != null && <span className="text-xs text-lauda-inkSoft">~{formatGb(textModelSizeGb)} de download</span>}
          {ollamaStatus.state !== 'ready' && <button type="button" className={buttonClass} onClick={() => setForm(old => ({ ...old, summarize: false, auto_title: false, ai_file_naming: false, subtitle_translation: null }))}>Continuar apenas com transcrição</button>}
          </div>
        </> : <p className="text-xs text-lauda-inkSoft">IA de texto desativada para este trabalho. A transcrição usa apenas o modelo Whisper.</p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Toggle label="Resumo com Ollama" checked={form.summarize} onChange={value => update('summarize', value)} hint="Motor separado da transcrição; usa o modelo configurado em Configurações." />
          <Toggle label="Nome da pasta pelo assunto" checked={!!form.auto_title} onChange={value => update('auto_title', value)} hint="Ollama; usa o nome do arquivo se indisponível." />
          <Toggle label="Nomear arquivos com título gerado por IA (< 15 palavras)" checked={!!form.ai_file_naming} onChange={value => update('ai_file_naming', value)} hint="Gera nomes legíveis nos arquivos visíveis mantendo o original intacto." />
        </div>
        <Field label="Estilo do resumo" hint="Orienta foco e estrutura do resumo, dos tópicos e dos itens de ação. Crie os seus em Configurações > Resumo e IA.">
          <SummaryStyleSelect label="Estilo do resumo" className="sm:max-w-xs" library={summaryTemplates.library} missing={form.summary_template}
            value={styleChoice(form.summary_style, form.summary_template)}
            onChange={value => { try { const next = resolveStyleChoice(value, summaryTemplates.library); setForm(old => ({ ...old, ...next })); } catch (error) { desktop.error(error); } }} />
        </Field>
        <Field label="Traduzir legendas depois de transcrever" hint="Usa a IA de texto e grava arquivos à parte, como nome.en.srt. As legendas originais não mudam.">
          <div className="flex flex-wrap gap-2">
            <select aria-label="Traduzir legendas depois de transcrever" className={`${fieldClass} sm:max-w-xs`} value={form.subtitle_translation?.language || ''}
              onChange={event => update('subtitle_translation', event.target.value ? { language: event.target.value as TranslationLanguage, mode: form.subtitle_translation?.mode || 'translated' } : null)}>
              <option value="">Não traduzir</option>
              {Object.entries(TRANSLATION_LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
            {form.subtitle_translation && (
              <select aria-label="Modo das legendas traduzidas" className={`${fieldClass} sm:max-w-xs`} value={form.subtitle_translation.mode}
                onChange={event => update('subtitle_translation', { ...form.subtitle_translation!, mode: event.target.value as TranslationMode })}>
                <option value="translated">Somente traduzido</option>
                <option value="bilingual">Bilíngue (original + tradução)</option>
              </select>
            )}
          </div>
        </Field>
        {advanced && wantsTextModel && ollamaFit?.warning && (
          <div role="status" data-testid="ollama-vram-warning" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-xs">
            <p className="min-w-0 flex-1 text-lauda-ink">Estimativa de memória (não confirma aceleração): {ollamaFit.warning}{ollamaRecs?.recommended_model ? ` Recomendado: ${ollamaRecs.recommended_model}.` : ''}</p>
            {desktop.navigate && <button type="button" className={buttonClass} onClick={() => desktop.openSettings ? desktop.openSettings('ollama') : desktop.navigate?.('settings')}>Escolher modelo compatível</button>}
          </div>
        )}
      </div>

      {form.diarize && (<div className="space-y-2"><Field label="Preset de reunião" hint="Escolha as pessoas desta reunião. Gerencie os presets em Configurações."><select className={fieldClass} value={presetId} onChange={e => setPresetId(e.target.value)}><option value="">Sem preset</option>{presetId && !voices.library.presets.some(p => p.id === presetId) && <option value={presetId}>Preset indisponível — atualize a lista</option>}{voices.library.presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><button type="button" className={buttonClass} disabled={voices.loading} onClick={() => void voices.refresh().catch(desktop.error)}>Atualizar presets</button>{voices.error && <p role="alert" className="text-xs">{voices.error}</p>}</div>)}
      {advanced && <details className="rounded-lg border border-lauda-line p-4"><summary className="cursor-pointer text-xs font-semibold">Opções avançadas e identificação de falantes</summary><div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">

        <Field label="Dispositivo" hint={form.processing_profile === 'cpu_only' ? 'Definido pelo perfil Somente CPU salvo em Configurações.' : undefined}><select aria-label="Dispositivo da transcrição" className={fieldClass} disabled={form.processing_profile === 'cpu_only'} value={form.processing_profile === 'cpu_only' ? 'cpu' : form.device} onChange={event => update('device', event.target.value)}><option value="auto">Automático (melhor motor pronto)</option><option value="cpu">CPU</option><option value="cuda">NVIDIA CUDA</option><option value="vulkan">GPU Vulkan (whisper.cpp configurado)</option></select></Field>
        <Field label="Precisão numérica"><select className={fieldClass} value={form.compute_type} onChange={event => update('compute_type', event.target.value)}>{['auto','int8','int8_float16','int8_float32','float16','float32'].map(value => <option key={value}>{value}</option>)}</select></Field>
        <Field label="Inferência em lote" hint="0 usa o modo sequencial, com menor uso de memória."><input className={fieldClass} type="number" min={0} max={32} value={form.batch_size || 0} onChange={event => update('batch_size', Number(event.target.value))} /></Field>
        <Field label="Beam size"><input className={fieldClass} type="number" min={1} max={20} value={form.beam_size} onChange={event => update('beam_size', Number(event.target.value))} /></Field>
        <Toggle label="Transcrever direto em inglês (Whisper)" checked={!!form.asr_translate} onChange={value => update('asr_translate', value)} hint={audioTranslationBlocked ? 'O modelo escolhido não traduz. Use tiny, base, small, medium ou large-v3.' : 'O texto no idioma falado não é gerado. Para ter os dois, use Traduzir legendas depois de transcrever.'} />
        <Toggle label="Segunda passada seletiva" checked={!!form.asr_second_pass} onChange={value => update('asr_second_pass', value)} hint="Revisa somente trechos suspeitos; compare as hipóteses na Transcrição. O texto original é preservado." />
        {form.asr_second_pass && <>
          <Field label="Modelo da segunda passada" hint="Precisa estar instalado; a revisão não baixa modelos."><select className={fieldClass} value={form.asr_review_model || ''} onChange={event => update('asr_review_model', event.target.value)}><option value="">Mesmo modelo, estratégia distinta</option>{models.map(model => <option key={model}>{model}</option>)}</select></Field>
          <Field label="Revisar abaixo de logprob"><input className={fieldClass} type="number" min={-10} max={0} step={0.1} value={form.asr_review_logprob ?? -1} onChange={event => update('asr_review_logprob', Number(event.target.value))} /></Field>
          <Field label="Revisar acima de probabilidade de silêncio"><input className={fieldClass} type="number" min={0} max={1} step={0.05} value={form.asr_review_no_speech ?? 0.6} onChange={event => update('asr_review_no_speech', Number(event.target.value))} /></Field>
          <Field label="Revisar acima de compressão"><input className={fieldClass} type="number" min={1} max={10} step={0.1} value={form.asr_review_compression ?? 2.4} onChange={event => update('asr_review_compression', Number(event.target.value))} /></Field>
        </>}
        <Field label="Temperatura"><input className={fieldClass} type="number" min={0} max={1} step={0.1} value={form.temperature} onChange={event => update('temperature', Number(event.target.value))} /></Field>
        <Field label="Motor de diarização"><select className={fieldClass} value={form.diarize_backend || 'auto'} onChange={event => update('diarize_backend', event.target.value)}><option value="auto">Automático</option><option value="ecapa">SpeechBrain ECAPA (sem token)</option><option value="pyannote">pyannote (HF_TOKEN no ambiente)</option></select></Field>
        <Field label="Falantes esperados (dica)" hint="Deixe vazio para detectar pela voz. Sem forçar, divergências são acusadas."><input className={fieldClass} type="number" min={1} max={128} value={form.num_speakers || ''} onChange={event => update('num_speakers', event.target.value ? Number(event.target.value) : null)} /></Field>
        <Field label="Mínimo esperado de falantes"><input className={fieldClass} type="number" min={1} max={128} value={form.min_speakers || ''} onChange={event => update('min_speakers', event.target.value ? Number(event.target.value) : null)} /></Field>
        <Field label="Máximo esperado de falantes"><input className={fieldClass} type="number" min={1} max={128} value={form.max_speakers || ''} onChange={event => update('max_speakers', event.target.value ? Number(event.target.value) : null)} /></Field>
        <Field label="Limiar ECAPA"><input className={fieldClass} type="number" min={0.01} max={1} step={0.01} value={form.speaker_threshold ?? 0.30} onChange={event => update('speaker_threshold', Number(event.target.value))} /></Field>
        <Toggle label="Forçar contagem de falantes" checked={!!form.force_num_speakers} onChange={value => update('force_num_speakers', value)} hint="Opt-in: força o número ou faixa informada mesmo havendo divergência acústica." />
        <Toggle label="Detectar atividade de voz (VAD)" checked={form.vad !== false} onChange={value => update('vad', value)} />
        <Toggle label="Usar texto anterior como contexto" checked={!!form.condition_on_previous_text} onChange={value => update('condition_on_previous_text', value)} hint="Pode aumentar alucinações em gravações com ruído." />
        <div className="sm:col-span-2 lg:col-span-3"><Field label="Glossário e contexto inicial"><textarea className={fieldClass} rows={2} placeholder="Nomes próprios, siglas e termos técnicos..." value={form.initial_prompt || ''} onChange={event => update('initial_prompt', event.target.value)} /></Field></div>
      </div></details>}
      <p className="text-[11px] text-lauda-inkSoft" title="Cada arquivo captura estas opções, os limites de Desempenho e o modelo Ollama ao entrar na fila. Alterações futuras só valem para novos itens.">As opções são salvas com cada item da fila.</p>
    </form>
    <div data-testid="job-action-bar" className="sticky -bottom-6 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-lauda-line bg-lauda-paper px-4 py-3 shadow-lg [@media(max-height:560px)]:static">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
        <p id={actionHintId} className="font-semibold">{actionHint}</p>
        {pendingCount > 0 && <button type="button" className={`${buttonClass} !border-amber-600/40 !bg-amber-500/10`} onClick={() => { scrollWithin(environmentRef.current, document.getElementById('main-content'), 'start'); environmentRef.current?.focus({ preventScroll: true }); }}>Ver {pendingCount} {pendingCount === 1 ? 'pendência' : 'pendências'}</button>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-describedby={actionHintId} className={buttonClass} disabled={!files.length || !plan.length || disabled} onClick={() => void enqueue(false)}><Plus aria-hidden="true" size={14} />Adicionar à fila</button>
        <button type="submit" form={formId} aria-describedby={actionHintId} className={primaryClass} disabled={!files.length || !plan.length || disabled}><Play aria-hidden="true" size={14} />Processar seleção</button>
      </div>
    </div>
    <WatchFoldersPanel compact currentOptions={form} />
    {(desktop.queue.items.length > 0 || desktop.queue.schedule || (desktop.reconciliation && desktop.reconciliation.status !== 'ok')) && <div ref={queueRef} tabIndex={-1}><QueuePanel /></div>}

  </div>;
};
