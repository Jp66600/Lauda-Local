import React, { useState } from 'react';
import { api, useDesktop, Field, Toggle, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
export const MigrationPanel: React.FC = () => {
  const desktop = useDesktop();
  const [oldRoot, setOldRoot] = useState('');
  const [newRoot, setNewRoot] = useState(desktop.outputDir);
  const [media, setMedia] = useState<string[]>([]);
  const [autoTitle, setAutoTitle] = useState(false);
  const [moveOriginal, setMoveOriginal] = useState(false);
  const [preview, setPreview] = useState<{ token: string; count: number; lines: string[] } | null>(null);
  const [message, setMessage] = useState('');
  const invalidate = () => { setPreview(null); setMessage(''); };
  async function choose(which: 'old' | 'new' | 'media') { try { const folder = await api().selectFolder(); if (!folder) return; invalidate(); if (which === 'old') setOldRoot(folder); else if (which === 'new') setNewRoot(folder); else setMedia(old => [...new Set([...old, folder])]); } catch (error) { desktop.error(error); } }
  async function plan() {
    setPreview(null); setMessage('');
    const result = await desktop.runTask('plan-migration', { old_root: oldRoot, new_root: newRoot, media_dirs: media, auto_title: autoTitle, move_original: moveOriginal, options: { ...desktop.prefs.options, ollama_model: desktop.prefs.ollama_model } });
    if (result.ok) setPreview({ token: String(result.planToken), count: Number(result.count), lines: result.lines as string[] });
  }
  async function apply() {
    if (!preview || !confirm('Aplicar exatamente esta prévia? Os arquivos de saída serão reorganizados. As cópias antigas serão preservadas.')) return;
    const result = await desktop.runTask('apply-migration', { planToken: preview.token });
    setMessage([String(result.message || result.error || ''), ...(result.lines as string[] || [])].join('\n'));
    setPreview(null);
  }
  const busy = !!desktop.task || !!desktop.queue.activeId || desktop.queue.running;
  return <details className={cardClass}><summary className="cursor-pointer text-sm font-bold">Reorganizar trabalhos antigos</summary><p className="text-xs text-lauda-inkSoft">Gere uma prévia para organizar saídas antigas em pastas por assunto e data. Nada é alterado ao gerar a prévia. As cópias antigas são preservadas; originais só serão movidos se você marcar essa opção.</p><div className="mt-4 space-y-4">
    <Field label="Pasta antiga de saída"><div className="flex gap-2"><input className={fieldClass} value={oldRoot} onChange={event => { setOldRoot(event.target.value); invalidate(); }} /><button className={buttonClass} onClick={() => void choose('old')}>Escolher</button></div></Field>
    <Field label="Destino Lauda-Transcrições"><div className="flex gap-2"><input className={fieldClass} value={newRoot} onChange={event => { setNewRoot(event.target.value); invalidate(); }} /><button className={buttonClass} onClick={() => void choose('new')}>Escolher</button></div></Field>
    <div className="space-y-2 text-xs"><button className={buttonClass} onClick={() => void choose('media')}>Adicionar pasta dos originais</button>{media.map(folder => <p key={folder}>{folder} <button onClick={() => { setMedia(old => old.filter(value => value !== folder)); invalidate(); }}>Remover</button></p>)}</div>
    <div className="grid grid-cols-2 gap-3"><Toggle label="Nomear pastas pelo assunto" checked={autoTitle} onChange={value => { setAutoTitle(value); invalidate(); }} hint="Consulta o modelo Ollama local. Sem ele, usa o nome do arquivo." /><Toggle label="Mover os originais encontrados" checked={moveOriginal} onChange={value => { setMoveOriginal(value); invalidate(); }} hint="A prévia mostra cada original que mudará de pasta." /></div>
    <button className={buttonClass} disabled={!oldRoot || !newRoot || busy} onClick={() => void plan()}>Gerar prévia</button>
    {preview && <div className="space-y-3"><p className="text-xs font-semibold">{preview.count} trabalho(s) na prévia</p><pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-lauda-surface p-3 text-xs select-text">{preview.lines.join('\n') || 'Nenhum trabalho encontrado.'}</pre><button className={primaryClass} disabled={!preview.count || busy} onClick={() => void apply()}>Aplicar esta prévia</button></div>}
    {message && <pre role="status" className="max-h-80 overflow-auto whitespace-pre-wrap text-xs select-text">{message}</pre>}
  </div></details>;
};
