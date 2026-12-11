# Todas as telas no visual da 0.20 — desenho

**Aprovado pelo usuário em 05/12/2026** a partir das propostas em
`~/Documentos/Lauda-Mapa-Visual/telas-0.20.html` (antes = foto real, depois =
protótipo HTML com os tokens de `theme.py`). Fica na **0.20.0-beta**: é visual.

## Intenção
A 0.20 redesenhou o "Novo trabalho" (ícones SVG, pílulas, chips, chaves de
linha inteira, seletor segmentado, seletores próprios, barra de pasta, zona de
soltar). O resto do app ainda tem o visual antigo. Objetivo: **tudo** seguir a
mesma identidade — as 7 telas restantes e os 13 avisos.

## O que muda (na ordem de execução)
1. **Avisos** — janela própria no tema (cartão raio 16, selo de ícone 40 px:
   dúvida no acento, aviso em `accent_warm`, erro em `danger`), título curto +
   explicação, caminho numa caixa mono, botões em pílula e em português;
   `Esc` cancela, `Enter` confirma; ação destrutiva com botão vermelho.
   Escolher arquivo/pasta continua com a janela do sistema.
2. **Relatório / Transcrição / Legendas** — trabalhos em chips (no lugar das
   abas de texto) + busca; cabeçalho com nome em destaque, pasta em mono e
   pílulas de resumo; transcrição em fonte de leitura; legendas com o tempo em
   pílula; relatório com 4 números no topo; rodapé com botões em pílula e ícone.
3. **Arquivos** — tabela de verdade (Quando, Arquivo, Duração, Qualidade,
   Veloc., Situação + Laudo), situação em pílula (OK / N avisos / Laudo sumiu),
   filtro Todos/Com avisos, 3 números no topo, painel de detalhes do selecionado.
4. **Configurações** — tema num seletor segmentado Claro/Escuro; Ollama num
   subcartão com status em pílula; opções salvas em pílulas.
5. **Desempenho + janela "seu computador"** — abas no seletor segmentado; os 4
   jeitos em cartões de opção; resumo em 3 blocos com número e barra; janela no
   padrão dos avisos, cada item numa linha com pílula Boa/Apertada/Ruim.
6. **Ajuda** — 4 cartões de passo com número e ícone; "O que você recebe" com
   extensão em pílula mono; "Bom saber" em cartões com ponto colorido.
7. **Registro** — estado vazio com selo; linhas com hora discreta e nível em
   pílula (Info/Aviso/Erro) e filtro Tudo/Avisos/Erros.

## Regras (todas as telas)
- Só tokens de `theme.py` + `mix()`; nada de hexadecimal fixo nos widgets.
- Arredondados no Pillow 4×; `Canvas` com `bd=0, highlightthickness=0` e fundo
  igual ao do pai; tudo registrado na troca de tema.
- **Texto visível começa com maiúscula** ("Alta", "Abrir", "OK", "Boa").
  Exceção: identificadores técnicos (large-v3, qwen3:14b, .srt, nomes de
  arquivo, caminhos). Onde o valor seria só o modelo, usar o nome amigável
  (`MODEL_DISPLAY`).
- Só ASCII onde a fonte bitmap do Tk falha ("-" e "...", nada de "–", "—", "…").
- Pílulas: conferir a centralização **nas fotos do próprio app** (Tk), não no
  navegador.
- Testes e fotos sempre escondidos (gamescope headless). Nada na tela do usuário.

## Fora de escopo
Janela de escolher arquivo/pasta (fica a do sistema). Conteúdo dos arquivos
em disco (laudo .txt, legendas) não muda — só como a tela mostra.

## Abordagens consideradas
- **A) Só repintar** (mesma estrutura, componentes novos) — descartada pelo
  usuário em favor da B.
- **B) Repensar o conteúdo de cada tela** — escolhida; uma tela por vez, com
  protótipo aprovado antes (a página HTML cobre as 7).
