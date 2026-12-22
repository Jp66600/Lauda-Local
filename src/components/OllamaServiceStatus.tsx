import { useEffect, useState } from 'react';
import type { OllamaServiceState } from '../types';
import { api, buttonClass, primaryClass, useDesktop } from '../desktop';

interface Props {
  diagnosis: OllamaServiceState;
  onRefresh?: () => Promise<void>;
  onEditDestination?: () => void;
  checking?: boolean;
  disabled?: boolean;
  showAdvancedControls?: boolean;
}

export function OllamaServiceStatus({ diagnosis, onRefresh, onEditDestination, checking, disabled, showAdvancedControls = false }: Props) {
  const desktop = useDesktop();
  const advanced = desktop.prefs.ui_mode === 'advanced';
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<OllamaServiceState | null>(null);
  useEffect(() => { setFailure(null); }, [diagnosis]);
  const state = failure ?? diagnosis;
  const busy = starting || checking || disabled || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running;
  const statusCode = state.status_code || '';
  const hasServiceError = ['unreachable_external', 'invalid_endpoint', 'api_error', 'timeout'].includes(statusCode);
  async function refresh() {
    setFailure(null);
    await onRefresh?.();
  }
  async function start() {
    setStarting(true);
    setFailure(null);
    try {
      const result = await desktop.runTask('start-ollama', {});
      if (result.ok) desktop.notify(String(result.message || 'Ollama disponível.'));
      if (result.ok || result.cancelled) await onRefresh?.();
      else if (result.diagnosis) setFailure(result.diagnosis as OllamaServiceState);
    } catch (error) { desktop.error(error); }
    finally { setStarting(false); }
  }
  if (!advanced && !failure && !hasServiceError && statusCode !== 'not_installed') return null;
  return <div aria-label="Estado do serviço Ollama" className="space-y-2 text-xs">
    <p role="status">{starting ? 'Abrindo Ollama…' : checking ? 'Verificando o Ollama…' : state.user_message || 'Verifique o Ollama nas configurações.'}</p>
    {statusCode === 'not_installed' && <ol className="list-inside list-decimal space-y-1 text-lauda-inkSoft">
      <li>Abra o site oficial e instale o Ollama neste computador.</li>
      <li>Ou continue usando o Lauda normalmente apenas para transcrição e legendas.</li>
    </ol>}
    {hasServiceError && <p className="text-lauda-inkSoft">Tente novamente ou continue apenas com a transcrição. Na visualização Avançada, você pode revisar a conexão.</p>}
    <div className="flex flex-wrap gap-2">
      {advanced && showAdvancedControls && state.can_start_local && <button type="button" className={primaryClass} disabled={busy} onClick={() => void start()}>Iniciar Ollama agora</button>}
      {statusCode === 'not_installed' && <button type="button" className={buttonClass} onClick={() => void api().openOllamaDownload().catch(desktop.error)}>Instalar Ollama (site oficial)</button>}
      {onRefresh && <button type="button" className={buttonClass} disabled={busy} onClick={() => void refresh()}>Verificar novamente</button>}
      {advanced && hasServiceError && onEditDestination && <button type="button" className={buttonClass} disabled={starting} onClick={onEditDestination}>Editar Destino do Ollama</button>}
    </div>
    {advanced && (hasServiceError || showAdvancedControls) && state.technical_detail && <details><summary className="cursor-pointer font-semibold">Ver detalhe técnico</summary><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all pt-2 select-text">{state.technical_detail}</pre></details>}
  </div>;
}
