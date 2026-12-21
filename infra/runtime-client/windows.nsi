; H0 template only. The signing job supplies a clean, signature-verified staging
; directory and signs the resulting installer. No service, autorun or PATH edits.
!ifndef VERIFIED_PAYLOAD
  !error "Verify the detached release signature and define VERIFIED_PAYLOAD first"
!endif
!include "x64.nsh"
Unicode true
Name "Torchling Runtime"
OutFile "torchling-runtime-win32-x64-setup.exe"
InstallDir "$LOCALAPPDATA\Torchling\Runtime"
RequestExecutionLevel user
Section
  ${IfNot} ${RunningX64}
    Abort "Windows x64 required"
  ${EndIf}
  IfFileExists "$INSTDIR\*.*" 0 +2
    Abort "A clean installation directory is required"
  SetOutPath "$INSTDIR"
  SetOverwrite off
  File "${VERIFIED_PAYLOAD}\node.exe"
  File "${VERIFIED_PAYLOAD}\main.mjs"
  File "${VERIFIED_PAYLOAD}\torchling-runtime.cmd"
  File "${VERIFIED_PAYLOAD}\torchling-runtime"
  File "${VERIFIED_PAYLOAD}\LICENSE"
  File "${VERIFIED_PAYLOAD}\NOTICE"
  File "${VERIFIED_PAYLOAD}\NODE-LICENSE"
  File "${VERIFIED_PAYLOAD}\ZOD-LICENSE"
  File "${VERIFIED_PAYLOAD}\sbom.json"
  File "${VERIFIED_PAYLOAD}\manifest.json"
  WriteUninstaller "$INSTDIR\uninstall.exe"
SectionEnd
Section "Uninstall"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\main.mjs"
  Delete "$INSTDIR\torchling-runtime.cmd"
  Delete "$INSTDIR\torchling-runtime"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\NOTICE"
  Delete "$INSTDIR\NODE-LICENSE"
  Delete "$INSTDIR\ZOD-LICENSE"
  Delete "$INSTDIR\sbom.json"
  Delete "$INSTDIR\manifest.json"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
