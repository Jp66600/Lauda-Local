import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

export async function checkRun39({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const modelsDir = path.resolve(process.env.LAUDA_MODELS_SOURCE || path.join(process.cwd(), 'models'));
  const voicesDir = path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(process.cwd(), 'build', 'run29-media'));
  const speechWav = path.join(voicesDir, 'voice-0-0.wav');
  const hasTiny = fs.existsSync(path.join(modelsDir, 'models--Systran--faster-whisper-tiny'));
  const python = process.env.LAUDA_PYTHON || path.join(process.cwd(), '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

  const chatBodies = [];
  const ollamaServer = createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'qwen3:0.6b' }] }));
        return;
      }
      if (req.url === '/api/chat') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        chatBodies.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: 'qwen3:0.6b',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              resumo: 'A equipe definiu o cronograma de entrega e validou o plano de testes.',
              topicos: ['Cronograma de entrega', 'Plano de testes'],
              acoes: ['Ana: enviar cronograma atualizado', 'Bruno: executar testes finais'],
              citacoes: ['Vamos revisar os prazos antes de liberar.'],
            }),
          },
          done: true,
        }));
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise(resolve => ollamaServer.listen(0, '127.0.0.1', resolve));
  const ollamaPort = ollamaServer.address().port;
  const ollamaHost = `http://127.0.0.1:${ollamaPort}`;

  const profile = path.join(temporary, 'profile-run39');
  const output = path.join(temporary, 'out-run39');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({
      ollama_model: 'qwen3:0.6b',
      options: {
        output_dir: output,
        processing_profile: 'cpu_only',
        model: 'tiny',
        device: 'cpu',
        compute_type: 'int8',
        language: 'pt',
        beam_size: 1,
        summarize: true,
        summary_style: 'ata',
        ollama_host: ollamaHost,
        models_dir: modelsDir,
        output_plan: [
          { content: 'speech', format: 'docx', options: { times: true, speakers: true, grouping: 'grouped', include_summary: true } },
          { content: 'speech', format: 'pdf', options: { times: true, speakers: true, grouping: 'grouped', include_summary: true } },
          { content: 'speech', format: 'md', options: { times: true, speakers: true, grouping: 'grouped', include_summary: true } },
          { content: 'speech', format: 'txt', options: { times: true, speakers: true, grouping: 'grouped', include_summary: true } },
          { content: 'transcript', format: 'txt', options: {} },
        ],
      },
    }),
    'utf8',
  );

  let child;
  try {
    child = launch(profile);
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector));
    const wait = async (fn, label, ms = 60000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const value = await fn();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      throw new Error(`RUN-39 timeout (${label})`);
    };

    // 1) Verifica controles RUN-39 em Novo trabalho: Estilo do resumo + Agrupamento + Incluir resumo no topo.
    await wait(() => ui(`document.querySelector('input[required]')?.value === ${JSON.stringify(output)}`), 'hidratar pasta');
    assert.equal(await ui(`document.querySelector('select[aria-label="Estilo do resumo"]')?.value`), 'ata');
    assert.equal(await ui(`document.querySelector('select[aria-label="Agrupamento das falas"]')?.value`), 'grouped');
    assert.equal(await ui(`document.body.innerText.includes('Incluir resumo no topo')`), true);

    // 2) Gera um trabalho completo (via pipeline real com speech.wav ou re-exportacao/pipeline simulado controlado em Python)
    const mediaFile = path.join(temporary, 'Alinhamento_Produto.wav');
    if (fs.existsSync(speechWav)) {
      fs.copyFileSync(speechWav, mediaFile);
    } else {
      const ffmpeg = execFileSync(
        python,
        ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'],
        { cwd: process.cwd(), env: { ...process.env, PYTHONPATH: path.join(process.cwd(), 'src') }, encoding: 'utf8', windowsHide: true },
      ).trim();
      execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', mediaFile], { windowsHide: true });
    }

    // Executa backend real Python com diarizacao/segmentos e resumo contra o servidor Ollama local
    // para validar prompts com falantes, estilo Ata, DOCX/PDF/MD/TXT humanos e Hub Copiar Ata.
    const seedScript = `
import json, sys
from pathlib import Path
from lauda.config import JobOptions, OutputPaths
from lauda.organize import readable_file_stem
from lauda.outputs import export
from lauda.summarize import format_transcript_for_summary, summarize_transcript
from lauda.types import AudioDiagnostics, DiarizationInfo, JobResult, LanguageInfo, ProbeResult, ProcessingInfo, SegmentInfo, SourceInfo

media = Path(sys.argv[1])
out_root = Path(sys.argv[2])
ollama_host = sys.argv[3]
job_dir = out_root / 'Lauda-Transcrições' / 'Alinhamento_Produto_18-12-2026'
meta_dir = job_dir / '.lauda'
meta_dir.mkdir(parents=True, exist_ok=True)
stem = readable_file_stem('Alinhamento de entregas Dashfull', '18-12-2026')
paths = OutputPaths(base_dir=meta_dir, stem=media.stem, job_dir=job_dir, job_name=job_dir.name, visible_dir=job_dir, file_stem=stem)
opts = JobOptions(
    input_path=media, output_dir=out_root, diarize=True, summarize=True, summary_style='ata',
    ollama_host=ollama_host, ollama_model='qwen3:0.6b',
    output_plan=[
        {'content': 'speech', 'format': 'docx', 'options': {'times': True, 'speakers': True, 'grouping': 'grouped', 'include_summary': True}},
        {'content': 'speech', 'format': 'pdf', 'options': {'times': True, 'speakers': True, 'grouping': 'grouped', 'include_summary': True}},
        {'content': 'speech', 'format': 'md', 'options': {'times': True, 'speakers': True, 'grouping': 'grouped', 'include_summary': True}},
        {'content': 'speech', 'format': 'txt', 'options': {'times': True, 'speakers': True, 'grouping': 'grouped', 'include_summary': True}},
        {'content': 'transcript', 'format': 'txt', 'options': {}},
    ],
)
result = JobResult(
    source=SourceInfo(name=media.name, path=str(media), size_bytes=media.stat().st_size, size_human='1 KB', sha256='abc', modified_at='2026-12-18T14:00:00'),
    probe=ProbeResult(format_name='wav', duration=18.0, nb_streams=1),
    processing=ProcessingInfo(app_name='Lauda Local', app_version='0.22.0-beta', engine='faster-whisper', model='tiny', device='cpu', compute_type='int8', finished_at='2026-12-18T14:30:00', effective_options=opts.to_dict()),
    language=LanguageInfo(code='pt', probability=0.98, source='auto'),
    diagnostics=AudioDiagnostics(analyzed=True),
    text='Bom dia equipe. Vamos revisar os prazos antes de liberar. Combinado, assumo os testes finais.',
    segments=[
        SegmentInfo(id=0, start=0.0, end=2.0, text='Bom dia equipe.', speaker='SPEAKER_00'),
        SegmentInfo(id=1, start=2.4, end=6.0, text='Vamos revisar os prazos antes de liberar.', speaker='SPEAKER_00'),
        SegmentInfo(id=2, start=6.5, end=12.0, text='Combinado, assumo os testes finais.', speaker='SPEAKER_01'),
    ],
    diarization=DiarizationInfo(available=True, backend='ecapa', speaker_count=2, voice_matches=[
        {'speaker': 'SPEAKER_00', 'person_id': 'ana', 'name': 'Ana', 'similarity': 0.93, 'status': 'confirmed', 'label': 'Ana'},
        {'speaker': 'SPEAKER_01', 'person_id': 'bruno', 'name': 'Bruno', 'similarity': 0.91, 'status': 'confirmed', 'label': 'Bruno'},
    ]),
    subject='Alinhamento de entregas Dashfull',
    file_stem=stem,
)
formatted = format_transcript_for_summary(result)
result.summary = summarize_transcript(formatted, opts)
export(paths, result, opts.output_plan, options=opts)
print(json.dumps({'data_json': str(paths.data_json), 'outputs': result.outputs}))
`;
    const seededRaw = await new Promise((resolve, reject) => {
      const py = spawn(
        python,
        ['-c', seedScript, mediaFile, output, ollamaHost],
        { cwd: process.cwd(), env: { ...process.env, PYTHONPATH: path.join(process.cwd(), 'src'), PYTHONUTF8: '1' }, windowsHide: true },
      );
      let out = '';
      let err = '';
      py.stdout.on('data', d => { out += d.toString('utf8'); });
      py.stderr.on('data', d => { err += d.toString('utf8'); });
      py.on('error', reject);
      py.on('close', code => {
        if (code === 0) resolve(out);
        else reject(new Error(`seedScript falhou (${code}): ${err || out}`));
      });
    });
    const seeded = JSON.parse(seededRaw);

    assert.ok(chatBodies.length >= 1, 'Ollama deve ter sido consultado');
    const promptSent = chatBodies[0].messages?.[1]?.content || '';
    assert.ok(promptSent.includes('Ata de reunião'), 'prompt deve levar o estilo Ata de reunião');
    assert.ok(promptSent.includes('[00:00 – 00:06] Ana: Bom dia equipe. Vamos revisar os prazos antes de liberar.'), 'prompt deve levar falas agrupadas com falantes e horários limpos');

    const mdContent = fs.readFileSync(seeded.outputs['speech.md'], 'utf8');
    assert.ok(mdContent.startsWith('# Alinhamento de entregas Dashfull\n'));
    assert.ok(!mdContent.includes('.wav'));
    assert.ok(!mdContent.includes('.000'));
    assert.ok(mdContent.indexOf('## Resumo executivo') < mdContent.indexOf('## Transcrição'));
    assert.ok(mdContent.includes('- [ ] Ana: enviar cronograma atualizado'));

    const transcriptContent = fs.readFileSync(seeded.outputs['transcript.txt'], 'utf8');
    assert.equal(transcriptContent.trim(), 'Bom dia equipe. Vamos revisar os prazos antes de liberar.\n\nCombinado, assumo os testes finais.');

    const pdfBytes = fs.readFileSync(seeded.outputs['speech.pdf']);
    assert.ok(pdfBytes.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'));

    // 3) Abre Resultados no Electron, confirma badge "Ata de reunião" e testa botão "Copiar Ata".
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    await wait(() => ui(`document.querySelector('article h2')?.textContent.includes('Alinhamento de entregas Dashfull')`), 'trabalho carregado no Hub');
    await wait(() => ui(`document.body.innerText.includes('Ata de reunião')`), 'badge de estilo do resumo visível');

    await main(`(() => { const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json'); const cb = req('electron').clipboard; globalThis.run39OrigWriteText = cb.writeText.bind(cb); cb.writeText = txt => { globalThis.run39CopiedText = txt; }; })()`);
    await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Copiar Ata').click()`);
    const copied = await wait(() => main(`globalThis.run39CopiedText || ''`), 'Copiar Ata gravou Markdown no clipboard');
    await main(`(() => { const cb = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron').clipboard; if (globalThis.run39OrigWriteText) cb.writeText = globalThis.run39OrigWriteText; })()`);

    assert.ok(copied.startsWith('# Alinhamento de entregas Dashfull\n'));
    assert.ok(!copied.includes('.wav'));
    assert.ok(!copied.includes('.000'));
    assert.ok(copied.includes('## Participantes'));
    assert.ok(copied.includes('- [ ] Ana: enviar cronograma atualizado'));
    assert.ok(copied.includes('`00:00 – 00:06` **Ana**: Bom dia equipe. Vamos revisar os prazos antes de liberar.'));
    assert.ok(await ui(`document.body.innerText.includes('Ata copiada')`), 'feedback visual após copiar');

    await terminateTree(child);
    await wait(() => child.exitCode !== null, 'encerrar electron RUN-39');
    return {
      status: 'aprovado',
      summaryStyleInUi: 'ata',
      speakerAwarePromptVerified: true,
      groupedTurnsVerified: true,
      cleanTimestampsNoMs: true,
      pdfDocxMdTxtGenerated: true,
      copyMinutesMarkdownVerified: true,
      tinyModelPresent: hasTiny,
    };
  } finally {
    if (child && child.exitCode === null) {
      await terminateTree(child).catch(() => {});
    }
    await new Promise(resolve => ollamaServer.close(() => resolve()));
  }
}
