import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, FolderOpen, Loader2 } from 'lucide-react';
import type { ProjectDossierExportResult, ProjectDossierFormat } from '../types';
import { api, buttonClass, fieldClass, useDesktop } from '../desktop';
import { countLabel } from '../format';
import { scrollWithin } from '../accessibility';

const DOSSIER_FORMATS: { format: ProjectDossierFormat; label: string }[] = [
  { format: 'md', label: 'Exportar Markdown (.md)' },
  { format: 'docx', label: 'Exportar DOCX (.docx)' },
  { format: 'pdf', label: 'Exportar PDF (.pdf)' },
];

export interface ProjectDossierExporterProps {
  projectId: string;
  projectName: string;
  outputDir?: string;
  compact?: boolean;
  /** Mostra só o botão até a pessoa pedir o dossiê. */
  collapsible?: boolean;
  projects?: { id: string; name: string }[];
  onSelectProject?: (id: string) => void;
}

export const ProjectDossierExporter: React.FC<ProjectDossierExporterProps> = ({
  projectId,
  projectName,
  outputDir,
  compact = false,
  collapsible = false,
  projects,
  onSelectProject,
}) => {
  const desktop = useDesktop();
  const projectSelectId = useId();
  const dateFromId = useId();
  const dateToId = useId();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exportingFormat, setExportingFormat] = useState<ProjectDossierFormat | null>(null);
  const [exported, setExported] = useState<ProjectDossierExportResult | null>(null);
  const [empty, setEmpty] = useState(false);
  const [open, setOpen] = useState(!collapsible);
  const contentId = useId();
  const dateErrorId = useId();
  const datesInverted = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const dateProps = datesInverted ? { 'aria-invalid': true, 'aria-describedby': dateErrorId } : {};

  // O retorno vale para o projeto e o período exportados; mudou um deles, sai da tela.
  useEffect(() => {
    setExported(null);
    setEmpty(false);
  }, [projectId, dateFrom, dateTo]);

  // O painel fica no fim da página: sem rolar, o retorno pode nascer fora da tela.
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (exported || empty) scrollWithin(feedback.current, feedback.current?.closest('main') ?? null);
  }, [exported, empty]);

  async function handleExport(format: ProjectDossierFormat) {
    if (!projectId || datesInverted) return;
    const exporter = api().exportProjectDossier;
    if (!exporter) {
      desktop.error('Exportação do Dossiê do Projeto indisponível nesta sessão.');
      return;
    }
    setExportingFormat(format);
    setExported(null);
    setEmpty(false);
    try {
      const result = await exporter({
        projectId,
        format,
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
        ...(outputDir ? { outputDir } : {}),
      });
      if (result.canceled) return;
      if (!result.ok) {
        throw new Error(result.error || 'Não foi possível exportar o dossiê do projeto.');
      }
      if (result.empty) setEmpty(true);
      else setExported(result);
    } catch (error) {
      desktop.error(error);
    } finally {
      setExportingFormat(null);
    }
  }

  return (
    <section
      aria-label="Dossiê do Projeto"
      className={
        compact
          ? `rounded-xl border border-lauda-line bg-lauda-surface/40 space-y-3 ${open ? 'p-4' : 'p-2'}`
          : 'rounded-xl border border-lauda-line bg-lauda-paper p-5 space-y-3'
      }
    >
      {collapsible && (
        <button type="button" className={buttonClass} aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(old => !old)}>
          {open ? <ChevronDown aria-hidden="true" size={13} /> : <ChevronRight aria-hidden="true" size={13} />}
          Exportar dossiê do projeto
        </button>
      )}
      <div id={contentId} hidden={!open} className="space-y-3">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-lauda-ink">
            Dossiê do Projeto{!projects && projectName ? ` — ${projectName}` : ''}
          </h3>
          <p className="text-xs text-lauda-inkSoft">
            Consolida resumos, decisões, itens de ação, participantes e menções de keywords dos trabalhos vinculados em ordem cronológica.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {projects && projects.length > 0 && onSelectProject && (
            <div className="space-y-1 text-xs">
              <label htmlFor={projectSelectId} className="block font-semibold text-lauda-inkSoft">
                Projeto
              </label>
              <select
                id={projectSelectId}
                aria-label="Projeto para exportar dossiê"
                className={`${fieldClass} !w-auto min-w-44 !py-1.5 !text-xs`}
                value={projectId}
                disabled={Boolean(exportingFormat)}
                onChange={event => onSelectProject(event.target.value)}
              >
                {projects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1 text-xs">
            <label htmlFor={dateFromId} className="block font-semibold text-lauda-inkSoft">
              Processado de
            </label>
            <input
              id={dateFromId}
              aria-label="Data inicial do dossiê"
              type="date"
              className={`${fieldClass} !w-auto !py-1.5 !text-xs`}
              {...dateProps}
              value={dateFrom}
              disabled={Boolean(exportingFormat)}
              onChange={event => setDateFrom(event.target.value)}
            />
          </div>

          <div className="space-y-1 text-xs">
            <label htmlFor={dateToId} className="block font-semibold text-lauda-inkSoft">
              Processado até
            </label>
            <input
              id={dateToId}
              aria-label="Data final do dossiê"
              type="date"
              className={`${fieldClass} !w-auto !py-1.5 !text-xs`}
              {...dateProps}
              value={dateTo}
              disabled={Boolean(exportingFormat)}
              onChange={event => setDateTo(event.target.value)}
            />
          </div>

          {(dateFrom || dateTo) && (
            <button
              type="button"
              className={buttonClass}
              disabled={Boolean(exportingFormat)}
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
            >
              Limpar período
            </button>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {DOSSIER_FORMATS.map(({ format, label }) => {
              const isExporting = exportingFormat === format;
              return (
                <button
                  key={format}
                  type="button"
                  className={buttonClass}
                  disabled={!projectId || datesInverted || Boolean(exportingFormat)}
                  onClick={() => void handleExport(format)}
                >
                  {isExporting ? (
                    <Loader2 aria-hidden="true" size={13} className="animate-spin" />
                  ) : (
                    <FileText aria-hidden="true" size={13} />
                  )}
                  {isExporting ? 'Exportando…' : label}
                </button>
              );
            })}
          </div>
        </div>

        {datesInverted && (
          <p id={dateErrorId} role="alert" className="text-xs text-lauda-danger">
            A data inicial não pode ser posterior à data final.
          </p>
        )}
        {empty && (
          <div ref={feedback} role="status" className="rounded-lg border border-lauda-accentWarm/50 bg-lauda-paper px-3 py-2 text-xs text-lauda-ink">
            {dateFrom || dateTo
              ? 'Nenhum trabalho deste projeto foi processado no período escolhido. Nada foi exportado.'
              : 'Este projeto ainda não tem trabalhos vinculados. Nada foi exportado.'}
          </div>
        )}

        {exported?.filePath && (
          <div
            ref={feedback}
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-lauda-accent/40 bg-lauda-paper px-3 py-2 text-xs"
          >
            <span className="min-w-0 flex-1 break-all text-lauda-ink">
              Dossiê exportado ({countLabel(exported.workCount ?? 0, 'trabalho', 'trabalhos')}) em{' '}
              <strong className="font-mono text-[11px]">{exported.filePath}</strong>
            </span>
            <button
              type="button"
              className={buttonClass}
              onClick={() => void api().revealPath(exported.filePath!).catch(desktop.error)}
            >
              <FolderOpen aria-hidden="true" size={13} />
              Revelar na pasta
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
