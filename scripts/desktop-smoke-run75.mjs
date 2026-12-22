import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/** RUN-75 / GI-79: exportação consolidada por Projeto ("Dossiê do Projeto") em MD, DOCX e PDF. */
export async function checkRun75({ temporary, launch, connect, connectSocket, until }) {
  console.error('[run75] starting Project Dossier export smoke');
  const profile = path.join(temporary, 'profile-run75');
  const output = path.join(temporary, 'out-run75');
  const exportDir = path.join(temporary, 'exports-run75');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.mkdirSync(exportDir, { recursive: true });

  const projMain = {
    id: 'proj-75',
    name: 'Lybber Produto',
    description: 'Alinhamentos semanais de produto',
    keywords: ['Lybber', 'Dashfull'],
    replacements: [],
    meeting_preset_id: null,
  };
  const projOther = {
    id: 'proj-other-75',
    name: 'Outro Projeto',
    description: 'Projeto isolado',
    keywords: ['Isolado'],
    replacements: [],
    meeting_preset_id: null,
  };

  fs.writeFileSync(
    path.join(profile, 'projects.json'),
    JSON.stringify({ version: 1, projects: [projMain, projOther] }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({ options: { output_dir: output } }),
    'utf8',
  );

  const seedWork = (folder, stem, doc) => {
    const meta = path.join(output, folder, '.lauda');
    fs.mkdirSync(meta, { recursive: true });
    const dp = path.join(meta, `${stem}.data.json`);
    const txt = path.join(output, folder, `${stem}.transcript.txt`);
    fs.writeFileSync(txt, doc.text || 'Transcrição.', 'utf8');
    fs.writeFileSync(dp, JSON.stringify({
      schema_version: 1,
      file_stem: stem,
      outputs: { 'data.json': dp, 'transcript.txt': txt },
      ...doc,
    }), 'utf8');
    return dp;
  };

  // Trabalho 1 (05/12/2026): sem resumo e sem falantes.
  seedWork('reuniao-05-12', 'nota5', {
    subject: 'Nota inicial sem resumo',
    source: { name: 'nota5.wav', modified_at: '2026-12-05T09:00:00-03:00' },
    probe: { duration: 40 },
    language: { code: 'pt' },
    text: 'Comentário rápido sobre Lybber.',
    segments: [{ id: 0, start: 1, end: 8, speaker: null, text: 'Comentário rápido sobre Lybber.' }],
    summary: { available: false },
    project: projMain,
  });

  // Trabalho 2 (15/12/2026): com resumo, ação, falante e menções.
  seedWork('reuniao-15-12', 'sprint15', {
    subject: 'Sprint 15 Lybber',
    source: { name: 'sprint15.wav', modified_at: '2026-12-15T14:00:00-03:00' },
    probe: { duration: 90 },
    processing: { finished_at: '2026-12-15T14:10:00-03:00' },
    language: { code: 'pt' },
    text: 'A integração Dashfull com Lybber avançou.',
    segments: [{ id: 0, start: 2, end: 20, speaker: 'Ana', text: 'A integração Dashfull com Lybber avançou.' }],
    summary: {
      available: true,
      style: 'ata',
      summary: 'Integração Dashfull concluída em homologação.',
      topics: ['Integração Dashfull'],
      action_items: ['Validar pacote final na segunda'],
      quotes: ['A integração Dashfull com Lybber avançou.'],
    },
    project: projMain,
    project_mentions: [
      { keyword: 'Dashfull', count: 1, timestamps: [2.0], occurrences: [{ segment_index: 0, start: 2.0, end: 20.0, speaker: 'Ana', count: 1, excerpt: 'A integração Dashfull com Lybber avançou.' }] },
      { keyword: 'Lybber', count: 1, timestamps: [2.0], occurrences: [{ segment_index: 0, start: 2.0, end: 20.0, speaker: 'Ana', count: 1, excerpt: 'A integração Dashfull com Lybber avançou.' }] },
    ],
  });

  // Trabalho 3 (10/11/2026): fora do filtro de dezembro.
  seedWork('reuniao-10-11', 'nov10', {
    subject: 'Alinhamento de Novembro',
    source: { name: 'nov10.wav', modified_at: '2026-11-10T10:00:00-03:00' },
    probe: { duration: 30 },
    language: { code: 'pt' },
    text: 'Kickoff em novembro.',
    segments: [{ id: 0, start: 0, end: 10, speaker: 'Bruno', text: 'Kickoff em novembro.' }],
    summary: { available: true, summary: 'Resumo de novembro.', action_items: ['Ação antiga de novembro'] },
    project: projMain,
  });

  // Trabalho de outro projeto (não pode entrar).
  seedWork('reuniao-outro', 'outro', {
    subject: 'Reunião Outro Projeto',
    source: { name: 'outro.wav', modified_at: '2026-12-16T10:00:00-03:00' },
    probe: { duration: 30 },
    language: { code: 'pt' },
    text: 'Assunto isolado.',
    segments: [{ id: 0, start: 0, end: 5, speaker: 'Carlos', text: 'Assunto isolado.' }],
    summary: { available: true, summary: 'Resumo isolado.', action_items: ['Ação isolada'] },
    project: projOther,
  });

  const child = launch(profile);
  const ui = await connect(profile, child);
  const main = await connectSocket(await until(() => child.inspector, 'RUN-75 inspetor'));

  await main(`(() => {
    const electron = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron');
    globalThis.run75Dialogs = [];
    globalThis.run75Destination = null;
    globalThis.run75Revealed = [];
    electron.dialog.showSaveDialog = async (_win, options) => {
      const opts = options || _win;
      globalThis.run75Dialogs.push(opts);
      return globalThis.run75Destination ? { canceled: false, filePath: globalThis.run75Destination } : { canceled: true };
    };
    electron.shell.showItemInFolder = file => { globalThis.run75Revealed.push(file); };
  })()`);

  const wait = (expr, label) => until(() => ui(expr), `RUN-75 ${label}`);
  const clickButton = async (label, scope = 'document') => {
    const find = `[...(${scope}?.querySelectorAll('button') || [])].find(b => !b.disabled && (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)})`;
    await wait(`Boolean(${find})`, `botão ${label}`);
    await ui(`${find}.click()`);
  };
  const setField = async (ariaLabel, value, proto = 'HTMLInputElement') => {
    await wait(`Boolean(document.querySelector(${JSON.stringify(`[aria-label="${ariaLabel}"]`)}))`, `campo ${ariaLabel}`);
    await ui(`(() => {
      const el = document.querySelector(${JSON.stringify(`[aria-label="${ariaLabel}"]`)});
      Object.getOwnPropertyDescriptor(window[${JSON.stringify(proto)}].prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  };

  // 1) Configurações -> Projetos e Glossário: exporta Markdown (.md) e testa Revelar na pasta.
  await clickButton('Configurações', `document.querySelector('aside nav')`);
  await wait(`Boolean([...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === 'Projetos e Glossário'))`, 'aba Projetos e Glossário');
  await ui(`[...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === 'Projetos e Glossário').click()`);

  const mdOut = path.join(exportDir, 'dossie-config.md');
  await main(`globalThis.run75Destination = ${JSON.stringify(mdOut)};`);
  await clickButton('Exportar Markdown (.md)', `document.querySelector('section[aria-label="Dossiê do Projeto"]')`);
  await wait(`Boolean(document.querySelector('section[aria-label="Dossiê do Projeto"] [role="status"]')?.innerText.includes('3 trabalhos'))`, 'feedback MD em Configurações');
  assert.ok(await ui(`(() => { const s = document.querySelector('section[aria-label="Dossiê do Projeto"] [role="status"]').getBoundingClientRect(), m = document.querySelector('main').getBoundingClientRect(); return s.top >= m.top && s.bottom <= m.bottom + 1; })()`), 'a confirmação aparece na área visível');
  const mdContent = fs.readFileSync(mdOut, 'utf8');
  assert.match(mdContent, /# Dossiê do Projeto: Lybber Produto/);
  assert.match(mdContent, /Alinhamento de Novembro/);
  assert.match(mdContent, /Sprint 15 Lybber/);
  assert.match(mdContent, /Nota inicial sem resumo/);
  assert.doesNotMatch(mdContent, /Reunião Outro Projeto/);

  await clickButton('Revelar na pasta', `document.querySelector('section[aria-label="Dossiê do Projeto"]')`);
  const revealed = await main(`globalThis.run75Revealed`);
  assert.deepEqual(revealed, [path.resolve(mdOut)]);

  // 2) Resultados: filtra pelo projeto, aplica período e exporta DOCX e PDF (e testa cancelamento).
  await clickButton('Resultados', `document.querySelector('aside nav')`);
  await wait(`Boolean([...document.querySelector('select[aria-label="Filtrar trabalhos por projeto"]')?.options || []].find(o => o.value === 'proj-75'))`, 'opção proj-75 em Resultados');
  await setField('Filtrar trabalhos por projeto', 'proj-75', 'HTMLSelectElement');
  await wait(`Boolean(document.querySelector('section[aria-label="Dossiê do Projeto"]'))`, 'painel Dossiê em Resultados');
  const dossier = `document.querySelector('section[aria-label="Dossiê do Projeto"]')`;
  assert.ok(await ui(`${dossier}.offsetHeight < 60`), 'recolhido, o dossiê não empurra a lista de trabalhos');
  await clickButton('Exportar dossiê do projeto', dossier);

  // Data invertida: aviso junto dos campos e exportação bloqueada.
  await setField('Data inicial do dossiê', '2020-02-01');
  await setField('Data final do dossiê', '2020-01-01');
  await wait(`${dossier}.querySelector('[role="alert"]')?.innerText.includes('posterior') && ${dossier}.querySelectorAll('[aria-invalid="true"]').length === 2`, 'data invertida junto dos campos');
  assert.equal(await ui(`[...${dossier}.querySelectorAll('button')].filter(b => b.textContent.startsWith('Exportar') && b.textContent.includes('(.') && !b.disabled).length`), 0);
  // Período sem trabalhos: explica, sem pedir destino nem gravar arquivo.
  await setField('Data final do dossiê', '2020-03-01');
  await clickButton('Exportar PDF (.pdf)', dossier);
  await wait(`${dossier}.querySelector('[role="status"]')?.innerText.includes('Nada foi exportado')`, 'período vazio explicado');
  assert.equal((await main(`globalThis.run75Dialogs`)).length, 1, 'período vazio não abre o diálogo de salvar');

  await setField('Data inicial do dossiê', '2026-12-01', 'HTMLInputElement');
  await setField('Data final do dossiê', '2026-12-31', 'HTMLInputElement');

  // Cancelamento do diálogo não gera erro nem feedback falso.
  await main(`globalThis.run75Destination = null;`);
  await clickButton('Exportar DOCX (.docx)', `document.querySelector('section[aria-label="Dossiê do Projeto"]')`);
  await wait(`!document.querySelector('section[aria-label="Dossiê do Projeto"]')?.innerText.includes('Exportando…')`, 'cancelamento DOCX');
  assert.equal(await ui(`Boolean(document.querySelector('section[aria-label="Dossiê do Projeto"] [role="status"]'))`), false);

  const docxOut = path.join(exportDir, 'dossie-resultados.docx');
  await main(`globalThis.run75Destination = ${JSON.stringify(docxOut)};`);
  await clickButton('Exportar DOCX (.docx)', `document.querySelector('section[aria-label="Dossiê do Projeto"]')`);
  await wait(`Boolean(document.querySelector('section[aria-label="Dossiê do Projeto"] [role="status"]')?.innerText.includes('2 trabalhos'))`, 'feedback DOCX 2 trabalhos');
  assert.ok(fs.existsSync(docxOut) && fs.readFileSync(docxOut).subarray(0, 2).toString() === 'PK');

  const pdfOut = path.join(exportDir, 'dossie-resultados.pdf');
  await main(`globalThis.run75Destination = ${JSON.stringify(pdfOut)};`);
  await clickButton('Exportar PDF (.pdf)', `document.querySelector('section[aria-label="Dossiê do Projeto"]')`);
  await wait(`Boolean(document.querySelector('section[aria-label="Dossiê do Projeto"] [role="status"]')?.innerText.includes(${JSON.stringify(pdfOut)}))`, 'feedback PDF em Resultados');
  const pdfBytes = fs.readFileSync(pdfOut);
  assert.ok(pdfBytes.subarray(0, 8).toString('ascii').startsWith('%PDF-1.4'));
  assert.ok(pdfBytes.subarray(-16).toString('ascii').includes('%%EOF'));

  const dialogs = await main(`globalThis.run75Dialogs`);
  assert.equal(dialogs.length, 4);
  assert.deepEqual(dialogs.map(d => d.filters[0].extensions[0]), ['md', 'docx', 'docx', 'pdf']);

  return { status: 'aprovado', worksInPeriod: 2, formatsExported: ['md', 'docx', 'pdf'] };
}
