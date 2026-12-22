import { useId, useState } from 'react';
import { buttonClass, fieldClass, useDesktop } from '../desktop';
import type { JobOptions } from '../types';
import { hasAdvancedCustomization } from '../uiMode';

export function UiModeSelector() {
  const desktop = useDesktop();
  const id = useId();
  const [saving, setSaving] = useState(false);
  return <div className="flex flex-wrap items-center gap-2 text-xs">
    <label htmlFor={id} className="font-semibold">Visualização</label>
    <select id={id} aria-label="Modo de visualização" className={`${fieldClass} !w-auto !py-1.5 !text-xs`}
      value={desktop.prefs.ui_mode || 'simple'} disabled={saving}
      onChange={async event => {
        const ui_mode = event.target.value as 'simple' | 'advanced';
        setSaving(true);
        try { await desktop.save({ ui_mode }); desktop.notify(`Visualização ${ui_mode === 'simple' ? 'Simples' : 'Avançada'} ativada.`); }
        catch (error) { desktop.error(error); }
        finally { setSaving(false); }
      }}>
      <option value="simple">Simples</option><option value="advanced">Avançada</option>
    </select>
  </div>;
}

export function AdvancedOptionsNotice({ options }: { options: Partial<JobOptions> }) {
  const desktop = useDesktop();
  if (desktop.prefs.ui_mode === 'advanced' || !hasAdvancedCustomization(options, desktop.prefs)) return null;
  return <div role="status" data-testid="advanced-options-notice" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-xs">
    <p className="min-w-0 flex-1">Personalizações avançadas continuam ativas e serão usadas nos próximos trabalhos. Os arquivos que já estão na fila não mudam.</p>
    <button type="button" className={buttonClass} onClick={() => void desktop.save({ ui_mode: 'advanced' }).catch(desktop.error)}>Revisar na visualização Avançada</button>
  </div>;
}
