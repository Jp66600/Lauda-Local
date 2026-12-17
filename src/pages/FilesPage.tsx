import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { HistoryItem } from '../types';
import { api, useDesktop, fieldClass, buttonClass, cardClass } from '../desktop';
import { MigrationPanel } from '../components/MigrationPanel';
const HISTORY_PAGE_SIZE = 100;
const percent = (value?: number) => value === undefined || value === null ? '—' : `${Math.round(value * 100)}%`;
export const FilesPage: React.FC = () => {
  const desktop = useDesktop();
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [warnings, setWarnings] = useState(false);
  const [selected, setSelected] = useState<HistoryItem | null>(null);
  const [page, setPage] = useState(0);
  async function refresh() { try { setHistory(await api().getHistory()); } catch (error) { desktop.error(error); } }
  useEffect(() => { void refresh(); }, []);
  const filtered = useMemo(() => {
    const term = deferredSearch.toLowerCase();
    return history.filter(item => `${item.name} ${item.path}`.toLowerCase().includes(term) && (!warnings || item.status === 'erro' || (item.coverage !== undefined && item.coverage < .9)));
  }, [history, deferredSearch, warnings]);
  useEffect(() => { setPage(0); }, [deferredSearch, warnings, history]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / HISTORY_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visible = useMemo(
    () => filtered.slice(safePage * HISTORY_PAGE_SIZE, (safePage + 1) * HISTORY_PAGE_SIZE),
    [filtered, safePage],
  );
  async function clear() { if (!confirm('Limpar somente o histórico? Os arquivos gerados permanecerão no disco.')) return; try { await api().clearHistory(); setHistory([]); setSelected(null); } catch (error) { desktop.error(error); } }
  const open = (path: string, reveal = false) => { void (reveal ? api().revealPath(path) : api().openPath(path)).catch(desktop.error); };
  return <div className="mx-auto max-w-6xl space-y-5"><section className={cardClass}>
    <div className="flex items-center justify-between"><h2 className="text-sm font-bold">Histórico de trabalhos</h2><div className="flex gap-2"><button className={buttonClass} onClick={() => void refresh()}><RefreshCw size={14} />Atualizar</button><button className={buttonClass} disabled={!!desktop.queue.activeId || !!desktop.task} onClick={() => void clear()}>Limpar histórico</button></div></div>
    <div className="flex items-center gap-3"><input aria-label="Buscar no histórico" className={fieldClass} placeholder="Procurar por nome ou caminho..." value={search} onChange={event => setSearch(event.target.value)} /><label className="flex shrink-0 gap-2 text-xs"><input type="checkbox" checked={warnings} onChange={event => setWarnings(event.target.checked)} />Com avisos</label></div>
    {filtered.length > HISTORY_PAGE_SIZE && <div className="flex items-center justify-between text-[11px] text-lauda-inkSoft"><span>Mostrando {safePage * HISTORY_PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * HISTORY_PAGE_SIZE)} de {filtered.length} registros</span><div className="flex gap-2"><button type="button" className={buttonClass} disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Anterior</button><button type="button" className={buttonClass} disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>Próxima</button></div></div>}
    <div className="overflow-auto"><table className="w-full text-left text-xs"><thead className="border-b border-lauda-line text-lauda-inkSoft"><tr>{['Quando','Arquivo','Duração','Modelo','Velocidade','Cobertura','Situação'].map(label => <th key={label} className="p-3 font-semibold">{label}</th>)}</tr></thead><tbody>{visible.map((item,index) => <tr key={`${item.processed_at}-${index}`} className={`cursor-pointer border-b border-lauda-line hover:bg-lauda-surface ${selected === item ? 'bg-lauda-surface' : ''}`} onClick={() => setSelected(item)}><td className="whitespace-nowrap p-3">{item.processed_at ? new Date(item.processed_at).toLocaleString('pt-BR') : '—'}</td><td className="max-w-xs truncate p-3" title={item.path}><button className="text-left font-semibold" onClick={() => setSelected(item)}>{item.name || item.path}</button></td><td className="p-3">{item.duration_seconds ? `${Math.round(item.duration_seconds / 60)} min` : '—'}</td><td className="p-3">{item.model || '—'}</td><td className="p-3">{item.realtime_factor ? `${item.realtime_factor.toFixed(1)}×` : '—'}</td><td className="p-3">{percent(item.coverage)}</td><td className={`p-3 ${item.status === 'erro' ? 'text-lauda-danger' : 'text-lauda-accent'}`}>{item.status === 'erro' ? 'Erro' : 'Concluído'}</td></tr>)}</tbody></table>{!filtered.length && <p className="p-6 text-center text-xs text-lauda-inkSoft">Nenhum trabalho encontrado.</p>}</div>
    {selected && <div className="space-y-3 rounded-lg border border-lauda-line bg-lauda-surface p-4 text-xs"><strong>{selected.name}</strong><p className="break-all select-text text-lauda-inkSoft">{selected.path}</p><p>CPU/GPU: {selected.device || '—'} · Cobertura: {percent(selected.coverage)} · Confiança média: {selected.confidence?.toFixed(2) ?? '—'}</p>{selected.detail && <p className="select-text text-lauda-danger">{selected.detail}</p>}<div className="flex gap-2">{selected.report_path && <button className={buttonClass} onClick={() => open(selected.report_path!)}>Abrir laudo</button>}{selected.transcript_path && <button className={buttonClass} onClick={() => open(selected.transcript_path!)}>Abrir transcrição</button>}{selected.report_path && <button className={buttonClass} onClick={() => open(selected.report_path!, true)}>Mostrar arquivo na pasta</button>}{selected.output_dir && <button className={buttonClass} onClick={() => open(selected.output_dir)}>Abrir pasta de saída</button>}</div></div>}
  </section><MigrationPanel /></div>;
};
