; makensis /DINPUT=<absolute build folder> /DOUTPUT=<absolute installer path> windows.nsi
Unicode true
!include "x64.nsh"
!include "LogicLib.nsh"
!define PRODUCT "Audiorective Instruments"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\RythoAudiorective"
!define EDGE "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Name "${PRODUCT}"
OutFile "${OUTPUT}"
InstallDir "$PROGRAMFILES64\Rytho\Audiorective"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
ShowInstDetails show
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Windows x64 is required." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  IfSilent confirmed
  MessageBox MB_OKCANCEL "Install Mochi and Draw Synth (VST3 and CLAP) for all users? Close your audio apps first. If needed, setup will download Microsoft Edge WebView2 Runtime." IDOK confirmed
  Abort
  confirmed:
FunctionEnd

Function CheckRuntime
  ; A machine-wide install needs the machine-wide 32-bit EdgeUpdate registration.
  SetRegView 32
  ReadRegStr $0 HKLM "${EDGE}" "pv"
  ${If} $0 == "0.0.0.0"
    StrCpy $0 ""
  ${EndIf}
FunctionEnd

!macro InstallFormat folder ext
  SetOutPath "$COMMONFILES64\${folder}\Rytho"
  File "${INPUT}\Mochi.${ext}"
  File "${INPUT}\Mochi.${ext}.LICENSES.txt"
  File "${INPUT}\Draw Synth.${ext}"
  File "${INPUT}\Draw Synth.${ext}.LICENSES.txt"
!macroend

Section "Instruments"
  Call CheckRuntime
  ${If} $0 == ""
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "${INPUT}\MicrosoftEdgeWebview2Setup.exe"
    DetailPrint "Installing Microsoft Edge WebView2 Runtime..."
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
    Call CheckRuntime
    ${If} $0 == ""
      MessageBox MB_OK|MB_ICONSTOP "WebView2 installation failed. Check your connection and run setup again." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
  SetRegView 64
  SetOverwrite on
  !insertmacro InstallFormat VST3 vst3
  !insertmacro InstallFormat CLAP clap
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "${UNINSTALL}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKLM "${UNINSTALL}" "Publisher" "Rytho"
  WriteRegStr HKLM "${UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKLM "${UNINSTALL}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTALL}" "NoRepair" 1
SectionEnd

!macro RemoveFormat folder ext
  Delete "$COMMONFILES64\${folder}\Rytho\Mochi.${ext}"
  Delete "$COMMONFILES64\${folder}\Rytho\Mochi.${ext}.LICENSES.txt"
  Delete "$COMMONFILES64\${folder}\Rytho\Draw Synth.${ext}"
  Delete "$COMMONFILES64\${folder}\Rytho\Draw Synth.${ext}.LICENSES.txt"
  RMDir "$COMMONFILES64\${folder}\Rytho"
!macroend

Section "Uninstall"
  SetRegView 64
  !insertmacro RemoveFormat VST3 vst3
  !insertmacro RemoveFormat CLAP clap
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTALL}"
SectionEnd
