import React, { useEffect, useState } from 'react';
import { Copy, RefreshCw, FolderOpen, FileText } from 'lucide-react';
import type { OutputFileEntry, Density } from '../types';
import { api, useDesktop, buttonClass, primaryClass, fieldClass, cardClass } from '../desktop';
interface Props { outputDir: string; fileExtensions: string[]; emptyMessage: string; allowBackfill?: boolean }
interface SpeechSegment { start: number; end: number; text: string; speaker?: string | null }
function clock(seconds: number) { return new Date(Math.max(0, seconds) * 1000).toISOString().slice(11, 19); }
export const FileTabsViewer: React.FC<Props> = ({ outputDir, fileExtensions, emptyMessage, allowBackfill }) => {
  const desktop = useDesktop();
  const [files, setFiles] = useState<OutputFileEntry[]>([]);
  const [current, setCurrent] = useState('');
  const [content, setContent] = useState('');
  const [segments, setSegments] = useState<SpeechSegment[]>([]);
  const [zip, setZip] = useState('');
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'text' | 'structured'>('structured');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [density, setDensity] = useState<Density>(desktop.prefs.options.subtitle_density || 'equilibrada');
  const [vtt, setVtt] = useState(!!desktop.prefs.options.write_vtt);
  const filterKey = fileExtensions.join('|');
  async function refresh() {
    if (!outputDir) return;
    setLoading(true);
    try { const entries = (await api().getOutputFiles(outputDir)).filter(file => fileExtensions.some(ext => file.name.endsWith(ext))); setFiles(entries); setCurrent(old => entries.some(file => file.path === old) ? old : entries[0]?.path || ''); }
    catch (error) { desktop.error(error); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [outputDir, filterKey]);
  useEffect(() => {
    let cancelled = false;
    setContent(''); setSegments([]); setZip('');
    if (!current) return;
    setLoading(true);
    void api().readFile(current).then(value => { if (!cancelled) setContent(value); }).catch(desktop.error).finally(() => { if (!cancelled) setLoading(false); });
    const dataPath = current.replace(/\.(report|transcript)\.txt$|\.(srt|vtt)$/i, '.data.json');
    void api().readFile(dataPath).then(value => { const data = JSON.parse(value); if (!cancelled) { setSegments(data.segments || []); setZip(data.outputs?.zip || ''); } }).catch(() => { /* O texto legado continua visível sem JSON. */ });
    return () => { cancelled = true; };
  }, [current]);
  async function backfill() { const result = await desktop.runTask('backfill', { output_dir: outputDir, density, formats: vtt ? ['srt','vtt'] : ['srt'] }); setMessage([String(result.message || result.error || ''), ...(result.errors as string[] || [])].join('\n')); await refresh(); }
  const selected = files.find(file => file.path === current);
  const isTranscript = current.endsWith('.transcript.txt');
  const isSubtitle = /\.(srt|vtt)$/i.test(current);
  const cues = isSubtitle ? content.replace(/^WEBVTT[^\n]*\n/i, '').trim().split(/\r?\n\s*\r?\n/).map(block => { const lines = block.split(/\r?\n/); const index = lines.findIndex(line => line.includes('-->')); return index < 0 ? null : { time: lines[index], text: lines.slice(index + 1).join('\n') }; }).filter((cue): cue is { time: string; text: string } => !!cue) : [];
  const visible = files.filter(file => `${file.name} ${file.relativePath || ''}`.toLowerCase().includes(search.toLowerCase()));
  const act = (fn: () => Promise<unknown>) => { void fn().catch(desktop.error); };
  return <div className="space-y-4">
    {allowBackfill && <section className={cardClass}><h3 className="text-sm font-semibold">Gerar legendas que faltam</h3><p className="text-xs text-lauda-inkSoft">Usa os trechos dos arquivos JSON já processados. Preserva as legendas existentes e atualiza o ZIP; não transcreve de novo.</p><div className="flex flex-wrap items-center gap-3"><select aria-label="Densidade das legendas antigas" className={`${fieldClass} !w-auto`} value={density} onChange={event => setDensity(event.target.value as Density)}><option value="curta">Curtas</option><option value="equilibrada">Equilibradas</option><option value="longa">Longas</option></select><label className="flex gap-2 text-xs"><input type="checkbox" checked={vtt} onChange={event => setVtt(event.target.checked)} />Também VTT</label><button className={primaryClass} disabled={!outputDir || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void backfill()}>Gerar as que faltam</button></div>{message && <pre role="status" className="whitespace-pre-wrap text-xs select-text">{message}</pre>}</section>}
    <div className="flex gap-3"><input aria-label="Buscar resultado" placeholder="Procurar por trabalho..." className={fieldClass} value={search} onChange={event => setSearch(event.target.value)} /><button className={buttonClass} disabled={loading} onClick={() => void refresh()}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />Atualizar</button></div>
    <p className="break-all text-[11px] text-lauda-inkSoft select-text">Pasta: {outputDir || 'Escolha uma pasta em Novo trabalho.'}</p>
    <div className="flex max-h-40 flex-wrap gap-2 overflow-auto">{visible.map(file => <button key={file.path} className={`${buttonClass} max-w-sm truncate ${file.path === current ? '!border-lauda-accent !text-lauda-accent' : ''}`} title={file.path} onClick={() => setCurrent(file.path)}>{file.relativePath?.split(/[\\/]/).filter(part => part !== '.arquivos').join(' / ') || file.name}</button>)}</div>
    {!selected ? <div className={`${cardClass} py-12 text-center text-xs text-lauda-inkSoft`}><FileText className="mx-auto mb-3" />{loading ? 'Lendo a pasta...' : emptyMessage}</div> : <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><strong className="break-all">{selected.name}</strong><div className="flex flex-wrap gap-2">{(isSubtitle || isTranscript) && <button className={buttonClass} onClick={() => setMode(value => value === 'text' ? 'structured' : 'text')}>{mode === 'text' ? 'Ver blocos' : 'Ver texto'}</button>}<button className={buttonClass} disabled={!content} onClick={() => act(async () => { await api().copyText(content); setMessage('Texto copiado.'); })}><Copy size={13} />Copiar</button><button className={buttonClass} onClick={() => act(() => api().openPath(current))}>Abrir arquivo</button><button className={buttonClass} onClick={() => act(() => api().revealPath(current))}><FolderOpen size={13} />Mostrar na pasta</button>{zip && <button className={buttonClass} onClick={() => act(() => api().revealPath(zip))}>Mostrar ZIP</button>}</div></div>
      <section className="min-h-80 max-h-[65vh] overflow-auto rounded-xl border border-lauda-line bg-lauda-paper p-5 select-text">
        {loading ? <p className="text-xs text-lauda-inkSoft">Carregando conteúdo...</p> : mode === 'structured' && isSubtitle && cues.length ? <table className="w-full text-left text-xs"><thead><tr className="border-b border-lauda-line"><th className="p-2">Tempo</th><th className="p-2">Legenda</th></tr></thead><tbody>{cues.map((cue,index) => <tr key={index} className="border-b border-lauda-line"><td className="w-64 whitespace-nowrap p-3 font-mono text-lauda-inkSoft">{cue.time}</td><td className="whitespace-pre-wrap p-3 leading-relaxed">{cue.text}</td></tr>)}</tbody></table> : mode === 'structured' && isTranscript && segments.length ? <div className="space-y-4">{segments.map((segment,index) => <div key={index} className="grid grid-cols-[160px_1fr] gap-5 border-b border-lauda-line pb-3 text-sm"><div className="text-xs text-lauda-inkSoft"><p className="font-mono">{clock(segment.start)} — {clock(segment.end)}</p><p className="mt-1 font-semibold text-lauda-accent">{segment.speaker || 'Fala'}</p></div><p className="leading-relaxed">{segment.text}</p></div>)}</div> : <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{content || 'Este arquivo não contém texto.'}</pre>}
      </section>
    </>}
  </div>;
};
