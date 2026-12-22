import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

/** RUN-73 / GI-77: cadastro de templates e regeração do resumo por IPC/Python reais; só o Ollama é simulado. */
export async function checkRun73({ temporary, media: [media], launch, connect, terminateTree, until, userData }) {
  const profile = path.join(temporary, 'profile-run73');
  const output = path.join(temporary, 'out-run73');
  const job = path.join(output, 'Reunião');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(path.join(job, '.lauda'), { recursive: true });
  const calls = [];
  let mode = 'ok';
  const server = http.createServer((req, res) => {
    if (req.url === '/api/tags') { res.end(JSON.stringify({ models: [{ name: 'qwen3:0.6b' }] })); return; }
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      if (req.url !== '/api/chat') { res.end('{}'); return; }
      const prompt = JSON.parse(raw).messages.at(-1).content;
      calls.push(prompt);
      if (mode === 'hold') return;
      const custom = prompt.includes('Liste as dores citadas');
      res.end(JSON.stringify({ model: 'qwen3:0.6b', message: { content: mode === 'broken' ? 'sem json' : JSON.stringify({ resumo: custom ? 'Resumo pelo template.' : 'Resumo em ata.', topicos: ['Prazo'], acoes: [], citacoes: [] }) } }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ ui_mode: 'advanced', ollama_model: 'qwen3:0.6b', options: { output_dir: output, ollama_device: 'cpu', ollama_timeout: 20, ollama_retries: 0 } }));

  const data = path.join(job, '.lauda', 'Reunião.data.json');
  const files = { report: path.join(job, 'Reunião.report.txt'), transcript: path.join(job, 'Reunião.transcript.txt'), speech: path.join(job, 'Reunião.falas.md') };
  for (const file of Object.values(files)) fs.writeFileSync(file, 'antigo');
  fs.writeFileSync(data, JSON.stringify({
    schema_version: 1, subject: 'Reunião',
    source: { name: path.basename(media), path: media, size_bytes: fs.statSync(media).size, size_human: '1 KB', sha256: 'c'.repeat(64), modified_at: '2026-12-21T10:00:00-03:00' },
    processing: { model: 'tiny', device: 'cpu', effective_options: { output_plan: [{ content: 'report', format: 'txt' }, { content: 'transcript', format: 'txt' }, { content: 'speech', format: 'md' }] } },
    language: { code: 'pt', probability: 1 }, text: 'Ana entrega na sexta.',
    segments: [{ id: 0, start: 1, end: 5, speaker: 'Ana', text: 'Ana entrega na sexta.' }],
    summary: { available: true, summary: 'Resumo antigo.', style: 'executivo', topics: [], action_items: [], quotes: [] },
    outputs: { 'data.json': data, 'report.txt': files.report, 'transcript.txt': files.transcript, 'speech.md': files.speech },
  }));
  const mediaBytes = fs.readFileSync(media);
  const saved = () => JSON.parse(fs.readFileSync(data, 'utf8'));

  let child = launch(profile, [], { OLLAMA_HOST: endpoint });
  try {
    let ui = await connect(profile, child);
    const wait = (expr, label) => until(() => ui(expr), `RUN-73 ${label}`);
    const click = async (label, scope = 'document') => {
      const find = `[...(${scope}).querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)})`;
      await wait(`(() => { const b = ${find}; return Boolean(b && !b.disabled); })()`, `botão ${label}`);
      await ui(`${find}.click()`);
    };
    const set = (label, value) => ui(`(() => { const el = document.querySelector('[aria-label=${JSON.stringify(label)}]'); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
    const nav = label => click(label, `document.querySelector('aside nav')`);
    const dialog = `document.querySelector('dialog[open]')`;
    const bank = async () => (await ui('window.laudaAPI.getSummaryTemplates()')).templates;

    // Cadastro: criar, editar, duplicar um estilo do Lauda e excluir.
    await nav('Configurações');
    await click('Resumo e IA (Ollama)');
    await click('Novo template');
    await wait(`document.activeElement?.getAttribute('aria-label') === 'Nome do template'`, 'foco no nome');
    await set('Nome do template', 'Ata de reunião');
    await set('Instruções do template', 'Liste as dores citadas.');
    await click('Salvar template', dialog);
    await wait(`Boolean(document.querySelector('dialog[open] [role="alert"]')) && document.querySelectorAll('[role="alert"]').length === 1`, 'nome reservado recusado dentro do diálogo');
    assert.ok(await ui(`Boolean(${dialog})`), 'o texto digitado continua no formulário após a recusa');
    await set('Nome do template', 'Entrevista');
    await click('Salvar template', dialog);
    await wait(`!${dialog} && Boolean(document.querySelector('button[aria-label="Editar Entrevista"]'))`, 'template criado');
    await click('Editar Entrevista');
    await set('Descrição do template', 'Dores do usuário');
    await click('Salvar template', dialog);
    await wait(`!${dialog} && document.querySelector('section[aria-label="Templates de resumo"]').innerText.includes('Dores do usuário')`, 'template editado');
    await click('Duplicar Aula / Estudo');
    await click('Salvar template', dialog);
    await wait(`Boolean(document.querySelector('button[aria-label="Excluir Aula / Estudo (cópia)"]'))`, 'estilo duplicado');
    await click('Excluir Aula / Estudo (cópia)');
    await wait(`document.activeElement?.textContent === 'Cancelar'`, 'foco seguro na exclusão');
    await click('Excluir template', dialog);
    await wait(`!document.querySelector('button[aria-label="Editar Aula / Estudo (cópia)"]')`, 'cópia excluída');
    const [template] = await bank();
    assert.equal((await bank()).length, 1);

    // Novo trabalho lista os estilos e o template.
    await nav('Novo trabalho');
    await wait(`[...(document.querySelector('[aria-label="Estilo do resumo"]')?.options || [])].some(o => o.textContent === 'Entrevista')`, 'template em Novo trabalho');
    await ui(`window.laudaAPI.enqueueJobs([{ input_path: ${JSON.stringify(media)}, output_dir: ${JSON.stringify(output)}, model: 'small', summarize: true, summary_template: ${JSON.stringify(template)} }])`);

    // Resultados: regerar com o template, sem tocar na mídia nem na transcrição.
    await nav('Resultados');
    const card = `document.querySelector('article[aria-label^="Trabalho "]')`;
    await wait(`${card}?.innerText.includes('Resumo antigo.')`, 'resumo antigo');
    await wait(`[...(document.querySelector('[aria-label="Estilo do resumo deste trabalho"]')?.options || [])].some(o => o.textContent === 'Entrevista')`, 'template em Resultados');
    const segments = saved().segments;
    await set('Estilo do resumo deste trabalho', `template:${template.id}`);
    await click('Regerar com outro estilo');
    await wait(`${card}.innerText.includes('Resumo pelo template.') && document.querySelector('[data-testid="summary-style-badge"]')?.textContent === 'Entrevista'`, 'resumo novo na tela');
    assert.equal(saved().summary.template_name, 'Entrevista');
    const spoken = list => list.map(({ id, start, end, speaker, text }) => ({ id, start, end, speaker, text }));
    assert.deepEqual(spoken(saved().segments), spoken(segments));
    assert.match(fs.readFileSync(files.speech, 'utf8'), /## Entrevista[\s\S]*Resumo pelo template/);
    assert.match(fs.readFileSync(files.report, 'utf8'), /Resumo pelo template/);
    assert.equal(fs.readFileSync(files.transcript, 'utf8'), 'antigo');

    // Cancelar e falhar mantêm o resumo que já existia.
    const before = fs.readFileSync(data);
    mode = 'hold';
    const held = calls.length;
    await set('Estilo do resumo deste trabalho', 'ata');
    await click('Regerar com outro estilo');
    await until(() => calls.length > held, 'RUN-73 pedido em andamento');
    await click('Cancelar operação');
    await wait(`!document.body.innerText.includes('Gerando resumo…')`, 'cancelamento');
    assert.deepEqual(fs.readFileSync(data), before);
    mode = 'broken';
    await click('Regerar com outro estilo');
    await wait(`[...document.querySelectorAll('[role="alert"]')].some(a => a.innerText.includes('O resumo anterior foi mantido'))`, 'falha explicada');
    assert.deepEqual(fs.readFileSync(data), before);
    mode = 'ok';
    await click('Regerar com outro estilo');
    await wait(`${card}.innerText.includes('Resumo em ata.')`, 'estilo do Lauda');
    assert.equal(saved().summary.style, 'ata');

    // Excluir o template não altera o item da fila, nem depois de reabrir.
    await ui(`window.laudaAPI.runTask('summary-templates', { operation: 'delete-template', id: ${JSON.stringify(template.id)} })`);
    assert.deepEqual(await bank(), []);
    await terminateTree(child);
    fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
    child = launch(profile, [], { OLLAMA_HOST: endpoint });
    ui = await connect(profile, child);
    const queued = (await ui('window.laudaAPI.getQueue()')).items[0].options.summary_template;
    assert.deepEqual(queued, template);
    assert.deepEqual(fs.readFileSync(media), mediaBytes);
    return { status: 'aprovado', crud: true, reservedNameKeepsDraft: true, regenerated: true, transcriptUntouched: true, cancelKeepsOld: true, failureKeepsOld: true, queueSnapshotSurvivesDelete: true, ollama: 'simulado', chatCalls: calls.length };
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await terminateTree(child);
  }
}
