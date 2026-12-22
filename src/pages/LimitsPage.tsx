import React, { useEffect, useId, useRef, useState } from 'react';
import { Cpu, Download, RefreshCw, FolderOpen, Trash2 } from 'lucide-react';
import type { HardwareInfo, JobOptions, ModelKind } from '../types';
import { api, useDesktop, Field, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { decimalPt, formatGb } from '../format';
import { asrBadgeClass, describeHardwareAcceleration, ollamaFitBadgeClass } from '../hardwareCompatibility';
import { AsrGpuHelp } from '../components/AsrGpuHelp';
import { AdvancedOptionsNotice } from '../components/UiModeSelector';

const resources = [
  ['cpu_percent', 'CPU', 10, 'Ajusta o número de threads. O Ollama recebe essa preferência como sugestão.'],
  ['ram_percent', 'RAM', 10, 'Orçamento estimado de memória para transcrição.'],
  ['gpu_percent', 'GPU', 0, 'Use 0% para transcrever pela CPU.'],
  ['vram_percent', 'VRAM', 10, 'Orçamento estimado de memória da placa para transcrição.'],
] as const;

const profileImpact: Record<string, string> = {
  leve: 'Reserva mais recursos para outros aplicativos.',
  equilibrado: 'Adequado para transcrever enquanto trabalha.',
  rapido: 'Dedica mais CPU e GPU para terminar antes.',
  maximo: 'Usa toda a capacidade configurável. Outros aplicativos podem ficar lentos.',
};

type EngineOptions = Pick<JobOptions, 'cpu_threads' | 'asr_chunk_seconds'>;

export const LimitsPage: React.FC = () => {
  const desktop = useDesktop();
  const advanced = desktop.prefs.ui_mode === 'advanced';
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [limitsDraft, setLimitsDraft] = useState<typeof desktop.prefs.limits | null>(null);
  const [engineDraft, setEngineDraft] = useState<EngineOptions>({});
  const limits = limitsDraft ?? desktop.prefs.limits;
  const threads = engineDraft.cpu_threads ?? desktop.prefs.options.cpu_threads ?? 0;
  const windowSeconds = engineDraft.asr_chunk_seconds ?? desktop.prefs.options.asr_chunk_seconds ?? 0;
  const [file, setFile] = useState('');
  const [model, setModel] = useState('small');
  const [uninstallTarget, setUninstallTarget] = useState<{ kind: ModelKind; model: string } | null>(null);
  const uninstallDialogRef = useRef<HTMLDialogElement | null>(null);
  const uninstallTitleId = useId();

  useEffect(() => {
    syncModalDialog(uninstallDialogRef.current, Boolean(uninstallTarget));
  }, [uninstallTarget]);

  async function refresh() {
    setLoading(true);
    try { setHw(await api().getHardwareInfo()); }
    catch (error) { desktop.error(error); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (windowSeconds > 0 && windowSeconds < 30) {
      desktop.error('Informe 0 para o modo contínuo ou uma janela de 30 a 300 segundos.');
      return;
    }
    setSaving(true);
    try {
      await desktop.save({
        ...(limitsDraft ? { limits } : {}),
        ...(Object.keys(engineDraft).length ? { options: engineDraft } : {}),
      });
      setLimitsDraft(null);
      setEngineDraft({});
      desktop.notify('Desempenho salvo para os próximos arquivos adicionados.');
    } catch (error) { desktop.error(error); }
    finally { setSaving(false); }
  }

  async function chooseFile() {
    try {
      const selected = await api().selectFile();
      if (selected) setFile(selected);
    } catch (error) { desktop.error(error); }
  }

  async function benchmark() {
    const result = await desktop.runTask('benchmark', {
      options: { ...desktop.prefs.options, ...engineDraft, input_path: file, output_dir: desktop.outputDir, model, limits },
    });
    if (result.ok) {
      desktop.notify(String(result.message || 'Teste de velocidade concluído.'));
      await refresh();
    }
  }

  async function installAsr(kind: ModelKind, targetModel: string) {
    const result = await desktop.runTask('install-model', {
      kind,
      model: targetModel,
      options: desktop.prefs.options,
    });
    if (result.ok) desktop.notify(String(result.message || `Modelo ${targetModel} instalado.`));
    else if (result.cancelled) desktop.notify(String(result.message || 'Download cancelado.'));
    await refresh();
  }

  async function confirmUninstallAsr() {
    if (!uninstallTarget) return;
    const target = uninstallTarget;
    setUninstallTarget(null);
    const result = await desktop.runTask('uninstall-model', {
      kind: target.kind,
      model: target.model,
      options: desktop.prefs.options,
    });
    if (result.ok) desktop.notify(String(result.message || `Modelo ${target.model} desinstalado.`));
    await refresh();
  }

  const compat = hw?.asr_compatibility;
  const acceleration = describeHardwareAcceleration(compat);
  const measurements = Object.values(hw?.bench ?? {}) as { gpu: string; model: string; onnx_speed: number; ctranslate2_speed: number }[];
  const directml = hw?.directml_available;
  const canUseDirectML = directml || compat?.gpu_vendor === 'amd' || compat?.gpu_vendor === 'intel';
  const queueHasWork = desktop.queue.items.some(item => ['pending', 'running', 'paused'].includes(item.status));

  return <div className="mx-auto max-w-5xl space-y-5">
    <AdvancedOptionsNotice options={{ ...desktop.prefs.options, ...engineDraft }} />
    <form noValidate onSubmit={save}>
      <fieldset disabled={saving} className={cardClass}>
        <legend className="sr-only">Limites de desempenho</legend>
        <h2 className="text-sm font-bold">Quanto da máquina o Lauda pode usar</h2>
        {hw?.presets && <div role="group" aria-label="Perfis prontos de uso da máquina" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {hw.presets.map(preset => {
            const selected = resources.every(([key]) => preset.limits[key] === limits[key]);
            return <button type="button" key={preset.key} aria-pressed={selected} onClick={() => setLimitsDraft(preset.limits)}
              className={`${buttonClass} flex-col items-start justify-start gap-1 p-3 text-left ${selected ? '!border-lauda-accent !bg-lauda-accent/10' : ''}`}>
              <span>{preset.label}</span>
              <span className="text-xs font-normal text-lauda-inkSoft">{profileImpact[preset.key] ?? preset.blurb}</span>
            </button>;
          })}
        </div>}
        <div className="grid gap-4 sm:grid-cols-2">
          {resources.map(([key, label, min, hint]) => <Field key={key} label={`${label}: ${limits[key]}%`} hint={advanced ? hint : undefined}>
            <input type="range" min={min} max={100} step={5} value={limits[key]} aria-valuetext={`${limits[key]} por cento`}
              className="w-full accent-teal-600" onChange={event => setLimitsDraft({ ...limits, [key]: Number(event.target.value) })} />
          </Field>)}
        </div>
        {advanced && <details className="space-y-3 rounded-lg border border-lauda-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">Ajuste fino do motor</summary>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Threads por motor (0 = limite de CPU)" hint="Defina quantas threads de CPU cada motor pode solicitar. 0 calcula esse valor pelo limite de CPU.">
              <input type="number" min={0} max={1024} aria-label="Threads por motor (0 = limite de CPU)" className={fieldClass}
                value={threads} onChange={event => setEngineDraft(old => ({ ...old, cpu_threads: Number(event.target.value) }))} />
            </Field>
            <Field label="Janelas ASR para retomada (0 = contínuo)" hint="Aceita 30 a 300 segundos. A retomada preserva janelas completas. Separar o áudio em janelas pode afetar texto e tempos perto das bordas.">
              <input type="number" min={0} max={300} aria-label="Janelas ASR para retomada (0 = contínuo)" className={fieldClass}
                value={windowSeconds} onChange={event => setEngineDraft(old => ({ ...old, asr_chunk_seconds: Number(event.target.value) }))} />
            </Field>
          </div>
        </details>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-lauda-inkSoft">{queueHasWork ? 'Os arquivos ativos e aguardando mantêm os limites capturados ao entrar na fila.' : 'Os ajustes valem para os próximos arquivos adicionados à fila.'}</p>
          <button type="submit" className={primaryClass} disabled={saving || (!limitsDraft && !Object.keys(engineDraft).length)}>{saving ? 'Salvando…' : 'Salvar limites'}</button>
        </div>
      </fieldset>
    </form>

    <section className={cardClass} aria-label="Resumo do hardware">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-bold"><Cpu aria-hidden="true" size={18} />Resumo do hardware</h2>
        <button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh()}>
          <RefreshCw aria-hidden="true" size={14} className={loading ? 'animate-spin' : ''} />Atualizar diagnóstico
        </button>
      </div>
      {hw ? <>
        <dl className="grid gap-3 sm:grid-cols-3">
          <div><dt className="text-xs text-lauda-inkSoft">Núcleos de CPU</dt><dd className="font-semibold">{hw.cpu_count}</dd></div>
          <div><dt className="text-xs text-lauda-inkSoft">RAM instalada</dt><dd className="font-semibold">{hw.ram_gb == null ? 'Não informada' : `${String(hw.ram_gb).replace('.', ',')} GiB`}</dd></div>
          <div><dt className="text-xs text-lauda-inkSoft">Placa identificada</dt><dd className="font-semibold">{hw.primary_gpu || 'Nenhuma placa identificada'}</dd></div>
        </dl>
        <div aria-label="Aceleração da transcrição" className="space-y-2 text-xs">
          <p className="font-semibold" data-testid="hardware-acceleration">{acceleration.label}</p>
          <p className="text-lauda-inkSoft">{acceleration.note}</p>
        </div>
        {advanced && canUseDirectML && <details className="text-xs text-lauda-inkSoft">
          <summary className="cursor-pointer">Detalhes técnicos de DirectML (alternativa)</summary>
          <p>{directml ? 'DirectML disponível' : 'DirectML indisponível'}. {compat?.directml_reason}</p>
        </details>}
      </> : <p role="status" className="text-xs text-lauda-inkSoft">{loading ? 'Consultando hardware…' : 'Informações de hardware indisponíveis.'}</p>}
    </section>
    {advanced && hw?.asr_compatibility && (
      <details className={cardClass} aria-label="Compatibilidade de modelos por hardware">
        <summary className="cursor-pointer text-sm font-bold">Compatibilidade de modelos</summary>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs text-lauda-inkSoft">Transcrição (Whisper / Vulkan, DirectML, CUDA ou CPU) e Resumo (Ollama) são motores independentes.</p>
          </div>
          <span className="rounded-full border border-lauda-accent/40 bg-lauda-accent/10 px-2.5 py-0.5 text-xs font-semibold text-lauda-accent">Recomendado ASR: {hw.asr_compatibility.recommended_model}</span>
        </div>
        <p className="text-xs text-lauda-inkSoft">{hw.asr_compatibility.recommended_reason}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-lauda-line text-lauda-inkSoft">
                <th className="py-1.5 pr-3">Modelo ASR</th>
                <th className="py-1.5 pr-3">Execução</th>
                <th className="py-1.5 pr-3">Build DirectML</th>
                <th className="py-1.5 pr-3">RAM / VRAM est.</th>
                <th className="py-1.5 pr-3">Estado local</th>
                <th className="py-1.5 pr-3">Motivo</th>
                <th className="py-1.5">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lauda-line">
              {hw.asr_compatibility.models.map(item => {
                const kind: ModelKind = item.engine === 'vulkan' ? 'asr-vulkan' : item.engine === 'onnx' ? 'asr-onnx' : 'asr-ctranslate2';
                const taskBusy = !!desktop.task || desktop.queue.running || !!desktop.queue.activeId;
                return (
                  <tr key={item.model}>
                    <td className="py-2 pr-3 font-semibold text-lauda-ink">{item.model}{item.model === hw.asr_compatibility?.recommended_model ? ' ★' : ''}</td>
                    <td className="py-2 pr-3"><span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${asrBadgeClass(item.expected_device, item.gpu_state)}`}>{item.device_badge}</span></td>
                    <td className="py-2 pr-3">{item.has_onnx_build ? 'Sim' : 'Não'}</td>
                    <td className="py-2 pr-3">{decimalPt(item.est_ram_gb)} / {formatGb(item.vulkan_supported && item.vulkan_vram_gb != null ? item.vulkan_vram_gb : item.est_vram_gb)}</td>
                    <td className="py-2 pr-3">{item.local_state}</td>
                    <td className="py-2 pr-3 text-lauda-inkSoft">{item.reason}</td>
                    <td className="py-2">
                      {item.vulkan_supported && !item.vulkan_installed && <button type="button" className={buttonClass} disabled={taskBusy} onClick={() => void installAsr('asr-vulkan', item.model)}>Baixar GGML Vulkan</button>}
                      {item.gpu_action === 'select_vulkan' && <button type="button" className={buttonClass} disabled={taskBusy} onClick={() => { void desktop.save({ options: { device: 'vulkan', model: item.model } }).then(refresh).catch(desktop.error); }}>Usar GPU Vulkan</button>}
                      {item.installed ? (
                        <button type="button" aria-label={`Desinstalar ${item.model}`} className={buttonClass} disabled={taskBusy} onClick={() => setUninstallTarget({ kind, model: item.model })}>
                          <Trash2 aria-hidden="true" size={12} />Desinstalar
                        </button>
                      ) : (
                        <button type="button" aria-label={`Baixar ${item.model}`} className={buttonClass} disabled={taskBusy} onClick={() => void installAsr(kind, item.model)}>
                          <Download aria-hidden="true" size={12} />Baixar
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {hw.ollama_recommendations && (
          <div className="rounded-lg border border-lauda-line bg-lauda-surface/40 p-3 text-xs space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <strong>Resumo (Ollama):</strong>
              <span>Modelo atual: {hw.ollama_recommendations.current_model}</span>
              <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ollamaFitBadgeClass(hw.ollama_recommendations.current_fit)}`}>{hw.ollama_recommendations.current_fit}</span>
              <span className="text-lauda-inkSoft">· Recomendado: {hw.ollama_recommendations.recommended_model}</span>
            </div>
            {hw.ollama_recommendations.current_warning && <p className="text-amber-800 dark:text-amber-300">{hw.ollama_recommendations.current_warning}</p>}
          </div>
        )}
      </details>
    )}

    {advanced && canUseDirectML && <AsrGpuHelp modelsDir={desktop.prefs.options.models_dir} />}
    {advanced && (canUseDirectML || measurements.length > 0) && <details className={cardClass}>
      <summary className="cursor-pointer text-sm font-bold">Medir velocidade de CPU e DirectML</summary>
      <p className="text-xs text-lauda-inkSoft">O teste compara 20 segundos do arquivo e guarda o motor mais rápido para a combinação de placa e modelo. No modo Automático, Vulkan tem preferência quando o motor e os pesos GGML estão prontos; DirectML exige medição favorável. Baixe os pesos CPU e ONNX antes de medir.</p>
      {!directml && <p className="text-xs">Instale o suporte opcional ao DirectML para medir a placa.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1"><Field label="Arquivo para medir"><input readOnly value={file} className={fieldClass} placeholder="Escolha um arquivo de áudio ou vídeo" /></Field></div>
        <button type="button" className={buttonClass} onClick={() => void chooseFile()}><FolderOpen aria-hidden="true" size={15} />Escolher</button>
        <Field label="Modelo"><select className={fieldClass} value={model} onChange={event => setModel(event.target.value)}>
          {['tiny', 'base', 'small', 'large-v3-turbo'].map(value => <option key={value}>{value}</option>)}
        </select></Field>
      </div>
      <button type="button" className={primaryClass} disabled={!file || !directml || !!desktop.task || desktop.queue.running || !!desktop.queue.activeId} onClick={() => void benchmark()}>Medir minha placa</button>
      {measurements.map(result => <p key={`${result.gpu}-${result.model}`} className="text-xs">{result.gpu} · {result.model} · CPU {result.ctranslate2_speed}× / DirectML {result.onnx_speed}× tempo real</p>)}
    </details>}
    <dialog
      ref={uninstallDialogRef}
      aria-labelledby={uninstallTitleId}
      className="max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
      onCancel={event => {
        event.preventDefault();
        setUninstallTarget(null);
      }}
    >
      {uninstallTarget && (
        <div className="space-y-3 text-xs">
          <h3 id={uninstallTitleId} className="text-sm font-bold">
            Desinstalar modelo {uninstallTarget.model}?
          </h3>
          <p className="text-lauda-inkSoft">
            Os arquivos locais deste modelo serão removidos para liberar espaço em disco. Você poderá baixar novamente depois.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setUninstallTarget(null)}>
              Cancelar
            </button>
            <button type="button" className={primaryClass} onClick={() => void confirmUninstallAsr()}>
              Confirmar desinstalação
            </button>
          </div>
        </div>
      )}
    </dialog>
  </div>;
};
