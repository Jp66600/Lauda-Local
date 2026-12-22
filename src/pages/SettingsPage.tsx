import { FilesPage } from './FilesPage';
import { WatchFoldersPanel } from '../components/WatchFoldersPanel';
import React, { useEffect, useId, useRef, useState } from 'react';
import { VoiceProfilesPanel } from '../components/VoiceProfilesPanel';
import { ProjectsPanel } from '../components/ProjectsPanel';
import { useDiscardGuard } from '../components/DiscardGuard';
import { SummaryTemplatesPanel } from '../components/SummaryTemplatesPanel';
import { ModelsManagerPanel } from '../components/ModelsManagerPanel';
import { RefreshCw, Download, Save, Trash2 } from 'lucide-react';
import type { ThinkLevel, Preferences, JobOptions, DownloadLimitsConfig } from '../types';
import { api, useDesktop, Field, Toggle, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { formatGb } from '../format';
import { evaluateOllamaModelFit, ollamaFitBadgeClass } from '../hardwareCompatibility';
import { OllamaDiagnosis, type OllamaDiagnosisData } from '../components/OllamaDiagnosis';
import { describeTextModelReadiness, TEXT_MODEL_ROLE } from '../modelReadiness';
import { OllamaServiceStatus } from '../components/OllamaServiceStatus';
import { TextModelWeightNotice } from '../components/TextModelWeightNotice';
import { ModelReadinessStatus } from '../components/ModelReadinessStatus';

import { UiModeSelector, AdvancedOptionsNotice } from '../components/UiModeSelector';

const tabs = [
  ['general', 'Geral'],
  ['ollama', 'Resumo e IA (Ollama)'],
  ['models', 'Modelos e Downloads'],
  ['voices', 'Pessoas e Vozes'],
  ['projects', 'Projetos e Glossário'],
  ['data', 'Manutenção e Dados'],
  ['watch', 'Pastas monitoradas'],
] as const;

export const SettingsPage: React.FC<{ onDirtyChange(dirty: boolean): void; initialTab?: 'general' | 'ollama' | 'models' | 'projects' }> = ({ onDirtyChange, initialTab = 'general' }) => {
  const desktop = useDesktop();
  const advanced = desktop.prefs.ui_mode === 'advanced';
  const [activeTab, setActiveTab] = useState(() => tabs.findIndex(([key]) => key === initialTab));
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tabId = useId();
  const [optionDraft, setOptionDraft] = useState<Partial<JobOptions>>({});
  const [downloadLimitsDraft, setDownloadLimitsDraft] = useState<DownloadLimitsConfig | null>(null);
  const [draft, setDraft] = useState<Partial<Pick<Preferences, 'theme' | 'ollama_model' | 'ollama_think' | 'open_folder' | 'notify_on_complete' | 'minimize_to_tray'>>>({});
  const options = { ...desktop.prefs.options, ...optionDraft };
  const [diagnosis, setDiagnosis] = useState<OllamaDiagnosisData | null>(null);
  const patch = (value: Partial<JobOptions>) => setOptionDraft(old => ({ ...old, ...value }));
  const [models, setModels] = useState<string[]>([]);
  const [available, setAvailable] = useState(false);
  const [reason, setReason] = useState('Verificando o Ollama...');
  const model = draft.ollama_model ?? (desktop.prefs.ollama_model || 'qwen3:14b');
  const setModel = (ollama_model: string) => setDraft(old => ({ ...old, ollama_model }));
  const think = draft.ollama_think ?? desktop.prefs.ollama_think ?? 'off';
  const [download, setDownload] = useState('qwen3:8b');
  const theme = draft.theme ?? desktop.prefs.theme;
  const openFolder = draft.open_folder ?? !!desktop.prefs.open_folder;
  const notifyOnComplete = draft.notify_on_complete ?? desktop.prefs.notify_on_complete !== false;
  const minimizeToTray = draft.minimize_to_tray ?? Boolean(desktop.prefs.minimize_to_tray);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [uninstallOllamaTarget, setUninstallOllamaTarget] = useState<string | null>(null);
  const ollamaDialogRef = useRef<HTMLDialogElement | null>(null);
  const ollamaDialogTitleId = useId();
  const firstCheck = useRef(false);
  const downloadId = useId();
  const downloadHintId = useId();
  const ollamaHostRef = useRef<HTMLInputElement | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  function editDestination() {
    setActiveTab(1);
    setAdvancedOpen(true);
    requestAnimationFrame(() => ollamaHostRef.current?.focus());
  }
  const canOperateOllama = available || diagnosis?.status_code === 'service_stopped';

  const savedDownloadLimits: DownloadLimitsConfig = {
    max_mb_per_sec: desktop.prefs.download_limits?.max_mb_per_sec ?? 0,
    min_free_gb: desktop.prefs.download_limits?.min_free_gb ?? 1,
    max_retries: desktop.prefs.download_limits?.max_retries ?? 2,
  };
  const effectiveDownloadLimits = downloadLimitsDraft ?? savedDownloadLimits;
  const downloadLimitsDirty =
    effectiveDownloadLimits.max_mb_per_sec !== savedDownloadLimits.max_mb_per_sec ||
    effectiveDownloadLimits.min_free_gb !== savedDownloadLimits.min_free_gb ||
    effectiveDownloadLimits.max_retries !== savedDownloadLimits.max_retries;

  const saved = {
    theme: desktop.prefs.theme,
    ollama_model: desktop.prefs.ollama_model || 'qwen3:14b',
    ollama_think: desktop.prefs.ollama_think || 'off',
    open_folder: !!desktop.prefs.open_folder,
    notify_on_complete: desktop.prefs.notify_on_complete !== false,
    minimize_to_tray: Boolean(desktop.prefs.minimize_to_tray),
  };
  const savedOptions = {
    ...desktop.prefs.options,
    create_zip: desktop.prefs.options.create_zip ?? false,
    ollama_host: desktop.prefs.options.ollama_host || '',
    processing_profile: desktop.prefs.options.processing_profile || 'auto',
    ollama_device: desktop.prefs.options.ollama_device || 'auto',
    ollama_fallback_model: desktop.prefs.options.ollama_fallback_model ?? 'qwen3:8b',
    ollama_topic_model: desktop.prefs.options.ollama_topic_model ?? '',
    ollama_allow_fallback: desktop.prefs.options.ollama_allow_fallback ?? true,
    ollama_num_ctx: desktop.prefs.options.ollama_num_ctx ?? 0,
    ollama_timeout: desktop.prefs.options.ollama_timeout ?? 0,
    ollama_title_timeout: desktop.prefs.options.ollama_title_timeout ?? 120,
    ollama_retries: desktop.prefs.options.ollama_retries ?? 0,
    ollama_unload: desktop.prefs.options.ollama_unload ?? true,
  };
  const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== saved[key as keyof typeof saved]));
  const optionChanges = Object.fromEntries(Object.entries(optionDraft).filter(([key, value]) => value !== savedOptions[key as keyof JobOptions]));
  const dirty = Object.keys(changes).length > 0 || Object.keys(optionChanges).length > 0 || downloadLimitsDirty;
  // Rascunho de pessoa, preset ou projeto: salvo no próprio formulário, mas perdido ao sair da aba.
  const [formDirty, setFormDirty] = useState(false);
  const { guard, dialog: discardDialog } = useDiscardGuard('O formulário desta aba ainda não foi salvo e será perdido ao sair dela.');
  useEffect(() => {
    onDirtyChange(dirty || formDirty);
    return () => onDirtyChange(false);
  }, [dirty, formDirty, onDirtyChange]);
  const openTab = (next: number) => guard(formDirty && next !== activeTab, () => {
    setActiveTab(next);
    tabRefs.current[next]?.focus();
  });
  useEffect(() => {
    syncModalDialog(ollamaDialogRef.current, Boolean(uninstallOllamaTarget));
  }, [uninstallOllamaTarget]);

  function discard() {
    setDraft({});
    setOptionDraft({});
    setDownloadLimitsDraft(null);
    tabRefs.current[activeTab]?.focus();
  }
  const queuedCount = desktop.queue.items.filter(item => item.status === 'pending' || item.id === desktop.queue.activeId).length;
  async function refresh() {
    setChecking(true);
    try {
      const result = await api().listOllamaModels();
      setDiagnosis(result.diagnosis || null);
      setAvailable(result.available);
      setModels(result.models);
      setReason(result.reason || (result.available ? 'Ollama disponível.' : 'Ollama indisponível.'));
    } catch (error) { setAvailable(false); setDiagnosis(null); setReason('Não foi possível verificar o Ollama. Tente novamente.'); desktop.error(error); }
    finally { setChecking(false); }
  }
  useEffect(() => {
    if (activeTab !== 1) return;
    firstCheck.current = true;
    void refresh();
  }, [activeTab, desktop.prefs.options.ollama_host]);
  async function save() {
    setSaving(true);
    try {
      await desktop.save({
        ...changes,
        ...(Object.keys(optionChanges).length ? { options: optionChanges } : {}),
        ...(downloadLimitsDirty ? { download_limits: effectiveDownloadLimits } : {}),
      });
      discard();
      desktop.notify('Configurações salvas.');
    } catch (error) { desktop.error(error); }
    finally { setSaving(false); }
  }
  async function pullModel(targetModel: string) {
    const chosen = targetModel.trim();
    if (!chosen) return;
    setDownload(chosen);
    const result = await desktop.runTask('pull-model', { model: chosen, options: desktop.prefs.options });
    if (result.ok) desktop.notify(String(result.message || 'Modelo baixado.'));
    await refresh();
  }
  async function uninstallOllamaModel(targetModel: string) {
    setUninstallOllamaTarget(null);
    const result = await desktop.runTask('uninstall-model', { kind: 'ollama', model: targetModel, options: desktop.prefs.options });
    if (result.ok) desktop.notify(String(result.message || `Modelo ${targetModel} desinstalado.`));
    await refresh();
  }
  const recs = diagnosis?.recommendations;
  const currentFit = evaluateOllamaModelFit(model, recs, {
    cpuOnly: options.processing_profile === 'cpu_only' || options.ollama_device === 'cpu',
  });
  const textModelStatus = describeTextModelReadiness(model,
    checking || !diagnosis || (options.ollama_host || '') !== (desktop.prefs.options.ollama_host || '')
      ? null : { ...diagnosis, available, models }, options);
  const panelProps = (index: number) => ({
    id: `${tabId}-panel-${tabs[index][0]}`,
    'aria-labelledby': `${tabId}-tab-${tabs[index][0]}`,
    role: 'tabpanel',
    hidden: activeTab !== index,
    tabIndex: activeTab === index ? 0 : -1,
  });
  return <div className="space-y-5">
    <div data-testid="settings-sticky-header" className="sticky -top-6 z-20 -mx-6 border-b border-lauda-line bg-lauda-canvas px-6 pt-2.5 pb-2.5">
      <div className="mx-auto max-w-4xl space-y-2">
        <div role="tablist" aria-label="Configurações" className="flex flex-wrap items-center gap-1.5">
          {tabs.map(([key, label], index) => (
            <button key={key} id={`${tabId}-tab-${key}`} type="button" role="tab"
              ref={node => { tabRefs.current[index] = node; }}
              aria-controls={`${tabId}-panel-${key}`} aria-selected={activeTab === index}
              tabIndex={activeTab === index ? 0 : -1}
              className={`${buttonClass} !px-2.5 ${activeTab === index ? '!border-lauda-accent !bg-lauda-accent/15 shadow-sm' : ''}`}
              onClick={() => openTab(index)}
              onKeyDown={event => {
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                  : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                  : event.key === 'ArrowRight' ? (index + 1) % tabs.length : null;
                if (next === null) return;
                event.preventDefault();
                openTab(next);
              }}
            >{label}</button>
          ))}
        </div>
        {dirty && ['general', 'ollama', 'models'].includes(tabs[activeTab][0]) && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-600/40 bg-lauda-paper p-2.5">
          <p role="status" className="text-xs font-semibold">{saving ? 'Salvando configurações…' : 'Alterações não salvas'}</p>
          <div className="flex gap-2">
            <button type="button" className={buttonClass} disabled={saving} onClick={discard}>Descartar</button>
            <button type="button" className={primaryClass} disabled={saving} onClick={() => void save()}><Save aria-hidden="true" size={14} />Salvar configurações</button>
          </div>
        </div>}
      </div>
    </div>
    <div className="settings-body mx-auto max-w-4xl space-y-4">
    {activeTab !== 0 && <AdvancedOptionsNotice options={options} />}
    <div {...panelProps(0)}>
      <fieldset disabled={saving} className={cardClass}>
        <legend className="sr-only">Aparência e comportamento</legend>
        <h2 className="text-sm font-bold">Aparência e comportamento</h2>
        <UiModeSelector />
        <p className="text-xs text-lauda-inkSoft">Simples mostra as escolhas essenciais. Avançada libera todos os ajustes. A troca é salva imediatamente e preserva suas opções.</p>
        <AdvancedOptionsNotice options={options} />
        <Field label="Tema"><select className={fieldClass} value={theme} onChange={event => setDraft(old => ({ ...old, theme: event.target.value as Preferences['theme'] }))}><option value="auto">Acompanhar o Windows</option><option value="claro">Claro</option><option value="escuro">Escuro</option></select></Field>
        <Toggle label="Mostrar a pasta ao concluir" checked={openFolder} onChange={open_folder => setDraft(old => ({ ...old, open_folder }))} hint="Abre a pasta do trabalho depois que o arquivo termina." />
        <Toggle label="Notificar no Windows ao concluir ou falhar trabalho" checked={notifyOnComplete} onChange={notify_on_complete => setDraft(old => ({ ...old, notify_on_complete }))} hint="Clique na notificação para abrir o resultado." />
        <Toggle label="Minimizar para a bandeja ao fechar quando houver fila ou pastas monitoradas" checked={minimizeToTray} onChange={minimize_to_tray => setDraft(old => ({ ...old, minimize_to_tray }))} hint="Mantém um ícone na bandeja do Windows (System Tray) para continuar filas em andamento ou pastas monitoradas em segundo plano." />
        <Toggle label="Criar ZIP das entregas por padrão" checked={options.create_zip ?? false} onChange={create_zip => patch({ create_zip })} hint="Mantém também as entregas individuais na pasta do trabalho." />
        <p className="text-xs text-lauda-inkSoft">Preferências de processamento valem apenas para novos arquivos adicionados (ou ao usar “Repetir resumo/título”).</p>
        {queuedCount > 0 && <p className="text-xs font-semibold text-lauda-accent">Na fila atual, {queuedCount} {queuedCount === 1 ? 'arquivo mantém' : 'arquivos mantêm'} as opções capturadas ao entrar.</p>}
      </fieldset>
    </div>
    <div {...panelProps(1)}>
      <fieldset disabled={saving} className={cardClass}><legend className="sr-only">Resumo e títulos com Ollama</legend><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-bold">Modelo de Resumo, Títulos e Busca Inteligente (opcional · Ollama)</h2><button type="button" className={buttonClass} disabled={checking} onClick={() => void refresh()}><RefreshCw aria-hidden="true" size={14} />Verificar</button></div>{!diagnosis && <p role="status" className="text-xs text-lauda-inkSoft">{checking ? 'Verificando a IA de texto…' : advanced ? reason : 'Não foi possível verificar a IA de texto. Tente novamente.'}</p>}
        <p className="text-xs text-lauda-inkSoft">{TEXT_MODEL_ROLE} O modelo Whisper de transcrição é escolhido em Novo trabalho.</p>
        <p className="text-xs font-semibold">Modelo de texto selecionado: {model}</p>
        <ModelReadinessStatus status={textModelStatus} testId="settings-text-model-status" checking={checking} />
        {!advanced && <TextModelWeightNotice model={model.trim()} fit={currentFit} recommendations={recs} onUseRecommended={setModel} />}
        {!advanced && diagnosis && <OllamaServiceStatus diagnosis={diagnosis} checking={checking} onRefresh={refresh} disabled={saving} />}
        {textModelStatus.state === 'download' && <button type="button" className={buttonClass} disabled={!canOperateOllama || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void pullModel(model)}><Download aria-hidden="true" size={13} />Baixar modelo de texto selecionado</button>}
        {advanced && <>
        <Field label="Perfil de processamento" hint="Somente CPU prevalece sobre o dispositivo da transcrição, da diarização e do Ollama, inclusive com GPU presente. Os limites de memória continuam sendo estimativas."><select aria-label="Perfil de processamento" className={fieldClass} value={options.processing_profile || 'auto'} onChange={e => patch({ processing_profile: e.target.value as 'auto' | 'cpu_only' })}><option value="auto">Escolhas independentes por motor</option><option value="cpu_only">Somente CPU: transcrição e Ollama</option></select></Field>
        <Field label="Dispositivo do Ollama" hint="Controla se o Ollama pode usar a placa de vídeo ou apenas o processador."><select aria-label="Dispositivo do Ollama" className={fieldClass} disabled={options.processing_profile === 'cpu_only'} value={options.processing_profile === 'cpu_only' ? 'cpu' : options.ollama_device || 'auto'} onChange={e => patch({ ollama_device: e.target.value as 'auto' | 'cpu' })}><option value="auto">Automático (CPU / GPU / misto)</option><option value="cpu">Solicitar CPU</option></select></Field>
        {diagnosis && !checking && <OllamaDiagnosis diagnosis={diagnosis} available={available} onRefresh={refresh} onEditDestination={editDestination} checking={checking} disabled={saving} />}
        </>}
        {recs && (
          <div className="space-y-3 rounded-lg border border-lauda-line bg-lauda-surface/40 p-3 text-xs" aria-label="Modelos Ollama recomendados para este hardware">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-lauda-ink">Modelos Ollama recomendados para este hardware</h3>
                <p className="text-[11px] text-lauda-inkSoft">
                  {!advanced ? 'Sugestão para seu computador' : recs.gpu_name && recs.vram_gb != null && !recs.cpu_only
                    ? `GPU detectada: ${recs.gpu_name} (${formatGb(recs.vram_gb)} VRAM)`
                    : 'Modo CPU'}
                  {advanced && recs.ram_gb != null ? ` · RAM ${formatGb(recs.ram_gb)}` : ''}
                  {` · Recomendado: ${recs.recommended_model}`}
                </p>
              </div>
              {advanced && currentFit && <span data-testid="settings-ollama-fit" className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ollamaFitBadgeClass(currentFit.fit)}`}>Estimativa de memória para {model.trim() || recs.current_model}: {currentFit.fit}</span>}
            </div>
            {advanced && currentFit?.warning && (
              <div role="status" data-testid="settings-ollama-warning" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-2.5">
                <p className="min-w-0 flex-1 text-lauda-ink">{currentFit.warning} Recomendado: {recs.recommended_model}.</p>
                {model.trim() !== recs.recommended_model && (
                  <button type="button" className={buttonClass} onClick={() => setModel(recs.recommended_model)}>Usar recomendado ({recs.recommended_model})</button>
                )}
              </div>
            )}
            <ul className="divide-y divide-lauda-line rounded-lg border border-lauda-line bg-lauda-paper">
              {recs.catalog.map(entry => {
                const selected = model.trim().toLowerCase() === entry.model.toLowerCase();
                return (
                  <li key={entry.model} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-lauda-ink">{entry.model}</strong>
                        {entry.recommended && <span className="rounded-full border border-lauda-accent/40 bg-lauda-accent/10 px-2 py-0.5 text-[10px] font-semibold text-lauda-accent">{entry.primary_recommended ? 'Recomendado' : 'Compatível'}</span>}
                        {advanced && <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${ollamaFitBadgeClass(entry.fit)}`}>Estimativa: {entry.fit}</span>}
                        <span className="text-[11px] text-lauda-inkSoft">~{formatGb(entry.size_gb)} ({formatGb(entry.runtime_gb)} uso)</span>
                        <span className="text-[11px] text-lauda-inkSoft">· {entry.installed ? 'Instalado' : 'Não instalado'}</span>
                      </div>
                      <p className="text-[11px] text-lauda-inkSoft">{entry.summary}{advanced && entry.warning ? ` ${entry.warning}` : ''}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button type="button" aria-label={`Selecionar ${entry.model}`} aria-pressed={selected} className={`${buttonClass} ${selected ? '!border-lauda-accent !bg-lauda-accent/10' : ''}`} onClick={() => setModel(entry.model)}>{selected ? 'Selecionado' : 'Selecionar'}</button>
                      {entry.installed ? (
                        <button type="button" aria-label={`Desinstalar ${entry.model}`} className={buttonClass} disabled={!canOperateOllama || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => setUninstallOllamaTarget(models.find(m => m === entry.model || m === `${entry.model}:latest`) || entry.model)}><Trash2 aria-hidden="true" size={13} />Desinstalar</button>
                      ) : (
                        <button type="button" aria-label={`Baixar ${entry.model}`} className={buttonClass} disabled={!canOperateOllama || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void pullModel(entry.model)}><Download aria-hidden="true" size={13} />Baixar</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {!advanced && <Field label="Modelo de texto"><select aria-label="Modelo de texto" className={fieldClass} value={model} onChange={event => setModel(event.target.value)}>
          {[...new Set([model, ...models])].map(name => <option key={name} value={name}>{name}{models.includes(name) ? ' · instalado' : ' · verificar disponibilidade'}</option>)}
        </select></Field>}
        {advanced && <>
        <Field label="Modelo preferido" hint="Se não estiver baixado, o motor tenta a reserva se a política permitir. Uma falha de carregamento também pode usar a reserva.">
          <input aria-label="Modelo preferido" list="ollama-models" className={fieldClass} value={model} onChange={event => setModel(event.target.value)} />
        </Field>
        <Field label="Modelo de texto dedicado (Mapa de Assuntos)" hint="Opcional e separado do modelo de resumo: usado para mapear temas entre reuniões (Ctrl+K). Em branco, usa o modelo leve instalado.">
          <input aria-label="Modelo de texto dedicado (Mapa de Assuntos)" list="ollama-models" placeholder="Automático (ex.: qwen3:0.6b)" className={fieldClass} value={options.ollama_topic_model ?? ''} onChange={event => patch({ ollama_topic_model: event.target.value })} />
        </Field>
        <datalist id="ollama-models">{models.map(value => <option key={value} value={value} />)}</datalist>
        <Field label="Raciocínio do resumo" hint="Desligado é mais rápido. Em gpt-oss, que não desliga o raciocínio, usa o menor nível. Títulos de pasta continuam rápidos."><select aria-label="Raciocínio do resumo" className={fieldClass} value={think} onChange={event => setDraft(old => ({ ...old, ollama_think: event.target.value as ThinkLevel }))}><option value="off">Desligado / mínimo</option><option value="low">Baixo</option><option value="medium">Médio</option><option value="high">Alto</option><option value="max">Máximo aceito pelo modelo</option></select></Field>
        <details open={advancedOpen} onToggle={event => setAdvancedOpen(event.currentTarget.open)} className="space-y-3 rounded-lg border border-lauda-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">Parâmetros avançados de timeout / contexto / reserva</summary>
          <Field label="Destino do Ollama" hint="Em branco, usa OLLAMA_HOST ou o servidor local. Ao usar um servidor externo, o texto será enviado a esse endereço."><input ref={ollamaHostRef} className={fieldClass} value={options.ollama_host || ''} placeholder="http://127.0.0.1:11434" onChange={e => patch({ ollama_host: e.target.value })} /></Field>
          <p className="text-xs text-lauda-inkSoft">Verificar e Baixar modelo usam o destino salvo. Após editar o destino, salve as configurações e clique em Verificar para conferir o endereço efetivo.</p>
          <Field label="Modelo de reserva"><input aria-label="Modelo de reserva" className={fieldClass} value={options.ollama_fallback_model ?? 'qwen3:8b'} onChange={e => patch({ ollama_fallback_model: e.target.value })} /></Field>
          <Toggle label="Permitir troca para a reserva instalada" checked={options.ollama_allow_fallback ?? true} onChange={value => patch({ ollama_allow_fallback: value })} hint="Nenhum download implícito. Modelo solicitado, resposta e motivo de troca ficam no JSON do resultado." />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{([
            ['ollama_num_ctx', 'Contexto (tokens; 0 = automático)', 0, 131072, 0],
            ['ollama_timeout', 'Prazo total do resumo (s; 0 = automático)', 0, 14400, 0],
            ['ollama_title_timeout', 'Prazo do título (s)', 1, 1800, 120],
            ['ollama_retries', 'Repetições por modelo (0 a 2)', 0, 2, 0],
          ] as const).map(([key, label, min, max, fallback]) => <Field key={key} label={label}><input aria-label={label} type="number" className={fieldClass} min={min} max={max} value={options[key] ?? fallback} onChange={e => patch({ [key]: Number(e.target.value) })} /></Field>)}</div>
          <Toggle label="Liberar o modelo Ollama após a resposta" checked={options.ollama_unload ?? true} onChange={value => patch({ ollama_unload: value })} hint="Libera a memória do modelo quando a resposta termina em servidores já abertos." />
        </details>
        <div className="border-t border-lauda-line pt-4"><Field label="Baixar outro modelo para resumos e IA" inputId={downloadId} hintId={downloadHintId} hint="Baixa o modelo informado para uso nos resumos, títulos e perguntas. Nenhum arquivo de áudio ou vídeo é enviado."><div className="flex gap-2"><input id={downloadId} aria-label="Modelo para baixar" aria-describedby={downloadHintId} className={fieldClass} value={download} onChange={event => setDownload(event.target.value)} /><button type="button" className={buttonClass} disabled={!canOperateOllama || checking || !download.trim() || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void pullModel(download)}><Download aria-hidden="true" size={14} />Baixar modelo</button></div></Field></div>
        </>}
      </fieldset>
      {activeTab === 1 && <div className="mt-4"><SummaryTemplatesPanel /></div>}
    </div>
    <div {...panelProps(2)}>
      {activeTab === 2 && (
        <ModelsManagerPanel
          downloadLimits={effectiveDownloadLimits}
          onChangeDownloadLimits={setDownloadLimitsDraft}
          disabled={saving}
          onEditDestination={editDestination}
          onModelsChanged={() => { if (firstCheck.current) void refresh(); }}
        />
      )}
    </div>
    <div {...panelProps(3)}>
      {activeTab === 3 && <VoiceProfilesPanel onDirtyChange={setFormDirty} />}
    </div>
    <div {...panelProps(4)}>
      {activeTab === 4 && <ProjectsPanel onDirtyChange={setFormDirty} />}
    </div>
    <div {...panelProps(5)}>
      {activeTab === 5 && <div className="space-y-4">
        <section className={cardClass}>
          <h2 className="text-sm font-bold">Dados e privacidade</h2>
          <p className="text-xs text-lauda-inkSoft">O perfil local guarda preferências, fila, histórico e pontos de retomada. O histórico é compartilhado com a interface clássica.</p>
          <p className="text-xs text-lauda-inkSoft">Ao usar um servidor externo de IA, o texto do trabalho pode ser enviado ao servidor para gerar resumo e título.{advanced && ' O token HF_TOKEN para pyannote é lido do ambiente.'}</p>
        </section>
        <FilesPage />
      </div>}
    </div>
    <div {...panelProps(6)}>{activeTab === 6 && <WatchFoldersPanel />}</div>
    </div>
    <dialog
      ref={ollamaDialogRef}
      aria-labelledby={ollamaDialogTitleId}
      className="max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
      onCancel={event => {
        event.preventDefault();
        setUninstallOllamaTarget(null);
      }}
    >
      {uninstallOllamaTarget && (
        <div className="space-y-3 text-xs">
          <h3 id={ollamaDialogTitleId} className="text-sm font-bold">
            Desinstalar modelo Ollama {uninstallOllamaTarget}?
          </h3>
          <p className="text-lauda-inkSoft">
            O modelo será removido do servidor Ollama configurado. Você poderá baixá-lo novamente quando precisar.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setUninstallOllamaTarget(null)}>
              Cancelar
            </button>
            <button type="button" className={primaryClass} onClick={() => void uninstallOllamaModel(uninstallOllamaTarget)}>
              Confirmar desinstalação
            </button>
          </div>
        </div>
      )}
    </dialog>
    {discardDialog}
  </div>;
};
