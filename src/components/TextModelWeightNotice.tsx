import type { OllamaRecommendations } from '../types';
import type { OllamaFitEvaluation } from '../hardwareCompatibility';
import { buttonClass } from '../desktop';
import { formatGb } from '../format';

/** Aviso em linguagem simples quando o modelo de texto é pesado demais para o computador. */
export function TextModelWeightNotice({ model, fit, recommendations, onUseRecommended }: {
  model: string; fit: OllamaFitEvaluation | null; recommendations?: OllamaRecommendations | null; onUseRecommended(model: string): void;
}) {
  if (!fit?.warning) return null;
  const recommended = recommendations?.recommended_model;
  const entry = recommendations?.catalog.find(item => item.model === recommended);
  const canSwitch = Boolean(recommended && recommended !== model.trim());
  return <div role="status" data-testid="text-model-weight-notice" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-xs">
    <p className="min-w-0 flex-1 text-lauda-ink">O modelo {model} é pesado para este computador{fit.sizeGb != null ? ` (~${formatGb(fit.sizeGb)})` : ''} e pode ficar lento.{canSwitch ? ` Recomendado: ${recommended}${entry ? ` (~${formatGb(entry.size_gb)})` : ''}.` : ''}</p>
    {canSwitch && <button type="button" className={buttonClass} onClick={() => onUseRecommended(recommended!)}>Usar {recommended}</button>}
  </div>;
}
