/*
 * Миграция профиля Kallisto → Mirvella (electron/paths.js).
 *
 * 1. Только старый %APPDATA%\Kallisto — переносится в %APPDATA%\Mirvella целиком.
 * 2. Оба каталога есть — недостающие файлы докладываются, существующие в новом
 *    не перетираются, settings.json объединяется (новые значения важнее).
 * 3. Старого каталога нет — ничего не происходит.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const paths = require(path.join(__dirname, '..', 'electron', 'paths.js'));

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

function tempRoot(tag) {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'mirvella-migrate-' + tag + '-'));
}

test('migrateLegacyProfile экспортируется', () => {
    assert.strictEqual(typeof paths.migrateLegacyProfile, 'function');
});

test('только старый профиль: переносится целиком вместе с файлами', () => {
    const root = tempRoot('only-old');
    const legacy = path.join(root, 'Kallisto');
    const target = path.join(root, 'Mirvella');
    fs.mkdirSync(path.join(legacy, 'backups'), { recursive: true });
    fs.writeFileSync(path.join(legacy, 'settings.json'), '{"language":"ru","theme":"dark"}');
    fs.writeFileSync(path.join(legacy, 'backups', 'board.json'), '{"id":"b1"}');

    assert.strictEqual(paths.migrateLegacyProfile(legacy, target), true);
    assert.ok(fs.existsSync(path.join(target, 'settings.json')), 'settings.json перенесён');
    assert.ok(fs.existsSync(path.join(target, 'backups', 'board.json')), 'бэкапы перенесены');
    assert.ok(!fs.existsSync(legacy), 'старый каталог перемещён, а не оставлен дублем');
});

test('оба профиля: новый не перетирается, недостающее докладывается, settings сливаются', () => {
    const root = tempRoot('both');
    const legacy = path.join(root, 'Kallisto');
    const target = path.join(root, 'Mirvella');
    fs.mkdirSync(path.join(legacy, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(target, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(legacy, 'settings.json'), JSON.stringify({ language: 'uk', theme: 'light', autoUpdate: true }));
    fs.writeFileSync(path.join(target, 'settings.json'), JSON.stringify({ language: 'en', autoUpdate: false }));
    fs.writeFileSync(path.join(legacy, 'logs', 'old.log'), 'old');
    fs.writeFileSync(path.join(target, 'logs', 'new.log'), 'new');
    fs.writeFileSync(path.join(target, 'marker.txt'), 'keep');

    assert.strictEqual(paths.migrateLegacyProfile(legacy, target), true);
    assert.strictEqual(fs.readFileSync(path.join(target, 'marker.txt'), 'utf8'), 'keep');
    assert.strictEqual(fs.readFileSync(path.join(target, 'logs', 'new.log'), 'utf8'), 'new', 'существующий лог не перетёрт');
    assert.strictEqual(fs.readFileSync(path.join(target, 'logs', 'old.log'), 'utf8'), 'old', 'старый лог докладывается');
    const merged = JSON.parse(fs.readFileSync(path.join(target, 'settings.json'), 'utf8'));
    assert.strictEqual(merged.language, 'en', 'новое значение языка важнее');
    assert.strictEqual(merged.autoUpdate, false, 'новое значение автообновления важнее');
    assert.strictEqual(merged.theme, 'light', 'недостающий ключ взят из старого профиля');
});

test('старого профиля нет: false, новый не создаётся', () => {
    const root = tempRoot('none');
    const legacy = path.join(root, 'Kallisto');
    const target = path.join(root, 'Mirvella');
    assert.strictEqual(paths.migrateLegacyProfile(legacy, target), false);
    assert.ok(!fs.existsSync(target));
});

test('главный процесс переключает профиль на Mirvella и читает старую переменную окружения', () => {
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
    assert.ok(/MIRVELLA_USER_DATA_DIR/.test(mainSrc), 'новая переменная окружения');
    assert.ok(/KALLISTO_USER_DATA_DIR/.test(mainSrc), 'старая переменная читается как fallback');
    assert.ok(/app\.getPath\('appData'\),\s*'Mirvella'/.test(mainSrc), 'профиль в %APPDATA%\\Mirvella');
    assert.ok(/LEGACY_USER_DATA_DIR\s*=\s*USER_DATA_OVERRIDE[\s\S]{0,120}path\.join\(path\.dirname\(USER_DATA_DIR\),\s*'Kallisto'\)/.test(mainSrc), 'при переопределённом профиле старый Kallisto берётся рядом с ним');
    assert.ok(/migrateLegacyProfile\(LEGACY_USER_DATA_DIR,\s*USER_DATA_DIR\)/.test(mainSrc), 'миграция из %APPDATA%\\Kallisto вызвана до готовности');
    const host = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
    assert.ok(/exposeInMainWorld\(\s*'MirvellaHost'/.test(host), 'мост называется MirvellaHost');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
