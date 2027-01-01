; Añadidos al instalador que genera Tauri. Ninguno toca los datos del usuario (~/.jarvis).

; Cierra Jarvis y espera a que lo haga también su servidor, que tiene abiertos los archivos que se van a cambiar.
!macro CerrarJarvis
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ${If} ${FileExists} "$INSTDIR\programa\bin\node.exe"
    StrCpy $R8 0
    ${Do}
      ClearErrors
      FileOpen $R9 "$INSTDIR\programa\bin\node.exe" a
      ${IfNot} ${Errors}
        FileClose $R9
        ${ExitDo}
      ${EndIf}
      Sleep 250
      IntOp $R8 $R8 + 1
    ${LoopUntil} $R8 >= 40
    ClearErrors
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CerrarJarvis
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CerrarJarvis
!macroend

; El acceso directo del menú Inicio abre Jarvis con Ctrl+Alt+J desde cualquier programa.
!macro NSIS_HOOK_POSTINSTALL
  ${If} $NoShortcutMode <> 1
  ${AndIf} $UpdateMode <> 1
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "" "" SW_SHOWNORMAL "CONTROL|ALT|J"
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend
