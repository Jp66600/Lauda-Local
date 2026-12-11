import React, { useEffect, useState } from 'react';
import { RefreshCw, Download, Save } from 'lucide-react';
import type { ThinkLevel, Preferences } from '../types';
import { api, useDesktop, Field, Toggle, fieldClass, buttonClass, primaryClass, cardClass } from '../desktop';
export const SettingsPage: React.FC = () => {
  const desktop = useDesktop();
  const [models, setModels] = useState<string[]>([]);
  const [available, setAvailable] = useState(false);
  const [reason, setReason] = useState('Verificando o Ollama...');
  const [model, setModel] = useState(desktop.prefs.ollama_model || 'qwen3:14b');
  const [think, setThink] = useState<ThinkLevel>(desktop.prefs.ollama_think || 'off');
  const [download, setDownload] = useState('qwen3:8b');
  const [theme, setTheme] = useState(desktop.prefs.theme);
  const [openFolder, setOpenFolder] = useState(!!desktop.prefs.open_folder);
  const [message, setMessage] = useState('');
  useEffect(() => { setModel(desktop.prefs.ollama_model || 'qwen3:14b'); setThink(desktop.prefs.ollama_think || 'off'); setTheme(desktop.prefs.theme); }, [desktop.prefs]);
  async function refresh() { try { const result = await api().listOllamaModels(); setAvailable(result.available); setModels(result.models); setReason(result.reason || (result.available ? 'Ollama disponível localmente.' : 'Ollama indisponível.')); } catch (error) { desktop.error(error); } }
  useEffect(() => { void refresh(); }, []);
  async function save() { try { await desktop.save({ theme, ollama_model: model, ollama_think: think, open_folder: openFolder }); setMessage('Preferências salvas. Os próximos arquivos da fila usarão estas opções.'); } catch (error) { desktop.error(error); } }
  async function pull() { const result = await desktop.runTask('pull-model', { model: download, options: desktop.prefs.options }); setMessage(String(result.message || result.error || '')); await refresh(); }
  return <div className="mx-auto max-w-4xl space-y-5">
    <section className={cardClass}><h2 className="text-sm font-bold">Aparência e comportamento</h2><Field label="Tema"><select className={fieldClass} value={theme} onChange={event => setTheme(event.target.value as Preferences['theme'])}><option value="auto">Acompanhar o Windows</option><option value="claro">Claro</option><option value="escuro">Escuro</option></select></Field><Toggle label="Mostrar a pasta ao concluir" checked={openFolder} onChange={setOpenFolder} hint="Abre a pasta do trabalho depois que o arquivo termina." /></section>
    <section className={cardClass}><div className="flex justify-between"><h2 className="text-sm font-bold">Resumo e títulos com Ollama</h2><button className={buttonClass} onClick={() => void refresh()}><RefreshCw size={14} />Verificar</button></div><p className={`text-xs ${available ? 'text-lauda-accent' : 'text-lauda-inkSoft'}`}>{reason}</p>
      <Field label="Modelo preferido" hint="Se não estiver baixado, o motor tenta o modelo de reserva configurado no ambiente."><input list="ollama-models" className={fieldClass} value={model} onChange={event => setModel(event.target.value)} /><datalist id="ollama-models">{models.map(value => <option key={value} value={value} />)}</datalist></Field>
      <Field label="Raciocínio do resumo" hint="Desligado é mais rápido. Em gpt-oss, que não desliga o raciocínio, usa o menor nível. Títulos de pasta continuam rápidos."><select className={fieldClass} value={think} onChange={event => setThink(event.target.value as ThinkLevel)}><option value="off">Desligado / mínimo</option><option value="low">Baixo</option><option value="medium">Médio</option><option value="high">Alto</option><option value="max">Máximo aceito pelo modelo</option></select></Field>
      <div className="border-t border-lauda-line pt-4"><Field label="Baixar um modelo local" hint="O Ollama baixa os pesos pela internet. Nenhum arquivo de áudio ou vídeo é enviado."><div className="flex gap-2"><input aria-label="Modelo para baixar" className={fieldClass} value={download} onChange={event => setDownload(event.target.value)} /><button className={buttonClass} disabled={!download.trim() || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void pull()}><Download size={14} />Baixar modelo</button></div></Field></div>
    </section>
    <section className={cardClass}><h2 className="text-sm font-bold">Dados e privacidade</h2><p className="text-xs text-lauda-inkSoft">Preferências, fila, histórico e checkpoints ficam no perfil local do Lauda. As duas interfaces compartilham o histórico. O token HF_TOKEN para pyannote é lido do ambiente e não é gravado pela interface.</p><p className="text-xs text-lauda-inkSoft">Os limites em Desempenho e as opções de cada arquivo são capturados ao adicioná-lo à fila. Trabalhos que já estão na fila mantêm as opções escolhidas.</p></section>
    <div className="flex items-center justify-between gap-4"><p role="status" className="text-xs text-lauda-accent">{message}</p><button className={primaryClass} onClick={() => void save()}><Save size={14} />Salvar configurações</button></div>
  </div>;
};
