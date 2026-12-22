import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun62({ temporary, launch, connect, connectSocket, terminateTree, until, python, checkTimeline }) {
  const profile = path.join(temporary, 'profile-run62');
  const output = path.join(temporary, 'out-run62');
  const original = path.join(temporary, 'original-run62.mp4');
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
    const main = await connectSocket(await until(() => child.inspector));
    await main(`process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false)`);
    const capture = async name => {
      await main(`(async () => { const req=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json'); const wc=req('electron').BrowserWindow.getAllWindows()[0].webContents; const img=await wc.capturePage({x:0,y:0,width:1280,height:720},{stayHidden:true,stayAwake:true}); req('node:fs').writeFileSync(${JSON.stringify(path.resolve('build'))}+'/'+${JSON.stringify(name)},img.toPNG()); })()`);
    };
    const wait = async (expression, label) => {
      console.error(`[run62] ${label}`);
      const end = Date.now() + 16000;
      while (Date.now() < end) {
        if (await ui(expression)) return;
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      throw new Error(`RUN-62 ${label}: ${String(await ui('document.body.innerText')).slice(0, 2400)}`);
    };
    const click = label => ui(`(() => { const b = [...document.querySelectorAll('button')].find(b => (b.textContent.trim() === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)}) && !b.disabled && b.getClientRects().length); if (!b) throw new Error('Botão indisponível: ' + ${JSON.stringify(label)}); b.click(); })()`);
    const input = (selector, value, tag = 'HTMLInputElement') => ui(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(${tag}.prototype,'value').set.call(e,${JSON.stringify(value)}); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    const select = (id, options = {}) => ui(`document.querySelector('[data-explorer-cue="${id}"]').dispatchEvent(new MouseEvent('click',{bubbles:true,...${JSON.stringify(options)}}))`);
    const key = (selector, key, options = {}) => ui(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); e.focus({preventScroll:true}); e.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true,...${JSON.stringify(options)}})); })()`);
    const geometry = [];
    const checkLayout = async label => {
      const state = await ui(`(() => {
        const rect = selector => { const e=document.querySelector(selector), r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}; };
        const m=document.querySelector('main');
        const reachable = selector => { const e=document.querySelector(selector),r=e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)); };
        return { width:innerWidth,height:innerHeight, mainScroll:[m.scrollTop,m.scrollLeft],mainOverflow:[m.scrollHeight-m.clientHeight,m.scrollWidth-m.clientWidth],
          explorer:rect('.video-explorer'),monitor:rect('.video-monitor'),inspector:rect('.video-inspector'),timeline:rect('.video-timeline'),frame:rect('.video-monitor-frame'),
          reach:['.video-explorer-tabs','.video-monitor-stage','.video-inspector h3','.video-timeline-toolbar'].map(reachable),
          shell:[document.documentElement,document.body,document.getElementById('root'),document.querySelector('[data-testid=app-shell]')].map(e=>[e.scrollTop,e.scrollLeft]) };
      })()`);
      assert.ok(state.mainScroll.every(v=>v===0) && state.mainOverflow.every(v=>v<=1), `${label}: main deve caber: ${JSON.stringify(state)}`);
      assert.ok(state.shell.every(pair=>pair.every(v=>v===0)), label);
      for (const name of ['explorer','monitor','inspector','timeline','frame']) {
        const r=state[name]; assert.ok(r.h>30 && r.w>50 && r.x>=0 && r.y>=0 && r.right<=state.width+1 && r.bottom<=state.height+1, `${label}: ${name}: ${JSON.stringify(state)}`);
      }
      assert.ok(state.reach.every(Boolean), `${label}: painéis alcançáveis ${JSON.stringify(state)}`);
      assert.ok(state.timeline.y >= state.monitor.bottom-1 && state.inspector.x > state.monitor.x && state.explorer.x < state.monitor.x, label);
      geometry.push({label,...state});
    };
    await click('Resultados');
    await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Arquivos e Vídeo')`, 'Hub disponível');
    await click('Arquivos e Vídeo');
    await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Abrir no editor de vídeo' && !b.disabled)`, 'atalho do editor');
    await click('Abrir no editor de vídeo');
    await wait(`document.querySelector('video[aria-label="Vídeo original"]')?.readyState > 0`, 'monitor carregado');
    if (checkTimeline) await checkTimeline({ ui, main, click, input, wait, data, original, output, py, ff, capture });
    await select(1);
    for (const [width,height] of [[1280,720],[1920,1080],[800,600]]) {
      await ui.cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await ui(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
      await checkLayout(`${width}x${height}`);
      for (const label of ['Largura do explorador','Largura do inspetor','Altura da timeline']) {
        const selector=`[role=separator][aria-label="${label}"]`;
        await key(selector,'End');
        assert.equal(await ui(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-valuenow')`), label==='Altura da timeline'?'45':label==='Largura do inspetor'?'35':'30');
        await checkLayout(`${width}x${height} ${label} máximo`);
        await key(selector,'Home');
      }
      // Focusing the last inspector control must scroll only that dock.
      await ui(`document.querySelector('.video-inspector button:last-of-type').focus()`);
      await checkLayout(`${width}x${height} foco no inspetor`);
    }
    await ui.cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await ui(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
    const divider=await ui(`(() => { const r=document.querySelector('[aria-label="Largura do explorador"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    for (const [type,dx] of [['mousePressed',0],['mouseMoved',60],['mouseReleased',60]]) await ui.cdp('Input.dispatchMouseEvent',{type,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1,x:divider.x+dx,y:divider.y});
    await wait(`Number(document.querySelector('[aria-label="Largura do explorador"]').getAttribute('aria-valuenow'))>15`, 'divisor arrastado por ponteiro');
    await input('[aria-label="Buscar legendas"]','Segunda');
    assert.equal(await ui(`document.querySelectorAll('[data-explorer-cue]').length`),1);
    await input('[aria-label="Buscar legendas"]','');
    await input('[aria-label="Filtrar por falante"]','Bia','HTMLSelectElement');
    assert.equal(await ui(`document.querySelectorAll('[data-explorer-cue]').length`),1);
    await input('[aria-label="Filtrar por falante"]','*','HTMLSelectElement');
    await select(1);
    await input('.video-inspector textarea','Primeira fala revisada','HTMLTextAreaElement');
    await wait(`document.querySelector('[data-testid=video-editor-overlay]')?.textContent.includes('revisada')`, 'texto instantâneo');
    await input('#inspector-shadow_depth','4');
    await input('#inspector-margin_y_pct','12');
    await wait(`document.querySelector('[data-testid=video-editor-overlay]').style.inset.includes('12%')`, 'margem instantânea');
    await input('[aria-label="Posição no vídeo"]','0.9');
    await key('[data-cue-id="1"] button[aria-pressed]','s');
    await wait(`document.querySelectorAll('[data-cue-id]').length===4`, 'atalho S divide legenda');
    await key('[data-cue-id="1"] button[aria-pressed]','z',{ctrlKey:true});
    await wait(`document.querySelectorAll('[data-cue-id]').length===3`, 'Ctrl+Z desfaz');
    await key('[data-cue-id="1"] button[aria-pressed]','z',{ctrlKey:true,shiftKey:true});
    await wait(`document.querySelectorAll('[data-cue-id]').length===4`, 'Ctrl+Shift+Z refaz');
    await key('[data-cue-id="1"] button[aria-pressed]','Delete');
    await wait(`document.querySelectorAll('[data-cue-id]').length===2`, 'Delete exclui grupo');
    await click('Desfazer'); await click('Desfazer');
    await select(1);
    await click('Repetir seleção'); await click('Reproduzir');
    await wait(`!document.querySelector('video[aria-label="Vídeo original"]').paused`, 'loop em reprodução');
    await ui(`document.querySelector('video[aria-label="Vídeo original"]').currentTime=1.7`);
    await wait(`document.querySelector('video[aria-label="Vídeo original"]').currentTime<1.2`, 'loop retorna ao início da seleção');
    await click('Parar'); await click('Repetir seleção');
    await wait(`document.querySelector('video[aria-label="Vídeo original"]').currentTime===0`, 'stop volta ao início');
    await select(1); await select(2,{shiftKey:true});
    await click('Presets');
    await wait(`document.querySelectorAll('.video-preset-row').length>0`, 'presets carregados');
    await ui(`document.querySelector('.video-preset-row').click()`);
    await wait(`document.querySelector('.video-inspector').innerText.includes('personalizado')`, 'preset aplicado ao grupo');
    await key('[role=tab][aria-selected=true]','Home');
    await select(1);
    await key('[aria-label="Ajustar início da legenda 1"]','ArrowRight');
    await wait(`Number(document.querySelector('.video-inspector input[step="1"]').value)===310`, 'timing por teclado');
    await click('Seleção de intervalo');
    await ui(`document.querySelector('.video-timeline-scroll').scrollTop=0`);
    const ruler = await ui(`(() => { const r=document.querySelector('[aria-label="Régua temporal"]').getBoundingClientRect(); return {x:r.x,y:r.y+12,w:r.width}; })()`);
    for (const [type,t] of [['mousePressed',.4],['mouseMoved',2.7],['mouseReleased',2.7]]) await ui.cdp('Input.dispatchMouseEvent',{type,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1,x:ruler.x+ruler.w*t/6,y:ruler.y});
    await wait(`document.querySelector('.video-inspector h3').textContent.startsWith('2')`, 'cursor de intervalo seleciona grupo');
    await click('Seleção normal'); await select(1); await click('Corte na agulha');
    await ui(`document.querySelector('[data-cue-id="1"]').scrollIntoView({block:'nearest',inline:'nearest'})`);
    const cutPoint=await ui(`(() => {const r=document.querySelector('[data-cue-id="1"] button[aria-pressed]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    for (const type of ['mousePressed','mouseReleased']) await ui.cdp('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...cutPoint});
    await wait(`document.querySelectorAll('[data-cue-id]').length===4`, 'cursor de corte divide no ponto clicado');
    await click('Desfazer'); await click('Seleção normal'); await select(1);
    await click('Snap magnético');
    assert.equal(await ui(`document.querySelector('[aria-label="Snap magnético"]').getAttribute('aria-pressed')`),'false');
    await input('[aria-label="Zoom da timeline"]','64');
    await wait(`document.querySelector('.video-timeline-scroll').scrollLeft>0`, 'auto-scroll acompanha a agulha');
    await click('Auto-scroll da timeline');
    await ui(`document.querySelector('.video-timeline-scroll').scrollLeft=0`);
    await input('[aria-label="Posição no vídeo"]','4.5');
    assert.equal(await ui(`document.querySelector('.video-timeline-scroll').scrollLeft`),0);
    await click('Auto-scroll da timeline');
    await wait(`document.querySelector('.video-timeline-scroll').scrollLeft>0`, 'auto-scroll reativado');
    const wheelPoint=await ui(`(() => { const r=document.querySelector('.video-timeline-scroll').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+10};})()`);
    const underPointer=()=>ui(`(() => {const r=document.querySelector('[aria-label="Régua temporal"]').getBoundingClientRect();return (${wheelPoint.x}-r.x)/r.width*6;})()`);
    const beforeZoom=await underPointer();
    await ui.cdp('Input.dispatchMouseEvent',{type:'mouseWheel',deltaX:0,deltaY:100,modifiers:2,...wheelPoint});
    await wait(`document.querySelector('[aria-label="Zoom da timeline"]').value==='32'`, 'Ctrl + roda altera o zoom');
    assert.ok(Math.abs(await underPointer()-beforeZoom)<.02);
    await input('[aria-label="Zoom da timeline"]','64');
    assert.equal(await ui(`document.querySelector('[aria-label="Zoom da timeline"]').value`),'64');
    await click('Ajustar ao vídeo');
    await click('Trabalhos');
    await wait(`document.querySelector('.video-work-row video')?.readyState>0`, 'miniatura real do trabalho');
    await click('Legendas');
    await click('Escolher outro trabalho');
    await wait(`document.querySelector('dialog[aria-label="Alterações não salvas"]')?.open`, 'guarda ao trocar trabalho');
    await click('Continuar editando');
    await click('Resultados');
    await wait(`document.querySelector('dialog[aria-label="Alterações não salvas no editor de vídeo"]')?.open`, 'guarda ao sair');
    await click('Continuar editando');
    await select(1);
    await input('[aria-label="Posição no vídeo"]','1');
    await click('Prévia exata do quadro');
    await wait(`document.querySelector('img[alt="Prévia exata do quadro com libass"]')?.naturalWidth>0`, 'prévia exata com ffmpeg');
    await click('Voltar ao vídeo');
    await ui(`document.documentElement.classList.add('dark'); document.querySelector('.video-inspector').scrollTop=0`);
    await ui(`document.activeElement?.blur(); new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
    fs.mkdirSync(path.resolve('build'),{recursive:true});
    assert.equal(await ui(`getComputedStyle(document.querySelector('.video-panel')).backgroundColor`),'rgb(23, 27, 35)');
    await capture('run62-dark.png');
    await checkLayout('tema escuro');
    await ui(`document.documentElement.classList.remove('dark'); new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
    assert.equal(await ui(`getComputedStyle(document.querySelector('.video-panel')).backgroundColor`),'rgb(255, 255, 255)');
    await checkLayout('tema claro');
    await capture('run62-light.png');
    await click('Salvar e regerar saídas');
    await wait(`document.body.innerText.includes('Legendas salvas e saídas regeneradas.')`, 'salvamento atômico');
    const saved=JSON.parse(fs.readFileSync(data,'utf8'));
    assert.match(saved.segments[0].text,/revisada/);
    assert.equal(saved.segments[0].start,0.31);
    assert.ok(saved.segments[0].style_override.font_family);
    assert.ok(fs.existsSync(`${data}.bak`));
    assert.equal(sha(original),originalHash);
    await click('Configurações');
    await wait(`[...document.querySelectorAll('[role=tab]')].some(b=>b.textContent==='Pessoas e Vozes')`, 'aba Pessoas e Vozes');
    await click('Pessoas e Vozes');
    await wait(`Boolean(document.querySelector('[aria-label="Nome da pessoa"]'))`, 'cadastro de pessoa');
    await input('[aria-label="Nome da pessoa"]','Ana');
    await input('#voice-person-words','3');
    await input('#voice-person-cps','16');
    await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Salvar pessoa' && !b.disabled)`, 'cadastro pronto para salvar');
    await click('Salvar pessoa');
    await wait(`document.querySelector('[aria-label="Pessoa para editar"]')?.options.length===2`, 'pessoa salva com preferência');
    const people=await ui('window.laudaAPI.getVoiceProfiles()');
    assert.deepEqual(people.people[0].subtitle_preferences,{max_words:3,target_cps:16});
    await click('Editor de vídeo');
    await wait(`document.querySelector('video[aria-label="Vídeo original"]')?.readyState>0`, 'reabrir editor com pessoa cadastrada');
    await select(1);
    await wait(`document.querySelector('[aria-label="Cadastro para preferências de legenda"]')?.value===${JSON.stringify(people.people[0].id)}`, 'cadastro selecionado sem trocar identidade');
    await click('Usar preferência salva');
    await wait(`document.querySelector('#editor-person-words').value==='3'`, 'carregar limite do cadastro');
    await input('#editor-person-words','1');
    await click('Aplicar às falas desta pessoa');
    await click('Tamanho de legenda por pessoa');
    assert.equal(await ui('document.activeElement.id'),'editor-person-words');
    await wait(`document.querySelector('.video-inspector').scrollTop>0`, 'atalho revela controle de tamanho sem rolar o vídeo');
    await ui(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
    assert.equal(await ui('document.querySelector("main").scrollTop'),0);
    await capture('speaker-subtitle-preferences.png');
    await input('[aria-label="Posição no vídeo"]','1');
    await wait(`document.querySelector('[data-testid=video-editor-overlay]')?.textContent.trim()==='[Ana] fala'`, 'limite de uma palavra na prévia');
    await click('Desfazer');
    await wait(`document.querySelector('[data-testid=video-editor-overlay]')?.textContent.includes('Primeira fala revisada')`, 'desfazer limite da pessoa');
    await click('Refazer');
    await wait(`document.querySelector('[data-testid=video-editor-overlay]')?.textContent.trim()==='[Ana] fala'`, 'refazer limite da pessoa');
    await select(2);
    await wait(`document.querySelector('[data-testid=video-editor-overlay]')?.textContent.includes('Segunda fala')`, 'outra pessoa mantém seu tamanho de legenda');
    await select(1);
    await input('#editor-person-words','1');
    await click('Salvar preferência no cadastro');
    await wait(`document.querySelector('[data-testid=speaker-subtitle-preferences]')?.textContent.includes('Preferência salva no cadastro')`, 'salvar limite no cadastro pelo editor');
    const changedPerson=(await ui('window.laudaAPI.getVoiceProfiles()')).people[0];
    assert.equal(changedPerson.subtitle_preferences.max_words,1);
    assert.equal(changedPerson.embedding,null); assert.equal(changedPerson.samples,0);
    await click('Salvar e regerar saídas');
    await wait(`document.querySelector('.video-session-title').textContent.includes('Salvo')`, 'salvar limite no trabalho');
    const revised=JSON.parse(fs.readFileSync(data,'utf8'));
    assert.equal(revised.segments[0].subtitle_preferences.max_words,1);
    assert.equal(revised.segments[1].subtitle_preferences,undefined);
    assert.equal(revised.segments[0].text,'Primeira fala revisada');
    const subtitle=fs.readFileSync(path.join(output,'sessao.srt'),'utf8');
    const anaText=subtitle.split(/\r?\n/).filter(line=>line.includes('[Ana]'));
    assert.deepEqual(anaText.map(line=>line.replace('[Ana]','').trim()),['Primeira','fala','revisada']);
    assert.match(subtitle,/\[Bia\] Segunda fala/);
    await click('Exportar clipe deste trecho');
    await input('dialog[open] input:not([type])','Limite pessoa');
    await click('Exportar clipe');
    await wait(`document.body.innerText.includes('Clipe exportado.')`, 'clipe real com limite da pessoa');
    assert.ok(fs.existsSync(path.join(output,'Clipes','Limite pessoa.mp4')));
    await click('Escolher outro trabalho');
    await wait(`Boolean(document.querySelector('[aria-label="Trabalho para editar"]'))`, 'trocar trabalho já salvo');
    await input('[aria-label="Trabalho para editar"]',data,'HTMLSelectElement');
    await wait(`document.querySelector('video[aria-label="Vídeo original"]')?.readyState>0`, 'reabrir trabalho com preferência persistida');
    await select(1);
    await wait(`document.querySelector('#editor-person-words')?.value==='1'`, 'limite persistido ao reabrir');
    await input('#editor-person-words','');
    await input('#editor-person-cps','');
    await click('Aplicar às falas desta pessoa');
    await input('[aria-label="Posição no vídeo"]','1');
    await wait(`document.querySelector('[data-testid=video-editor-overlay]')?.textContent.includes('Primeira fala revisada')`, 'limpar limite restaura texto inteiro');
    await click('Salvar e regerar saídas');
    await wait(`document.querySelector('.video-session-title').textContent.includes('Salvo')`, 'salvar remoção do limite');
    assert.equal((await ui('window.laudaAPI.getVoiceProfiles()')).people[0].subtitle_preferences.max_words,1);
    assert.equal(sha(original),originalHash);
    return {status:'aprovado',geometry:geometry.length,resolutions:3,resizePointer:true,resizeKeyboard:true,explorer:true,liveInspector:true,shortcuts:true,loop:true,presets:true,thumbnail:true,guards:true,exactPreview:true,atomicSave:true,originalPreserved:true,personWordCap:true,personProfilePersistence:true,capUndoRedo:true,capClip:true,capCleared:true};
  } finally { await terminateTree(child); }
}
