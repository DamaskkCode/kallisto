; Mirvella — кастомный include установщика NSIS.
;
; electron-builder в режиме assisted (oneClick: false) добавляет к выбранной
; папке подпапку ${APP_FILENAME} — это делает функция instFilesPre в шаблоне
; assistedInstaller.nsh:
;
;   ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
;   ${If} $0 == ""  →  StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
;
; Нам нужна подпапка "MirvellaBoard" (а не "Mirvella"), поэтому подменяем
; значение APP_FILENAME. Файл подключается electron-builder в самое начало
; скрипта — до assistedInstaller.nsh, — поэтому переопределение действует и на
; путь по умолчанию, и на папку, выбранную пользователем:
;
;   <выбрано>\…              → <выбрано>\…\MirvellaBoard
;   <выбрано>\…\MirvellaBoard → без изменений
;
; Данные пользователя (%APPDATA%\Mirvella) при удалении программы не трогаются:
; в electron-builder.yml выставлено deleteAppDataOnUninstall: false.
;
; AllowRootDirInstall: NSIS по умолчанию запрещает ставить программу в корень
; диска (`D:\`) — кнопка «Далее» на странице каталога блокируется. Нам это не
; нужно: electron-builder всё равно добавляет подпапку ${APP_FILENAME}
; (instFilesPre, см. выше), поэтому итоговый путь всегда `<диск>\MirvellaBoard`.
; Корень диска в $INSTDIR попасть не может, а значит и удаление выполняется
; только внутри подпапки. Без этой строки выбор `D:\` в установщике невозможен.

!undef APP_FILENAME
!define APP_FILENAME "MirvellaBoard"
AllowRootDirInstall true
!echo "Mirvella: install subfolder = ${APP_FILENAME}"

; Ярлык браузерного режима. Батник кладёт в папку установки extraFiles из
; electron-builder.yml (копия start.bat); он поднимает локальные серверы и
; открывает manager.html в браузере. Иконка — основная иконка Mirvella.exe.
!define MIRVELLA_BROWSER_BAT "Mirvella-Browser.bat"
!define MIRVELLA_BROWSER_LNK "Mirvella Browser.lnk"

; ==========================================================================
;    ЯЗЫКИ УСТАНОВЩИКА
; ==========================================================================
;
; electron-builder вставляет языковые таблицы MUI (по списку installerLanguages)
; и генерирует свои служебные надписи (assistedMessages.yml, messages.yml).
; Таблица MUI для uk_UA у него есть, поэтому страницы мастера переключаются
; на украинский. А вот в словаре надписей украинского нет:
; computeCustomMessageTranslations
; (node_modules/app-builder-lib/out/targets/nsis/nsisLang.js) для языка без
; перевода подставляет английскую строку. Из-за этого страница выбора режима
; установки («для себя / для всех пользователей») выглядела по-английски
; посреди украинского мастера.
;
; Исправляем перекрытием строк: те же LangString с LCID 1058 задаём в
; customHeader — он подставляется ПОСЛЕ сгенерированного файла сообщений.
; В NSIS повторный LangString с тем же идентификатором перезаписывает
; значение (последнее определение побеждает) и лишь сообщает warning 6030
; («wasting space»). electron-builder собирает NSIS с -WX (warning = ошибка),
; поэтому warning отключаем через !pragma warning disable 6030 — на результат
; он не влияет.
;
; Таблицу MUI и список языков окна не трогаем: их electron-builder вставляет
; сам (createAddLangsMacro → !insertmacro MUI_LANGUAGE "Ukrainian"), и порядок
; English, Русский, Українська уже проверен живой установкой.

; ==========================================================================
;    ВЫБОР ЯЗЫКА В НАЧАЛЕ УСТАНОВКИ
; ==========================================================================
;
; Первым делом установщик спрашивает язык: English, Русский, Українська.
;
; electron-builder умеет такое окно сам (nsis.displayLanguageSelector), но
; показывает его и в повышенном (внутреннем) экземпляре — а тот запускается,
; когда пользователь выбирает установку «для всех пользователей». Язык тогда
; спрашивался бы дважды. Поэтому окно показываем сами: во внешнем экземпляре —
; один раз, во внутреннем язык берётся из реестра, куда его положил внешний.
;
; Выбранный язык записывается ещё и в профиль приложения
; (%APPDATA%\Mirvella\settings.json): при первом запуске Mirvella открывается
; на нём. Настройки создаются, только если их ещё нет — переустановка не
; должна затирать тему, масштаб и зеркала пользователя.
;
; Тихая установка (/S) язык не меняет: окна выбора там нет.

!undef DISPLAY_LANG_SELECTOR

; Заголовок и подпись окна выбора — свои: стандартные английские слова в
; многоязычном установщике смотрелись бы чужеродно.
!define MUI_LANGDLL_WINDOWTITLE "Language / Язык / Мова"
!define MUI_LANGDLL_INFO "Select the installer language / Выберите язык установки / Оберіть мову встановлення"

!define MIRVELLA_LANG_REGROOT "HKCU"
!define MIRVELLA_LANG_REGSUBKEY "Software\Mirvella"
!define MIRVELLA_LANG_REGVALUE "InstallerLanguage"

; Язык NSIS → код языка приложения.
;
; После MUI_LANGDLL_DISPLAY в $LANGUAGE лежит НЕ название языка, а его
; числовой идентификатор (LCID): окно выбора рисует плагин LangDLL, и он
; возвращает именно LCID — 1033 для английского, 1049 для русского, 1058 для
; украинского. Тем же LCID NSIS пользуется при выборе таблицы строк, поэтому
; присвоение $LANGUAGE в .onInit переключает язык страниц мастера (это
; проверено на NSIS 3.0.4.1: $LANGUAGE = "1058" даёт украинские страницы).
!macro mirvella_lang_code
  ${If} $LANGUAGE == "1033"
    StrCpy $1 "en"
  ${ElseIf} $LANGUAGE == "1049"
    StrCpy $1 "ru"
  ${ElseIf} $LANGUAGE == "1058"
    StrCpy $1 "uk"
  ${Else}
    StrCpy $1 ""
  ${EndIf}
!macroend

; Запись языка в профиль приложения. Вызывается после успешной установки.
; Существующие настройки не трогаем: переустановка не должна затирать тему,
; масштаб и зеркала пользователя.
!macro mirvella_write_profile suffix
  !insertmacro mirvella_lang_code
  ${If} $1 != ""
    IfFileExists "$APPDATA\Mirvella\settings.json" mirvella_profile_done_${suffix} 0
    ; Профиль от 1.x (Kallisto): не создаём новый, чтобы приложение перенесло старый целиком.
    IfFileExists "$APPDATA\Kallisto\settings.json" mirvella_profile_done_${suffix} 0
    ClearErrors
    CreateDirectory "$APPDATA\Mirvella"
    FileOpen $2 "$APPDATA\Mirvella\settings.json" w
    ${If} $2 != ""
      FileWrite $2 '{"version":1,"language":"$1"}'
      FileClose $2
    ${EndIf}
    mirvella_profile_done_${suffix}:
  ${EndIf}
!macroend

!macro customInit
  ${IfNot} ${Silent}
    ${If} ${UAC_IsInnerInstance}
      ; Повышенный экземпляр: язык уже выбрали во внешнем — забираем из реестра.
      ; LCID нужен и для переключения языка страниц мастера, и для профиля.
      ReadRegStr $0 "${MIRVELLA_LANG_REGROOT}" "${MIRVELLA_LANG_REGSUBKEY}" "${MIRVELLA_LANG_REGVALUE}"
      ${If} $0 != ""
        StrCpy $LANGUAGE $0
      ${EndIf}
    ${Else}
      !insertmacro MUI_LANGDLL_DISPLAY
      WriteRegStr "${MIRVELLA_LANG_REGROOT}" "${MIRVELLA_LANG_REGSUBKEY}" "${MIRVELLA_LANG_REGVALUE}" "$LANGUAGE"
    ${EndIf}
  ${EndIf}
!macroend

; Служебные надписи electron-builder для страницы выбора режима установки
; («для себя / для всех пользователей»). electron-builder берёт их из
; templates/nsis/assistedMessages.yml, где украинского перевода нет: для uk_UA
; подставляется английская строка, и страница выглядела по-английски посреди
; украинского мастера. Поэтому задаём украинские строки сами — LCID 1058
; (украинский), те же идентификаторы, что у electron-builder.
;
; Эти строки попадают в скрипт через customHeader: он подставляется ПОСЛЕ
; сгенерированного файла сообщений, поэтому наши определения перекрывают
; английские заглушки. Проверено на сборке 1.0.5.
;
; Вторая группа — общие служебные строки (templates/nsis/messages.yml): они
; показываются при установке («Встановление…») и при удалении («Вы уверены,
; что хотите удалить…?»). Переводов appRunning, appCannotBeClosed,
; decompressionFailed и uninstallFailed в словаре electron-builder есть, а
; эти пяти — нет, поэтому задаём их здесь.
!macro mirvella_uk_messages
  ; Страница выбора режима установки (assistedMessages.yml).
  LangString chooseInstallationOptions 1058 "Вибір параметрів встановлення"
  LangString chooseUninstallationOptions 1058 "Вибір параметрів видалення"
  LangString whichInstallationShouldBeRemoved 1058 "Яку встановлену програму видалити?"
  LangString whoShouldThisApplicationBeInstalledFor 1058 "Для кого встановити цю програму?"
  LangString selectUserMode 1058 "Виберіть, чи зробити програму доступною для всіх користувачів, чи лише для себе"
  LangString whichInstallationRemove 1058 "Цю програму встановлено і для всіх користувачів, і для одного користувача.$\r$\nЯку встановлену програму видалити?"
  LangString freshInstallForAll 1058 "Нове встановлення для всіх користувачів. (потрібні права адміністратора)"
  LangString freshInstallForCurrent 1058 "Нове встановлення лише для поточного користувача."
  LangString onlyForMe 1058 "Лише для &мене"
  LangString forAll 1058 "Усі, хто користується цим комп'ютером (&усі користувачі)"
  LangString loginWithAdminAccount 1058 "Щоб продовжити, увійдіть в обліковий запис, який входить до групи адміністраторів..."
  LangString perUserInstallExists 1058 "Вже встановлено версію для одного користувача."
  LangString perUserInstall 1058 "Є встановлення для одного користувача."
  LangString perMachineInstallExists 1058 "Вже встановлено версію для всіх користувачів цього комп'ютера."
  LangString perMachineInstall 1058 "Є встановлення для всіх користувачів цього комп'ютера."
  LangString reinstallUpgrade 1058 "Буде перевстановлено/оновлено."
  LangString uninstall 1058 "Буде видалено."

  ; Общие служебные строки (messages.yml).
  LangString win7Required 1058 "Потрібен Windows 7 або новіша версія"
  LangString x64WinRequired 1058 "Потрібна 64-бітна версія Windows"
  LangString installing 1058 "Встановлення, зачекайте..."
  LangString areYouSureToUninstall 1058 "Ви впевнені, що хочете видалити ${PRODUCT_NAME}?"
  LangString appClosing 1058 "Закриття програми ${PRODUCT_NAME}..."
!macroend

; customHeader вставляется после страниц и после MUI2.nsh — отсюда можно и
; перекрыть языковые строки, и завести функцию, которая вызовется после
; успешной установки.
!macro customHeader
  ; Перекрываем английские заглушки electron-builder украинскими строками.
  ; LangString с тем же идентификатором и LCID перезаписывает значение
  ; (побеждает последнее определение), но NSIS об этом предупреждает
  ; (warning 6030). electron-builder собирает NSIS с -WX, то есть warning —
  ; ошибка, поэтому глушим его; на содержимое строк предупреждение не влияет.
  !pragma warning disable 6030
  !insertmacro mirvella_uk_messages
  !pragma warning enable 6030

  ; Подпись ярлыка браузерного режима (свой идентификатор — не перекрытие).
  LangString mirvellaBrowserDesc 1033 "Open Mirvella in the browser via the local server"
  LangString mirvellaBrowserDesc 1049 "Открыть Mirvella в браузере через локальный сервер"
  LangString mirvellaBrowserDesc 1058 "Відкрити Mirvella у браузері через локальний сервер"

  Function .onInstSuccess
    ; В тихой установке (/S) язык не выбирался — профиль не трогаем.
    ${IfNot} ${Silent}
      !insertmacro mirvella_write_profile inst
    ${EndIf}
  FunctionEnd
!macroend

; Ярлыки браузерного режима создаются после основных ярлыков приложения
; (installSection.nsh) и удаляются при удалении, если пользователь не просил
; сохранить ярлыки при обновлении (--keep-shortcuts).
!macro customInstall
  CreateShortCut "$SMPROGRAMS\${MIRVELLA_BROWSER_LNK}" "$INSTDIR\${MIRVELLA_BROWSER_BAT}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "$(mirvellaBrowserDesc)"
  CreateShortCut "$DESKTOP\${MIRVELLA_BROWSER_LNK}" "$INSTDIR\${MIRVELLA_BROWSER_BAT}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "$(mirvellaBrowserDesc)"
!macroend

!macro customUnInstall
  ${ifNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "$DESKTOP\${MIRVELLA_BROWSER_LNK}"
    Delete "$DESKTOP\${MIRVELLA_BROWSER_LNK}"
    WinShell::UninstShortcut "$SMPROGRAMS\${MIRVELLA_BROWSER_LNK}"
    Delete "$SMPROGRAMS\${MIRVELLA_BROWSER_LNK}"
  ${endIf}
!macroend
