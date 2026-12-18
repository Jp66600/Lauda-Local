import React, { useEffect, useState } from 'react';
import { Cpu, RefreshCw, Gauge, FolderOpen } from 'lucide-react';
import type { HardwareInfo, ResourceLimits } from '../types';
import { EnvironmentSummary } from '../components/EnvironmentPanel';
import { api, useDesktop, Field, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
import { asrBadgeClass, ollamaFitBadgeClass } from '../hardwareCompatibility';

export const LimitsPage: React.FC = () => {
  const desktop = useDesktop();
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [limits, setLimits] = useState(desktop.prefs.limits);
  const [file, setFile] = useState('');
  const [model, setModel] = useState('small');
  const [message, setMessage] = useState('');
  useEffect(() => setLimits(desktop.prefs.limits), [desktop.prefs.limits]);
  async function refresh() { setLoading(true); try { setHw(await api().getHardwareInfo()); } catch (error) { desktop.error(error); } finally { setLoading(false); } }
  useEffect(() => { void refresh(); }, []);
  const queuedCount = desktop.queue.items.filter(item => item.status === 'pending' || item.id === desktop.queue.activeId).length;
  async function save() {
    try {
      await desktop.save({ limits });
      setMessage(
        queuedCount > 0
          ? `Limites salvos apenas para novos arquivos adicionados. Os ${queuedCount} arquivo(s) já na fila mantêm os limites capturados ao entrar.`
          : 'Limites salvos apenas para novos arquivos adicionados à fila; trabalhos já enfileirados conservam os limites capturados.',
      );
    } catch (error) { desktop.error(error); }
  }
  async function chooseFile() { try { setFile(await api().selectFile() || ''); } catch (error) { desktop.error(error); } }
  async function benchmark() {
    const result = await desktop.runTask('benchmark', { options: { ...desktop.prefs.options, input_path: file, output_dir: desktop.outputDir, model, limits } });
    setMessage(String(result.message || result.error || ''));
    if (result.ok) await refresh();
  }
  return <div className="mx-auto max-w-5xl space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 text-sm font-bold"><Cpu aria-hidden="true" size={18} />Desempenho e diagnóstico da máquina</h2><button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh()}><RefreshCw aria-hidden="true" size={14} className={loading ? 'animate-spin' : ''} />Atualizar diagnóstico</button></div>
    <section className={cardClass}><h3 className="font-semibold text-sm">{hw?.headline || 'Lendo o hardware...'}</h3><div className="grid grid-cols-1 gap-4 sm:grid-cols-3"><div><p className="text-xs text-lauda-inkSoft">Núcleos de CPU</p><strong className="text-xl">{hw?.cpu_count ?? '—'}</strong></div><div><p className="text-xs text-lauda-inkSoft">RAM instalada</p><strong className="text-xl">{hw?.ram_gb ? `${hw.ram_gb} GB` : '—'}</strong></div><div><p className="text-xs text-lauda-inkSoft">Placa identificada</p><strong className="text-sm">{hw?.primary_gpu || 'Nenhuma placa identificada'}</strong></div></div>
      {hw?.findings?.map(finding => <div key={finding.item} className="border-t border-lauda-line pt-3 text-xs"><p><strong>{finding.item}:</strong> {finding.value} <span className="text-lauda-accent">({finding.level})</span></p>{finding.note && <p className="mt-1 text-lauda-inkSoft">{finding.note}</p>}</div>)}
      {hw?.advice.map(text => <p key={text} className="text-xs text-lauda-inkSoft">{text}</p>)}
    </section>
    {hw?.asr_compatibility && (
      <section className={cardClass} aria-label="Compatibilidade de modelos por hardware">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">Compatibilidade de modelos neste hardware</h3>
            <p className="text-xs text-lauda-inkSoft">Transcrição (Whisper / DirectML ou CUDA) e Resumo (Ollama / Vulkan ou CPU) são motores independentes.</p>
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
                <th className="py-1.5">Motivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lauda-line">
              {hw.asr_compatibility.models.map(item => (
                <tr key={item.model}>
                  <td className="py-2 pr-3 font-semibold text-lauda-ink">{item.model}{item.model === hw.asr_compatibility?.recommended_model ? ' ★' : ''}</td>
                  <td className="py-2 pr-3"><span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${asrBadgeClass(item.expected_device)}`}>{item.device_badge}</span></td>
                  <td className="py-2 pr-3">{item.has_onnx_build ? 'Sim' : 'Não'}</td>
                  <td className="py-2 pr-3">{item.est_ram_gb.toFixed(1)} / {item.est_vram_gb.toFixed(1)} GB</td>
                  <td className="py-2 pr-3">{item.local_state}</td>
                  <td className="py-2 text-lauda-inkSoft">{item.reason}</td>
                </tr>
              ))}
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
      </section>
    )}
    {hw?.environment && <section className={cardClass}><h3 className="text-sm font-bold">Verificação do ambiente</h3><p className="text-xs">Opções e limites salvos.</p><EnvironmentSummary report={hw.environment} /></section>}
    <section className={cardClass}><h3 className="text-sm font-bold">Quanto da máquina o Lauda pode usar</h3><div role="group" aria-label="Perfis prontos de uso da máquina" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{hw?.presets?.map(preset => {
      const selected = JSON.stringify(preset.limits) === JSON.stringify(limits);
      return <button type="button" key={preset.key} aria-pressed={selected} onClick={() => setLimits(preset.limits)} className={`${buttonClass} flex-col items-start text-left ${selected ? '!border-lauda-accent' : ''}`}><span>{preset.label}</span><span className="text-[11px] font-normal text-lauda-inkSoft">{preset.blurb}</span></button>;
    })}</div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">{([['cpu_percent','CPU',10,'Controla threads e prioridade; Ollama recebe threads, sem teto rígido de CPU.'],['ram_percent','RAM',10,'Orçamento estimado do ASR; não limita o processo separado do Ollama.'],['gpu_percent','GPU',0,'0% desliga a GPU da transcrição. Ollama tem escolha independente em Configurações.'],['vram_percent','VRAM',10,'Orçamento da transcrição, não é limite rígido de VRAM do Ollama.']] as const).map(([key,label,min,hint]) => <Field key={key} label={`${label}: ${limits[key]}%`} hint={hint}><input type="range" min={min} max={100} step={5} value={limits[key]} aria-valuetext={`${limits[key]} por cento`} onChange={event => setLimits(old => ({ ...old, [key]: Number(event.target.value) }) as ResourceLimits)} className="w-full accent-teal-600" /></Field>)}</div>
      {queuedCount > 0 && <p className="text-xs text-lauda-inkSoft">Os {queuedCount} arquivo(s) ativo(s) ou aguardando na fila mantêm os limites capturados ao entrar; novos limites valem apenas para próximos arquivos adicionados.</p>}
      <div className="flex justify-end"><button type="button" className={primaryClass} onClick={() => void save()}>Salvar limites</button></div>
    </section>
    <section className={cardClass}><h3 className="flex items-center gap-2 text-sm font-bold"><Gauge aria-hidden="true" size={18} />Medir CPU e DirectML</h3><p className="text-xs text-lauda-inkSoft">A medição usa 20 segundos de um arquivo escolhido. O motor mais rápido fica salvo por placa e modelo; sem medição, AMD/Intel continuam na CPU. Na primeira vez pode ser necessário baixar os modelos. Apenas tiny, base, small e large-v3-turbo possuem build DirectML; medium, large-v3 e distil-large-v3 executam somente na CPU ou CUDA.</p>
      {!hw?.directml_available && <p className="text-xs text-lauda-inkSoft">O motor DirectML opcional não está instalado neste ambiente. Instale as dependências de requirements-amd.txt para medir essa placa.</p>}
      <div className="flex flex-wrap items-end gap-3"><div className="min-w-48 flex-1"><Field label="Arquivo para medir"><input readOnly value={file} className={fieldClass} placeholder="Escolha um arquivo de áudio ou vídeo" /></Field></div><button type="button" className={buttonClass} onClick={() => void chooseFile()}><FolderOpen aria-hidden="true" size={15} />Escolher</button><Field label="Modelo"><select className={fieldClass} value={model} onChange={event => setModel(event.target.value)}>{['tiny','base','small','large-v3-turbo'].map(value => <option key={value}>{value}</option>)}</select></Field></div>
      <button type="button" className={primaryClass} disabled={!file || !hw?.directml_available || !!desktop.task || desktop.queue.running || !!desktop.queue.activeId} onClick={() => void benchmark()}>Medir minha placa</button>
      {hw?.bench && Object.values(hw.bench).map((raw, index) => { const result = raw as { gpu: string; model: string; onnx_speed: number; ctranslate2_speed: number }; return <p key={index} className="text-xs">{result.gpu} · {result.model}: CPU {result.ctranslate2_speed}× / DirectML {result.onnx_speed}× tempo real</p>; })}
    </section>
    {message && <p role="status" className="select-text text-xs text-lauda-accent">{message}</p>}
  </div>;
};
