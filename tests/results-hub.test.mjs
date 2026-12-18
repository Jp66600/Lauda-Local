import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { outputFilesAsync, groupOutputWorks, readOutputSummaryAsync } from '../dist/electron/storage.js';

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
