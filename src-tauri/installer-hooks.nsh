!macro JHAROKA_RENAME DIR
  ${If} ${FileExists} "${DIR}\AgentPulse.lnk"
    Delete "${DIR}\Jharoka.lnk"
    Rename "${DIR}\AgentPulse.lnk" "${DIR}\Jharoka.lnk"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro JHAROKA_RENAME "$SMPROGRAMS"
  !insertmacro JHAROKA_RENAME "$DESKTOP"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "Jharoka"
!macroend

Function .onGUIEnd
  !insertmacro JHAROKA_RENAME "$DESKTOP"
FunctionEnd

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$SMPROGRAMS\Jharoka.lnk"
    Delete "$DESKTOP\Jharoka.lnk"
  ${EndIf}
!macroend
