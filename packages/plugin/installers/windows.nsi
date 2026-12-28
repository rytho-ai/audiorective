; makensis /DINPUT=<absolute build folder> /DOUTPUT=<absolute installer path> windows.nsi
Unicode true
!include "x64.nsh"
!include "LogicLib.nsh"
!ifdef PLUGIN_ID
  !define INPUT "."
  !define OUTPUT "installer.exe"
  !define SUBDIR "${PLUGIN_ID}"
  !define PRODUCTDIR "${PLUGIN_ID}"
  !define KEY "${PLUGIN_ID}"
  !define LABEL "${PRODUCT}"
!else
  ; The standalone example collection keeps its original install locations.
  !define PRODUCT "Audiorective Instruments"
  !define LABEL "Mochi and Draw Synth"
  !define PUBLISHER "Rytho"
  !define SUBDIR "Rytho"
  !define PRODUCTDIR "Rytho\Audiorective"
  !define KEY "RythoAudiorective"
  !define WEBVIEW
  !define VST3
  !define CLAP
!endif
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\${KEY}"
!ifdef WEBVIEW
  !define NOTE " If needed, setup will download Microsoft Edge WebView2 Runtime."
!else
  !define NOTE ""
!endif
!define EDGE "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Name "${PRODUCT}"
OutFile "${OUTPUT}"
InstallDir "$PROGRAMFILES64\${PRODUCTDIR}"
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
  MessageBox MB_OKCANCEL "Install ${LABEL} for all users? Close your audio apps first.${NOTE}" IDOK confirmed
  Abort
  confirmed:
FunctionEnd

!ifdef WEBVIEW
Function CheckRuntime
  ; A machine-wide install needs the machine-wide 32-bit EdgeUpdate registration.
  SetRegView 32
  ReadRegStr $0 HKLM "${EDGE}" "pv"
  ${If} $0 == "0.0.0.0"
    StrCpy $0 ""
  ${EndIf}
FunctionEnd

!endif

!macro Plugin folder ext name
  !ifdef REMOVING
    Delete "$COMMONFILES64\${folder}\${SUBDIR}\${name}.${ext}"
    Delete "$COMMONFILES64\${folder}\${SUBDIR}\${name}.${ext}.LICENSES.txt"
  !else
    File "${INPUT}\${name}.${ext}"
    File "${INPUT}\${name}.${ext}.LICENSES.txt"
  !endif
!macroend

!macro Format folder ext
  !ifndef REMOVING
    SetOutPath "$COMMONFILES64\${folder}\${SUBDIR}"
  !endif
  !ifdef PLUGIN_ID
    !insertmacro Plugin ${folder} ${ext} "${PRODUCT}"
  !else
    !insertmacro Plugin ${folder} ${ext} "Mochi"
    !insertmacro Plugin ${folder} ${ext} "Draw Synth"
  !endif
  !ifdef REMOVING
    RMDir "$COMMONFILES64\${folder}\${SUBDIR}"
  !endif
!macroend

Section "Instruments"
  !ifdef WEBVIEW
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
  !endif
  SetRegView 64
  SetOverwrite on
  !ifdef VST3
    !insertmacro Format VST3 vst3
  !endif
  !ifdef CLAP
    !insertmacro Format CLAP clap
  !endif
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "${UNINSTALL}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKLM "${UNINSTALL}" "Publisher" "${PUBLISHER}"
  !ifdef PLUGIN_ID
    WriteRegStr HKLM "${UNINSTALL}" "DisplayVersion" "${VERSION}"
  !endif
  WriteRegStr HKLM "${UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKLM "${UNINSTALL}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTALL}" "NoRepair" 1
SectionEnd

!define REMOVING
Section "Uninstall"
  SetRegView 64
  !insertmacro Format VST3 vst3
  !insertmacro Format CLAP clap
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTALL}"
SectionEnd
