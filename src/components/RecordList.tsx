import React, { useEffect, useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { buttonClass, fieldClass } from '../desktop';

export interface RecordItem {
  id: string;
  name: string;
  /** Contadores e vínculos, já em texto pronto para leitura. */
  details: string[];
  description?: string;
  actions: React.ReactNode;
}

/** Busca sem diferenciar maiúsculas nem acentos. */
function searchKey(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

export function filterRecords<T extends Pick<RecordItem, 'name' | 'details' | 'description'>>(items: T[], query: string): T[] {
  const wanted = searchKey(query);
  if (!wanted) return items;
  return items.filter(item => searchKey([item.name, item.description || '', ...item.details].join(' ')).includes(wanted));
}

/** Excluir vira só ícone para a linha caber em uma altura; o nome completo fica no aria-label. */
export const deleteRowClass = `${buttonClass} !px-2 hover:!border-lauda-danger/40 hover:!text-lauda-danger`;

export const countLabel = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** Lista de cadastros com busca e ações diretas em cada linha. */
export const RecordList: React.FC<{
  title: string;
  items: RecordItem[];
  editingId: string;
  loading: boolean;
  empty: string;
  searchLabel: string;
  newLabel: string;
  onNew(): void;
}> = ({ title, items, editingId, loading, empty, searchLabel, newLabel, onNew }) => {
  const [query, setQuery] = useState('');
  const titleId = useId();
  const newButton = useRef<HTMLButtonElement>(null);
  const previousCount = useRef(items.length);
  // O banco grava o item editado no fim; a ordem alfabética evita que ele mude de lugar ao salvar.
  const visible = [...filterRecords(items, query)].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  // A linha excluída leva o foco junto: devolve-o à lista em vez de perdê-lo no documento.
  useEffect(() => {
    const removed = items.length < previousCount.current;
    previousCount.current = items.length;
    if (removed && document.activeElement === document.body) newButton.current?.focus();
  }, [items.length]);

  return (
    <div role="group" aria-labelledby={titleId} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="text-xs font-bold">{title}{items.length > 0 && ` (${items.length})`}</h3>
        <button ref={newButton} type="button" className={buttonClass} onClick={() => { setQuery(''); onNew(); }}>
          <Plus aria-hidden="true" size={13} />{newLabel}
        </button>
      </div>
      {items.length > 0 && (
        <input type="search" aria-label={searchLabel} placeholder={searchLabel} className={fieldClass} value={query} onChange={event => setQuery(event.target.value)} />
      )}
      {visible.length > 0 && (
        <ul aria-labelledby={titleId} className="max-h-96 space-y-2 overflow-auto p-0.5 text-xs">
          {visible.map(item => (
            <li
              key={item.id}
              data-record-id={item.id}
              aria-current={item.id === editingId ? 'true' : undefined}
              className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border px-3 py-2 ${item.id === editingId ? 'border-lauda-accent bg-lauda-accent/10' : 'border-lauda-line bg-lauda-surface'}`}
            >
              <div className="min-w-24 flex-1">
                <strong className="block break-words text-sm">{item.name}</strong>
                {item.description && <p className="line-clamp-2 break-words">{item.description}</p>}
                <p className="break-words text-lauda-inkSoft">{item.details.join(' · ')}</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">{item.actions}</div>
            </li>
          ))}
        </ul>
      )}
      {visible.length === 0 && (
        <p role="status" className="text-xs text-lauda-inkSoft">
          {items.length ? 'Nenhum resultado para a busca.' : loading ? 'Carregando…' : empty}
        </p>
      )}
    </div>
  );
};
