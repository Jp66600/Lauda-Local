import React, { useRef } from 'react';
import { version } from '../../package.json';
import { PageKey } from '../types';
import { handleLinearKeyNavigation } from '../accessibility';
import {
  FileAudio,
  Terminal,
  Subtitles,
  FolderKanban,
  Cpu,
  Settings,
  HelpCircle,
} from 'lucide-react';

interface SidebarProps {
  currentPage: PageKey;
  onPageChange: (page: PageKey) => void;
  queueCount?: number;
}

const NAV_ITEMS: { key: PageKey; label: string; icon: React.ElementType }[] = [
  { key: 'job', label: 'Novo trabalho', icon: FileAudio },
  { key: 'results', label: 'Resultados', icon: FolderKanban },
  { key: 'video', label: 'Editor de vídeo', icon: Subtitles },
  { key: 'limits', label: 'Desempenho', icon: Cpu },
  { key: 'settings', label: 'Configurações', icon: Settings },
  { key: 'log', label: 'Logs', icon: Terminal },
  { key: 'help', label: 'Ajuda', icon: HelpCircle },
];

export const Sidebar: React.FC<SidebarProps> = ({ currentPage, onPageChange, queueCount = 0 }) => {
  const navRef = useRef<HTMLElement | null>(null);

  return (
    <aside className="w-44 min-h-0 shrink-0 overflow-y-auto overscroll-contain bg-lauda-sidebar border-r border-lauda-line flex flex-col justify-between p-3 select-none h-full">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 px-3 py-3 mb-2 border-b border-lauda-line">
          <div aria-hidden="true" className="w-7 h-7 shrink-0 rounded-lg bg-lauda-primary flex items-center justify-center text-white font-bold text-sm shadow-sm">
            L
          </div>
          <div>
            <h1 className="font-bold text-sm tracking-tight text-lauda-ink leading-none">
              Lauda Local
            </h1>
            <span className="text-[10px] text-lauda-inkSoft font-medium">v{version}</span>
          </div>
        </div>

        <nav ref={navRef} aria-label="Navegação principal" className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = currentPage === item.key;
            return (
              <React.Fragment key={item.key}>
              {(item.key === 'job' || item.key === 'limits') && <p className="px-3 pt-3 text-[10px] font-semibold text-lauda-inkSoft">{item.key === 'job' ? 'Trabalhos' : 'Sistema e apoio'}</p>}
              <button
                key={item.key}
                type="button"
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onPageChange(item.key)}
                onKeyDown={event => handleLinearKeyNavigation(event, navRef.current, 'button', 'vertical')}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-left transition-all ${
                  isActive
                    ? 'bg-lauda-navActive text-lauda-accent shadow-sm border border-lauda-line/40'
                    : 'text-lauda-inkSoft hover:text-lauda-ink hover:bg-lauda-paper/50'
                }`}
              >
                <Icon aria-hidden="true" className={`w-4 h-4 shrink-0 ${isActive ? 'text-lauda-accent' : 'text-lauda-inkSoft'}`} />
                <span>{item.label}</span>{item.key === 'job' && queueCount > 0 && <span aria-label={`${queueCount} na fila`} className="rounded bg-lauda-navActive px-1">{queueCount}</span>}
              </button>
              </React.Fragment>
            );
          })}
        </nav>
      </div>

      <div className="px-3 py-2 text-[11px] text-lauda-inkSoft border-t border-lauda-line">
        Áudio local · Ollama configurável
      </div>
    </aside>
  );
};
