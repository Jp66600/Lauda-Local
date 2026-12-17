import { useEffect, useState } from 'react';
import type { EnvironmentReport, JobOptions } from '../types';
import { api, buttonClass, cardClass } from '../desktop';

export function EnvironmentSummary({ report }: { report: EnvironmentReport }) {
  const pending = report.checks.filter(check => check.required && !check.ok);
  return <div className="space-y-3 text-xs">
    <p role="status">{report.ready ? 'Requisitos encontrados. A carga dos modelos ainda precisa ser conferida.' : `Confira antes de iniciar: ${pending.map(check => check.item).join(', ')}.`}</p>
    {report.ollama?.endpoint && <p className="select-text"><strong>Destino efetivo do Ollama:</strong> {report.ollama.endpoint.host} ({report.ollama.endpoint.scope || 'inválido'}). Resumo e título enviam texto para esse destino; um servidor externo recebe esse texto.</p>}
    <details><summary className="cursor-pointer font-semibold">Ver caminhos, versões e orientações</summary><div className="mt-3 space-y-3">{report.checks.map(check => <div key={check.item}>
      <strong>{check.item}: {check.ok ? 'disponível' : 'pendente'}</strong> ({check.required ? 'necessário para estas opções' : 'opcional'})
      {(check.path || check.version) && <p className="break-all select-text">{check.path} {check.version}</p>}
      {check.reason && <p>{check.reason}</p>}{!check.ok && check.fix && <p>{check.fix}</p>}
    </div>)}</div></details>
    {!!pending.length && <ul className="list-disc space-y-2 pl-5">{pending.map(check => <li key={check.item}><strong>{check.item}:</strong> {check.fix || check.reason}</li>)}</ul>}
  </div>;
}

export function EnvironmentPanel({ options }: { options: Partial<JobOptions> }) {
  const [report, setReport] = useState<EnvironmentReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify(options);
  useEffect(() => {
    let current = true;
    setLoading(true); setReport(null); setError('');
    const timer = setTimeout(() => {
      void api().getHardwareInfo(JSON.parse(key)).then(info => {
        if (current) {
          if (!info.environment) throw new Error('O motor não retornou a verificação do ambiente.');
          setReport(info.environment);
        }
      }).catch(value => { if (current) setError(String(value)); }).finally(() => { if (current) setLoading(false); });
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [key, revision]);
  return <section className={cardClass} aria-label="Verificação inicial do ambiente">
    <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-bold">Verificação do ambiente</h2><button type="button" className={buttonClass} disabled={loading} onClick={() => setRevision(value => value + 1)}>Verificar ambiente</button></div>
    <p className="text-xs text-lauda-inkSoft">Opções da seleção abaixo. A fila existente mantém suas próprias opções. Esta consulta não baixa pesos nem inicia serviços.</p>
    {loading && <p role="status" className="text-xs">Verificando requisitos e destino do Ollama...</p>}
    {error && <p role="alert" className="text-xs">Não foi possível verificar o ambiente: {error}. Confira o Python usado pelo Lauda e tente novamente.</p>}
    {report && <EnvironmentSummary report={report} />}
  </section>;
}
