import { Fragment, useId, useMemo, useState } from 'react';
import {
  AudioLines,
  CalendarClock,
  CircleHelp,
  Cpu,
  Film,
  FolderOpen,
  Keyboard,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { version } from '../../package.json';
import { buttonClass, cardClass, fieldClass, useDesktop } from '../desktop';
import type { PageKey } from '../types';

export interface HelpTopic {
  title: string;
  icon: typeof AudioLines;
  page: PageKey;
  action: string;
  steps: string[];
  keywords?: string[];
}

export interface ShortcutEntry {
  keys: string[];
  /** As últimas N teclas são alternativas entre si, e não uma combinação. */
  anyOf?: number;
  action: string;
  note?: string;
}

export interface ShortcutGroup {
  id: string;
  title: string;
  context: string;
  items: ShortcutEntry[];
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    title: 'Como transcrever uma reunião',
    icon: AudioLines,
    page: 'job',
    action: 'Abrir Novo trabalho',
    keywords: ['novo trabalho', 'saidas', 'formatos', 'falantes', 'ata', 'resumo'],
    steps: [
      'Em Novo trabalho, adicione a gravação e marque os formatos desejados em O que você quer fazer? (por exemplo, Texto corrido simples, Falas em DOCX ou Falas em PDF). Cada formato é escolhido de forma independente.',
      'Escolha a qualidade e o idioma em 1. Modelo de Transcrição (Whisper). Para separar quem fala, ative Identificar quem fala e escolha opcionalmente um Preset de reunião ou Projeto.',
      'Se quiser síntese automática, ative Resumo com Ollama, selecione o Estilo do resumo (Resumo executivo, Ata de reunião, Aula / Estudo ou um template seu, criado em Configurações → Resumo e IA) e confira 2. Modelo de Resumo, Títulos e Busca Inteligente (Ollama).',
      'Clique em Processar seleção. Quando terminar, abra Resultados para revisar as falas ou usar Copiar Ata.',
    ],
  },
  {
    title: 'Como usar a Visualização Simples e a Avançada',
    icon: SlidersHorizontal,
    page: 'settings',
    action: 'Abrir Configurações',
    keywords: ['modo simples', 'modo avancado', 'visualizacao', 'cabecalho'],
    steps: [
      'Use o seletor Visualização no cabeçalho (ou em Configurações → Geral) para alternar entre Simples (padrão) e Avançada a qualquer momento. A preferência é salva automaticamente.',
      'A visualização Simples concentra as escolhas essenciais (formatos mais comuns, qualidade, idioma, identificação de falantes, resumo e estilo de vídeo) e oculta parâmetros técnicos de motor e servidor.',
      'A visualização Avançada libera ajustes finos de ASR, diarização, Ollama, diagnóstico completo e Compatibilidade de modelos em Desempenho — sem apagar nem sobrescrever preferências salvas ou itens já na fila.',
    ],
  },
  {
    title: 'Como funcionam os dois modelos (Transcrição e IA de texto)',
    icon: Sparkles,
    page: 'settings',
    action: 'Abrir Configurações',
    keywords: ['whisper', 'ollama', 'automatico', 'ciclo', 'download', 'modelos'],
    steps: [
      'O Lauda usa dois motores independentes: 1. Modelo de Transcrição (Whisper), obrigatório para converter áudio em texto, e 2. Modelo de Resumo, Títulos e Busca Inteligente (Ollama), opcional para resumo, nomes por assunto, Perguntar sobre este trabalho e Mapa de assuntos.',
      'Em Novo trabalho, cada bloco exibe a prontidão real do modelo (pronto neste computador, disponível para download ou ajuste necessário), sem confundir estimativa de memória com disponibilidade.',
      'Quando o Ollama local está configurado neste computador, ele é iniciado automaticamente sob demanda e encerrado ou descarregado da memória ao concluir. Se nenhum modelo de texto estiver disponível, baixe pelo botão exibido ou clique em Continuar apenas com transcrição.',
      'Para baixar, atualizar ou remover variantes de transcrição e modelos Ollama com controle de banda e espaço em disco, acesse Configurações → Modelos e Downloads.',
    ],
  },
  {
    title: 'Como legendar e editar um vídeo',
    icon: Film,
    page: 'video',
    action: 'Abrir Editor de vídeo',
    keywords: ['legenda', 'srt', 'vtt', 'mp4', 'mkv', 'clipe', 'timeline', 'estilo'],
    steps: [
      'Em Novo trabalho, adicione o vídeo e marque em O que você quer fazer? os formatos desejados: Legendas universais (SRT), Legendas para web e HTML5 (VTT), Vídeo legendado (MP4) ou Vídeo legendado (MKV).',
      'Ao marcar vídeo legendado, expanda Personalizar estilo e prévia para ajustar fonte, cores, posição, densidade de leitura e presets antes do processamento.',
      'Abra o trabalho no Editor de vídeo para editar textos, ajustar tempos na timeline, usar a prévia exata do quadro, definir tamanho de legenda por pessoa ou selecionar legendas consecutivas para Exportar clipe.',
      'Para outro idioma, abra o trabalho em Resultados → Legendas e use Traduzir legendas, somente traduzido ou bilíngue. As legendas originais não mudam; confira nomes, datas e números da tradução.',
    ],
  },
  {
    title: 'Qual modelo e aceleração escolher para minha placa',
    icon: Cpu,
    page: 'limits',
    action: 'Abrir Desempenho',
    keywords: ['gpu', 'cuda', 'vulkan', 'directml', 'amd', 'intel', 'nvidia', 'ram', 'vram'],
    steps: [
      'No modo Automático, placas NVIDIA compatíveis usam CUDA, e placas AMD/Intel usam GPU Vulkan quando o motor whisper.cpp Vulkan e os pesos GGML estão preparados em Modelos e Downloads e cabem nos limites de memória.',
      'Para começar com menos memória, experimente os modelos tiny, base ou small, ou escolha um perfil mais leve em Desempenho.',
      'Na visualização Avançada, abra Desempenho → Compatibilidade de modelos para conferir estimativas de RAM/VRAM, baixar pesos GGML Vulkan ou alternar para GPU Vulkan. DirectML segue como alternativa opcional mediante instalação isolada e medição em Desempenho.',
      'Para resumo e título, confira as recomendações para seu computador em Configurações → Resumo e IA (Ollama).',
    ],
  },
  {
    title: 'Como importar gravações automaticamente (Pastas monitoradas)',
    icon: FolderOpen,
    page: 'settings',
    action: 'Abrir Configurações',
    keywords: ['pasta monitorada', 'watch folder', 'subpastas', 'automatico'],
    steps: [
      'Em Configurações → Pastas monitoradas (ou no painel Pastas monitoradas em Novo trabalho), escolha a pasta de entrada, um Projeto da pasta (opcional), a Pasta de saídas e os formatos desejados em O que você quer fazer?. Arquivos já existentes são ignorados por padrão (incluí-los exige confirmação).',
      'Mantenha o aplicativo aberto. Novos arquivos aguardam a janela de estabilidade e fechamento antes de entrar na fila; no Windows, uma gravação ainda aberta é recusada mesmo sem mudanças recentes.',
      'Iniciar fila automaticamente respeita pausas, paradas, limites e agendamentos; desligado, apenas adiciona itens à fila. Pausar ou remover uma regra não cancela trabalhos já enfileirados. Consulte Atividade recente do monitoramento e Logs para acompanhar.',
    ],
  },
  {
    title: 'Onde ficam meus arquivos e dados',
    icon: FolderOpen,
    page: 'results',
    action: 'Abrir Resultados',
    keywords: ['pasta de saida', 'zip', 'privacidade', 'historico', 'retomada'],
    steps: [
      'A Pasta de saída em Novo trabalho recebe uma pasta por trabalho com os formatos escolhidos. Em Resultados, use Abrir pasta do trabalho no cabeçalho do item selecionado. O pacote ZIP é opcional.',
      'Os arquivos originais permanecem no local de origem por padrão, salvo ao ativar Mover o arquivo original. Consulte o histórico e os pontos de retomada em Configurações → Manutenção e Dados.',
      'Áudio e vídeo são processados localmente neste computador. Apenas ao configurar um servidor Ollama externo na visualização Avançada o texto é enviado ao destino escolhido para gerar resumo, título ou respostas.',
    ],
  },
  {
    title: 'Como agendar ou retomar a fila',
    icon: CalendarClock,
    page: 'job',
    action: 'Abrir fila em Novo trabalho',
    keywords: ['agendamento', 'recorrencia', 'tomada', 'ocioso', 'pausar', 'retomar'],
    steps: [
      'Em Novo trabalho, quando houver itens na fila, abra Agendar execução da fila para escolher data/hora, recorrência (Uma vez, Todos os dias ou Dias da semana), janela de execução e condições como Somente na tomada ou Aguardar computador ocioso.',
      'Para o Windows abrir o Lauda no horário agendado, ative Abrir o Lauda automaticamente no Windows e mantenha sua sessão ativa.',
      'Pausar segura os próximos arquivos enquanto tenta pausar o atual. Ao fechar, o Lauda guarda a fila e os checkpoints gravados em disco. Use Iniciar agora para cancelar o agendamento e retomar.',
    ],
  },
  {
    title: 'Como perguntar sobre uma transcrição e usar a Busca global',
    icon: CircleHelp,
    page: 'results',
    action: 'Abrir Resultados',
    keywords: ['perguntar', 'busca global', 'mapa de assuntos', 'ctrl+k', 'timestamps'],
    steps: [
      'Selecione um trabalho em Resultados e abra Perguntar sobre este trabalho. Use as perguntas rápidas (Tarefas por pessoa, Decisões tomadas, Rascunho de e-mail de follow-up, Riscos e pendências) ou digite sua pergunta.',
      'Clique nos timestamps citados na resposta para ouvir a evidência no player e use Copiar resposta para aproveitá-la. Você pode cancelar a consulta a qualquer momento; as 20 perguntas mais recentes ficam salvas no trabalho e podem ser apagadas em Limpar conversa.',
      'Pressione Ctrl+K (ou clique em Busca global no cabeçalho) para pesquisar falas entre todos os trabalhos na Busca instantânea ou explorar o Mapa de assuntos (Onde foi falado de quê).',
    ],
  },
  {
    title: 'Como resolver problemas comuns',
    icon: CircleHelp,
    page: 'log',
    action: 'Abrir Logs',
    keywords: ['erro', 'aviso', 'memoria', 'ollama', 'logs', 'exportar', 'tentar novamente'],
    steps: [
      'Se faltar memória na transcrição, escolha um modelo mais leve (tiny, base ou small), reduza o perfil em Desempenho ou desative Identificar quem fala.',
      'Se a IA de texto (Ollama) não estiver instalada ou falhar, confira o aviso de prontidão em Novo trabalho ou em Configurações → Resumo e IA (Ollama), escolha um modelo menor ou clique em Continuar apenas com transcrição. Na visualização Avançada, abra Detalhes técnicos e diagnóstico.',
      'Se uma entrega terminar como Concluído com avisos ou Falha na transcrição, use Tentar novamente na fila ou abra Resultados → Arquivos e Vídeo e clique em Repetir saídas que faltaram.',
      'Para investigar erros, abra Logs, filtre por nível ou palavra e use Copiar, Exportar filtrado ou Exportar completo diretamente na barra superior.',
    ],
  },
];

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: 'global',
    title: 'Global e navegação',
    context: 'Em qualquer tela do aplicativo',
    items: [
      { keys: ['Ctrl', 'K'], action: 'Abrir ou fechar a Busca global e o Mapa de assuntos', note: 'Use Cmd+K no macOS.' },
      { keys: ['Tab'], action: 'Avançar entre controles; Shift+Tab volta. No início da página, exibe o link Pular para o conteúdo principal.' },
      { keys: ['↑', '↓'], anyOf: 2, action: 'Navegar entre itens do menu lateral, lista da fila, lista de arquivos selecionados e histórico.' },
      { keys: ['←', '→'], anyOf: 2, action: 'Alternar entre abas em Configurações, Resultados e Explorador do editor, além de arquivos de resultado.' },
      { keys: ['Home', 'End'], anyOf: 2, action: 'Ir para o primeiro ou último item em abas, listas lineares e divisores em foco.' },
      { keys: ['Esc'], action: 'Fechar diálogos abertos ou recolher o painel Localizar e substituir na transcrição.' },
    ],
  },
  {
    id: 'queue',
    title: 'Fila de processamento',
    context: 'Lista de itens em Novo trabalho',
    items: [
      { keys: ['Alt', '↑'], action: 'Subir o arquivo selecionado na ordem da fila (itens pendentes ou pausados).' },
      { keys: ['Alt', '↓'], action: 'Descer o arquivo selecionado na ordem da fila (itens pendentes ou pausados).' },
    ],
  },
  {
    id: 'transcript',
    title: 'Transcrição e player sincronizado',
    context: 'Resultados → Transcrição',
    items: [
      { keys: ['Espaço'], action: 'Reproduzir ou pausar o áudio/vídeo sincronizado', note: 'Funciona quando o foco não está em campos de texto, botões ou seletores.' },
      { keys: ['Ctrl', 'F'], action: 'Abrir o painel Localizar e substituir e focar o campo de busca.' },
      { keys: ['Ctrl', 'H'], action: 'Abrir o painel Localizar e substituir diretamente para substituição.' },
      { keys: ['Enter'], action: 'Ir para a próxima correspondência em Localizar, substituir o trecho atual ou confirmar edição de falante.' },
      { keys: ['Shift', 'Enter'], action: 'Voltar para a correspondência anterior no campo Localizar.' },
    ],
  },
  {
    id: 'video',
    title: 'Editor de vídeo',
    context: 'Tela Editor de vídeo',
    items: [
      { keys: ['Espaço'], action: 'Reproduzir ou pausar a prévia do vídeo (também aceita a tecla K).' },
      { keys: ['J', '←'], anyOf: 2, action: 'Recuar 1 segundo na reprodução.' },
      { keys: ['L', '→'], anyOf: 2, action: 'Avançar 1 segundo na reprodução.' },
      { keys: ['↑', '↓'], anyOf: 2, action: 'Saltar para a legenda anterior ou para a próxima legenda.' },
      { keys: ['S'], action: 'Dividir a legenda selecionada na posição da agulha (quando 1 legenda está selecionada).' },
      { keys: ['Delete'], action: 'Excluir as legendas selecionadas.' },
      { keys: ['Ctrl', 'Z'], action: 'Desfazer a última alteração nas legendas ou na timeline.' },
      { keys: ['Ctrl', 'Shift', 'Z'], action: 'Refazer uma alteração desfeita (também aceita Ctrl+Y).' },
      { keys: ['Ctrl', 'Roda do mouse'], action: 'Aumentar ou diminuir o zoom horizontal na timeline.' },
      { keys: ['Ctrl', 'Clique'], action: 'Adicionar ou remover legendas da seleção no explorador e na timeline (Shift+Clique seleciona intervalo).' },
      { keys: ['Shift', '←', '→'], anyOf: 2, action: 'Nos manipuladores da legenda, na régua ou nos divisores de painel, ajusta em passos maiores.' },
    ],
  },
];

