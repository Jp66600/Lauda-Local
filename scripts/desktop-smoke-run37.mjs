import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun37({ temporary, media, launch, connect, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run37');
  const output = path.join(temporary, 'out-run37');
  const sidecar = path.join(output, '.arquivos');
  fs.mkdirSync(profile, {recursive:true}); fs.mkdirSync(sidecar, {recursive:true});
  const dataPath = path.join(sidecar, 'reuniao.data.json');
  const suffixes = ['report.txt','transcript.txt','falas.docx','falas.pdf','falas.md','falas.csv','falas.txt','falas.json','srt','vtt','data.json','legendado.mp4','legendado.mkv'];
  for (const suffix of suffixes) fs.writeFileSync(path.join(sidecar, `reuniao.${suffix}`), suffix === 'srt' || suffix === 'vtt' ? '1\n00:00:01,000 --> 00:00:03,000\nDecisão aprovada.\n' : 'Decisão aprovada.');
  const python = process.env.LAUDA_PYTHON || path.join(process.cwd(), '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const ffmpeg = execFileSync(python, ['-c','from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'], {cwd:process.cwd(),env:{...process.env,PYTHONPATH:path.join(process.cwd(),'src')},encoding:'utf8',windowsHide:true}).trim();
  execFileSync(ffmpeg,['-y','-v','error','-f','lavfi','-i','color=c=blue:s=32x32:d=0.5','-c:v','libx264','-pix_fmt','yuv420p',path.join(sidecar,'reuniao.legendado.mp4')],{windowsHide:true});
  fs.writeFileSync(dataPath, JSON.stringify({source:{path:media[0]}, probe:{duration:10}, summary:{available:true,summary:'Resumo da reunião',topics:['Planejamento'],action_items:['Ana envia proposta'],quotes:['Decisão aprovada']}, segments:[{start:1,end:3,text:'Decisão aprovada.',speaker:'Ana'},{start:4,end:6,text:'Outro assunto',speaker:'Bia'}], outputs:{}}));
  fs.writeFileSync(path.join(output,'reuniao.zip'),'zip');
  fs.writeFileSync(path.join(sidecar,'outra.transcript.txt'),'Outra reunião');
  fs.writeFileSync(path.join(profile,'ui.json'), JSON.stringify({options:{output_dir:output}}));
  fs.writeFileSync(path.join(profile,'history.json'), JSON.stringify([{subject:'Reunião de planejamento',input_path:media[0],report_path:path.join(sidecar,'reuniao.report.txt'),output_dir:output,finished_at:'2026-12-18T12:00:00Z',status:'ok',duration:10}]));
  const child=launch(profile); const ui=await connect(profile,child);
  const click=async label=>{ await until(()=>ui(`Boolean([...document.querySelectorAll('button, summary')].find(b=>b.textContent.trim()===${JSON.stringify(label)}))`),'controle '+label); return ui(`[...document.querySelectorAll('button, summary')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`); };
  console.error('[run37] hub');
  await click('Resultados');
  await until(()=>ui(`document.body.innerText.includes('2 trabalhos')`),'RUN-37 dois trabalhos agrupados');
  const works=await ui(`window.laudaAPI.getOutputWorks(${JSON.stringify(output)})`);
  assert.equal(works.length,2); assert.equal(works.find(w=>w.dataPath)?.artifacts.length,14);
  await until(()=>ui(`document.body.innerText.includes('Resumo da reunião')`),'resumo estruturado');
  for (const label of ['Transcrição','Legendas','Arquivos e Vídeo','Visão geral e Resumo']) {
    await click(label);
    assert.equal(await ui(`document.title`),'Resultados — Lauda Local');
    assert.equal(await ui(`document.querySelector('article h2').textContent`),'Reunião de planejamento');
  }
  await click('Transcrição');
  await until(()=>ui(`document.querySelector('[role="tabpanel"]:not([hidden]) ol')?.textContent.includes('Decisão aprovada')`),'transcrição');
  await ui(`(()=>{const e=document.querySelector('[aria-label="Filtrar por falante"]');e.value='Bia';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(()=>ui(`!document.querySelector('[role="tabpanel"]:not([hidden]) ol')?.textContent.includes('Decisão aprovada')`),'filtro por falante');
  await click('Arquivos e Vídeo');
  assert.equal(await ui(`document.querySelectorAll('video').length`),2);
  await until(()=>ui(`(() => { const v = document.querySelector('video[aria-label*="legendado.mp4"]'); return Boolean(v && v.src.startsWith('http://127.0.0.1:') && !v.src.startsWith('file://') && v.readyState > 0); })()`),'vídeo local reproduzível via MediaStreamServer');
  assert.equal(await ui(`document.querySelectorAll('[role="tabpanel"]:not([hidden]) li').length`),14);
  console.error('[run37] maintenance');
  await click('Configurações'); await click('Manutenção e Dados');
  await until(()=>ui(`document.body.innerText.includes('Pontos de retomada (Checkpoints)')`),'manutenção em configurações');
  console.error('[run37] passed');
  await terminateTree(child);
  return {status:'aprovado',groupedFormats:14,historyMerged:true,contextPreserved:true,speakerFilter:true,maintenanceInSettings:true};
}
