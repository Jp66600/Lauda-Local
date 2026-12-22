import type { SubtitlePreferences } from '../../electron/contracts';
import { fieldClass } from '../desktop';

export function preferenceValues(words: string, cps: string): SubtitlePreferences {
  return { ...(words ? { max_words: Number(words) } : {}), ...(cps ? { target_cps: Number(cps) } : {}) };
}

export function validPreferenceValues(words: string, cps: string): boolean {
  return (!words || Number.isInteger(Number(words)) && Number(words) >= 1 && Number(words) <= 60) && (!cps || Number.isFinite(Number(cps)) && Number(cps) >= 5 && Number(cps) <= 40);
}

export function SubtitlePreferenceFields({ words, cps, onWords, onCps, prefix }: {
  words: string; cps: string; onWords(value: string): void; onCps(value: string): void; prefix: string;
}) {
  return <div className="space-y-2">
    <label className="block" htmlFor={`${prefix}-words`}>Palavras máximas na tela<input id={`${prefix}-words`} type="number" min={1} max={60} step={1} className={fieldClass} value={words} placeholder="Padrão do vídeo" onChange={e => onWords(e.target.value)} /></label>
    <p className="text-[11px] text-lauda-inkSoft">O limite conta as palavras da fala, sem o nome da pessoa. O texto aparece em partes, sem apagar palavras. Em branco: padrão do vídeo.</p>
    <details><summary className="cursor-pointer text-lauda-inkSoft">Referência de leitura (opcional)</summary>
      <label className="block" htmlFor={`${prefix}-cps`}>CPS de referência<input id={`${prefix}-cps`} type="number" min={5} max={40} step={0.5} className={fieldClass} value={cps} placeholder="Padrão do vídeo" onChange={e => onCps(e.target.value)} /></label>
      <p className="text-[11px] text-lauda-inkSoft">Caracteres por segundo: sinaliza trechos rápidos. Não altera a velocidade do vídeo. É uma referência de leitura, diferente do ritmo de fala aprendido com amostras revisadas.</p>
    </details>
  </div>;
}