export function normalizeHelpQuery(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();
}

export function filterHelpTopics(topics: HelpTopic[], query: string): HelpTopic[] {
  const normalized = normalizeHelpQuery(query);
  if (!normalized) return topics;
  return topics.filter(topic => {
    const haystack = normalizeHelpQuery([topic.title, topic.action, ...(topic.keywords || []), ...topic.steps].join(' '));
    return haystack.includes(normalized);
  });
}

export function filterShortcutGroups(groups: ShortcutGroup[], query: string): ShortcutGroup[] {
  const normalized = normalizeHelpQuery(query);
  if (!normalized) return groups;
  return groups
    .map(group => {
      const groupMatch = normalizeHelpQuery(`${group.title} ${group.context}`).includes(normalized);
      if (groupMatch) return group;
      const items = group.items.filter(item =>
        normalizeHelpQuery(`${item.keys.join(' ')} ${item.action} ${item.note || ''}`).includes(normalized),
      );
      return { ...group, items };
    })
    .filter(group => group.items.length > 0);
}

function ShortcutKeys({ keys, anyOf = 0 }: Pick<ShortcutEntry, 'keys' | 'anyOf'>) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {keys.map((key, index) => (
        <Fragment key={`${key}-${index}`}>
          {index > 0 && <span className="text-[11px] text-lauda-inkSoft">{index > keys.length - anyOf ? 'ou' : '+'}</span>}
          <kbd className="rounded border border-lauda-line bg-lauda-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-lauda-ink">
            {key}
          </kbd>
        </Fragment>
      ))}
    </span>
  );
}

