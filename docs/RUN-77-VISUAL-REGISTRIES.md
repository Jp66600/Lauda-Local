# RUN-77 / GI-81 — Listas visuais de pessoas, presets e projetos; mini-player da amostra de voz

Entrega em 22/12/2026, base 0.22.0-beta.

## O que mudou

- **Listas no lugar dos dropdowns** (`src/components/RecordList.tsx`), em `Configurações → Pessoas e Vozes` e `Configurações → Projetos e Glossário`:
  - cada cadastro aparece em uma linha com contadores e botões próprios: pessoas (amostras de voz; **Editar**, **Importar amostra**, **Excluir**), presets (participantes; **Editar**, **Excluir**) e projetos (descrição, keywords, correções e preset vinculado; **Editar**, **Excluir**);
  - busca sem diferenciar acentos nem maiúsculas, ordem alfabética e destaque da linha em edição;
  - **Editar** e **Novo** levam o foco ao campo de nome; excluir uma linha não descarta a edição aberta de outra e devolve o foco à lista.
- **Mini-player antes de confirmar a amostra** (`src/components/VoiceSamplePreview.tsx`): toca os primeiros 30 segundos, o mesmo trecho usado no aprendizado. A reprodução para e o áudio sai da memória ao fechar o diálogo.
- **Canal `read-voice-sample`**: aceita só caminho completo com extensão de áudio/vídeo, recusa links e extrai no máximo 30 segundos pelo `ffmpeg`, sem gravar arquivo. Se a amostra não puder ser lida, o diálogo explica e o detalhe técnico vai para o log.
- **Correção:** o evento `close` de um diálogo chega atrasado e podia fechar a confirmação seguinte, aberta logo depois. Agora ele é ignorado quando o diálogo já reabriu.

- **Ajustes de uso (revisão de 22/12/2026):**
  - Trocar de linha, de aba ou de página (inclusive ao soltar arquivos) com pessoa, preset ou projeto não salvo pede confirmação (`src/components/DiscardGuard.tsx`).
  - O campo aberto por **Editar** não fica mais atrás da barra de abas fixa.
  - Linhas mais baixas, com **Excluir** só em ícone; a confirmação de exclusão usa o botão vermelho.
  - Diálogos abrem centralizados, e o player e o calendário seguem o tema escuro.

## Validação

- `npm run build`: aprovado sem avisos.
- Testes Node: **233/233**, com `--test-concurrency=6`. Com a máquina ocupada, dois testes que dependem de tempo falharam: `GI-12` (temporizador real de 120 ms, em 2 de 4 rodadas completas; 6/6 isolado) e o do Agendador do Windows (limite de 30 s, uma vez). Nenhum dos dois foi alterado nesta run.
- `pytest` em `test_voice_profiles.py`, `test_voice_tasks.py`, `test_projects.py` e `test_project_dossier.py`: aprovado. Nenhum Python foi alterado.
- `node scripts/desktop-smoke.mjs --run77`: aprovado no Electron real, com vídeo de 40 s cortado em 30 s, arquivo inválido, reprodução interrompida ao fechar e aprendizado com pesos ECAPA reais.
- Regressões `--run24`, `--run30`, `--run43`, `--run62`, `--run75` e `--run76`: aprovadas. Os cenários 30, 43 e 62 passaram a usar os botões das listas.
- Capturas em `build/run77-*.png` (temas claro e escuro, 1440, 1280 e 900 px), sem rolagem horizontal.

## Limites

- As falas de teste são sintéticas, e o smoke toca a amostra sem som: ouvir pelo alto-falante continua sendo conferência manual.
- A escolha do arquivo é simulada no smoke; o diálogo do Windows não é aberto.
