/*
 * Путь папки зеркала Folders в desktop-версии (electron/mirror-path.js).
 * Тест закрывает регресс: в Electron подпапка `Folders` внутри выбранного
 * корня проекта не создавалась, а проверка существования зеркала идёт до первой
 * записи — из-за этого на чистой машине зеркало навсегда оставалось в статусе
 * «приостановлена». Плюс второе правило: если выбрана сама папка `Folders`,
 * внутри неё не появляется вторая `Folders` (как в браузерной версии).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mirror = require('../electron/mirror-path.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

function tempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-mirror-'));
}

test('корень проекта: зеркало живёт в подпапке Folders', () => {
    const root = tempDir();
    const expected = path.join(root, 'Folders');
    assert.strictEqual(mirror.resolveMirrorDir(root), expected);
});

test('корень проекта со слешем на конце: тот же путь', () => {
    const root = tempDir();
    assert.strictEqual(mirror.resolveMirrorDir(root + path.sep), path.join(root, 'Folders'));
});

test('выбрана сама папка Folders: второй Folders не появляется', () => {
    const root = tempDir();
    const folders = path.join(root, 'Folders');
    fs.mkdirSync(folders);
    assert.strictEqual(mirror.resolveMirrorDir(folders), folders);
});

test('имя Folders не зависит от регистра', () => {
    const root = tempDir();
    const lower = path.join(root, 'folders');
    fs.mkdirSync(lower);
    assert.strictEqual(mirror.resolveMirrorDir(lower), lower);
});

test('регресс: зеркало создаётся в чистой папке (иначе статус «приостановлена»)', () => {
    const root = tempDir();
    const target = mirror.ensureMirrorDir(root);
    assert.strictEqual(target, path.join(root, 'Folders'));
    assert.ok(fs.existsSync(target), 'папка Folders создана');
    assert.ok(fs.statSync(target).isDirectory(), 'это папка');
});

test('регресс: повторный запуск не ломает уже созданное зеркало', () => {
    const root = tempDir();
    mirror.ensureMirrorDir(root);
    const again = mirror.ensureMirrorDir(root);
    assert.strictEqual(again, path.join(root, 'Folders'));
    assert.ok(fs.existsSync(again));
});

test('выбрана папка Folders: создаём её, но не Folders внутри Folders', () => {
    const root = tempDir();
    const folders = path.join(root, 'Folders');
    const target = mirror.ensureMirrorDir(folders);
    assert.strictEqual(target, folders);
    assert.ok(fs.existsSync(folders), 'папка на месте');
    assert.ok(!fs.existsSync(path.join(folders, 'Folders')), 'второй Folders не создан');
});

test('пустой путь: зеркало не вычисляется', () => {
    assert.strictEqual(mirror.resolveMirrorDir(''), '');
    assert.strictEqual(mirror.resolveMirrorDir(null), '');
    assert.strictEqual(mirror.ensureMirrorDir(''), '');
});

test('путь внутри зеркала — разрешён', () => {
    const root = tempDir();
    const mirrorRoot = path.join(root, 'Folders');
    assert.ok(mirror.isInsideMirror(mirrorRoot, mirrorRoot), 'сам корень');
    assert.ok(mirror.isInsideMirror(mirrorRoot, path.join(mirrorRoot, 'Доска.json')), 'файл доски');
    assert.ok(mirror.isInsideMirror(mirrorRoot, path.join(mirrorRoot, 'media', 'clip.mp4')), 'файл медиа');
});

test('путь вне зеркала — запрещён (ТЗ: fs.* только в выбранной папке)', () => {
    const root = tempDir();
    const mirrorRoot = path.join(root, 'Folders');
    assert.ok(!mirror.isInsideMirror(mirrorRoot, path.join(root, 'Профиль', 'settings.json')),
        'соседняя папка');
    assert.ok(!mirror.isInsideMirror(mirrorRoot, 'C:\\Windows\\System32\\drivers\\etc\\hosts'),
        'системный файл');
    assert.ok(!mirror.isInsideMirror(mirrorRoot, path.join(mirrorRoot, '..', 'Обойти', 'файл.txt')),
        'выход вверх через ..');
    assert.ok(!mirror.isInsideMirror(mirrorRoot, path.join(mirrorRoot, '..Folders2', 'x.txt')),
        'папка с похожим именем');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
