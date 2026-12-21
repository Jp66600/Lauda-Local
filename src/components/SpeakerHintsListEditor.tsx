import React, { useId, useEffect, useRef } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { buttonClass, fieldClass } from '../desktop';
import { MAX_SPEAKER_HINTS, MAX_SPEAKER_HINT_LENGTH } from '../../electron/speaker-hints';
import { speakerHintsListError } from './queueState';

export interface SpeakerHintRow { id: string; value: string }
let nextRowId = 0;
export function createSpeakerHintRows(values: readonly string[] = []): SpeakerHintRow[] {
  return values.map(value => ({ id: `speaker-hint-${++nextRowId}`, value }));
}

interface Props {
  label: React.ReactNode;
  context: string;
  rows: SpeakerHintRow[];
  onChange(rows: SpeakerHintRow[]): void;
  disabled?: boolean;
}

export const SpeakerHintsListEditor: React.FC<Props> = ({ label, context, rows, onChange, disabled = false }) => {
  const prefix = useId();
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<string | 'add' | null>(null);
  useEffect(() => {
    if (!pendingFocus.current) return;
    if (pendingFocus.current === 'add') addButton.current?.focus();
    else inputs.current.get(pendingFocus.current)?.focus();
    pendingFocus.current = null;
  }, [rows]);
  const error = speakerHintsListError(rows.map(row => row.value));
  const seen = new Set<string>();
  function add() {
    if (disabled || rows.length >= MAX_SPEAKER_HINTS) return;
    const [row] = createSpeakerHintRows(['']);
    pendingFocus.current = row.id;
    onChange([...rows, row]);
  }
  function remove(index: number) {
    const remaining = rows.filter((_, i) => i !== index);
    pendingFocus.current = remaining[Math.max(0, index - 1)]?.id ?? 'add';
    onChange(remaining);
  }
  return <fieldset disabled={disabled} aria-label={`Falantes esperados em ${context}`} className="min-w-0 space-y-2" onKeyDown={event => event.stopPropagation()} onDragStart={event => event.stopPropagation()}>
    <legend className="text-xs font-semibold">{label}</legend>
    <p id={`${prefix}-hint`} className="text-[11px] text-lauda-inkSoft">Um nome por linha, apenas neste arquivo. Enter avança ou adiciona. Até {MAX_SPEAKER_HINTS} falantes e {MAX_SPEAKER_HINT_LENGTH} caracteres por nome.</p>
    <ul className="space-y-2">
      {rows.map((row, index) => {
        const key = row.value.trim().toLowerCase();
        const duplicate = Boolean(key && seen.has(key));
        if (key) seen.add(key);
        const rowError = speakerHintsListError([row.value]);
        const feedbackId = `${prefix}-${row.id}-feedback`;
        const inputId = `${prefix}-${row.id}`;
        return <li key={row.id} className="space-y-1">
          <label htmlFor={inputId} className="block text-[11px] text-lauda-inkSoft">Falante {index + 1}</label>
          <div className="flex items-center gap-2">
            <input id={inputId} ref={node => { if (node) inputs.current.set(row.id, node); else inputs.current.delete(row.id); }} type="text"
              aria-label={`Falante ${index + 1} em ${context}`} aria-invalid={rowError ? true : undefined}
              aria-describedby={`${prefix}-hint${duplicate || rowError ? ` ${feedbackId}` : ''}`}
              className={`${fieldClass} min-w-0 flex-1 !py-1.5 !text-xs`} placeholder="Nome do falante" maxLength={MAX_SPEAKER_HINT_LENGTH}
              value={row.value} onChange={event => onChange(rows.map(entry => entry.id === row.id ? { ...entry, value: event.target.value } : entry))}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (rows[index + 1]) inputs.current.get(rows[index + 1].id)?.focus();
                else if (rows.length < MAX_SPEAKER_HINTS) add();
                else addButton.current?.focus();
              }} />
            <button type="button" className={`${buttonClass} min-h-6 min-w-6 shrink-0`} aria-label={`Remover falante ${index + 1} em ${context}`} onClick={() => remove(index)}><Trash2 aria-hidden="true" size={14} />Remover</button>
          </div>
          {(duplicate || rowError) && <p id={feedbackId} role="status" className="text-[11px] text-lauda-danger">{rowError || 'Nome repetido; será enviado apenas uma vez.'}</p>}
        </li>;
      })}
    </ul>
    <button ref={addButton} type="button" className={buttonClass} disabled={disabled || rows.length >= MAX_SPEAKER_HINTS} onClick={add}><Plus aria-hidden="true" size={14} />Adicionar falante</button>
    {rows.length >= MAX_SPEAKER_HINTS && <p role="status" className="text-[11px] text-lauda-inkSoft">Limite de {MAX_SPEAKER_HINTS} falantes atingido. Remova uma linha para adicionar outra.</p>}
    {error && <p role="alert" className="text-[11px] text-lauda-danger">{error}</p>}
  </fieldset>;
};
