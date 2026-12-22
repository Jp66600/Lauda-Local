import React from 'react';
import { fieldClass } from '../desktop';
import type { SummaryTemplate, SummaryTemplateLibrary } from '../types';
import { BUILTIN_STYLES, CUSTOM_STYLE_PREFIX } from '../summaryTemplates';

type Props = {
  id?: string;
  label: string;
  value: string;
  library: SummaryTemplateLibrary;
  /** Template já escolhido que não está mais no banco. */
  missing?: SummaryTemplate | null;
  disabled?: boolean;
  className?: string;
  onChange: (value: string) => void;
};

export const SummaryStyleSelect: React.FC<Props> = ({ id, label, value, library, missing, disabled, className = '', onChange }) => {
  const known = !value.startsWith(CUSTOM_STYLE_PREFIX) || library.templates.some(item => `${CUSTOM_STYLE_PREFIX}${item.id}` === value);
  return (
    <select id={id} aria-label={label} className={`${fieldClass} ${className}`} disabled={disabled} value={value} onChange={event => onChange(event.target.value)}>
      <optgroup label="Estilos do Lauda">
        {BUILTIN_STYLES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </optgroup>
      {(library.templates.length > 0 || !known) && (
        <optgroup label="Meus templates">
          {!known && <option value={value} disabled>{missing?.name || 'Template'} (excluído)</option>}
          {library.templates.map(item => <option key={item.id} value={`${CUSTOM_STYLE_PREFIX}${item.id}`}>{item.name}</option>)}
        </optgroup>
      )}
    </select>
  );
};
