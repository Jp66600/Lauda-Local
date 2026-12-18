import { AudioLines, CircleHelp, Cpu, Film, FolderOpen, CalendarClock } from 'lucide-react';
import { version } from '../../package.json';
import { buttonClass, cardClass, useDesktop } from '../desktop';
import type { PageKey } from '../types';

const topics = [
  {
    title: 'Como transcrever uma reunião', icon: AudioLines, page: 'job', action: 'Abrir Novo trabalho',
    steps: [
      'Em Novo trabalho, adicione a gravação e escolha Reunião com falantes. Confira o idioma e os formatos que deseja receber.',
      'Ative Resumo se quiser uma síntese e escolha Ata de reunião como estilo. O resumo precisa de um modelo Ollama instalado.',
      'Clique em Processar seleção. Em Resultados, selecione o trabalho para revisar as falas ou usar Copiar Ata.',
    ],
  },
  {
    title: 'Como legendar e editar um vídeo', icon: Film, page: 'video', action: 'Abrir Editor de vídeo',
    steps: [
      'Adicione o vídeo em Novo trabalho e escolha Legendar vídeo. Confira se quer um arquivo SRT, um vídeo com as legendas gravadas na imagem ou ambos.',
      'Abra o trabalho no Editor de vídeo para corrigir o texto, ajustar os tempos e salvar. Selecione uma legenda ou um grupo seguido para Exportar clipe deste trecho.',
    ],
  },
  {
    title: 'Qual modelo escolher para minha placa', icon: Cpu, page: 'limits', action: 'Abrir Desempenho',
    steps: [
      'Em Desempenho, abra Compatibilidade de modelos e confira a recomendação de transcrição. Para começar com menos memória, tente tiny ou base.',
      'Placas NVIDIA podem usar CUDA. Em AMD e Intel, o DirectML precisa estar disponível e vencer o teste de velocidade em Desempenho para o modelo escolhido.',
      'Para resumo e título, abra Resumo e IA (Ollama) em Configurações e confira as recomendações para o destino configurado.',
    ],
  },
  {
    title: 'Onde ficam meus arquivos', icon: FolderOpen, page: 'results', action: 'Abrir Resultados',
    steps: [
      'A Pasta de saída em Novo trabalho recebe uma pasta por trabalho com os formatos escolhidos. Use Abrir pasta do trabalho no cabeçalho de Resultados. O pacote ZIP é opcional.',
      'Os arquivos originais ficam no local de origem por padrão. Consulte o histórico e os pontos de retomada em Configurações, na aba Manutenção e Dados.',
      'O áudio e o vídeo são processados no computador. Ao configurar um servidor Ollama externo, o texto pode ser enviado ao destino escolhido para gerar resumo e título.',
    ],
  },
  {
    title: 'Como agendar ou retomar a fila', icon: CalendarClock, page: 'job', action: 'Abrir fila em Novo trabalho',
    steps: [
      'Em Novo trabalho, abra Agendar execução da fila e escolha um horário. Para o Windows abrir o Lauda no horário agendado, escolha a abertura automática e mantenha a sessão iniciada.',
      'Pausar segura os próximos arquivos enquanto a fila tenta pausar o atual. Ao fechar, o Lauda guarda a fila e os pontos de retomada já gravados. Use Iniciar agora para cancelar o horário e retomar.',
    ],
  },
  {
    title: 'Como resolver problemas comuns', icon: CircleHelp, page: 'log', action: 'Abrir Logs',
    steps: [
      'Se faltar memória, reduza a qualidade da transcrição, escolha um perfil mais leve ou desative a identificação de falantes.',
      'Se o resumo falhar, abra Resumo e IA (Ollama), clique em Verificar e confira o destino e o modelo instalado.',
      'Se uma entrega falhar, abra Arquivos e Vídeo no resultado e clique em Repetir saídas que faltaram. Para investigar erros, filtre os avisos em Logs e use Copiar registro.',
    ],
  },
] satisfies { title: string; icon: typeof AudioLines; page: PageKey; action: string; steps: string[] }[];

export function HelpPage() {
  const { navigate } = useDesktop();
  return <div className="mx-auto max-w-4xl space-y-4">
    {topics.map(({ title, icon: Icon, page, action, steps }) => <details key={title} className={cardClass}>
      <summary className="min-h-7 cursor-pointer text-sm font-semibold">
        <Icon aria-hidden="true" size={16} className="mx-2 inline align-text-bottom text-lauda-accent" />{title}
      </summary>
      <ul className="list-disc space-y-2 pl-5 text-sm text-lauda-inkSoft">
        {steps.map(step => <li key={step}>{step}</li>)}
      </ul>
      <button type="button" className={buttonClass} onClick={() => navigate?.(page)}>{action}</button>
    </details>)}
    <p className="text-xs text-lauda-inkSoft">Lauda Local {version}</p>
  </div>;
}
