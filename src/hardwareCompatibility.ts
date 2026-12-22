import { formatGb } from './format';
import type { AsrCompatibilityReport, AsrModelCompatibility, OllamaRecommendations } from './types';

export interface OllamaFitEvaluation {
  fit: 'Cabe na VRAM' | 'Misto GPU+RAM' | 'CPU' | 'Não estimável';
  warning: string;
  sizeGb: number | null;
  runtimeGb: number | null;
}

const SIZE_TAG_RE = /:(\d+(?:\.\d+)?)b\b/i;

export function describeHardwareAcceleration(compat: AsrCompatibilityReport | undefined): { label: string; note: string } {
  if (!compat) return { label: 'Aceleração ainda não verificada', note: 'Atualize o diagnóstico para consultar os motores disponíveis.' };
  if (compat.has_cuda) return { label: 'CUDA disponível', note: 'O modo Automático usa CUDA na NVIDIA, respeitando os limites de memória.' };
  if (compat.gpu_vendor === 'amd' || compat.gpu_vendor === 'intel') {
    const ready = compat.models.some(model => model.vulkan_installed && model.vulkan_supported);
    return {
      label: compat.vulkan_available ? (ready ? 'Vulkan disponível · pesos instalados' : 'Vulkan disponível · faltam pesos') : 'Vulkan compatível · preparar motor',
      note: 'Vulkan é o caminho recomendado para AMD/Intel. O modo Automático usa os modelos preparados que cabem na memória da placa; Somente CPU e os limites de GPU continuam valendo. A aceleração é confirmada ao transcrever.',
    };
  }
  return { label: 'Transcrição na CPU', note: 'O processador está disponível para transcrever sem aceleração de vídeo.' };
}

export function asrBadgeClass(expectedDevice: AsrModelCompatibility['expected_device'], state?: AsrModelCompatibility['gpu_state']): string {
  if (state === 'setup_required') return 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300';
  if (expectedDevice === 'cuda' || expectedDevice === 'directml' || expectedDevice === 'vulkan' || state === 'ready') {
    return 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  }
  return 'border-lauda-line bg-lauda-surface text-lauda-inkSoft';
}

export function ollamaFitBadgeClass(fit: string): string {
  if (fit === 'Cabe na VRAM') {
    return 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  }
  if (fit === 'Misto GPU+RAM') {
    return 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300';
  }
  return 'border-lauda-line bg-lauda-surface text-lauda-inkSoft';
}

export function evaluateOllamaModelFit(
  model: string,
  recs: OllamaRecommendations | null | undefined,
  overrides?: { cpuOnly?: boolean },
): OllamaFitEvaluation | null {
  if (!recs) return null;
  const trimmed = (model || '').trim() || recs.current_model;
  const normalized = trimmed.toLowerCase();
  const cpuOnly = overrides?.cpuOnly !== undefined ? overrides.cpuOnly || recs.vram_gb == null : recs.cpu_only;
  const entry = recs.catalog.find(item => item.model.toLowerCase() === normalized);

  if (entry && cpuOnly === recs.cpu_only) {
    return {
      fit: entry.fit,
      warning: recs.endpoint_local ? entry.warning : '',
      sizeGb: entry.size_gb,
      runtimeGb: entry.runtime_gb,
    };
  }

  let sizeGb: number | null = entry ? entry.size_gb : null;
  let runtimeGb: number | null = entry ? entry.runtime_gb : null;
  if (sizeGb == null || runtimeGb == null) {
    const match = normalized.match(SIZE_TAG_RE);
    if (!match) {
      return { fit: cpuOnly ? 'CPU' : 'Não estimável', warning: '', sizeGb: null, runtimeGb: null };
    }
    const billions = Number(match[1]);
    sizeGb = Math.round(Math.max(0.4, billions * 0.66) * 10) / 10;
    runtimeGb = Math.round((sizeGb + Math.max(0.5, billions * 0.12)) * 10) / 10;
  }

  if (cpuOnly || recs.vram_gb == null) {
    const warning =
      recs.endpoint_local && recs.ram_gb != null && runtimeGb > recs.ram_gb * 0.65
        ? `Pesado para ${formatGb(recs.ram_gb)} de RAM na CPU (~${formatGb(sizeGb)} em disco; ~${formatGb(runtimeGb)} em uso) — pode ficar lento ou pressionar a memória.`
        : '';
    return { fit: 'CPU', warning, sizeGb, runtimeGb };
  }

  if (runtimeGb <= recs.vram_gb - 0.5) {
    return { fit: 'Cabe na VRAM', warning: '', sizeGb, runtimeGb };
  }

  let warning = '';
  if (recs.endpoint_local) {
    warning = `Excede os ${formatGb(recs.vram_gb)} de VRAM detectados (~${formatGb(sizeGb)} pesos / ~${formatGb(runtimeGb)} com contexto) e vai dividir carga com CPU/RAM ou ficar lento.`;
    if (recs.ram_gb != null && runtimeGb > recs.vram_gb + recs.ram_gb * 0.55) {
      warning += ` Também pressiona os ${formatGb(recs.ram_gb)} de RAM.`;
    }
  }
  return { fit: 'Misto GPU+RAM', warning, sizeGb, runtimeGb };
}

