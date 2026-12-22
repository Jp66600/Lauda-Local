import { ollamaFitBadgeClass } from '../hardwareCompatibility';
import type { OllamaRecommendations, OllamaServiceState } from '../types';
import { OllamaServiceStatus } from './OllamaServiceStatus';
import { decimalPt } from '../format';

export interface OllamaDiagnosisData extends OllamaServiceState {
  recommendations?: OllamaRecommendations;
  endpoint?: { host: string; local: boolean };
  selected_models?: { role: string; requested: string; resolved?: string | null; state: string; readiness: string }[];
  loaded?: {
    model: string; device: string; vram_bytes?: number | null; size_bytes?: number | null;
    details?: { quantization_level?: string }; evidence?: string; backend?: string; vendor?: string;
    context_length?: number | null;
  }[];
  assessments?: {
    model: string; fit: string; weights_bytes?: number | null;
    capacity?: { ram_available_bytes?: number | null; vram_total_bytes?: number | null };
    context_requested?: number; context_max_tokens?: number | null; notice?: string; context_warning?: string;
  }[];
  server?: { version: string };
  state?: string;
  server_gpu?: string;
  server_driver?: string;
  inference_state?: string;
  gpu_readiness?: string;
  support_notice?: string;
  support_source?: string;
  support_checked?: string;
}

function memory(bytes: number | null | undefined) {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return 'Não informado';
  if (bytes >= 1024 ** 3) return `${decimalPt(bytes / 1024 ** 3, 2)} GiB`;
  return `${decimalPt(bytes / 10 ** 6, bytes > 0 && bytes < 100_000 ? 3 : 1)} MB`;
}

export function OllamaDiagnosis({ diagnosis, available, onRefresh, onEditDestination, checking, disabled }: { diagnosis: OllamaDiagnosisData; available: boolean; onRefresh?: () => Promise<void>; onEditDestination?: () => void; checking?: boolean; disabled?: boolean }) {
  const statusCode = diagnosis.status_code || '';
  const stateLabel = available
    ? 'Disponível'
    : statusCode === 'service_stopped'
      ? 'Pronto (automático)'
      : statusCode === 'not_installed'
        ? 'Não instalado'
        : 'Indisponível';
  const badgeClass = available || statusCode === 'service_stopped'
    ? 'border-lauda-accent/40 text-lauda-accent'
    : statusCode === 'not_installed'
      ? 'border-amber-600/40 text-amber-800 dark:text-amber-300'
      : 'border-lauda-danger/40 text-lauda-danger';
  const visibleModels = (diagnosis.selected_models ?? []).filter(item => available || item.state !== 'não verificável');
  return (
    <section aria-label="Diagnóstico Ollama" className="space-y-3 rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">Status da IA local (resumo e títulos)</h3>
        <span className={`rounded-full border px-2 py-0.5 ${badgeClass}`}>{stateLabel}</span>
      </div>
      {diagnosis.status_code && <OllamaServiceStatus diagnosis={diagnosis} onRefresh={onRefresh} onEditDestination={onEditDestination} checking={checking} disabled={disabled} />}
      {visibleModels.map(item => (
        <div key={item.role} aria-label={`Estado do modelo ${item.role}`} className="flex flex-wrap items-center gap-2">
          <span className="capitalize">{item.role}</span>
          <span>{item.requested}{item.resolved && item.resolved !== item.requested ? ` → ${item.resolved}` : ''}</span>
          <span className={`rounded-full border px-2 py-0.5 ${item.state === 'carregado' || item.state === 'detectado' ? 'border-lauda-accent/40 bg-lauda-accent/10 text-lauda-accent' : 'border-lauda-line bg-lauda-paper'}`}>{item.state === 'detectado' ? 'instalado' : item.state}</span>
        </div>
      ))}
      {diagnosis.loaded?.map((item, index) => (
        <p key={index}><strong>{item.model}</strong> · <span className="uppercase">{item.device}</span> · VRAM {memory(item.vram_bytes)} / total {memory(item.size_bytes)}</p>
      ))}
      {diagnosis.assessments?.map(item => (
        <div key={item.model} aria-label={`Memória do modelo ${item.model}`} className="space-y-1 border-t border-lauda-line pt-2">
          <p className="flex flex-wrap items-center gap-2"><strong>{item.model}</strong><span className={`rounded-full border px-2 py-0.5 ${ollamaFitBadgeClass(item.fit)}`}>{item.fit}</span></p>
          <p>Pesos em disco (estimativa) {memory(item.weights_bytes)}{diagnosis.endpoint?.local && <> · RAM disponível {memory(item.capacity?.ram_available_bytes)} · VRAM total {memory(item.capacity?.vram_total_bytes)}</>}</p>
          {item.context_warning && <p role="status">{item.context_warning}</p>}
        </div>
      ))}
      <details className="space-y-2 border-t border-lauda-line pt-2">
        <summary className="cursor-pointer font-semibold">Detalhes técnicos e diagnóstico</summary>
        <p className="break-all"><strong>Destino efetivo:</strong> {diagnosis.endpoint?.host || 'Não informado'}{diagnosis.endpoint && (diagnosis.endpoint.local ? ' · neste computador' : ' · servidor externo')}</p>
        <p>Servidor {diagnosis.server?.version || 'não verificável'} · {diagnosis.state || statusCode || 'desconhecido'}</p>
        <p>GPU e driver do servidor: {diagnosis.server_gpu} / {diagnosis.server_driver}</p>
        <p>Inferência nesta consulta: {diagnosis.inference_state} · aptidão AMD: {diagnosis.gpu_readiness}</p>
        {diagnosis.selected_models?.map(item => <p key={item.role}>{item.role} ({item.requested}): {item.state} · {item.readiness}</p>)}
        {diagnosis.loaded?.map((item, index) => <p key={index}>{item.model}: {item.details?.quantization_level || 'quantização não informada'} · {item.evidence} · backend: {item.backend} · fabricante: {item.vendor} · contexto: {item.context_length ?? 'não informado'} tokens.</p>)}
        {diagnosis.assessments?.map(item => <p key={item.model}>{item.model}: contexto solicitado {item.context_requested || 'automático'} · máximo {item.context_max_tokens ?? 'não informado'} tokens. {item.notice}</p>)}
        <p>{diagnosis.support_notice} <span className="break-all select-text">{diagnosis.support_source}</span> ({diagnosis.support_checked}).</p>
        <p>Consulte o JSON do trabalho para confirmar o dispositivo usado em uma inferência.</p>
      </details>
    </section>
  );
}
