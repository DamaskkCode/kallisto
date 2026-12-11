/*
 * Выбор языка в начале установки (сборка 1.0.5).
 *
 * Установщик спрашивает язык первым делом: English, Русский, Українська.
 * Окно выбора — стандартное для NSIS (MUI_LANGDLL_DISPLAY), но показываем его
 * сами: встроенный вариант electron-builder показывал бы его и в повышенном
 * (внутреннем) экземпляре, а тот запускается при установке «для всех
 * пользователей» — язык спрашивался бы дважды. Во внутреннем экземпляре язык
 * берётся из реестра, куда его положил внешний.
 *
 * Выбранный язык записывается в профиль приложения
 * (%APPDATA%\Kallisto\settings.json), поэтому при первом запуске Kallisto
 * открывается на нём. Настройки создаются, только если их ещё нет:
 * переустановка не должна затирать тему, масштаб и зеркала пользователя.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const builderSrc = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
const installerSrc = fs.readFileSync(path.join(ROOT, 'build', 'installer.nsh'), 'utf8');
const chromeSrc = fs.readFileSync(path.join(ROOT, 'chrome.js'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ==================== 1. Настройка сборки ====================

test('electron-builder.yml: установщик многоязычный, с окном выбора языка', () => {
    assert.ok(/displayLanguageSelector:\s*true/.test(builderSrc),
        'включено окно выбора языка в начале установки');
    assert.ok(/multiLanguageInstaller:\s*true/.test(builderSrc),
        'установщик собирается многоязычным');
    assert.ok(/installerLanguages:/.test(builderSrc), 'языки установщика перечислены');
    for (const lang of ['uk_UA', 'ru_RU', 'en_US']) {
        assert.ok(new RegExp('-\\s*' + lang).test(builderSrc), 'язык ' + lang + ' в списке');
    }
});

// ==================== 2. Логика в NSIS-скрипте ====================

test('installer.nsh: стандартное окно electron-builder отключено', () => {
    // Иначе окно спрашивало бы язык ещё и в повышенном экземпляре.
    assert.ok(/!undef\s+DISPLAY_LANG_SELECTOR/.test(installerSrc),
        'диалог electron-builder отключён — показываем свой');
    assert.ok(/!insertmacro\s+MUI_LANGDLL_DISPLAY/.test(installerSrc),
        'окно выбора языка вставляется в customInit');
});

test('installer.nsh: язык выбора разбирается по трём языкам', () => {
    const start = installerSrc.indexOf('!macro kallisto_lang_code');
    assert.ok(start > 0, 'есть макрос разбора языка');
    const body = installerSrc.slice(start, installerSrc.indexOf('!macroend', start));
    // Плагин LangDLL возвращает числовой идентификатор языка (LCID), а не название.
    assert.ok(/"1033"/.test(body), 'английский распознаётся');
    assert.ok(/"1049"/.test(body), 'русский распознаётся');
    assert.ok(/"1058"/.test(body), 'украинский распознаётся');
    assert.ok(/"en"/.test(body), 'английский даёт код en');
    assert.ok(/"ru"/.test(body), 'русский даёт код ru');
    assert.ok(/"uk"/.test(body), 'украинский даёт код uk');
});

test('installer.nsh: язык сохраняется в профиль приложения', () => {
    const start = installerSrc.indexOf('!macro kallisto_write_profile');
    assert.ok(start > 0, 'есть макрос записи профиля');
    const body = installerSrc.slice(start, installerSrc.indexOf('!macroend', start));
    assert.ok(/\$APPDATA\\Kallisto\\settings\.json/.test(body),
        'настройки пишутся в профиль приложения');
    assert.ok(/IfFileExists[^\n]*settings\.json/.test(body),
        'существующие настройки не перезаписываются');
    assert.ok(/FileWrite[^\n]*language/.test(body),
        'в настройки записывается язык');
});

test('installer.nsh: профиль пишется после успешной установки', () => {
    assert.ok(/Function\s+\.onInstSuccess/.test(installerSrc),
        'есть функция, вызываемая после успешной установки');
    const start = installerSrc.indexOf('Function .onInstSuccess');
    const body = installerSrc.slice(start, installerSrc.indexOf('FunctionEnd', start));
    assert.ok(/kallisto_write_profile/.test(body),
        'профиль пишется из .onInstSuccess');
    assert.ok(/\$\{IfNot\}\s+\$\{Silent\}/.test(body),
        'тихая установка профиль не меняет');
});

test('installer.nsh: повышенный экземпляр берёт язык из реестра', () => {
    const start = installerSrc.indexOf('!macro customInit');
    const body = installerSrc.slice(start, installerSrc.indexOf('!macroend', start));
    assert.ok(/UAC_IsInnerInstance/.test(body), 'внутренний экземпляр распознаётся');
    assert.ok(/ReadRegStr/.test(body), 'язык читается из реестра');
    assert.ok(/WriteRegStr/.test(body), 'выбранный язык кладётся в реестр для внутреннего экземпляра');
    assert.ok(/StrCpy\s+\$LANGUAGE/.test(body),
        'язык внутреннего экземпляра применяется к страницам мастера');
});

test('installer.nsh: тихая установка язык не меняет', () => {
    const start = installerSrc.indexOf('!macro customInit');
    const body = installerSrc.slice(start, installerSrc.indexOf('!macroend', start));
    assert.ok(/\$\{IfNot\}\s+\$\{Silent\}/.test(body),
        'при /S окно выбора не показывается');
});

// ==================== 3. Украинский мастер целиком ====================
//
// electron-builder в словаре надписей (assistedMessages.yml, messages.yml)
// украинского не имеет: для uk_UA он подставляет английские строки, и
// страница выбора режима установки («для себя / для всех пользователей»)
// выглядела по-английски посреди украинского мастера. Перекрываем их
// LangString с LCID 1058 — они задаются в customHeader, который
// подставляется ПОСЛЕ сгенерированного файла сообщений.

test('installer.nsh: украинские надписи страницы режима установки заданы', () => {
    const start = installerSrc.indexOf('!macro kallisto_uk_messages');
    assert.ok(start > 0, 'есть макрос с украинскими надписями');
    const body = installerSrc.slice(start, installerSrc.indexOf('!macroend', start));
    for (const id of ['chooseInstallationOptions', 'whoShouldThisApplicationBeInstalledFor',
        'selectUserMode', 'onlyForMe', 'forAll']) {
        assert.ok(new RegExp('LangString\\s+' + id + '\\s+1058').test(body),
            'украинская строка задана: ' + id);
    }
    assert.ok(/LangString chooseInstallationOptions 1058 "Вибір параметрів встановлення"/.test(body),
        'заголовок страницы — украинский');
    assert.ok(/LangString whoShouldThisApplicationBeInstalledFor 1058 "Для кого встановити цю програму\?"/.test(body),
        'вопрос страницы — украинский');
    assert.ok(/LangString onlyForMe 1058 "Лише для &мене"/.test(body),
        'переключатель «лише для себе» — украинский');
    assert.ok(/LangString forAll 1058 "Усі, хто користується цим комп'ютером/.test(body),
        'переключатель «для всех пользователей» — украинский');
});

test('installer.nsh: общие служебные строки установки переведены', () => {
    const start = installerSrc.indexOf('!macro kallisto_uk_messages');
    const body = installerSrc.slice(start, installerSrc.indexOf('!macroend', start));
    for (const id of ['installing', 'areYouSureToUninstall', 'appClosing']) {
        assert.ok(new RegExp('LangString\\s+' + id + '\\s+1058').test(body),
            'украинская строка задана: ' + id);
    }
});

test('installer.nsh: перекрытие строк подключено в customHeader', () => {
    const start = installerSrc.indexOf('!macro customHeader');
    assert.ok(start > 0, 'есть макрос customHeader');
    const body = installerSrc.slice(start, installerSrc.indexOf('!macroend', start));
    assert.ok(/!insertmacro\s+kallisto_uk_messages/.test(body),
        'строки перекрываются в customHeader — он идёт после файла сообщений');
    // electron-builder собирает NSIS с -WX: warning о дубле строки — ошибка.
    assert.ok(/!pragma warning disable 6030/.test(body),
        'предупреждение NSIS о повторном LangString отключено');
    assert.ok(/!pragma warning enable 6030/.test(body),
        'предупреждение возвращается после перекрытия');
});

test('installer.nsh: украинская таблица MUI не дублируется', () => {
    // electron-builder сам вставляет !insertmacro MUI_LANGUAGE "Ukrainian"
    // (createAddLangsMacro по списку installerLanguages) — второй раз нельзя.
    const code = installerSrc.split('\n').filter((l) => !l.trim().startsWith(';')).join('\n');
    assert.ok(!/!insertmacro\s+MUI_LANGUAGE\s+"Ukrainian"/.test(code),
        'язык MUI вставляется только electron-builder');
    assert.ok(!/MUI_LANGDLL_LANGUAGES/.test(code),
        'список языков окна выбора остаётся штатным');
});

// ==================== 4. Приложение подхватывает язык ====================

test('chrome.js: профиль из хоста применяет язык при первом запуске', () => {
    assert.ok(/case 'profile':/.test(chromeSrc), 'действие profile обрабатывается');
    assert.ok(/function applyHostProfile/.test(chromeSrc), 'есть функция applyHostProfile');
    const start = chromeSrc.indexOf('function applyHostProfile');
    const body = chromeSrc.slice(start, chromeSrc.indexOf('function handleHostAction', start));
    assert.ok(/WBI18N\.setLang/.test(body), 'язык применяется через WBI18N.setLang');
    assert.ok(/localStorage\.getItem\('whiteboard-language'\)/.test(body),
        'выбор пользователя в приложении не перебивается');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
