import React from 'react';
import { FileTabsViewer } from '../components/FileTabsViewer';

interface TranscriptPageProps {
  outputDir: string;
}

export const TranscriptPage: React.FC<TranscriptPageProps> = ({ outputDir }) => {
  return (
    <div className="h-full flex flex-col space-y-4">
      <div>
        <h3 className="text-sm font-bold text-lauda-ink">Transcrição (.transcript.txt / .falas.txt)</h3>
        <p className="text-xs text-lauda-inkSoft">
          Visualização e edição interativa de falas e falantes, com player contínuo sincronizado (Click-to-Seek) e regeneração de saídas.
        </p>
      </div>

      <div className="flex-1 min-h-[500px]">
        <FileTabsViewer
          outputDir={outputDir}
          fileExtensions={['.transcript.txt', '.falas.txt']}
          emptyMessage="Nenhum arquivo de transcrição (.transcript.txt ou .falas.txt) encontrado na pasta de saída."
          allowEdit={true}
        />
      </div>
    </div>
  );
};
