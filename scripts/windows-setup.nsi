Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
Name "HetAI"
OutFile "HetAI-${APP_VERSION}-Setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\HetAI"
InstallDirRegKey HKCU "Software\HetAI" "InstallDir"
; Per-file compression keeps the NSIS scratch data small on low-space PCs.
SetCompressor zlib
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "HetAI"
VIAddVersionKey "FileDescription" "HetAI Windows Setup"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "HetAI"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\HetAI"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\HetAI.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "HetAI requires 64-bit Windows."
    Abort
  ${EndIf}
FunctionEnd

Section "Install"
  SetShellVarContext current
  !include "${MANIFEST_DIR}\install.nsh"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall HetAI.exe"
  CreateShortcut "$SMPROGRAMS\HetAI.lnk" "$INSTDIR\HetAI.exe"
  CreateShortcut "$DESKTOP\HetAI.lnk" "$INSTDIR\HetAI.exe"
  WriteRegStr HKCU "Software\HetAI" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "HetAI"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\HetAI.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall HetAI.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\HetAI.lnk"
  Delete "$DESKTOP\HetAI.lnk"
  !include "${MANIFEST_DIR}\remove.nsh"
  Delete "$INSTDIR\Uninstall HetAI.exe"
  RMDir "$INSTDIR\resources"
  RMDir "$INSTDIR\locales"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegValue HKCU "Software\HetAI" "InstallDir"
  DeleteRegKey /ifempty HKCU "Software\HetAI"
SectionEnd
