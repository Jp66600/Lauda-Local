import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun46({ temporary, launch, connect, terminateTree, until, python }) {
  const profile = path.join(temporary, 'profile-clips');
  const output = path.join(temporary, 'resultados');
  const work = path.join(output, 'reuniao');
  const metadata = path.join(work, '.lauda');
  const custom = path.join(temporary, 'Meus clipes');
  const original = path.join(temporary, 'original-clipes.mp4');
  const data = path.join(metadata, 'reuniao.data.json');
  const report = path.join(work, 'reuniao.report.txt');
  const clips = path.join(work, 'Clipes');
  for (const dir of [profile, metadata, custom]) fs.mkdirSync(dir, { recursive: true });
  const env = { ...process.env, PYTHONPATH: ['src', 'tests'].map(p => path.resolve(p)).join(path.delimiter), PYTHONUTF8: '1' };
  const py = (script, args = []) => execFileSync(python, ['-c', script, ...args], { env, encoding: 'utf8', windowsHide: true });
  const ffmpeg = py('from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)').trim();
  const ff = args => execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', ...args], { windowsHide: true });
  ff([
    '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=70',
    '-f', 'lavfi', '-i', 'aevalsrc=0.40*sin(2*PI*660*t)*between(t\\,1.10\\,1.60):s=48000:d=70',
    '-vf', "drawbox=c=black:t=fill:enable='lt(t,5)',drawbox=w=32:h=32:c=white:t=fill:enable='between(t,1.10,1.60)'",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-pix_fmt', 'yuv420p', original,
  ]);
  py(`import sys
from pathlib import Path
from tests_helpers import make_result
from lauda.probe import probe_media
from lauda.serialize import write_json
from lauda.types import SegmentInfo
video, data, report = map(Path, sys.argv[1:])
r = make_result('Primeira fala Segunda fala Terceira fala')
r.source.path = str(video)
r.probe = probe_media(video)
r.segments = [
    SegmentInfo(1, .58, .88, 'Primeira fala', 'Ana', style_override={'position':'top','text_color':'#00FF00'}),
    SegmentInfo(2, 1., 2.35, 'Segunda fala', 'Bia'),
    SegmentInfo(3, 4., 69.9, 'Terceira fala', 'Caio'),
]
r.outputs = {'original':str(video), 'data.json':str(data), 'report.txt':str(report)}
write_json(data, r)`, [original, data, report]);
  fs.writeFileSync(report, 'Relatório existente');
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ options: { output_dir: output, processing_profile: 'cpu_only' } }));
  const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const preserved = [original, data, report].map(hash);
  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const button = label => '[...document.querySelectorAll("button")].find(b => b.textContent.trim() === ' + JSON.stringify(label) + ' && !b.disabled)';
    const click = label => ui(button(label) + '.click()');
    const input = (selector, value, tag = 'HTMLInputElement') => ui('(() => { const e = document.querySelector(' + JSON.stringify(selector) + '); Object.getOwnPropertyDescriptor(' + tag + '.prototype, "value").set.call(e, ' + JSON.stringify(value) + '); e.dispatchEvent(new Event("input", {bubbles:true})); e.dispatchEvent(new Event("change", {bubbles:true})); })()');
    const select = (id, modifiers = {}) => ui('document.querySelector(\'[data-cue-id="' + id + '"] button[aria-pressed]\').dispatchEvent(new MouseEvent("click", {bubbles:true, ...' + JSON.stringify(modifiers) + '}))');
    const status = value => ui('document.body.innerText.includes(' + JSON.stringify(value) + ')');

    await click('Resultados');
    await until(() => ui('[...document.querySelectorAll("button")].some(b=>b.textContent==="Arquivos e Vídeo")'));
    await click('Arquivos e Vídeo');
    await until(() => ui('Boolean(' + button('Abrir no editor de vídeo') + ')'));
    await click('Abrir no editor de vídeo');
    await until(() => ui("document.querySelector('video[aria-label=\"Vídeo original\"]')?.readyState > 0"));
    await select(1);
    await select(3, { ctrlKey: true });
    await until(() => status('Selecione legendas consecutivas'));
    assert.equal(await ui('Boolean(' + button('Exportar clipe deste trecho') + ')'), false);
    await select(1);
    await input('aside textarea', 'Primeira fala revisada', 'HTMLTextAreaElement');
    await select(2, { shiftKey: true });
    await click('Exportar clipe deste trecho');
    await input('dialog[open] input[type=number]', '0.3');
    await input('dialog[open] input:not([type])', 'Trecho legendado');
    await click('Exportar clipe');
    await until(() => status('Clipe exportado.'));
    const burned = path.join(clips, 'Trecho legendado.mp4');

    const editorCues = [
      { id: 1, start: 0.58, end: 0.88, text: 'Primeira fala revisada', speaker: 'Ana', style_override: {} },
      { id: 2, start: 1, end: 2.35, text: 'Segunda fala', speaker: 'Bia', style_override: {} },
    ];
    const request = { data_path: data, subtitle_cues: editorCues, output_dir: custom, name: 'Trecho limpo.mp4', margin: 0.3, burn_subtitles: false };
    const exportClip = payload => ui('window.laudaAPI.runTask("export-video-clip", ' + JSON.stringify(payload) + ')');
    const clean = path.join(custom, 'Trecho limpo.mp4');
    assert.equal((await exportClip(request)).path, clean);
    const cleanHash = hash(clean);
    assert.match((await exportClip(request)).error, /Já existe/);
    assert.equal(hash(clean), cleanHash);
    for (const name of ['../sobrescrever', 'NUL.mp4', 'sub:pasta']) {
      await assert.rejects(exportClip({ ...request, name }), /nome de arquivo MP4 válido/);
    }
    await assert.rejects(exportClip({ ...request, source_path: original }), /Campo desconhecido/);
    const outside = path.join(temporary, 'externo.data.json');
    fs.copyFileSync(data, outside);
    await assert.rejects(exportClip({ ...request, data_path: outside }), /trabalho conhecido/);
    const initial = await exportClip({ ...request, name: 'Borda inicial', margin: 0.7, subtitle_cues: editorCues.slice(0, 1) });
    const final = await exportClip({ ...request, name: 'Borda final', margin: 0.5, subtitle_cues: [{ ...editorCues[1], start: 69.45, end: 69.8 }] });
    assert.equal(initial.ok && final.ok, true);

    const metrics = JSON.parse(py(`import json, sys
from pathlib import Path
from lauda.probe import probe_media
outputs = [probe_media(Path(arg)) for arg in sys.argv[1:]]
print(json.dumps([{'duration':p.duration,'video':p.has_video,'audio':p.has_audio,'subtitles':len(p.subtitles)} for p in outputs]))`, [burned, clean, initial.path, final.path]));
    for (const [i, item] of metrics.entries()) {
      assert.equal(item.video && item.audio, true);
      assert.equal(item.subtitles, 0);
      assert.ok(Math.abs(item.duration - [2.37, 2.37, 1.58, 1.05][i]) <= 1 / 30, JSON.stringify(item));
    }
    const frame = (file, time) => ff(['-ss', String(time), '-i', file, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    const firstFrame = frame(burned, 0.37);
    let greenCount = 0;
    for (let i = 0; i < firstFrame.length; i += 3) {
      if (firstFrame[i + 1] <= 100 || firstFrame[i + 1] <= 2 * Math.max(firstFrame[i], firstFrame[i + 2])) continue;
      greenCount++;
      const x = (i / 3) % 640, y = Math.floor(i / (3 * 640));
      assert.ok(x >= 31 && x < 609 && y >= 15 && y < 180, 'A legenda verde deve ficar na área segura superior.');
    }
    assert.ok(greenCount > 20);
    for (const t of [0.13, 2.24]) assert.ok(frame(burned, t).every(channel => channel < 15), 'As margens devem ficar livres de legendas.');
    assert.ok(frame(clean, 0.73)[0] < 15 && frame(clean, 0.97)[0] > 200, 'A marca visual deve manter seu tempo relativo.');
    const pcm = ff(['-i', clean, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
    const peak = (start, end) => {
      let max = 0;
      for (let i = Math.round(start * 48000); i < Math.round(end * 48000); i++) max = Math.max(max, Math.abs(pcm.readInt16LE(2 * i)));
      return max;
    };
    assert.ok(peak(.72, .77) < 100 && peak(.94, 1.05) > 5_000 && peak(1.42, 1.47) < 100, 'O pulso sonoro deve acompanhar a marca visual.');

    await select(3);
    await click('Exportar clipe deste trecho');
    await input('dialog[open] input:not([type])', 'Cancelado');
    await input('dialog[open] select', 'clean', 'HTMLSelectElement');
    await click('Exportar clipe');
    await until(() => ui("Boolean(document.querySelector('progress[aria-label=\"Progresso da operação\"]'))"));
    await click('Cancelar operação');
    await until(() => status('Exportação do clipe cancelada.'));
    assert.deepEqual(fs.readdirSync(clips), ['Trecho legendado.mp4']);
    assert.deepEqual(fs.readdirSync(custom).sort(), ['Borda final.mp4', 'Borda inicial.mp4', 'Trecho limpo.mp4']);
    assert.deepEqual([original, data, report].map(hash), preserved);
    return { burnAndClean: true, duration: metrics.map(item => item.duration), audioSync: true, safeArea: true, cancelledAfterProgress: true, originalsPreserved: true };
  } finally {
    await terminateTree(child);
  }
}