export function HelpPage() {
  const { navigate } = useDesktop();
  const [query, setQuery] = useState('');
  const filterId = useId();
  const shortcutsHeadingId = useId();

  const normalizedQuery = normalizeHelpQuery(query);
  const hasQuery = normalizedQuery.length > 0;
  const visibleTopics = useMemo(() => filterHelpTopics(HELP_TOPICS, query), [query]);
  const visibleShortcuts = useMemo(() => filterShortcutGroups(SHORTCUT_GROUPS, query), [query]);
  const visibleShortcutCount = visibleShortcuts.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <section aria-label="Buscar orientações e atalhos na Ajuda" className={cardClass}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <label htmlFor={filterId} className="block text-sm font-bold text-lauda-ink">
              Filtrar tópicos e atalhos
            </label>
            <div className="relative flex items-center">
              <Search aria-hidden="true" size={15} className="pointer-events-none absolute left-3 text-lauda-inkSoft" />
              <input
                id={filterId}
                type="search"
                className={`${fieldClass} pl-9 [&::-webkit-search-cancel-button]:appearance-none`}
                placeholder="Ex.: Vulkan, Ollama, Simples, Ctrl+K, legenda..."
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
            </div>
          </div>
          {hasQuery && (
            <button type="button" className={buttonClass} onClick={() => setQuery('')}>
              <X aria-hidden="true" size={14} />
              Limpar filtro
            </button>
          )}
        </div>
        {hasQuery && (
          <p role="status" className="text-xs text-lauda-inkSoft">
            {visibleTopics.length} {visibleTopics.length === 1 ? 'tópico' : 'tópicos'} e {visibleShortcutCount}{' '}
            {visibleShortcutCount === 1 ? 'atalho encontrado' : 'atalhos encontrados'}.
          </p>
        )}
      </section>

      {!visibleTopics.length && !visibleShortcuts.length && (
        <section role="status" className={cardClass}>
          <p className="text-sm text-lauda-inkSoft">
            Nenhuma orientação ou atalho encontrado para “{query.trim()}”.
          </p>
          <div>
            <button type="button" className={buttonClass} onClick={() => setQuery('')}>
              Mostrar todos os tópicos
            </button>
          </div>
        </section>
      )}

      {visibleTopics.map(({ title, icon: Icon, page, action, steps }) => (
        <details key={`${title}-${hasQuery ? 'open' : 'browse'}`} open={hasQuery ? true : undefined} className={cardClass}>
          <summary className="min-h-7 cursor-pointer text-sm font-semibold">
            <Icon aria-hidden="true" size={16} className="mx-2 inline align-text-bottom text-lauda-accent" />
            {title}
          </summary>
          <ul className="list-disc space-y-2 pl-5 text-sm text-lauda-inkSoft">
            {steps.map(step => (
              <li key={step}>{step}</li>
            ))}
          </ul>
          <button type="button" className={buttonClass} onClick={() => navigate?.(page)}>
            {action}
          </button>
        </details>
      ))}

      {visibleShortcuts.length > 0 && (
        <section aria-labelledby={shortcutsHeadingId} className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id={shortcutsHeadingId} className="flex items-center gap-2 text-sm font-bold text-lauda-ink">
              <Keyboard aria-hidden="true" size={16} className="text-lauda-accent" />
              Atalhos de teclado
            </h3>
            <span className="text-xs text-lauda-inkSoft">Organizados por contexto de uso</span>
          </div>
          <div className="space-y-4">
            {visibleShortcuts.map(group => (
              <div key={group.id} className="space-y-2 rounded-lg border border-lauda-line bg-lauda-surface/40 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-xs font-bold text-lauda-ink">{group.title}</h4>
                  <span className="text-[11px] text-lauda-inkSoft">{group.context}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-lauda-line text-lauda-inkSoft">
                        <th scope="col" className="w-44 py-1.5 pr-3 font-semibold sm:w-52">Atalho</th>
                        <th scope="col" className="py-1.5 font-semibold">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-lauda-line/70">
                      {group.items.map((item, idx) => (
                        <tr key={`${group.id}-${idx}`}>
                          <td className="py-2 pr-3 align-top">
                            <ShortcutKeys keys={item.keys} anyOf={item.anyOf} />
                          </td>
                          <td className="py-2 align-top text-lauda-inkSoft">
                            <span className="text-lauda-ink">{item.action}</span>
                            {item.note && <span className="block text-[11px] text-lauda-inkSoft">{item.note}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <p className="text-xs text-lauda-inkSoft">Lauda Local {version}</p>
    </div>
  );
}
