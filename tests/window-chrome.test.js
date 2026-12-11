/*
 * Оформление окна и режим презентации (этапы 1, 3, 8).
 *
 * Здесь собраны четыре жалобы с приёмки 1.0.1, каждая из которых — реальный
 * дефект, а не «косметика»:
 *
 * 1. Пункты меню «Папка профиля / исходный код / журналы» открывали проводник,
 *    а поверх него показывали окно с текстом «[object Promise]»: результат
 *    shell.openPath (Promise) использовался как строка ошибки.
 * 2. Заголовок окна и полоса меню оставались светлыми при тёмной теме доски —
 *    их рисует Windows, CSS на них не действует.
 * 3. Установщик не давал выбрать корень диска (`D:\`): NSIS по умолчанию это
 *    запрещает, хотя electron-builder всё равно добавляет подпапку KallistoBoard.
 * 4. Режим презентации оставлял панель задач и полосу меню: HTML-полный экран
 *    растягивает страницу только внутри окна.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const chromeSrc = fs.readFileSync(path.join(ROOT, 'chrome.js'), 'utf8');
const installerSrc = fs.readFileSync(path.join(ROOT, 'build', 'installer.nsh'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

/** Тело функции main.js по имени (до следующей функции верхнего уровня). */
function mainFunction(name) {
    const start = mainSrc.indexOf('function ' + name);
    assert.ok(start >= 0, 'в main.js есть функция ' + name);
    const rest = mainSrc.slice(start + 10);
    const next = rest.search(/\nfunction\s|\n\/\/ ={4,}/);
    return next > 0 ? rest.slice(0, next) : rest;
}

// ==================== 1. Диалоги меню ====================

