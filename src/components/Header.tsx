import React from 'react';
import { Sun, Moon } from 'lucide-react';

interface HeaderProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  title: string;
}

export const Header: React.FC<HeaderProps> = ({ darkMode, onToggleTheme, title }) => {
  return (
    <header className="min-h-14 shrink-0 px-6 py-2 border-b border-lauda-line bg-lauda-canvas flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-lauda-ink tracking-tight">{title}</h2>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleTheme}
          className="flex min-h-8 items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-lauda-button hover:bg-lauda-buttonActive text-lauda-ink transition-colors border border-lauda-line/50"
          aria-label={darkMode ? 'Modo claro — alternar tema da interface' : 'Modo escuro — alternar tema da interface'}
        >
          {darkMode ? <Sun aria-hidden="true" className="w-3.5 h-3.5 text-lauda-accent" /> : <Moon aria-hidden="true" className="w-3.5 h-3.5 text-lauda-accent" />}
          <span>{darkMode ? 'Modo claro' : 'Modo escuro'}</span>
        </button>
      </div>
    </header>
  );
};
