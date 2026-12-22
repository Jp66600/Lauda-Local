param(
    [string]$VulkanSdk = $env:VULKAN_SDK,
    [string]$ModelsDir = (Join-Path $PSScriptRoot '..\models')
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $VulkanSdk -or -not (Test-Path -LiteralPath (Join-Path $VulkanSdk 'Bin\glslc.exe'))) {
    throw 'Informe -VulkanSdk com o SDK Vulkan que contém Bin\glslc.exe. Consulte docs/ASR-AMD-INTEL.md.'
}
$env:VULKAN_SDK = (Resolve-Path -LiteralPath $VulkanSdk).Path
$work = Join-Path $repoRoot 'build\vulkan-asr'
New-Item -ItemType Directory -Force -Path $work | Out-Null
$source = Join-Path $work 'whisper.cpp'
if (-not (Test-Path -LiteralPath $source)) {
    & git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp.git $source
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao obter o whisper.cpp.' }
}
$revision = & git -C $source rev-parse HEAD
if ($revision -ne '96ec4d9823e9d0211944172da35f9f29134af990') { throw 'Fonte diferente da revisão validada na RUN-53.' }
$buildDir = Join-Path $work 'build'
& cmake -S $source -B $buildDir -G 'Visual Studio 17 2022' -A x64 -DGGML_VULKAN=ON -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF
if ($LASTEXITCODE -ne 0) { throw 'Configuração falhou. Instale MSVC C++ 2022 e Windows SDK.' }
& cmake --build $buildDir --config Release --target whisper-cli -j 6
if ($LASTEXITCODE -ne 0) { throw 'Compilação Vulkan falhou.' }
$destination = Join-Path ([IO.Path]::GetFullPath($ModelsDir)) 'whisper.cpp'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
Get-ChildItem -LiteralPath (Join-Path $buildDir 'bin\Release') -File | Where-Object {
    $_.Name -eq 'whisper-cli.exe' -or $_.Extension -eq '.dll'
} | Copy-Item -Destination $destination -Force
Copy-Item -LiteralPath (Join-Path $source 'LICENSE') -Destination (Join-Path $destination 'LICENSE') -Force
Write-Output "Motor Vulkan preparado em $destination. Baixe GGML explicitamente em Modelos e Downloads."
