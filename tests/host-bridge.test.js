/*
 * Хост-мост Electron (Этап 1.2). Preload работает в sandbox: в нём модуль
 * `electron` отдаёт только API рендерера, и `app` не определён (проверено на
 * Electron 45.4.1: app.getVersion() бросает TypeError). Если preload брал
 * версию и папку профиля прямо из `app`, исключение возникало при построении
 * объекта — до exposeInMainWorld, — и `window.KallistoHost` не появлялся вовсе:
 * desktop-режим молча выключался (без зеркала, архивов, меню и настроек).
 *
 * Тест-страж проверяет исходник preload и main: главный процесс недоступен из
 * preload, а сведения о хосте приходят через IPC.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ELECTRON_DIR = path.join(__dirname, '..', 'electron');
const preloadSrc = fs.readFileSync(path.join(ELECTRON_DIR, 'preload.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(ELECTRON_DIR, 'main.js'), 'utf8');

// Проверяем код, а не комментарии: в preload объясняется, почему app недоступен.
function withoutComments(src) {
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}
const preloadCode = withoutComments(preloadSrc);

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

test('preload не берёт `app` из electron (в sandbox его нет)', () => {
    const requireLine = preloadCode.match(/require\(['"]electron['"]\)/);
    assert.ok(requireLine, 'preload требует electron');
    const destructuring = preloadCode.match(/const\s*\{([^}]*)\}\s*=\s*require\(['"]electron['"]\)/);
    assert.ok(destructuring, 'electron разбирается через деструктуризацию');
    const names = destructuring[1].split(',').map((part) => part.trim()).filter(Boolean);
    assert.ok(!names.includes('app'), 'модуль app не импортируется: ' + names.join(', '));
});

test('preload не обращается к app.getVersion/app.getPath', () => {
    assert.ok(!/app\.getVersion/.test(preloadCode), 'app.getVersion не используется');
    assert.ok(!/app\.getPath/.test(preloadCode), 'app.getPath не используется');
});

test('preload отдаёт версию из сведений о хосте', () => {
    assert.ok(/sendSync\(['"]host:info['"]\)/.test(preloadCode), 'сведения о хосте берутся через sendSync');
    assert.ok(/version:\s*HOST_INFO\.version/.test(preloadCode), 'версия — из HOST_INFO');
    assert.ok(/dataDir:\s*\(\)\s*=>\s*HOST_INFO\.userData/.test(preloadCode), 'папка профиля — из HOST_INFO');
});

test('preload публикует KallistoHost', () => {
    assert.ok(/exposeInMainWorld\(\s*['"]KallistoHost['"]/.test(preloadCode), 'KallistoHost публикуется');
    assert.ok(/isDesktop:\s*true/.test(preloadCode), 'isDesktop помечен');
});

test('main отвечает на host:info версией и папкой профиля', () => {
    assert.ok(/ipcMain\.on\(\s*['"]host:info['"]/.test(mainSrc), 'обработчик host:info есть');
    assert.ok(/version:\s*app\.getVersion\(\)/.test(mainSrc), 'версия из app.getVersion()');
    assert.ok(/userData:\s*USER_DATA_DIR/.test(mainSrc), 'папка профиля — USER_DATA_DIR');
});

test('main: sandbox, contextIsolation и nodeIntegration (инвариант безопасности)', () => {
    assert.ok(/sandbox:\s*true/.test(mainSrc), 'sandbox включён');
    assert.ok(/contextIsolation:\s*true/.test(mainSrc), 'contextIsolation включён');
    assert.ok(/nodeIntegration:\s*false/.test(mainSrc), 'nodeIntegration выключен');
});

test('main: пути файлового транспорта проверяются на принадлежность зеркалу', () => {
    assert.ok(/isInsideMirror/.test(mainSrc), 'используется проверка isInsideMirror');
    assert.ok(/Путь вне папки зеркала запрещён/.test(mainSrc), 'вне зеркала — отказ');
});

test('main: пункт «Сбросить» возвращает масштаб к 100 %', () => {
    assert.ok(/function resetZoomWindow/.test(mainSrc), 'есть отдельная функция сброса');
    assert.ok(/setZoomFactor\(1\)/.test(mainSrc), 'масштаб ставится в 1');
    // Прежний вариант zoomWindow(0) лишь прибавлял ноль к текущему масштабу.
    assert.ok(!/ZoomReset[^\n]*zoomWindow\(0\)/.test(mainSrc), 'zoomWindow(0) в пункте «Сбросить» больше нет');
});

test('main: «Проверить обновления» открывает «О программе», а не нативное окно', () => {
    // Действие разобрано в диспетчере dispatchMenu, а не в шаблоне меню:
    // пункт меню только вызывает dispatchMenu('check-updates').
    const start = mainSrc.indexOf("case 'check-updates':");
    assert.ok(start > 0, 'в диспетчере есть действие check-updates');
    const block = mainSrc.slice(start, start + 400);
    assert.ok(/sendMenu\('about'\)/.test(block), 'открывается диалог «О программе»');
    assert.ok(!/showMessageBox/.test(block), 'нативного окна с сообщением больше нет');
    const item = mainSrc.slice(mainSrc.indexOf('label: I.CheckUpdates'));
    assert.ok(/dispatchMenu\('check-updates'\)/.test(item.slice(0, 200)),
        'пункт меню вызывает диспетчер');
});

test('main: в меню нет опечатки в названии пункта', () => {
    assert.ok(!/Откртъ/.test(mainSrc), 'опечатка «Откртъ» убрана');
});

test('manager: пункт меню «Новая доска» обрабатывается', () => {
    const managerSrc = fs.readFileSync(path.join(ELECTRON_DIR, '..', 'manager.js'), 'utf8');
    assert.ok(/msg\.action === 'new-board'/.test(managerSrc), 'обработчик действия new-board есть');
    assert.ok(/openNewBoardDialog\(target\)/.test(managerSrc), 'открывается диалог новой доски');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
