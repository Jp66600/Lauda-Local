import { useEffect, useState } from 'react';
import { api } from './desktop';
import type { SummaryStyle, SummaryTemplate, SummaryTemplateLibrary } from './types';

export const CUSTOM_STYLE_PREFIX = 'template:';
export const MAX_TEMPLATE_INSTRUCTIONS = 4000;

/** Estilos embutidos: somente leitura, servem de base para duplicar. */
export const BUILTIN_STYLES: { id: SummaryStyle; name: string; description: string; instructions: string }[] = [
  { id: 'executivo', name: 'Resumo executivo', description: 'Síntese objetiva do assunto e dos próximos passos.', instructions: 'Apresente síntese objetiva do assunto principal, conclusões centrais, impactos e próximos passos.' },
  { id: 'ata', name: 'Ata de reunião', description: 'Decisões, responsáveis, prazos e itens de ação.', instructions: 'Foque em decisões tomadas, responsabilidades atribuídas por falante, prazos combinados e itens de ação claros.' },
  { id: 'aula', name: 'Aula / Estudo', description: 'Conceitos, exemplos e pontos de revisão.', instructions: 'Destaque conceitos centrais, explicações didáticas, definições, exemplos práticos e pontos de revisão.' },
];

const EMPTY: SummaryTemplateLibrary = { version: 1, templates: [] };

export function useSummaryTemplates() {
  const [library, setLibrary] = useState<SummaryTemplateLibrary>(EMPTY);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try {
      const next = window.laudaAPI?.getSummaryTemplates ? await api().getSummaryTemplates!() : EMPTY;
      setLibrary(next);
      setError('');
      return next;
    } catch (value) {
      setError(value instanceof Error ? value.message : String(value));
      throw value;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh().catch(() => {}); }, []);

  return { library, setLibrary, error, loading, refresh };
}

/** Valor único do seletor: um estilo embutido ou `template:<id>`. */
export function styleChoice(style?: string | null, template?: SummaryTemplate | null): string {
  return template ? `${CUSTOM_STYLE_PREFIX}${template.id}` : style || 'executivo';
}

export type StyleOptions = { summary_style: SummaryStyle; summary_template: SummaryTemplate | null };

/** Traduz o seletor em opções do trabalho, com cópia do template para a fila não depender do banco. */
export function resolveStyleChoice(choice: string, library: SummaryTemplateLibrary): StyleOptions {
  if (choice.startsWith(CUSTOM_STYLE_PREFIX)) {
    const id = choice.slice(CUSTOM_STYLE_PREFIX.length);
    const found = library.templates.find(item => item.id === id);
    if (!found) throw new Error('Este template de resumo foi excluído. Escolha outro estilo.');
    return { summary_style: 'executivo', summary_template: structuredClone(found) };
  }
  const builtin = BUILTIN_STYLES.find(item => item.id === choice);
  return { summary_style: builtin?.id ?? 'executivo', summary_template: null };
}
