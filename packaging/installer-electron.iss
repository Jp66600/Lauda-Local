; Instalador do Lauda Local Electron (Inno Setup 6).
;
;   "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" packaging\installer-electron.iss
;
; Instala por usuário (sem exigir administrador), fecha instâncias abertas em
; atualização, limpa pastas antigas do programa sem tocar em %USERPROFILE%\.lauda
; (modelos, preferências, fila, histórico, checkpoints e logs são preservados).

#define AppName        "Lauda Local"
#define AppVersion     "0.22.0-beta"
#define AppPublisher   "Lauda Local"
#define AppExe         "Lauda Local.exe"
#define RaizProjeto    ".."

[Setup]
AppId={{D4A71E92-8C36-4B15-A0F7-2E59C8D31B64}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
OutputDir={#RaizProjeto}\release\installers
OutputBaseFilename=LaudaLocal-Electron-{#AppVersion}-setup
SetupIconFile={#RaizProjeto}\assets\lauda.ico
UninstallDisplayIcon={app}\{#AppExe}
LicenseFile={#RaizProjeto}\packaging\LICENCAS.txt
InfoBeforeFile={#RaizProjeto}\packaging\ANTES-DE-INSTALAR.txt
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
DisableDirPage=no
CloseApplications=yes
CloseApplicationsFilter=*.exe
RestartApplications=no

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "Criar um atalho na Área de Trabalho"; GroupDescription: "Atalhos:"

[InstallDelete]
; Remove arquivos de versões anteriores (incluindo edição Tkinter _internal) antes da cópia.
; Nunca apaga %USERPROFILE%\.lauda nem documentos do usuário.
Type: filesandordirs; Name: "{app}\_internal"
Type: filesandordirs; Name: "{app}\resources\app"
Type: filesandordirs; Name: "{app}\resources\backend"
Type: filesandordirs; Name: "{app}\resources\ffmpeg"
Type: filesandordirs; Name: "{app}\locales"

[Files]
Source: "{#RaizProjeto}\release\electron\{#AppName}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#RaizProjeto}\packaging\LEIA-ME.txt"; DestDir: "{app}"; Flags: ignoreversion isreadme

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{group}\Desinstalar {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "Abrir o {#AppName} agora"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Remove apenas as pastas geradas pela instalação; perfil e modelos em ~/.lauda permanecem.
Type: filesandordirs; Name: "{app}\resources"
Type: filesandordirs; Name: "{app}\locales"
Type: filesandordirs; Name: "{app}\swiftshader"

[Code]
const
  IdMediaIntel = '{8E6C1F1A-2B7D-4F5E-9C31-7A0D4E2B5C88}_is1';
  IdVellum     = '{3F94D2C7-5A18-4E63-B0D9-6C25A7E14B02}_is1';

function DesinstaladorDe(Id: String): String;
var
  Chave: String;
  Valor: String;
begin
  Result := '';
  Chave := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\' + Id;
  if RegQueryStringValue(HKCU, Chave, 'UninstallString', Valor) then
    Result := RemoveQuotes(Valor)
  else if RegQueryStringValue(HKLM, Chave, 'UninstallString', Valor) then
    Result := RemoveQuotes(Valor);
end;

procedure RemoverVersaoAntiga(Id: String);
var
  Desinstalador: String;
  Codigo: Integer;
begin
  Desinstalador := DesinstaladorDe(Id);
  if Desinstalador = '' then
    Exit;

  if not Exec(Desinstalador, '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART',
              '', SW_HIDE, ewWaitUntilTerminated, Codigo) then
    Log('Não consegui remover a versão anterior (' + Id + '): ' +
        SysErrorMessage(Codigo));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  RemoverVersaoAntiga(IdVellum);
  RemoverVersaoAntiga(IdMediaIntel);
end;
