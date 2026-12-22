import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { outputFiles, outputFilesAsync, groupOutputWorks, hydrateWorkProjectsAsync, readOutputSummaryAsync } from '../dist/electron/storage.js';
import { buildWorkDeletePlan, executeWorkDelete } from '../dist/electron/work-delete.js';
import { parseWorkDeleteRequest } from '../dist/electron/validation.js';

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
  await write('antigo','.lauda','reunião.ask.json');
  await write('atual','.lauda','aula.data.json');
  await write('atual','.lauda','aula.ask.json');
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

test('GI-75: exclusão segura detecta mídia movida, preserva original quando pedido e isola pastas compartilhadas', async () => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lauda-gi75-'));
 try {
  // 1) Layout direto com original movida para dentro da pasta do trabalho.
  const outRoot = path.join(dir, 'Lauda-Transcrições');
  const jobDir = path.join(outRoot, 'reuniao_21-12-2026');
  const metaDir = path.join(jobDir, '.lauda');
  await fs.mkdir(metaDir, { recursive: true });
  const movedMedia = path.join(jobDir, 'reuniao.mp4');
  const dpDirect = path.join(metaDir, 'reuniao.data.json');
  const transcriptDirect = path.join(jobDir, 'reuniao.transcript.txt');
  await fs.writeFile(movedMedia, 'video-original-bytes');
  await fs.writeFile(transcriptDirect, 'Oi');
  await fs.writeFile(dpDirect, JSON.stringify({
   subject: 'Reunião semanal',
   source: { path: path.join(dir, 'Downloads', 'reuniao.mp4') },
   outputs: { 'data.json': dpDirect, 'transcript.txt': transcriptDirect, original: movedMedia },
  }));

  const req = parseWorkDeleteRequest({
   workId: jobDir,
   dataPath: dpDirect,
   artifactPaths: [dpDirect, transcriptDirect],
   preserveOriginal: true,
  });

  let history = [
   { subject: 'Reunião semanal', data_path: dpDirect, output_dir: outRoot, finished_at: '2026-12-21T10:00:00Z', status: 'ok' },
   { subject: 'Outro trabalho', data_path: path.join(outRoot, 'outro', '.lauda', 'outro.data.json'), output_dir: outRoot, finished_at: '2026-12-21T11:00:00Z', status: 'ok' },
  ];
  const preview = buildWorkDeletePlan(req, [outRoot], history);
  assert.equal(preview.targetKind, 'folder');
  assert.deepEqual(preview.trashPaths, [path.resolve(jobDir)]);
  assert.equal(preview.embeddedOriginal?.movedIntoWork, true);
  assert.equal(preview.embeddedOriginal?.path, path.resolve(movedMedia));
  assert.equal(preview.embeddedOriginal?.preserveDestinationDir, path.resolve(outRoot));

  // Item ativo na fila bloqueia exclusão.
  await assert.rejects(
   () => executeWorkDelete(req, {
    knownRoots: [outRoot],
    historyEntries: history,
    activeQueueItems: [{ id: 'q1', name: 'reuniao', status: 'running', stage: 'asr', fraction: 0.5, message: '', options: { input_path: movedMedia, output_dir: outRoot } }],
    trashItem: async () => {},
    updateHistory: () => {},
    removeFromSearchIndex: async () => 0,
   }),
   /ativo ou aguardando na fila/i,
  );

  const trashed = [];
  const unregistered = [];
  let indexArgs = null;
  const result = await executeWorkDelete(req, {
   knownRoots: [outRoot],
   historyEntries: history,
   activeQueueItems: [],
   trashItem: async p => { trashed.push(p); await fs.rm(p, { recursive: true, force: true }); },
   unregisterMediaPath: p => unregistered.push(p),
   updateHistory: fn => { history = fn(history); },
   removeFromSearchIndex: async (dps, dirs) => { indexArgs = { dps, dirs }; return 1; },
  });
  assert.equal(result.ok, true);
  assert.equal(result.removedHistoryCount, 1);
  assert.equal(result.removedIndexCount, 1);
  assert.equal(history.length, 1);
  assert.equal(history[0].subject, 'Outro trabalho');
  assert.deepEqual(trashed, [path.resolve(jobDir)]);
  assert.deepEqual(unregistered, [path.resolve(jobDir)]);
  assert.ok(result.preservedOriginalPath && result.preservedOriginalPath.startsWith(path.resolve(outRoot)));
  assert.equal(await fs.readFile(result.preservedOriginalPath, 'utf8'), 'video-original-bytes');
  assert.deepEqual(indexArgs, { dps: [path.resolve(dpDirect)], dirs: [path.resolve(jobDir)] });

  // 2) Pasta compartilhada (.arquivos/) exclui somente os arquivos do trabalho, preservando irmão e raiz.
  const legacyRoot = path.join(dir, 'legado');
  const sidecar = path.join(legacyRoot, '.arquivos');
  await fs.mkdir(sidecar, { recursive: true });
  const dpA = path.join(sidecar, 'alfa.data.json');
  const txtA = path.join(sidecar, 'alfa.transcript.txt');
  const zipA = path.join(legacyRoot, 'alfa.zip');
  const askA = path.join(legacyRoot, '.lauda', 'alfa.ask.json');
  const siblingTxt = path.join(sidecar, 'beta.transcript.txt');
  const externalOrig = path.join(dir, 'externo.wav');
  await fs.mkdir(path.dirname(askA), { recursive: true });
  await fs.writeFile(dpA, JSON.stringify({ subject: 'Alfa', source: { path: externalOrig }, outputs: { 'data.json': dpA, 'transcript.txt': txtA, zip: zipA } }));
  await fs.writeFile(txtA, 'Alfa');
  await fs.writeFile(zipA, 'zip');
  await fs.writeFile(askA, '{"turns":[]}');
  await fs.writeFile(siblingTxt, 'Beta');
  await fs.writeFile(externalOrig, 'orig');

  const legacyTrashed = [];
  const legacyRes = await executeWorkDelete(
   parseWorkDeleteRequest({ workId: path.join(legacyRoot, 'alfa'), dataPath: dpA, artifactPaths: [dpA, txtA, zipA] }),
   {
    knownRoots: [legacyRoot],
    historyEntries: [],
    activeQueueItems: [],
    trashItem: async p => { legacyTrashed.push(p); await fs.rm(p, { force: true }); },
    updateHistory: () => {},
    removeFromSearchIndex: async () => 1,
   },
  );
  assert.equal(legacyRes.ok, true);
  assert.ok(legacyTrashed.includes(path.resolve(dpA)));
  assert.ok(legacyTrashed.includes(path.resolve(txtA)));
  assert.ok(legacyTrashed.includes(path.resolve(zipA)));
  assert.ok(legacyTrashed.includes(path.resolve(askA)));
  assert.equal(await fs.readFile(siblingTxt, 'utf8'), 'Beta');
  assert.equal(await fs.readFile(externalOrig, 'utf8'), 'orig');
 } finally {
  await fs.rm(dir, { recursive: true, force: true });
 }
});
