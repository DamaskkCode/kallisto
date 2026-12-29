/*
 * Браузерное автообновление: update-core.js — чистые функции проверки
 * релиза GitHub без DOM и сети. Те же правила, что в electron/updates.js:
 * разбор версий и меток kallisto-version/build, сравнение, выбор установщика
 * и безопасное имя файла. Модуль UMD: должен работать и как CommonJS, и как
 * глобальный window.WBUpdateCore в браузере.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const core = require('../update-core.js');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

// ==================== Версии ====================

test('parseVersion: «v1.2.3», «1.2.3», «1.2.3-beta.1» → [1,2,3]', () => {
    assert.deepStrictEqual(core.parseVersion('v1.2.3'), [1, 2, 3]);
    assert.deepStrictEqual(core.parseVersion('1.2.3'), [1, 2, 3]);
    assert.deepStrictEqual(core.parseVersion('1.2.3-beta.1'), [1, 2, 3]);
    assert.deepStrictEqual(core.parseVersion(' 2.0.0 '), [2, 0, 0]);
    assert.deepStrictEqual(core.parseVersion([1, 2, 3]), [1, 2, 3]);
});

test('parseVersion: мусор и неполные значения → null', () => {
    assert.strictEqual(core.parseVersion(''), null);
    assert.strictEqual(core.parseVersion(null), null);
    assert.strictEqual(core.parseVersion('1.2'), null);
    assert.strictEqual(core.parseVersion('abc'), null);
    assert.strictEqual(core.parseVersion([1, 2]), null);
    assert.strictEqual(core.parseVersion([1, -2, 3]), null);
});

test('compareVersions: больше/меньше/равно', () => {
    assert(core.compareVersions('1.2.4', '1.2.3') > 0);
    assert(core.compareVersions('1.2.3', '1.2.4') < 0);
    assert(core.compareVersions('2.0.0', '1.9.9') > 0);
    assert.strictEqual(core.compareVersions('v1.2.3', '1.2.3'), 0);
    assert.strictEqual(core.compareVersions('1.1', '1.2.3'), 0);
});

test('parseBuild: целое >= 1, иначе 0', () => {
    assert.strictEqual(core.parseBuild(2), 2);
    assert.strictEqual(core.parseBuild('3'), 3);
    assert.strictEqual(core.parseBuild(' 4 '), 4);
    assert.strictEqual(core.parseBuild(0), 0);
    assert.strictEqual(core.parseBuild(-1), 0);
    assert.strictEqual(core.parseBuild('1.5'), 0);
    assert.strictEqual(core.parseBuild('abc'), 0);
    assert.strictEqual(core.parseBuild(null), 0);
});

test('releaseMarker: читает служебную метку из описания релиза', () => {
    const release = { body: 'Текст\n<!-- kallisto-version:1.2.4 -->\n<!-- kallisto-build: 7 -->' };
    assert.strictEqual(core.releaseMarker(release, 'version'), '1.2.4');
    assert.strictEqual(core.releaseMarker(release, 'build'), '7');
    assert.strictEqual(core.releaseBuild(release), 7);
    assert.strictEqual(core.releaseMarker({ body: 'без меток' }, 'build'), '');
    assert.strictEqual(core.releaseMarker(null, 'build'), '');
});

test('versionFromRelease: метка → tag_name → name', () => {
    assert.deepStrictEqual(core.versionFromRelease({
        body: '<!-- kallisto-version:1.4.0 -->',
        tag_name: 'v9.9.9',
        name: 'Kallisto 9.9.9'
    }), [1, 4, 0]);
    assert.deepStrictEqual(core.versionFromRelease({
        body: '',
        tag_name: 'v1.3.0',
        name: ''
    }), [1, 3, 0]);
    assert.deepStrictEqual(core.versionFromRelease({
        body: '',
        tag_name: 'release',
        name: 'Kallisto 1.5.2'
    }), [1, 5, 2]);
    assert.strictEqual(core.versionFromRelease({ body: '', tag_name: 'x', name: 'y' }), null);
    assert.strictEqual(core.versionFromRelease(null), null);
});

test('isUpdateAvailable: новая версия или та же версия с большей сборкой', () => {
    assert.strictEqual(core.isUpdateAvailable('1.2.4', '1.2.3', 0, 0), true);
    assert.strictEqual(core.isUpdateAvailable('1.2.3', '1.2.3', 0, 0), false);
    assert.strictEqual(core.isUpdateAvailable('1.2.3', '1.2.3', 2, 1), true);
    assert.strictEqual(core.isUpdateAvailable('1.2.3', '1.2.3', 1, 1), false);
    assert.strictEqual(core.isUpdateAvailable('1.2.3', '1.2.3', 0, 1), false);
    assert.strictEqual(core.isUpdateAvailable('1.2.2', '1.2.3', 9, 1), false);
});

test('assetVersion и safeInstallerName', () => {
    assert.strictEqual(core.assetVersion('Kallisto-Setup-1.2.3.exe'), '1.2.3');
    assert.strictEqual(core.assetVersion('Kallisto-Setup-1.2.3.exe.blockmap'), null);
    assert.strictEqual(core.safeInstallerName('Kallisto-Setup-1.2.3.exe'), 'Kallisto-Setup-1.2.3.exe');
    assert.strictEqual(core.safeInstallerName('../evil.exe'), '');
    assert.strictEqual(core.safeInstallerName('Kallisto-Setup-1.exe'), 'Kallisto-Setup-1.exe');
});

test('pickInstallerAsset: точное совпадение версии, иначе самый новый .exe', () => {
    const release = {
        assets: [
            { name: 'Kallisto-Setup-1.2.4.exe', size: 10, browser_download_url: 'https://github.com/x/1.2.4.exe' },
            { name: 'Kallisto-Setup-1.2.3.exe', size: 9, browser_download_url: 'https://github.com/x/1.2.3.exe' },
            { name: 'Kallisto-Setup-1.2.5.exe.blockmap', size: 1 },
            { name: 'Kallisto-Setup-1.2.6.exe', state: 'pending', size: 11 }
        ]
    };
    assert.strictEqual(core.pickInstallerAsset(release, '1.2.3').name, 'Kallisto-Setup-1.2.3.exe');
    assert.strictEqual(core.pickInstallerAsset(release, '9.9.9').name, 'Kallisto-Setup-1.2.4.exe');
    assert.strictEqual(core.pickInstallerAsset({ assets: [] }, '1.2.3'), null);
    assert.strictEqual(core.pickInstallerAsset(null, '1.2.3'), null);
});

test('UMD: в окружении без module модуль выставляет window.WBUpdateCore', () => {
    const sandbox = {};
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const source = fs.readFileSync(path.join(ROOT, 'update-core.js'), 'utf8');
    new vm.Script(source).runInContext(sandbox);
    assert(sandbox.WBUpdateCore, 'WBUpdateCore объявлен');
    assert.strictEqual(typeof sandbox.WBUpdateCore.versionFromRelease, 'function');
    // Массив из другого vm-контекста: сравниваем по значению, не по прототипу.
    assert.strictEqual(JSON.stringify(sandbox.WBUpdateCore.parseVersion('v3.1.4')), '[3,1,4]');
});

// ==================== Запуск ====================

for (const t of tests) {
    try {
        t.fn();
        passed++;
        console.log('  ✓ ' + t.name);
    } catch (error) {
        failed++;
        console.log('  ✗ ' + t.name + '\n      ' + error.message);
    }
}

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
