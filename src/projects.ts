import { useEffect, useState } from 'react';
import { api } from './desktop';
import type { ProjectLibrary, ProjectSnapshot } from './types';

export function useProjectLibrary() {
  const [library, setLibrary] = useState<ProjectLibrary>({ version: 1, projects: [] });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try {
      const loader = window.laudaAPI?.getProjects ? api().getProjects : async () => ({ version: 1 as const, projects: [] });
      const next = await loader();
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

  useEffect(() => {
    void refresh().catch(() => {});
  }, []);

  return { library, setLibrary, error, loading, refresh };
}

export function captureProject(library: ProjectLibrary, id: string): ProjectSnapshot | null {
  if (!id) return null;
  const project = library.projects.find(p => p.id === id);
  if (!project) throw new Error('O projeto foi removido. Atualize a lista e escolha novamente.');
  return structuredClone(project);
}

export function parseKeywordsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\r\n]+/)) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLocaleLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export function formatKeywordsInput(keywords?: string[] | null): string {
  return keywords?.length ? keywords.join(', ') : '';
}
