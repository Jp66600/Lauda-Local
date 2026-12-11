import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, Square, Plus, FolderOpen, FileAudio, X, RotateCcw } from 'lucide-react';
import type { JobOptions } from '../types';
import { api, useDesktop, defaults, Field, Toggle, fieldClass, cardClass, buttonClass, primaryClass } from '../desktop';
import { ProgressBar } from '../components/ProgressBar';
const models = ['tiny','base','small','medium','large-v3-turbo','large-v3','distil-large-v3'];
const statusLabels = { pending: 'Na fila', running: 'Processando', paused: 'Pausado', done: 'Concluído', error: 'Erro', cancelled: 'Cancelado' };
export const JobPage: React.FC = () => {
  const desktop = useDesktop();
  const [files, setFiles] = useState<string[]>([]);
  const [form, setForm] = useState<JobOptions>({ ...defaults.options, input_path: '', output_dir: '', model: 'small', language: 'auto', device: 'auto', compute_type: 'auto', beam_size: 5, temperature: 0, diarize: false, summarize: false, visual: false, subtitle_density: 'equilibrada' });
  const [drag, setDrag] = useState(false);
  const [adding, setAdding] = useState(false);
  const hydrated = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => { if (!hydrated.current && desktop.outputDir) { setForm(old => ({ ...old, ...desktop.prefs.options })); hydrated.current = true; } }, [desktop.prefs, desktop.outputDir]);
  const update = <K extends keyof JobOptions,>(key: K, value: JobOptions[K]) => setForm(old => ({ ...old, [key]: value }));
  async function addPaths(paths: string[]) {
    try { const found = await api().mediaFromPaths(paths); setFiles(old => [...new Set([...old, ...found])]); if (!found.length && paths.length) desktop.error('Nenhum arquivo de áudio ou vídeo encontrado na pasta.'); }
    catch (error) { desktop.error(error); }
  }
  async function selectFiles() { try { await addPaths(await api().selectFiles()); } catch (error) { desktop.error(error); } }
  async function selectFolder() { try { const folder = await api().selectFolder(); if (folder) await addPaths([folder]); } catch (error) { desktop.error(error); } }
  async function chooseOutput() { try { const folder = await api().selectFolder(); if (folder) update('output_dir', folder); } catch (error) { desktop.error(error); } }
  async function enqueue(start: boolean) {
    if (!files.length || !formRef.current?.reportValidity()) return;
    setAdding(true);
    try {
      await desktop.save({ options: { ...form, input_path: undefined } });
      await api().enqueueJobs(files.map(input_path => ({ ...form, input_path, limits: desktop.prefs.limits })));
      setFiles([]);
      if (start) await api().startQueue();
    } catch (error) { desktop.error(error); }
    finally { setAdding(false); }
  }
  const active = desktop.queue.items.find(item => item.id === desktop.queue.activeId);
  const pending = desktop.queue.items.filter(item => item.status === 'pending').length;
  const action = (fn: () => Promise<unknown>) => { void fn().catch(desktop.error); };
  const disabled = Boolean(desktop.task) || adding;
  return <div className="mx-auto max-w-6xl space-y-5">
    {active && <div className="space-y-3">
      <ProgressBar stage={active.stage} fraction={active.fraction} message={`${active.name}: ${active.message}`} />
      <div className="flex gap-2"><button className={buttonClass} onClick={() => action(() => api().pauseJob(active.status !== 'paused'))}><Pause size={14} />{active.status === 'paused' ? 'Retomar' : 'Pausar'}</button><button className={buttonClass} onClick={() => action(() => api().cancelJob())}><X size={14} />Cancelar atual</button><button className={buttonClass} onClick={() => action(() => api().stopQueue())}><Square size={14} />Parar fila</button></div>
    </div>}
    <div onDragOver={event => { event.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={event => { event.preventDefault(); setDrag(false); const paths = [...event.dataTransfer.files].map(file => api().getPathForFile(file)).filter(Boolean); void addPaths(paths); }} className={`rounded-xl border-2 border-dashed p-7 text-center ${drag ? 'border-lauda-accent bg-lauda-accent/10' : 'border-lauda-line bg-lauda-surface'}`}>
      <FileAudio className="mx-auto mb-3 text-lauda-accent" size={30} /><h2 className="font-bold">Arraste arquivos ou uma pasta de áudio e vídeo</h2><p className="mt-1 text-xs text-lauda-inkSoft">Os arquivos entram em uma fila e são processados um por vez, neste computador.</p>
      <div className="mt-4 flex justify-center gap-2"><button className={buttonClass} onClick={() => void selectFiles()}><Plus size={14} />Selecionar arquivos</button><button className={buttonClass} onClick={() => void selectFolder()}><FolderOpen size={14} />Adicionar pasta</button></div>
    </div>
    {files.length > 0 && <div className={cardClass}><div className="flex justify-between text-xs"><strong>{files.length} arquivo(s) selecionado(s)</strong><button onClick={() => setFiles([])}>Limpar seleção</button></div><ul className="max-h-44 overflow-auto divide-y divide-lauda-line">{files.map(file => <li className="flex items-center justify-between gap-3 py-2 text-xs" key={file}><span className="truncate select-text" title={file}>{file}</span><button aria-label={`Remover ${file}`} onClick={() => setFiles(old => old.filter(value => value !== file))}><X size={14} /></button></li>)}</ul></div>}
    <form ref={formRef} onSubmit={event => { event.preventDefault(); void enqueue(true); }} className={cardClass}>
      <h2 className="font-bold text-sm">Como processar os arquivos</h2>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Field label="Qualidade da transcrição"><select aria-label="Qualidade da transcrição" className={fieldClass} value={form.model} onChange={event => update('model', event.target.value)}>{models.map(model => <option key={model}>{model}</option>)}</select></Field>
        <Field label="Idioma"><select className={fieldClass} value={form.language || 'auto'} onChange={event => update('language', event.target.value)}>{[['auto','Detectar automaticamente'],['pt','Português'],['en','Inglês'],['es','Espanhol'],['fr','Francês'],['de','Alemão'],['it','Italiano']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="Tamanho das legendas"><select className={fieldClass} value={form.subtitle_density} onChange={event => update('subtitle_density', event.target.value as JobOptions['subtitle_density'])}><option value="curta">Curtas (1–2 segundos)</option><option value="equilibrada">Equilibradas (5–8 segundos)</option><option value="longa">Blocos longos</option></select></Field>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Toggle label="Identificar quem fala" checked={form.diarize} onChange={value => update('diarize', value)} hint="Diarização com SpeechBrain ou pyannote." />
        <Toggle label="Resumo com Ollama" checked={form.summarize} onChange={value => update('summarize', value)} hint="Usa o modelo local das Configurações." />
        <Toggle label="Cenas e miniaturas" checked={form.visual} onChange={value => update('visual', value)} hint="Análise visual leve para arquivos de vídeo." />
        <Toggle label="Nome da pasta pelo assunto" checked={!!form.auto_title} onChange={value => update('auto_title', value)} hint="Ollama; usa o nome do arquivo se indisponível." />
        <Toggle label="Mover o arquivo original" checked={!!form.move_original} onChange={value => update('move_original', value)} hint="Depois do ZIP pronto, leva a mídia para a pasta do trabalho." />
        <Toggle label="Marcar tempo de cada palavra" checked={!!form.word_timestamps} onChange={value => update('word_timestamps', value)} hint="O motor DirectML avisa quando não suporta esse recurso." />
      </div>
      <Field label="Pasta de saída" hint="Cada trabalho terá sua pasta e seu ZIP. O original só é movido se a opção acima estiver marcada."><div className="flex gap-2"><input required className={fieldClass} value={form.output_dir} onChange={event => update('output_dir', event.target.value)} /><button type="button" className={buttonClass} onClick={() => void chooseOutput()}><FolderOpen size={16} />Alterar</button></div></Field>
      <fieldset className="space-y-2"><legend className="mb-2 text-xs font-semibold">Formatos de saída</legend><div className="flex flex-wrap gap-4 text-xs">{([['write_txt','Laudo TXT'],['write_transcript','Texto corrido'],['write_json','JSON'],['write_srt','SRT'],['write_vtt','VTT']] as const).map(([key,label]) => <label key={key} className="flex gap-2"><input type="checkbox" checked={!!form[key]} onChange={event => update(key, event.target.checked)} />{label}</label>)}</div></fieldset>
      <details className="rounded-lg border border-lauda-line p-4"><summary className="cursor-pointer text-xs font-semibold">Opções avançadas e identificação de falantes</summary><div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Field label="Dispositivo"><select className={fieldClass} value={form.device} onChange={event => update('device', event.target.value)}><option value="auto">Automático (inclui medição DirectML)</option><option value="cpu">CPU</option><option value="cuda">NVIDIA CUDA</option></select></Field>
        <Field label="Precisão numérica"><select className={fieldClass} value={form.compute_type} onChange={event => update('compute_type', event.target.value)}>{['auto','int8','int8_float16','int8_float32','float16','float32'].map(value => <option key={value}>{value}</option>)}</select></Field>
        <Field label="Inferência em lote" hint="0 usa o modo sequencial, com menor uso de memória."><input className={fieldClass} type="number" min={0} max={32} value={form.batch_size || 0} onChange={event => update('batch_size', Number(event.target.value))} /></Field>
        <Field label="Beam size"><input className={fieldClass} type="number" min={1} max={20} value={form.beam_size} onChange={event => update('beam_size', Number(event.target.value))} /></Field>
        <Field label="Temperatura"><input className={fieldClass} type="number" min={0} max={1} step={0.1} value={form.temperature} onChange={event => update('temperature', Number(event.target.value))} /></Field>
        <Field label="Motor de diarização"><select className={fieldClass} value={form.diarize_backend || 'auto'} onChange={event => update('diarize_backend', event.target.value)}><option value="auto">Automático</option><option value="ecapa">SpeechBrain ECAPA (sem token)</option><option value="pyannote">pyannote (HF_TOKEN no ambiente)</option></select></Field>
        <Field label="Número de falantes" hint="Deixe vazio para detectar."><input className={fieldClass} type="number" min={1} max={100} value={form.num_speakers || ''} onChange={event => update('num_speakers', event.target.value ? Number(event.target.value) : null)} /></Field>
        <Field label="Limite mínimo de falantes"><input className={fieldClass} type="number" min={1} max={100} value={form.min_speakers || ''} onChange={event => update('min_speakers', event.target.value ? Number(event.target.value) : null)} /></Field>
        <Field label="Limite máximo de falantes"><input className={fieldClass} type="number" min={1} max={100} value={form.max_speakers || ''} onChange={event => update('max_speakers', event.target.value ? Number(event.target.value) : null)} /></Field>
        <Field label="Limiar ECAPA"><input className={fieldClass} type="number" min={0.01} max={1} step={0.01} value={form.speaker_threshold ?? 0.30} onChange={event => update('speaker_threshold', Number(event.target.value))} /></Field>
        <Toggle label="Detectar atividade de voz (VAD)" checked={form.vad !== false} onChange={value => update('vad', value)} />
        <Toggle label="Usar texto anterior como contexto" checked={!!form.condition_on_previous_text} onChange={value => update('condition_on_previous_text', value)} hint="Pode aumentar alucinações em gravações com ruído." />
        <div className="col-span-2 lg:col-span-3"><Field label="Glossário e contexto inicial"><textarea className={fieldClass} rows={2} placeholder="Nomes próprios, siglas e termos técnicos..." value={form.initial_prompt || ''} onChange={event => update('initial_prompt', event.target.value)} /></Field></div>
      </div></details>
      <div className="flex justify-end gap-2"><button type="button" className={buttonClass} disabled={!files.length || disabled} onClick={() => void enqueue(false)}><Plus size={14} />Adicionar à fila</button><button type="submit" className={primaryClass} disabled={!files.length || disabled}><Play size={14} />Processar seleção</button></div>
    </form>
    <section className={cardClass}><div className="flex items-center justify-between"><h2 className="text-sm font-bold">Fila de processamento <span className="font-normal text-lauda-inkSoft">({pending} aguardando)</span></h2><div className="flex gap-2"><button className={buttonClass} onClick={() => action(() => api().clearFinished())}>Limpar concluídos</button><button className={primaryClass} disabled={!pending || !!active || !!desktop.task} onClick={() => action(() => api().startQueue())}><Play size={14} />Iniciar fila</button></div></div>
      {!desktop.queue.items.length ? <p className="text-xs text-lauda-inkSoft">A fila e os pontos de retomada ficam salvos ao fechar o aplicativo.</p> : <ul className="divide-y divide-lauda-line">{desktop.queue.items.map(item => <li key={item.id} className="flex items-center gap-3 py-3 text-xs"><span className={`w-20 shrink-0 font-semibold ${item.status === 'error' ? 'text-lauda-danger' : 'text-lauda-accent'}`}>{statusLabels[item.status]}</span><div className="min-w-0 flex-1"><p className="truncate font-semibold" title={item.options.input_path}>{item.name}</p><p className="mt-1 select-text text-lauda-inkSoft">{item.message}</p></div>{item.outputs?.zip && <button className={buttonClass} onClick={() => action(() => api().revealPath(item.outputs!.zip))}>Mostrar ZIP</button>}{['error','cancelled'].includes(item.status) && <button aria-label={`Retomar ${item.name}`} className={buttonClass} onClick={() => action(async () => { await api().enqueueJobs([item.options]); await api().startQueue(); })}><RotateCcw size={14} />Retomar</button>}{item.id !== desktop.queue.activeId && <button aria-label={`Remover ${item.name} da fila`} onClick={() => action(() => api().removeJob(item.id))}><X size={15} /></button>}</li>)}</ul>}
    </section>
  </div>;
};
