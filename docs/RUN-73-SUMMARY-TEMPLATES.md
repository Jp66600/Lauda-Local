# RUN-73 / GI-77 — Templates de resumo e regeração do resumo em `Resultados`

Entrega em 21/12/2026, base 0.22.0-beta.

## O que mudou

- **Cadastro de templates (`Configurações → Resumo e IA`):** nome, descrição e instruções, com criar, editar, duplicar e excluir em `<dialog>`. Os três estilos do Lauda são somente leitura e podem ser duplicados. O banco fica em `summary_templates.json`, no perfil, gravado sob lock e com escrita atômica.
- **`Novo trabalho`:** o seletor de estilo lista os estilos do Lauda e os templates. Cada item da fila leva uma cópia do template; editar ou excluir o template depois não muda o item.
- **Template excluído:** se ele estava escolhido em `Novo trabalho`, o app avisa e pede outro estilo antes de enfileirar. Trabalhos prontos continuam mostrando o nome do template usado.
- **`Resultados → Visão geral e Resumo`:** botão **Gerar resumo**, **Regerar resumo** ou **Regerar com outro estilo**, cancelável. Usa só a transcrição salva: não refaz ASR nem abre a mídia. Vale o motor de texto configurado agora, com o ciclo automático do Ollama (GI-62).
- **Arquivos atualizados:** `.data.json` (com `.bak`), `.dados.json` visível, laudo, falas com resumo no topo e ZIP. A transcrição não é regravada.
- **Falha, cancelamento ou transcrição editada durante a geração:** o resumo anterior é mantido.

## Arquivos

- Python: `summary_templates.py`, `summary_regen.py` (novos); `config.py`, `types.py`, `inference.py`, `summarize.py`, `speech_export.py`, `pdf_writer.py`, `report.py`, `desktop_services.py`, `electron_bridge.py`.
- Electron: `summary-templates.ts` (novo); `contracts.ts`, `preload.cts`, `main.ts`, `validation.ts`, `jobs.ts`, `storage.ts`.
- Interface: `summaryTemplates.ts`, `SummaryStyleSelect.tsx`, `SummaryTemplatesPanel.tsx` (novos); `SettingsPage.tsx`, `JobPage.tsx`, `ResultsPage.tsx`, `HelpPage.tsx`, `meetingMinutes.ts`, `App.tsx`.
- Testes: `tests/test_summary_templates.py`, `tests/summary-templates.test.mjs`, `scripts/desktop-smoke-run73.mjs`.

## Validação

- `node scripts/desktop-smoke.mjs --run73`: aprovado, com Electron, IPC e Python reais e **Ollama simulado por HTTP**. Cobre nome reservado recusado sem perder o texto digitado, criar, editar, duplicar, excluir, regerar com template, transcrição intacta, cancelamento, resposta inválida e cópia na fila após excluir o template e reabrir o app.
- Validação conjunta com a RUN-74: ver [RUN-74](RUN-74-SUBTITLE-TRANSLATION.md#validação).

## Limites

- A regeração não foi executada com um modelo real; a qualidade do resumo depende do modelo e das instruções.
- Saídas que nunca foram geradas continuam a cargo de **Repetir saídas que faltaram**.
