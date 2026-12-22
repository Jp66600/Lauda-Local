import { useEffect, useId, useRef, useState } from 'react';
import type { EnvironmentReport, HardwareInfo, JobOptions } from '../types';
import { api, buttonClass, cardClass } from '../desktop';
import { describePending } from '../modelReadiness';

export function EnvironmentSummary({ report }: { report: EnvironmentReport }) {
  const pending = report.checks.filter(check => check.required && !check.ok);
  return <div className="space-y-3 text-xs">
    <p role="status">{report.ready ? 'Requisitos encontrados. A carga dos modelos ainda precisa ser conferida.' : `Confira antes de iniciar: ${pending.map(check => check.item).join(', ')}.`}</p>
    <details><summary className="cursor-pointer font-semibold">Ver caminhos, versões e orientações</summary><div className="mt-3 space-y-3">{report.ollama?.endpoint && <p className="select-text"><strong>Destino efetivo do Ollama:</strong> {report.ollama.endpoint.host} ({report.ollama.endpoint.scope || 'inválido'}). Resumo e título enviam texto para esse destino; um servidor externo recebe esse texto.</p>}{report.checks.map(check => <div key={check.item}>
      <strong>{check.item}: {check.ok ? 'disponível' : 'pendente'}</strong> ({check.required ? 'necessário para estas opções' : 'opcional'})
      {(check.path || check.version) && <p className="break-all select-text">{check.path} {check.version}</p>}
      {check.reason && <p>{check.reason}</p>}{!check.ok && check.fix && <p>{check.fix}</p>}
    </div>)}</div></details>
    {!!pending.length && <ul className="list-disc space-y-2 pl-5">{pending.map(check => <li key={check.item}><strong>{check.item}:</strong> {check.fix || check.reason}</li>)}</ul>}
  </div>;
}

export function EnvironmentPanel({ options, compact = false, advanced = true, refreshToken = 0, selectionKey, onHardwareInfo, onLoadingChange }: { options: Partial<JobOptions>; compact?: boolean; advanced?: boolean; refreshToken?: number; selectionKey?: string; onHardwareInfo?: (info: HardwareInfo | null, selectionKey: string) => void; onLoadingChange?: (loading: boolean) => void }) {
  const [report, setReport] = useState<EnvironmentReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const onHardwareInfoRef = useRef(onHardwareInfo);
  onHardwareInfoRef.current = onHardwareInfo;
  const onLoadingChangeRef = useRef(onLoadingChange);
  onLoadingChangeRef.current = onLoadingChange;
  const key = JSON.stringify(options);
  // Sem selectionKey, qualquer mudança descarta o resultado anterior.
  const selection = selectionKey ?? key;
  const shownSelection = useRef<string | null>(null);
  useEffect(() => { onLoadingChangeRef.current?.(loading); }, [loading]);
  useEffect(() => {
    let current = true;
    const clear = () => { shownSelection.current = null; setReport(null); onHardwareInfoRef.current?.(null, selection); };
    setLoading(true); setError('');
    // Mantém o último resultado enquanto revalida a mesma seleção de modelos.
    if (shownSelection.current !== selection) clear();
    const timer = setTimeout(() => {
      void api().getHardwareInfo(JSON.parse(key)).then(info => {
        if (current) {
          if (!info.environment) throw new Error('O motor não retornou a verificação do ambiente.');
          setReport(info.environment);
          shownSelection.current = selection;
          onHardwareInfoRef.current?.(info, selection);
        }
      }).catch(value => { if (current) { clear(); setError(String(value)); } }).finally(() => { if (current) setLoading(false); });
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [key, selection, revision, refreshToken]);
  const pending = report?.checks.filter(check => check.required && !check.ok).length ?? 0;
  const pendingMessages = describePending(report);
  const status = loading && !report ? 'Verificando ambiente…' : error ? 'Ambiente não verificado' : pending ? `${pending} ${pending === 1 ? 'pendência' : 'pendências'}` : 'Ambiente pronto';
  return <section className={compact ? 'text-xs' : cardClass} aria-label="Verificação inicial do ambiente">
    {!advanced && <div role="status" className={pending ? 'space-y-1 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3' : ''}>
      <p className={pending ? 'font-semibold' : ''}>{status}{pending ? ' antes de processar' : ''}</p>
      {pending > 0 && <ul className="list-disc space-y-1 pl-5">{pendingMessages.map(text => <li key={text}>{text}</li>)}</ul>}
    </div>}
    {advanced && compact && <button type="button" aria-expanded={expanded} aria-controls={detailsId} className={`${buttonClass} rounded-full ${pending ? 'border-amber-600/40' : ''}`} onClick={() => setExpanded(value => !value)}><span role="status">{status}</span><span>— {expanded ? 'Ocultar detalhes' : 'Ver detalhes'}</span></button>}
    {advanced && <div id={detailsId} hidden={compact && !expanded} className={compact ? 'mt-2 rounded-lg border border-lauda-line p-3 space-y-3' : 'space-y-3'}>
    <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-bold">Verificação do ambiente</h2><button type="button" className={buttonClass} disabled={loading} onClick={() => setRevision(value => value + 1)}>Verificar ambiente</button></div>
    <p className="text-xs text-lauda-inkSoft">Requisitos das opções selecionadas. Nenhum modelo será baixado nesta consulta.</p>
    {loading && <p role="status" className="text-xs">Verificando requisitos...</p>}
    {error && <p role="alert" className="text-xs">Não foi possível verificar o ambiente: {error}. Confira o Python usado pelo Lauda e tente novamente.</p>}
    {report && <EnvironmentSummary report={report} />}
    </div>}
  </section>;
}
