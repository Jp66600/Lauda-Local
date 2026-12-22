import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { outputFiles, outputFilesAsync, groupOutputWorks, hydrateWorkProjectsAsync, readOutputSummaryAsync } from '../dist/electron/storage.js';

test('RUN-37: agrupa todos os formatos, histórico e layouts sem misturar homônimos', async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lauda-run37-'));
 try {
  await fs.mkdir(path.join(dir,'.arquivos'));
  const formats=['report.txt','transcript.txt','falas.docx','falas.pdf','falas.md','falas.csv','falas.txt','falas.json','srt','vtt','data.json','legendado.mp4','legendado.mkv'];
  for(const ext of formats) await fs.writeFile(path.join(dir,'.arquivos',`sessão.${ext}`),'');
  await fs.writeFile(path.join(dir,'sessão.zip'),'');
  await fs.mkdir(path.join(dir,'outra'));
  await fs.writeFile(path.join(dir,'outra','sessão.transcript.txt'),'');
  const files=await outputFilesAsync(dir);
  const anchor=path.join(dir,'.arquivos','sessão.report.txt');
  const works=groupOutputWorks(files,[{report_path:anchor,name:'Título amigável',processed_at:'2026-12-18',status:'ok',duration_seconds:30},{name:'Falhou sem saída',output_dir:dir,status:'erro'}]);
  assert.equal(works.length,3);
  const work=works.find(w=>w.history?.report_path===anchor);
  assert.equal(work.artifacts.length,14); assert.equal(work.title,'Título amigável'); assert.equal(work.duration,30);
  assert.ok(work.dataPath.endsWith('sessão.data.json'));
  await fs.writeFile(work.dataPath, JSON.stringify({segments:[],summary:{available:true,summary:'Resumo',topics:['A',3],action_items:['B'],quotes:['C']},partial_failures:['Aviso'],probe:{duration:30}}));
  const summary=await readOutputSummaryAsync(work.dataPath);
  assert.deepEqual(summary.summary.topics,['A']); assert.deepEqual(summary.warnings,['Aviso']); assert.equal(summary.duration,30);
  await fs.writeFile(work.dataPath,'{'); assert.equal(await readOutputSummaryAsync(work.dataPath),null);
 } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('cache de forma de onda e miniaturas do Editor não vira trabalho em Resultados', async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lauda-timeline-cache-'));
 try {
  const write=async(...parts)=>{ const file=path.join(dir,...parts); await fs.mkdir(path.dirname(file),{recursive:true}); await fs.writeFile(file,'{}'); };
  // Layout com dados na raiz do trabalho e layout com dados dentro de .lauda.
  await write('antigo','reunião.data.json');
  await write('antigo','.lauda','timeline','36a1cc3c44192a61be7de1cc.json');
  await write('atual','.lauda','aula.data.json');
  await write('atual','.lauda','.lauda','timeline','99a1cc3c44192a61be7de1cc.json');
  // Uma pasta do usuário chamada "timeline" continua sendo listada.
  await write('timeline','timeline.data.json');
  const files=await outputFilesAsync(dir);
  assert.deepEqual(files.map(f=>f.name).sort(),['aula.data.json','reunião.data.json','timeline.data.json']);
  assert.deepEqual(outputFiles(dir).map(f=>f.name).sort(),['aula.data.json','reunião.data.json','timeline.data.json']);
  assert.equal(groupOutputWorks(files,[]).length,3);
 } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('GI-71: Resultados mostra erro quando o JSON não tem transcrição por falha do ASR', async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lauda-gi71-'));
 try {
  const write=async(name,data)=>{ const file=path.join(dir,`${name}.data.json`); await fs.writeFile(file,JSON.stringify(data)); return file; };
  const audio={probe:{audio:[{index:0}]}};
  const cases={
   falha:[{...audio,segments:[],text:'',partial_failures:["Transcrição: Falha ao carregar o modelo 'large-v3'."]},'erro','transcription_failed'],
   extracao:[{...audio,segments:[],text:'',partial_failures:['Extração de áudio: ffmpeg falhou']},'erro','transcription_failed'],
   mudo:[{probe:{audio:[]},segments:[],text:'',partial_failures:['Extração de áudio: o arquivo não possui trilha de áudio.']},'ok',undefined],
   parcial:[{...audio,segments:[{id:0,start:0,end:1,text:'Oi'}],text:'Oi',partial_failures:['Resumo: Ollama fora']},'ok','warnings'],
  };
  const history=[];
  for(const [name,[data,,outcome]] of Object.entries(cases)) history.push({name,output_dir:dir,processed_at:'2026-12-18',status:'ok',data_path:await write(name,data),...(outcome==='warnings'?{outcome}:{})});
  const works=await hydrateWorkProjectsAsync(groupOutputWorks(await outputFilesAsync(dir),history));
  for(const [name,[,status,outcome]] of Object.entries(cases)) { const work=works.find(w=>w.title===name); assert.equal(work.status,status,name); assert.equal(work.outcome,outcome,name); }
 } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
