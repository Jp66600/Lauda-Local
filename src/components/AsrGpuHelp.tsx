import { api, buttonClass, useDesktop } from '../desktop';

export function AsrGpuHelp({ modelsDir }: { modelsDir?: string }) {
  const desktop = useDesktop();
  return <details className="rounded-lg border border-lauda-line bg-lauda-paper p-3 text-xs">
    <summary className="cursor-pointer font-semibold">Configurar aceleração AMD/Intel</summary>
    <ol className="list-inside list-decimal space-y-2 pt-2 text-lauda-inkSoft">
      <li>Use uma compilação Vulkan do whisper.cpp. Copie whisper-cli.exe e as DLLs que a acompanham para a subpasta <code>whisper.cpp</code> da pasta de modelos. Uma compilação apenas CPU será recusada ao transcrever.</li>
      <li>Em Modelos e Downloads, baixe a variante GGML Vulkan do modelo desejado. Os pesos CTranslate2 e ONNX são diferentes.</li>
      <li>Em Novo trabalho, mantenha Automático: com motor e pesos preparados, o Lauda seleciona Vulkan em AMD/Intel dentro dos limites de memória. A inferência confirma a placa usada. tiny FP16 e small, medium, large-v3-turbo e large-v3 quantizados foram exercitados na RX 580. Outras placas precisam de validação local.</li>
    </ol>
    <p className="pt-2 text-lauda-inkSoft">DirectML é uma alternativa: prepare um ambiente Python separado com requirements-amd.txt, aponte LAUDA_PYTHON para ele, baixe os pesos ONNX e meça CPU × DirectML em Desempenho. Preserve o ambiente CPU.</p>
    <p className="pt-2 text-lauda-inkSoft">O guia docs/ASR-AMD-INTEL.md inclui compilação, instalação isolada e resultados medidos. Nada é baixado ao consultar a compatibilidade.</p>
    {modelsDir && <button type="button" className={`${buttonClass} mt-2`} onClick={() => void api().openPath(modelsDir).catch(desktop.error)}>Abrir pasta de modelos</button>}
  </details>;
}
