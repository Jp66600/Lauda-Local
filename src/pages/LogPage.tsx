import React, { useEffect, useState } from 'react';
import { api, useDesktop, buttonClass, fieldClass, cardClass } from '../desktop';
export const LogPage: React.FC = () => {
  const desktop = useDesktop();
  const [logs, setLogs] = useState({ appLog: '', workerLog: '' });
  const [source, setSource] = useState('worker');
  const [level, setLevel] = useState('all');
  const [search, setSearch] = useState('');
  const [live, setLive] = useState(true);
  const [message, setMessage] = useState('');
  async function refresh() { try { setLogs(await api().getLogs()); } catch (error) { desktop.error(error); } }
  useEffect(() => { void refresh(); if (!live) return; const timer = setInterval(() => void refresh(), 2000); return () => clearInterval(timer); }, [live]);
  const text = source === 'worker' ? logs.workerLog : logs.appLog;
  const lines = text.split('\n').filter(line => (!search || line.toLowerCase().includes(search.toLowerCase())) && (level === 'all' || (level === 'error' ? /ERROR|CRITICAL/.test(line) : /WARN|ERROR|CRITICAL/.test(line))));
  return <div className={`${cardClass} mx-auto max-w-6xl`}><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-bold">Registro do processamento</h2><div className="flex items-center gap-3 text-xs"><label className="flex gap-2"><input type="checkbox" checked={live} onChange={event => setLive(event.target.checked)} />Atualizar ao vivo</label><button className={buttonClass} onClick={() => void refresh()}>Atualizar</button><button className={buttonClass} onClick={() => { void api().copyText(lines.join('\n')).then(() => setMessage('Registro copiado.')).catch(desktop.error); }}>Copiar registro</button><button className={buttonClass} onClick={() => { void api().openLogsFolder().catch(desktop.error); }}>Abrir pasta dos logs</button></div></div><div className="flex gap-3"><select aria-label="Fonte do registro" className={`${fieldClass} !w-auto`} value={source} onChange={event => setSource(event.target.value)}><option value="worker">Motor de processamento</option><option value="app">Aplicativo / supervisor</option></select><select aria-label="Filtrar nível" className={`${fieldClass} !w-auto`} value={level} onChange={event => setLevel(event.target.value)}><option value="all">Todos os níveis</option><option value="warning">Avisos e erros</option><option value="error">Somente erros</option></select><input className={fieldClass} placeholder="Procurar no registro..." value={search} onChange={event => setSearch(event.target.value)} /></div><pre className="max-h-[65vh] min-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-lauda-surface p-4 font-mono text-xs leading-relaxed select-text">{lines.join('\n') || 'Ainda não há linhas para este filtro.'}</pre><p role="status" className="text-xs text-lauda-accent">{message}</p></div>;
};
