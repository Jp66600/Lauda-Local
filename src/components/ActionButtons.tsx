import { useEffect, useRef, useState } from 'react';
import { Copy, FolderOpen } from 'lucide-react';
import { api, buttonClass, useDesktop } from '../desktop';

export function OpenFolderButton({ path, label = 'Abrir pasta', context, open, onError }: {
  path?: string;
  label?: string;
  context?: string;
  open?: () => Promise<boolean | void>;
  onError?: (error: unknown) => void;
}) {
  const desktop = useDesktop();
  async function handleClick() {
    try {
      const opened = open ? await open() : path && await api().openPath(path);
      if (opened === false) throw new Error('Não foi possível abrir a pasta. Confira se ela existe.');
    } catch (error) { (onError ?? desktop.error)(error); }
  }
  return (
    <button type="button" className={buttonClass} disabled={!path && !open}
      aria-label={context ? `${label} ${context}` : undefined} title={path} onClick={() => void handleClick()}>
      <FolderOpen size={14} aria-hidden="true" />{label}
    </button>
  );
}

export function CopyButton({ text, label = 'Copiar', disabled }: { text: string; label?: string; disabled?: boolean }) {
  const desktop = useDesktop();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await api().copyText(text);
      setCopied(true);
      desktop.notify('Copiado para a área de transferência.');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch (error) { desktop.error(error); }
  }
  return (
    <button type="button" className={buttonClass} disabled={disabled || !text} onClick={() => void copy()}>
      {copied ? '✓ Copiado' : <><Copy size={14} aria-hidden="true" />{label}</>}
    </button>
  );
}
