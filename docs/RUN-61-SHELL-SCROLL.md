# RUN-61 / GI-65 — contenção de rolagem do shell

Concluída em 21/12/2026, na base 0.22.0-beta.

## Defeito e reprodução

`overflow: hidden` oculta a barra, mas permite que foco e `scrollIntoView()`
rolem o ancestral no Chromium. O shell e a coluna principal não impediam que
um conteúdo maior que a janela deslocasse o cabeçalho e a navegação lateral.

O cenário `scripts/desktop-smoke-run61.mjs` reproduziu o mecanismo no Electron
real **antes da correção**, acrescentando temporariamente à coluna flex um
filho de `200vh` com um campo no final, seguido de `scrollIntoView()` e foco.
Trata-se de uma fixture mínima de overflow, não de inferência nem de reprodução
de todas as condições transitórias de um trabalho real. A medição foi:

```json
{
  "shell.scrollTop": 925,
  "sidebar.top": -925,
  "header.top": -925,
  "navReachable": false,
  "headerReachable": false
}
```

## Correção

- `index.html`, `src/index.css` e `src/App.tsx`: `overflow: clip` em `html`,
  `body`, `#root`, shell e coluna principal; alturas e mínimos explícitos para
  conter o layout. `main` continua rolável, com `min-h-0` e `min-w-0`.
- `src/components/Sidebar.tsx`: mantém a rolagem própria e contém o overscroll,
  assim como `main`.
- `src/accessibility.ts`: `scrollWithin` revela um alvo somente no contêiner
  informado. Preserva alvos visíveis, trata alvos maiores que a área, bordas,
  referências ausentes e alvos que não pertencem ao contêiner.
- `src/pages/JobPage.tsx`: os três caminhos de revelar a fila rolam apenas
  `#main-content` e mantêm o foco com `preventScroll`.
- `src/components/TranscriptEditor.tsx`: navegar entre ocorrências rola apenas
  a lista de trechos, preservando a posição de `main`.
- As chamadas nativas de foco em Configurações, QueuePanel e
  SpeakerHintsListEditor foram revisadas: podem revelar o campo nas áreas
  roláveis intencionais, enquanto os ancestrais com `clip` permanecem imóveis.
  Não se suprimiu a rolagem necessária para enxergar campos focados.

## Validação

`npm run build` passou, incluindo os tipos do renderer e do Electron. Permanece
o aviso de bundle acima de 500 kB, já tratado como escopo da RUN-72 / GI-76.
O projeto não possui comando separado de lint JavaScript/TypeScript.

`npm test`: **178 testes aprovados**, sem falhas ou pulos, incluindo a regressão
de geometria de `scrollWithin` em `tests/accessibility.test.mjs`.

`node scripts/desktop-smoke.mjs --run61`: **aprovado**, com 38 verificações do
shell em Electron real, nas resoluções CSS **1280×720, 1920×1080 e 800×600**:

- Enfileiramento pela UI e IPC real, foco automático, reordenação por teclado,
  botão Ver fila e atalho de atividade no cabeçalho.
- A fixture que falhava antes agora mantém todos os ancestrais em
  `scrollTop === 0` e `scrollLeft === 0`.
- Todas as sete telas de navegação, chamadas nativas de foco e
  `scrollIntoView()`, tentativas explícitas de rolar as raízes, abas de
  Configurações por teclado e navegação com cliques reais via CDP.
- Busca na transcrição chega ao último trecho rolando só o editor; foco por
  Tab preserva o shell.
- `html`, `body`, `#root`, shell e coluna principal ficam sem rolagem;
  Sidebar/Header mantêm `top === 0`, limites dentro da janela e controles
  alcançáveis por hit testing.

`node scripts/desktop-smoke.mjs --run24 --run27`: **aprovado**. Cobriu skip link,
navegação lateral por setas, foco ao reordenar fila e editar lista de falantes,
diálogos com retorno do foco, alvos/nomeação acessível em 13 páginas e variantes,
zoom sem overflow, edição de transcrição, guarda de rascunho, regeneração das
saídas e preservação da mídia original.

`node scripts/desktop-smoke.mjs --run60`: **aprovado**. Modos Simples/Avançado,
troca por teclado, layouts em diferentes resoluções, preservação de rascunhos,
opções da fila e preferência nos dois modos após reiniciar.

`git diff --check`: **aprovado**. A exclusão local de `BACKLOG.md` em
`.git/info/exclude` foi preservada; sem commit, push ou publicação.

O cenário está registrado em `scripts/desktop-smoke-scenarios.mjs` e pode ser
repetido após `npm run build`. Usa perfil, mídia e saídas temporários; a seleção
de arquivos é substituída por fixture no diálogo IPC. Não usa inferência, não
baixa modelos e não altera o perfil pessoal. As resoluções via CDP não são
homologação de DPI físico nem ensaio auditivo no Narrador.

## Continuidade

Próxima run: **RUN-62 / GI-66**, workstation NLE do Editor de vídeo com painéis
acoplados e redimensionáveis. A dependência RUN-61 está satisfeita. Os recursos
novos da RUN-62 e a timeline multi-faixas da RUN-63 não fazem parte desta entrega.