export function describeAsrBanner(
  selected: AsrModelCompatibility | undefined,
  compat: AsrCompatibilityReport | undefined,
  options: { device?: string; processing_profile?: string },
): {
  showBanner: boolean;
  tone: 'warning' | 'info';
  message: string;
  switchTarget: string | null;
  switchLabel: string | null;
  secondaryTarget: string | null;
  secondaryLabel: string | null;
  showLimitsShortcut: boolean;
} | null {
  if (!selected || !compat) return null;
  if (options.device === 'cpu' || options.processing_profile === 'cpu_only') return null;
  if (selected.gpu_action && selected.expected_device === 'cpu') return {
    showBanner: true, tone: 'info', message: `${selected.model}: ${selected.reason}`,
    switchTarget: null, switchLabel: null, secondaryTarget: null, secondaryLabel: null,
    showLimitsShortcut: selected.gpu_action === 'benchmark',
  };

  const hasGpu = compat.has_cuda || compat.gpu_vendor === 'amd' || compat.gpu_vendor === 'intel';
  const gpuLabel = compat.gpu_label || 'sua placa';

  if (!selected.gpu_compatible && hasGpu) {
    const primaryTarget =
      compat.recommended_model && compat.recommended_model !== selected.model
        ? compat.recommended_model
        : null;
    const secondaryTarget =
      compat.gpu_recommended_model &&
      compat.gpu_recommended_model !== selected.model &&
      compat.gpu_recommended_model !== primaryTarget
        ? compat.gpu_recommended_model
        : null;
    const switchLabel = primaryTarget
      ? compat.has_cuda || compat.directml_available
        ? `Usar recomendado para sua placa (${primaryTarget})`
        : `Usar recomendado (${primaryTarget})`
      : null;
    const secondaryLabel = secondaryTarget
      ? compat.directml_available ? `Usar ${secondaryTarget} (medir DirectML)` : `Usar ${secondaryTarget} (DirectML requer configuração)`
      : null;
    return {
      showBanner: true,
      tone: 'warning',
      message: `${selected.model} em ${gpuLabel}: ${selected.reason}`,
      switchTarget: primaryTarget,
      switchLabel,
      secondaryTarget,
      secondaryLabel,
      showLimitsShortcut:
        selected.reason_code === 'directml_not_installed' ||
        selected.reason_code === 'no_directml_build' ||
        selected.reason_code === 'awaiting_benchmark',
    };
  }

  if (selected.reason_code === 'awaiting_benchmark') {
    return {
      showBanner: true,
      tone: 'info',
      message: `${selected.model} em ${gpuLabel}: ${selected.reason}`,
      switchTarget: null,
      switchLabel: null,
      secondaryTarget: null,
      secondaryLabel: null,
      showLimitsShortcut: true,
    };
  }

  if (selected.expected_device === 'cpu' && !selected.ram_sufficient && compat.recommended_model !== selected.model) {
    return {
      showBanner: true,
      tone: 'warning',
      message: `${selected.model}: ${selected.reason}`,
      switchTarget: compat.recommended_model,
      switchLabel: `Usar recomendado (${compat.recommended_model})`,
      secondaryTarget: null,
      secondaryLabel: null,
      showLimitsShortcut: false,
    };
  }

  return null;
}
