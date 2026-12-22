import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun40({ temporary, launch, connect, terminateTree, until, python }) {
  const profile = path.join(temporary, 'profile-run40');
  const output = path.join(temporary, 'out-run40');
  const original = path.join(temporary, 'original-run40.mp4');
  const data = path.join(output, 'sessao.data.json');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  const env = { ...process.env, PYTHONPATH: [path.join(process.cwd(), 'src'), path.join(process.cwd(), 'tests')].join(path.delimiter), PYTHONUTF8: '1' };
  const py = (script, args = []) => execFileSync(python, ['-c', script, ...args], { env, encoding: 'utf8', windowsHide: true });
  const ffmpeg = py('from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)').trim();
  const ff = args => execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', ...args], { windowsHide: true });
  ff(['-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=6', '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', original]);
  const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const originalHash = sha(original);
  py(`import sys
from pathlib import Path
from tests_helpers import make_result
from lauda.probe import probe_media
from lauda.serialize import write_json
from lauda.types import SegmentInfo
video, data = map(Path, sys.argv[1:])
r = make_result('Primeira fala Segunda fala Terceira fala')
r.source.path = str(video)
r.probe = probe_media(video)
r.segments = [SegmentInfo(1, .3, 1.6, 'Primeira fala', 'Ana'), SegmentInfo(2, 2., 3.3, 'Segunda fala', 'Bia'), SegmentInfo(3, 4., 5.3, 'Terceira fala', 'Caio')]
r.processing.effective_options = {'output_plan':[{'content':'speech','format':'csv','options':{'times':True,'speakers':True}},{'content':'subtitles','format':'srt','options':{}}], 'write_srt':True, 'create_zip':False}
r.outputs = {'original':str(video), 'data.json':str(data)}
write_json(data,r)`, [original, data]);
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ options: { output_dir: output, processing_profile: 'cpu_only' } }));
  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const wait = async (expr, label) => {
      console.error(`[run40] ${label}`);
      const end = Date.now() + 12_000;
      while (Date.now() < end) {
        if (await ui(expr)) return;
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      throw new Error(`${label}: ${String(await ui('document.body.innerText')).slice(0, 1800)}`);
    };
    const click = text => ui(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)} && !e.disabled && e.getClientRects().length).click()`);
    const input = (selector, value, tag = 'HTMLInputElement') => ui(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(${tag}.prototype,'value').set.call(e,${JSON.stringify(value)}); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await click('Resultados');
    await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Arquivos e Vídeo')`, 'trabalho no Hub');
    await click('Arquivos e Vídeo');
    await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Abrir no editor de vídeo' && !b.disabled)`, 'atalho no Hub');
    await click('Abrir no editor de vídeo');
    await wait(`document.querySelector('video[aria-label="Vídeo original"]')?.readyState > 0`, 'vídeo carregado');
    await click('Reproduzir');
    await wait(`document.querySelector('[data-testid=video-editor-overlay]')?.textContent.includes('Primeira fala')`, 'overlay sincronizado');
    await click('Pausar');
    await click('Prévia exata do quadro');
    await wait(`document.querySelector('img[alt="Prévia exata do quadro com libass"]')?.naturalWidth > 0`, 'prévia libass');
    await click('Voltar ao vídeo');
    await ui(`document.querySelector('video').currentTime=0`);
    await wait(`!document.querySelector('video').seeking && document.querySelector('video').currentTime === 0`, 'agulha fora da área de snapping');
    const handle = await ui(`(()=>{const e=document.querySelector('[aria-label="Ajustar início da legenda 1"]'); e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2, dx:document.querySelector('[aria-label="Régua temporal"]').getBoundingClientRect().width*.3/6};})()`);
    await ui.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x: handle.x, y: handle.y });
    await ui.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: handle.x + handle.dx, y: handle.y });
    await ui.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: handle.x + handle.dx, y: handle.y });
    await wait(`Number(document.querySelector('input[step="1"]')?.value) >= 550`, 'arraste do início');
    await click('Desfazer');
    await wait(`Number(document.querySelector('input[step="1"]')?.value) === 300`, 'desfazer');
    await click('Refazer');
    await ui(`document.querySelector('[aria-label^="Selecionar legenda 2,"]').dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))`);
    await wait(`document.querySelector('aside[aria-label="Inspetor de legendas"] h3')?.textContent.startsWith('2')`, 'seleção em grupo');
    await input('aside[aria-label="Inspetor de legendas"] fieldset > label > input[maxlength="128"]', 'Equipe');
    await click('Aplicar à seleção');
    await input('input[type="color"]', '#00ff00');
    const font = `input[type=text]:not([maxlength])`;
    await input(font, 'Arial');
    await input('input[type=number][min="12"]','72');
    await click('Resultados');
    await wait(`document.querySelector('dialog[aria-label="Alterações não salvas no editor de vídeo"]')?.open`, 'proteção da edição');
    await click('Continuar editando');
    await click('Salvar e regerar saídas');
    await wait(`document.body.innerText.includes('Legendas salvas e saídas regeneradas.')`, 'salvamento');
    const saved = JSON.parse(fs.readFileSync(data, 'utf8'));
    assert.equal(saved.subtitle_edit_version, 1);
    assert.ok(saved.segments[0].start >= .55 && saved.segments[0].start < .7);
    for (const cue of saved.segments.slice(0,2)) {
      assert.equal(cue.speaker, 'Equipe');
      assert.equal(cue.style_override.text_color.toLowerCase(), '#00ff00');
      assert.equal(cue.style_override.font_family, 'Arial');
      assert.equal(cue.style_override.font_size, 72);
    }
    assert.ok(fs.existsSync(`${data}.bak`));
    assert.match(fs.readFileSync(path.join(output,'sessao.srt'),'utf8'), /\[Equipe\]/);
    assert.match(fs.readFileSync(path.join(output,'sessao.falas.csv'),'utf8'), /Equipe/);
    await click('Exportar vídeo legendado');
    const item = await until(async () => (await ui('window.laudaAPI.getQueue()')).items.find(i => ['done','error'].includes(i.status)), 'RUN-40 exportação da fila');
    assert.equal(item.status, 'done', item.message);
    const rendered = item.outputs['video.mp4'];
    assert.ok(rendered && fs.existsSync(rendered), JSON.stringify(item.deliveries));
    const probe = JSON.parse(py('from lauda.probe import probe_media; from pathlib import Path; import json,sys; p=probe_media(Path(sys.argv[1])); print(json.dumps([p.has_video,p.has_audio,p.duration]))', [rendered]));
    assert.deepEqual(probe.slice(0,2), [true,true]);
    assert.ok(Math.abs(probe[2] - 6) < .1);
    for (const [time, custom] of [[1.0,true], [4.6,false]]) {
      const rgb = ff(['-ss', String(time), '-i', rendered, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
      let painted = 0, green = 0;
      for (let i = 0; i < rgb.length; i += 3) {
        const [r,g,b] = [rgb[i],rgb[i+1],rgb[i+2]];
        if (Math.max(r,g,b) < 36) continue;
        const x = i / 3 % 640, y = Math.floor(i / 3 / 640);
        assert.ok(x >= 30 && x <= 610 && y >= 19 && y <= 341, `Pixel fora da área segura: ${x},${y}`);
        painted++;
        if (g > r + 50 && g > b + 50) green++;
      }
      assert.ok(painted > 30);
      assert.equal(green > 30, custom);
    }
    const afterRender = JSON.parse(fs.readFileSync(data, 'utf8'));
    assert.ok(afterRender.processing.effective_options.output_plan.some(entry => entry.content === 'speech' && entry.format === 'csv'));
    assert.equal(sha(original), originalHash);
    return { status:'aprovado', preview:true, timingDrag:true, groupStyle:true, safePixels:true, originalPreserved:true };
  } finally { await terminateTree(child); }
}
