import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkRun62 } from './desktop-smoke-run62.mjs';

async function checkTimeline({ ui, click, input, wait, data, original, output, py, ff, capture }) {
  await wait(`document.querySelector('canvas[aria-label="Forma de onda real do áudio"]')?.width > 1`, 'waveform real pronta');
  await wait(`document.querySelectorAll('.timeline-video-track img').length===12 && [...document.querySelectorAll('.timeline-video-track img')].every(i=>i.naturalWidth>0)`, '12 miniaturas reais');
  const cacheDir = path.join(output, '.lauda', 'timeline');
  const cache = fs.readdirSync(cacheDir).filter(file => file.endsWith('.json')).map(file => JSON.parse(fs.readFileSync(path.join(cacheDir, file), 'utf8')));
  assert.equal(cache.length, 2);
  const peaks = cache.find(item => item.result.kind === 'waveform').result.peaks;
  assert.ok(peaks.length >= 590 && peaks.length <= 610);
  assert.ok(Math.max(...peaks) > .1);
  for (const kind of ['waveform', 'thumbnails']) {
    const result = await ui(`window.laudaAPI.videoAction({op:'timeline-data',request_id:'cached-${kind}',data_path:${JSON.stringify(data)},kind:${JSON.stringify(kind)}})`);
    assert.equal(result.cached, true);
  }
  const rejected = await ui(`window.laudaAPI.videoAction({op:'timeline-data',request_id:'outside',data_path:${JSON.stringify(path.join(path.dirname(output), 'unknown.data.json'))},kind:'waveform'}).then(()=>false,()=>true)`);
  assert.equal(rejected, true);
  await ui(`document.querySelector('[aria-label="Fechar aviso"]')?.click()`);
  await input('[aria-label="Posição no vídeo"]', '1');
  await wait(`!!document.querySelector('[data-testid=video-editor-overlay]')`, 'overlay antes de ocultar');
  await click('Exibir legendas na prévia');
  await wait(`!document.querySelector('[data-testid=video-editor-overlay]')`, 'legendas ocultas na prévia');
  await click('Exibir legendas na prévia');
  await click('Silenciar áudio da prévia');
  assert.equal(await ui(`document.querySelector('video[aria-label="Vídeo original"]').muted`), true);
  await click('Silenciar áudio da prévia');
  await click('Exibir vídeo na prévia');
  assert.equal(await ui(`getComputedStyle(document.querySelector('video[aria-label="Vídeo original"]')).visibility`), 'hidden');
  await click('Exibir vídeo na prévia');
  await click('Bloquear edição de legendas');
  await ui(`document.querySelector('[aria-label="Faixa de áudio"]').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}))`);
  await wait(`document.querySelector('[aria-label="Posição no vídeo"]').value==='6'`, 'seek por teclado na faixa');
  await input('[aria-label="Posição no vídeo"]', '1');
  assert.equal(await ui(`document.querySelector('[aria-label="Ajustar início da legenda 1"]').disabled`), true);
  assert.equal(await ui(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Inserir legenda').disabled`), true);
  await ui(`document.querySelector('[data-cue-id="1"] button[aria-pressed]').dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true}))`);
  assert.equal(await ui(`document.querySelectorAll('[data-cue-id]').length`), 3);
  await click('Bloquear edição de legendas');
  for (const zoom of [1, 64]) {
    await input('[aria-label="Zoom da timeline"]', String(zoom));
    const geometry = await ui(`(() => {
      const selectors=['[aria-label="Régua temporal"]','[aria-label="Faixa de vídeo"]','[aria-label="Faixa de áudio"]','[aria-label="Faixa de legendas"]'];
      const rows=selectors.map(s=>{const r=document.querySelector(s).getBoundingClientRect(); return {x:r.x,right:r.right,top:r.top,bottom:r.bottom};});
      const p=document.querySelector('[data-testid=timeline-playhead]').getBoundingClientRect();
      const canvas=document.querySelector('canvas[aria-label="Forma de onda real do áudio"]');
      return { rows, playhead:{top:p.top,bottom:p.bottom},canvasWidth:canvas.width,clientWidth:document.querySelector('.video-timeline-scroll').clientWidth };
    })()`);
    assert.ok(geometry.rows.every(row => Math.abs(row.x - geometry.rows[0].x) < 1 && Math.abs(row.right - geometry.rows[0].right) < 1));
    assert.ok(geometry.playhead.top <= geometry.rows[0].top && geometry.playhead.bottom >= geometry.rows[3].bottom);
    assert.ok(geometry.canvasWidth <= 8192);
  }
  await click('Ajustar ao vídeo');
  await ui(`document.querySelector('.video-timeline-scroll').scrollTop=0`);
  fs.mkdirSync(path.resolve('build'), { recursive: true });
  await ui.cdp('Emulation.setDeviceMetricsOverride', {width:1280,height:720,deviceScaleFactor:1,mobile:false});
  await ui(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
  await capture('run63-tracks.png');
  // A second uncached request is cancelled without blocking IPC or publishing cache.
  const cancelData = path.join(output, 'cancel', 'cancel.data.json');
  fs.mkdirSync(path.dirname(cancelData), { recursive: true });
  fs.copyFileSync(data, cancelData);
  await ui(`window.timelineCancelled = window.laudaAPI.videoAction({op:'timeline-data',request_id:'cancel-real',data_path:${JSON.stringify(cancelData)},kind:'waveform'}).catch(e=>({error:String(e)})); window.laudaAPI.videoAction({op:'cancel-timeline',request_id:'cancel-real'})`);
  const cancelled = await ui(`window.timelineCancelled`);
  assert.equal(cancelled.cancelled, true);
  assert.ok(!fs.existsSync(path.join(path.dirname(cancelData), '.lauda', 'timeline')));
  // Existing editing, clips, original integrity and layout checks continue in RUN-62.
  assert.ok(fs.existsSync(original));
  console.error('[run63] waveform, cache, miniaturas, cancelamento e controles de faixa aprovados');
}

export const checkRun63 = options => checkRun62({ ...options, checkTimeline });