test('main: openFolder дожидается shell.openPath (нет «[object Promise]»)', () => {
    const body = mainFunction('openFolder');
    assert.ok(/await\s+shell\.openPath\(/.test(body), 'shell.openPath ожидается через await');
    assert.ok(!/(const|let|var)\s+err\s*=\s*shell\.openPath\(/.test(body),
        'результат Promise не присваивается напрямую');
    assert.ok(/dialog\.showMessageBox/.test(body), 'при настоящей ошибке показывается окно');
});

test('main: пункты «Папка профиля», «Исходный код» и «Журналы» используют openFolder', () => {
    for (const folder of ['USER_DATA_DIR', 'APP_ROOT', 'LOGS_DIR']) {
        assert.ok(new RegExp('openFolder\\(\\s*' + folder).test(mainSrc),
            'пункт меню открывает ' + folder + ' через openFolder');
    }
});

// ==================== 2. Тема системной рамки ====================

test('main: системная рамка перекрашивается под тему доски', () => {
    assert.ok(/nativeTheme/.test(mainSrc.split('\n')[6] || mainSrc.slice(0, 400)),
        'nativeTheme импортируется из electron');
    assert.ok(/function applyNativeTheme/.test(mainSrc), 'есть отдельная функция темы окна');
    const body = mainFunction('applyNativeTheme');
    assert.ok(/nativeTheme\.themeSource\s*=/.test(body), 'выставляется themeSource');
    assert.ok(/theme\s*===\s*'light'\s*\?\s*'light'\s*:\s*'dark'/.test(body),
        'светлая тема — светлая рамка, остальные — тёмная');
});

test('main: тема окна берётся при старте и обновляется при переключении', () => {
    const ready = mainSrc.slice(mainSrc.indexOf('app.whenReady()'));
    assert.ok(/applyNativeTheme\(\)/.test(ready.slice(0, ready.indexOf('createWindow()'))),
        'тема применяется до создания окна');
    const setSetting = mainSrc.slice(mainSrc.indexOf("ipcMain.on('host:set-setting'"));
    assert.ok(/key === 'theme'\)\s*applyNativeTheme\(\)|key === 'theme'\)\s*\{\s*applyNativeTheme\(\)/.test(setSetting),
        'при смене темы рамка обновляется');
});

// ==================== 3. Установщик: корень диска ====================

test('установщик: корень диска разрешён, подпапка остаётся', () => {
    assert.ok(/^AllowRootDirInstall\s+true/m.test(installerSrc),
        'AllowRootDirInstall true (иначе D:\\ выбрать нельзя)');
    assert.ok(/!define\s+APP_FILENAME\s+"KallistoBoard"/.test(installerSrc),
        'подпапка KallistoBoard по-прежнему определяется');
    // Корень диска не попадает в $INSTDIR: electron-builder добавляет подпапку
    // в instFilesPre, поэтому удаление выполняется только внутри неё.
    assert.ok(/instFilesPre/.test(installerSrc), 'в комментарии зафиксирован механизм подпапки');
});

// ==================== 4. Режим презентации ====================

test('main: презентация ставит полноэкранное окно и убирает полосу меню', () => {
    assert.ok(/ipcMain\.on\(\s*'host:set-presentation'/.test(mainSrc), 'канал host:set-presentation есть');
    const start = mainSrc.indexOf("ipcMain.on('host:set-presentation'");
    const block = mainSrc.slice(start, start + 900);
    assert.ok(/win\.setFullScreen\(on\)/.test(block), 'окно переводится в полный экран');
    assert.ok(/win\.setMenuBarVisibility\(!on\)/.test(block), 'полоса меню скрывается вместе с режимом');
    assert.ok(/BrowserWindow\.fromWebContents/.test(block), 'окно берётся по отправителю запроса');
});

test('main: выход из полного экрана возвращает меню и сообщает рендереру', () => {
    assert.ok(/on\(\s*'leave-full-screen'/.test(mainSrc), 'обработчик leave-full-screen есть');
    const start = mainSrc.indexOf("win.on('leave-full-screen'");
    const block = mainSrc.slice(start, start + 500);
    assert.ok(/setMenuBarVisibility\(true\)/.test(block), 'полоса меню возвращается');
    assert.ok(/action:\s*'presentation-exit'/.test(block), 'рендерер получает сигнал выхода из режима');
});

test('preload: setPresentation отправляет запрос в main', () => {
    assert.ok(/setPresentation:\s*\(on\)/.test(preloadSrc), 'метод setPresentation опубликован');
    assert.ok(/send\(\s*'host:set-presentation'/.test(preloadSrc), 'запрос уходит по IPC');
});

test('app.js: презентация идёт через хост, с запасным HTML-полным экраном', () => {
    assert.ok(/function requestHostPresentation/.test(appSrc), 'есть запрос к хосту');
    const host = appSrc.slice(appSrc.indexOf('function requestHostPresentation'));
    assert.ok(/host\.setPresentation\(on\)/.test(host.slice(0, 600)), 'вызывается host.setPresentation');
    const mode = appSrc.slice(appSrc.indexOf('function setPresentationMode'));
    const body = mode.slice(0, mode.indexOf('function togglePresentationMode'));
    assert.ok(/if\s*\(!requestHostPresentation\(true\)\)/.test(body),
        'HTML-полный экран остаётся запасным путём для браузера');
    assert.ok(/document\.documentElement\.requestFullscreen/.test(body), 'браузерный фолбэк сохранён');
});

test('app.js: выход из полного экрана выключает режим презентации', () => {
    const start = appSrc.indexOf("window.addEventListener('kallisto-menu'");
    assert.ok(start > 0, 'рендерер слушает сообщения хоста');
    const block = appSrc.slice(start, start + 400);
    assert.ok(/presentation-exit/.test(block), 'обрабатывается presentation-exit');
    assert.ok(/setPresentationMode\(false\)/.test(block), 'режим выключается');
});

// ==================== 5. Frameless-рамка: кнопки окна и меню «⋮» ====================

test('chrome.js: кнопки окна зовут отдельные методы хоста, а не меню', () => {
    assert.ok(/minimizeWindow/.test(chromeSrc), 'свернуть — minimizeWindow');
    assert.ok(/toggleMaximizeWindow/.test(chromeSrc), 'развернуть — toggleMaximizeWindow');
    assert.ok(/closeWindow/.test(chromeSrc), 'закрыть — closeWindow');
    // Раньше кнопки слали menu('minimize'|'maximize'|'close'), а диспетчер меню
    // таких действий не знал: кнопки просто ничего не делали.
    assert.ok(!/doAction\('(minimize|maximize|close)'\)/.test(chromeSrc),
        'кнопки окна не идут через диспетчер меню');
    // У диспетчера на всякий случай появились эти действия.
    assert.ok(/case 'minimize':/.test(mainSrc), 'диспетчер знает minimize');
    assert.ok(/case 'maximize':/.test(mainSrc), 'диспетчер знает maximize');
    assert.ok(/case 'close':/.test(mainSrc), 'диспетчер знает close');
});

test('chrome.js: сообщения главного процесса превращаются в «kallisto-menu»', () => {
    // Страницы слушают DOM-событие «kallisto-menu», но никто его не
    // выбрасывал: «О программе», «Новая доска» и выход из презентации до
    // страниц не доходили.
    assert.ok(/onHostMessage/.test(chromeSrc), 'есть подписка на сообщения хоста');
    assert.ok(/CustomEvent\('kallisto-menu'/.test(chromeSrc),
        'выбрасывается событие kallisto-menu');
});

test('chrome.js: колонка «Вид» убрана из меню целиком', () => {
    const start = chromeSrc.indexOf('const MENU = [');
    assert.ok(start > 0, 'в chrome.js есть структура меню');
    const block = chromeSrc.slice(start, chromeSrc.indexOf('];', start));
    const titles = [...block.matchAll(/title:\s*(null|'[^']*')/g)].map(m => m[1]);
    assert.strictEqual(titles.length, 2, 'в меню две колонки');
    assert.ok(titles.includes("'Файл'"), 'у колонки «Файл» заголовок есть');
    assert.ok(titles.includes("'Справка'"), 'у колонки «Справка» заголовок есть');
    // Ни зума, ни переключения темы в меню быть не должно: они живут в
    // самом интерфейсе (кнопки зума в углу холста и кнопка темы в шапке).
    for (const action of ['zoom-in', 'zoom-out', 'zoom-reset', 'theme-toggle']) {
        assert.ok(block.indexOf("'" + action + "'") < 0, 'в меню нет действия ' + action);
    }
});

test('main: в нативном меню больше нет группы «Вид»', () => {
    // Группа «Вид» в скрытом системном меню убрана: зум живёт в углу холста,
    // тема — в шапке. В меню остались «Файл» и «Справка».
    const start = mainSrc.indexOf('const template = [');
    assert.ok(start > 0, 'в main.js есть шаблон нативного меню');
    const block = mainSrc.slice(start, mainSrc.indexOf('];', start));
    const labels = [...block.matchAll(/label:\s*I\.(\w+)/g)].map(m => m[1]);
    assert.ok(labels.includes('File'), 'в меню есть колонка «Файл»');
    assert.ok(labels.includes('Help'), 'в меню есть колонка «Справка»');
    for (const gone of ['View', 'ZoomIn', 'ZoomOut', 'ZoomReset', 'Theme']) {
        assert.ok(!labels.includes(gone), 'в меню больше нет пункта ' + gone);
    }
    // Подписи группы «Вид» убраны и из словаря меню — иначе они остались бы
    // мёртвым кодом.
    const i18n = mainSrc.slice(mainSrc.indexOf('const MENU_I18N'));
    for (const gone of ['View:', 'Zoom:', 'ZoomIn:', 'ZoomOut:', 'ZoomReset:', 'Theme:']) {
        assert.ok(i18n.indexOf(gone) < 0, 'в словаре меню больше нет ключа ' + gone);
    }
});

test('main: рамке сообщается состояние окна (развёрнуто или нет)', () => {
    assert.ok(/function sendWindowState/.test(mainSrc), 'есть функция sendWindowState');
    assert.ok(/action:\s*'window-state'/.test(mainSrc), 'сообщается действие window-state');
    assert.ok(/win\.on\('maximize'/.test(mainSrc), 'слушаем maximize');
    assert.ok(/win\.on\('unmaximize'/.test(mainSrc), 'слушаем unmaximize');
    assert.ok(/updateMaxButton/.test(chromeSrc), 'рамка обновляет кнопку «развернуть»');
});

test('chrome.js: подписи меню переводятся, а меню пересобирается при смене языка', () => {
    assert.ok(/wb:languagechange/.test(chromeSrc), 'есть реакция на смену языка');
    const start = chromeSrc.indexOf('const MENU = [');
    const block = chromeSrc.slice(start, chromeSrc.indexOf('];', start));
    const labels = [...block.matchAll(/label:\s*'([^']*)'/g)].map(m => m[1]);
    assert.ok(labels.length >= 8, 'в меню есть подписи пунктов');
    // Подписи — русские исходники, по ним ищется перевод в словаре.
    assert.ok(labels.includes('Экспорт архива'), 'подписи меню — ключи словаря');
    // «Новая доска» убрана из верхнего меню по просьбе пользователя: создание
    // доски живёт на рабочем столе, а не в выпадающем меню.
    assert.ok(!labels.includes('Новая доска'), 'в меню нет пункта «Новая доска»');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
