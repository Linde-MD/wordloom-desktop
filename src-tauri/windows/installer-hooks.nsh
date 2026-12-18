; Create a desktop shortcut after installation and remove it on uninstall.
!macro NSIS_HOOK_POSTINSTALL
  CreateShortcut "$DESKTOP\Wordloom.lnk" "$INSTDIR\wordloom.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$DESKTOP\Wordloom.lnk"
!macroend
