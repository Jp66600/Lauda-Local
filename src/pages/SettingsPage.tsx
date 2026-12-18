import { FilesPage } from './FilesPage';
import React, { useEffect, useId, useState } from 'react';
import { VoiceProfilesPanel } from '../components/VoiceProfilesPanel';
import { RefreshCw, Download, Save } from 'lucide-react';
import type { ThinkLevel, Preferences, JobOptions, OllamaRecommendations } from '../types';
import { api, useDesktop, Field, Toggle, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
import { evaluateOllamaModelFit, ollamaFitBadgeClass } from '../hardwareCompatibility';

export const SettingsPage: React.FC = () => {
  const desktop = useDesktop();
  const [options, setOptions] = useState<Partial<JobOptions>>(desktop.prefs.options);
  const [diagnosis, setDiagnosis] = useState<Record<string, any> | null>(null);
  const patch = (value: Partial<JobOptions>) => setOptions(old => ({ ...old, ...value }));
  const [models, setModels] = useState<string[]>([]);
  const [available, setAvailable] = useState(false);
  const [reason, setReason] = useState('Verificando o Ollama...');
  const [model, setModel] = useState(desktop.prefs.ollama_model || 'qwen3:14b');
  const [think, setThink] = useState<ThinkLevel>(desktop.prefs.ollama_think || 'off');
  const [download, setDownload] = useState('qwen3:8b');
  const [theme, setTheme] = useState(desktop.prefs.theme);
  const [openFolder, setOpenFolder] = useState(!!desktop.prefs.open_folder);
  const [notifyOnComplete, setNotifyOnComplete] = useState(desktop.prefs.notify_on_complete !== false);
  const [message, setMessage] = useState('');
  const downloadId = useId();
  const downloadHintId = useId();

  useEffect(() => { setModel(desktop.prefs.ollama_model || 'qwen3:14b'); setThink(desktop.prefs.ollama_think || 'off'); setTheme(desktop.prefs.theme); setOpenFolder(!!desktop.prefs.open_folder); setNotifyOnComplete(desktop.prefs.notify_on_complete !== false); setOptions(desktop.prefs.options); }, [desktop.prefs]);
  const queuedCount = desktop.queue.items.filter(item => item.status === 'pending' || item.id === desktop.queue.activeId).length;
  async function refresh() { try { const result = await api().listOllamaModels(); setDiagnosis(result.diagnosis || null); setAvailable(result.available); setModels(result.models); setReason(result.reason || (result.available ? 'Ollama disponível no endpoint configurado.' : 'Ollama indisponível.')); } catch (error) { desktop.error(error); } }
  useEffect(() => { void refresh(); }, []);
  async function save() {
    try {
      await desktop.save({ theme, ollama_model: model, ollama_think: think, options, open_folder: openFolder, notify_on_complete: notifyOnComplete });
      setMessage(
        queuedCount > 0
          ? `Preferências salvas apenas para novos arquivos adicionados. Os ${queuedCount} arquivo(s) já na fila mantêm suas opções capturadas (exceto ao usar "Repetir resumo/título"). Clique em Verificar para atualizar o diagnóstico.`
          : 'Preferências salvas apenas para novos arquivos adicionados à fila; arquivos já enfileirados mantêm as opções capturadas ao entrar. Clique em Verificar para atualizar o diagnóstico.',
      );
    } catch (error) { desktop.error(error); }
  }
  async function pullModel(targetModel: string) {
    const chosen = targetModel.trim();
    if (!chosen) return;
    setDownload(chosen);
    const result = await desktop.runTask('pull-model', { model: chosen, options: desktop.prefs.options });
    setMessage(String(result.message || result.error || ''));
    await refresh();
  }
  const recs = diagnosis?.recommendations as OllamaRecommendations | undefined;
  const currentFit = evaluateOllamaModelFit(model, recs, {
    cpuOnly: options.processing_profile === 'cpu_only' || options.ollama_device === 'cpu',
  });
  return <div className="mx-auto max-w-4xl space-y-5">
    <VoiceProfilesPanel />
    <section className={cardClass}><h2 className="text-sm font-bold">Aparência e comportamento</h2><Field label="Tema"><select className={fieldClass} value={theme} onChange={event => setTheme(event.target.value as Preferences['theme'])}><option value="auto">Acompanhar o Windows</option><option value="claro">Claro</option><option value="escuro">Escuro</option></select></Field><Toggle label="Mostrar a pasta ao concluir" checked={openFolder} onChange={setOpenFolder} hint="Abre a pasta do trabalho depois que o arquivo termina." /><Toggle label="Notificar no Windows ao concluir ou falhar trabalho" checked={notifyOnComplete} onChange={setNotifyOnComplete} hint="Exibe notificação nativa do sistema; clicar abre o resultado no aplicativo." /></section>
    <section className={cardClass}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-bold">Resumo e títulos com Ollama</h2><p className="text-[11px] text-lauda-inkSoft">Motor separado da transcrição (Whisper): executa no servidor Ollama (Vulkan / CPU).</p></div><button type="button" className={buttonClass} onClick={() => void refresh()}><RefreshCw aria-hidden="true" size={14} />Verificar</button></div><p role="status" className={`text-xs ${available ? 'text-lauda-accent' : 'text-lauda-inkSoft'}`}>{reason}</p>
      <Field label="Perfil de processamento" hint="Somente CPU prevalece sobre o dispositivo da transcrição, da diarização e do Ollama, inclusive com GPU presente. Os limites de memória continuam sendo estimativas."><select aria-label="Perfil de processamento" className={fieldClass} value={options.processing_profile || 'auto'} onChange={e => patch({ processing_profile: e.target.value as 'auto' | 'cpu_only' })}><option value="auto">Escolhas independentes por motor</option><option value="cpu_only">Somente CPU: transcrição e Ollama</option></select></Field>
      <Field label="Dispositivo do Ollama" hint="CPU é solicitada ao servidor; o resultado registra confirmação, divergência ou dispositivo desconhecido. Isso vale também para servidor externo. O serviço existente não é reiniciado."><select aria-label="Dispositivo do Ollama" className={fieldClass} disabled={options.processing_profile === 'cpu_only'} value={options.processing_profile === 'cpu_only' ? 'cpu' : options.ollama_device || 'auto'} onChange={e => patch({ ollama_device: e.target.value as 'auto' | 'cpu' })}><option value="auto">Automático (CPU / GPU / misto)</option><option value="cpu">Solicitar CPU</option></select></Field>
      <Field label="Destino do Ollama" hint="Vazio usa OLLAMA_HOST ou loopback padrão. Resumo e título enviam texto para esse endpoint; servidores externos recebem esse texto."><input className={fieldClass} value={options.ollama_host || ''} placeholder="http://127.0.0.1:11434" onChange={e => patch({ ollama_host: e.target.value || undefined })} /></Field>
      <p className="text-xs text-lauda-inkSoft">Verificar e Baixar modelo usam o destino salvo. Após editar o destino, salve as configurações e clique em Verificar para conferir o endereço efetivo. Espaço livre e downloads em curso no servidor não são verificáveis por esta consulta; o progresso do download solicitado aqui aparece durante a operação.</p>
      <Field label="Modelo de reserva"><input aria-label="Modelo de reserva" className={fieldClass} value={options.ollama_fallback_model ?? 'qwen3:8b'} onChange={e => patch({ ollama_fallback_model: e.target.value })} /></Field>
      <Toggle label="Permitir troca para a reserva instalada" checked={options.ollama_allow_fallback ?? true} onChange={value => patch({ ollama_allow_fallback: value })} hint="Nenhum download implícito. Modelo solicitado, resposta e motivo de troca ficam no JSON do resultado." />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{([
        ['ollama_num_ctx', 'Contexto (tokens; 0 = automático)', 0, 131072, 0],
        ['ollama_timeout', 'Prazo total do resumo (s; 0 = automático)', 0, 14400, 0],
        ['ollama_title_timeout', 'Prazo do título (s)', 1, 1800, 120],
        ['ollama_retries', 'Repetições por modelo (0 a 2)', 0, 2, 0],
        ['cpu_threads', 'Threads por motor (0 = limite de CPU)', 0, 1024, 0],
        ['asr_chunk_seconds', 'Janelas ASR para retomada (0 = contínuo)', 0, 300, 0],
      ] as const).map(([key, label, min, max, fallback]) => <Field key={key} label={label}><input aria-label={label} type="number" className={fieldClass} min={min} max={max} value={options[key] ?? fallback} onChange={e => patch({ [key]: Number(e.target.value) })} /></Field>)}</div>
      <p className="text-xs text-lauda-inkSoft">Janelas ASR de 30 a 300 segundos são opcionais: a retomada preserva janelas completas; o contexto não atravessa as bordas. O texto e os tempos podem diferir do modo contínuo, sobretudo nas bordas.</p>
      <Toggle label="Liberar o modelo Ollama após a resposta" checked={options.ollama_unload ?? true} onChange={value => patch({ ollama_unload: value })} hint="Solicita descarregamento do modelo usado. Não encerra o serviço. RAM/VRAM exibidas pelo diagnóstico são alocações observadas; capacidade de contexto continua uma estimativa." />
      {diagnosis && <div className="space-y-2 rounded-lg border border-lauda-line p-3 text-xs" aria-label="Diagnóstico Ollama"><p><strong>Destino efetivo:</strong> {diagnosis.endpoint?.host} ({diagnosis.endpoint?.scope})</p><p>Servidor: {diagnosis.server?.version || 'não verificável'} · Estado: {diagnosis.state}</p><p>GPU/driver do servidor: {diagnosis.server_gpu} / {diagnosis.server_driver}</p><p>Inferência nesta consulta: {diagnosis.inference_state}. Aptidão AMD: {diagnosis.gpu_readiness}.</p>{diagnosis.selected_models?.map((item: any) => <p key={item.role} aria-label={`Estado do modelo ${item.role}`}>{item.role}: {item.requested}{item.resolved && item.resolved !== item.requested ? ` → ${item.resolved}` : ''}; {item.state}. {item.readiness}</p>)}{diagnosis.loaded?.map((item: any, index: number) => <p key={index}>{item.model}: {item.device}; VRAM {item.vram_bytes ?? '—'} / total {item.size_bytes ?? '—'} bytes; {item.details?.quantization_level || 'quantização desconhecida'}. {item.evidence}. Backend: {item.backend}; fabricante: {item.vendor}; contexto: {item.context_length ?? 'não verificável'} tokens.</p>)}<p>{diagnosis.support_notice} <span className="select-text">Fonte: {diagnosis.support_source}</span> (consultado em {diagnosis.support_checked}).</p><p>A placa local e o DirectML da transcrição não comprovam uso de AMD pelo Ollama. As evidências de cada inferência ficam no JSON do trabalho.</p></div>}
      {diagnosis?.assessments?.map((item: any) => <div key={item.model} aria-label={`Memória do modelo ${item.model}`} className="space-y-1 rounded-lg border border-lauda-line p-3 text-xs"><p><strong>{item.model}</strong>: {item.fit}</p><p>Pesos em disco (mínimo estimado): {item.weights_bytes == null ? 'não verificável' : `${(item.weights_bytes / 1024 ** 3).toFixed(2)} GiB`}. Contexto máximo informado: {item.context_max_tokens ?? 'não verificável'} tokens; solicitado: {item.context_requested || 'automático'}.</p><p>Cliente em loopback: RAM disponível {item.capacity?.ram_available_bytes == null ? 'não verificável' : `${(item.capacity.ram_available_bytes / 1024 ** 3).toFixed(2)} GiB`}; VRAM total {item.capacity?.vram_total_bytes == null ? 'não verificável' : `${(item.capacity.vram_total_bytes / 1024 ** 3).toFixed(2)} GiB`}. Capacidade do servidor externo não é consultável por esta API.</p><p>{item.notice}</p>{item.context_warning && <p role="status">{item.context_warning}</p>}</div>)}
      {recs && (
        <div className="space-y-3 rounded-lg border border-lauda-line bg-lauda-surface/40 p-3 text-xs" aria-label="Modelos Ollama recomendados para este hardware">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-lauda-ink">Modelos Ollama recomendados para este hardware</h3>
              <p className="text-[11px] text-lauda-inkSoft">
                {recs.gpu_name && recs.vram_gb != null && !recs.cpu_only
                  ? `GPU detectada: ${recs.gpu_name} (${recs.vram_gb.toFixed(1)} GB VRAM)`
                  : 'Modo CPU'}
                {recs.ram_gb != null ? ` · RAM ${recs.ram_gb.toFixed(1)} GB` : ''}
                {` · Recomendado: ${recs.recommended_model}`}
              </p>
            </div>
            {currentFit && <span data-testid="settings-ollama-fit" className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ollamaFitBadgeClass(currentFit.fit)}`}>{model.trim() || recs.current_model}: {currentFit.fit}</span>}
          </div>
          {currentFit?.warning && (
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
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${ollamaFitBadgeClass(entry.fit)}`}>{entry.fit}</span>
                      <span className="text-[11px] text-lauda-inkSoft">~{entry.size_gb.toFixed(1)} GB ({entry.runtime_gb.toFixed(1)} GB uso)</span>
                      <span className="text-[11px] text-lauda-inkSoft">· {entry.installed ? 'Instalado' : 'Não instalado'}</span>
                    </div>
                    <p className="text-[11px] text-lauda-inkSoft">{entry.summary}{entry.warning ? ` ${entry.warning}` : ''}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" aria-label={`Selecionar ${entry.model}`} aria-pressed={selected} className={`${buttonClass} ${selected ? '!border-lauda-accent !bg-lauda-accent/10' : ''}`} onClick={() => setModel(entry.model)}>{selected ? 'Selecionado' : 'Selecionar'}</button>
                    {!entry.installed && (
                      <button type="button" aria-label={`Baixar ${entry.model}`} className={buttonClass} disabled={!available || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void pullModel(entry.model)}><Download aria-hidden="true" size={13} />Baixar</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Field label="Modelo preferido" hint="Se não estiver baixado, o motor tenta a reserva se a política permitir. Uma falha de carregamento também pode usar a reserva."><input aria-label="Modelo preferido" list="ollama-models" className={fieldClass} value={model} onChange={event => setModel(event.target.value)} /><datalist id="ollama-models">{models.map(value => <option key={value} value={value} />)}</datalist></Field>
      <Field label="Raciocínio do resumo" hint="Desligado é mais rápido. Em gpt-oss, que não desliga o raciocínio, usa o menor nível. Títulos de pasta continuam rápidos."><select aria-label="Raciocínio do resumo" className={fieldClass} value={think} onChange={event => setThink(event.target.value as ThinkLevel)}><option value="off">Desligado / mínimo</option><option value="low">Baixo</option><option value="medium">Médio</option><option value="high">Alto</option><option value="max">Máximo aceito pelo modelo</option></select></Field>
      <div className="border-t border-lauda-line pt-4"><Field label="Baixar um modelo no destino salvo" inputId={downloadId} hintId={downloadHintId} hint="O servidor Ollama escolhido baixa e armazena os pesos. Nenhum arquivo de áudio ou vídeo é enviado."><div className="flex gap-2"><input id={downloadId} aria-label="Modelo para baixar" aria-describedby={downloadHintId} className={fieldClass} value={download} onChange={event => setDownload(event.target.value)} /><button type="button" className={buttonClass} disabled={!download.trim() || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void pullModel(download)}><Download aria-hidden="true" size={14} />Baixar modelo</button></div></Field></div>
    </section>
    <section className={cardClass}><h2 className="text-sm font-bold">Dados e privacidade</h2><p className="text-xs text-lauda-inkSoft">Preferências, fila, histórico e checkpoints ficam no perfil local do Lauda. As duas interfaces compartilham o histórico (retenção configurada: {desktop.prefs.history_max_entries === 0 ? 'sem limite' : `${desktop.prefs.history_max_entries ?? 60} registros`}). Retenção, exportação/importação do histórico e limpeza seletiva de checkpoints ficam em Manutenção e Dados abaixo. O token HF_TOKEN para pyannote é lido do ambiente e não é gravado pela interface.</p><p className="text-xs text-lauda-inkSoft">Os limites em Desempenho e as opções de cada arquivo são capturados no momento da adição à fila. Arquivos já enfileirados conservam suas opções próprias; alterações salvas aqui valem apenas para novos arquivos adicionados (ou ao usar "Repetir resumo/título").</p>{queuedCount > 0 && <p className="text-xs font-semibold text-lauda-accent">Fila atual: {queuedCount} arquivo(s) ativo(s) ou aguardando mantêm as opções já capturadas.</p>}</section>
    <details className={cardClass}><summary className="cursor-pointer text-sm font-bold">Manutenção e Dados</summary><FilesPage /></details>
    <div className="flex flex-wrap items-center justify-between gap-4"><p role="status" className="text-xs text-lauda-accent">{message}</p><button type="button" className={primaryClass} onClick={() => void save()}><Save aria-hidden="true" size={14} />Salvar configurações</button></div>
  </div>;
};
