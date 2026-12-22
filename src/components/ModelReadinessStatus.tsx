import type { ModelReadiness } from '../modelReadiness';

export function ModelReadinessStatus({ status, testId, checking = false }: { status: ModelReadiness; testId: string; checking?: boolean }) {
  return <div role="status" data-testid={testId} className="space-y-1 text-xs">
    <span className={`inline-block rounded-full border px-2 py-0.5 font-semibold ${status.state === 'ready' ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : status.state === 'unknown' ? 'border-lauda-line text-lauda-inkSoft' : 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'}`}>{status.label}</span>
    <p>{checking && status.state === 'unknown' ? 'Verificando os modelos…' : status.message}</p>
    <p className="text-lauda-inkSoft">{status.device}</p>
  </div>;
}
