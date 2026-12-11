/*
 * Автообновление (Этап 6): модуль electron/updates.js не требует Electron —
 * только node:https/fs/path/crypto — поэтому гоняется тестами напрямую.
 *
 * Проверяем чистые функции: разбор и сравнение версий, выбор установщика
 * среди ассетов релиза, безопасное имя файла, проверку контрольной суммы
 * и запрет путей вне папки загрузок. Сеть не дёргаем: downloadFile покрыт
 * интеграционно через KallistoHost.updates в desktop-режиме.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('node:crypto');

const updates = require('../electron/updates.js');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

// ==================== Версии ====================

test('parseVersion: «v1.1.8», «1.1.8», «1.1.8-beta.2» → [1,1,8]', () => {
    assert.deepStrictEqual(updates.parseVersion('v1.1.8'), [1, 1, 8]);
    assert.deepStrictEqual(updates.parseVersion('1.1.8'), [1, 1, 8]);
    assert.deepStrictEqual(updates.parseVersion('1.1.8-beta.2'), [1, 1, 8]);
    assert.deepStrictEqual(updates.parseVersion('  V2.0.0  '), [2, 0, 0]);
});

test('parseVersion: мусор → null', () => {
    assert.strictEqual(updates.parseVersion(''), null);
    assert.strictEqual(updates.parseVersion(null), null);
    assert.strictEqual(updates.parseVersion('latest'), null);
    assert.strictEqual(updates.parseVersion('1.1'), null);
});

test('compareVersions: новее/старее/равны', () => {
    assert.strictEqual(updates.compareVersions('1.1.8', '1.1.7'), 1);
    assert.strictEqual(updates.compareVersions('1.1.7', '1.1.8'), -1);
    assert.strictEqual(updates.compareVersions('1.1.8', 'v1.1.8'), 0);
    assert.strictEqual(updates.compareVersions('2.0.0', '1.99.99'), 1);
    assert.strictEqual(updates.compareVersions('1.10.0', '1.9.0'), 1);
});

test('versionFromRelease: tag_name приоритетнее name', () => {
    assert.deepStrictEqual(
        updates.versionFromRelease({ tag_name: 'v1.2.0', name: 'Kallisto 9.9.9' }),
        [1, 2, 0]);
    assert.deepStrictEqual(
        updates.versionFromRelease({ tag_name: 'not-a-version', name: 'Kallisto 1.2.0' }),
        [1, 2, 0]);
    assert.strictEqual(updates.versionFromRelease(null), null);
});

// ==================== Выбор установщика ====================

const RELEASE = {
    tag_name: 'v1.1.8',
    name: 'Kallisto 1.1.8',
    assets: [
        { name: 'Kallisto-Setup-1.1.8.exe.blockmap', size: 100 },
        { name: 'Kallisto-Setup-1.1.8.exe.sha256', size: 91 },
        { name: 'Kallisto-Setup-1.1.8.exe', size: 129143275 }
    ]
};

test('pickInstallerAsset: точное совпадение по версии релиза', () => {
    const asset = updates.pickInstallerAsset(RELEASE, '1.1.8');
    assert(asset, 'установщик найден');
    assert.strictEqual(asset.name, 'Kallisto-Setup-1.1.8.exe');
});

test('pickInstallerAsset: .blockmap и .sha256 не считаются установщиками', () => {
    const release = {
        tag_name: 'v1.1.8',
        assets: [
            { name: 'Kallisto-Setup-1.1.8.exe.blockmap', size: 100 },
            { name: 'Kallisto-Setup-1.1.8.exe.sha256', size: 91 }
        ]
    };
    assert.strictEqual(updates.pickInstallerAsset(release, '1.1.8'), null);
});

test('pickInstallerAsset: без точного совпадения — самый новый по имени', () => {
    const release = {
        tag_name: 'v1.1.8',
        assets: [
            { name: 'Kallisto-Setup-1.1.7.exe', size: 100 },
            { name: 'Kallisto-Setup-1.1.8.exe', size: 200 },
            { name: 'other-tool.exe', size: 50 }
        ]
    };
    const asset = updates.pickInstallerAsset(release, '1.1.8');
    assert.strictEqual(asset.name, 'Kallisto-Setup-1.1.8.exe');
});

test('pickInstallerAsset: pending-ассеты игнорируются', () => {
    const release = {
        tag_name: 'v1.1.8',
        assets: [
            { name: 'Kallisto-Setup-1.1.8.exe', size: 100, state: 'pending' },
            { name: 'Kallisto-Setup-1.1.7.exe', size: 90 }
        ]
    };
    const asset = updates.pickInstallerAsset(release, '1.1.8');
    assert.strictEqual(asset.name, 'Kallisto-Setup-1.1.7.exe');
});

test('pickInstallerAsset: пустой релиз → null', () => {
    assert.strictEqual(updates.pickInstallerAsset({ assets: [] }, '1.1.8'), null);
    assert.strictEqual(updates.pickInstallerAsset(null, '1.1.8'), null);
});

test('assetVersion и safeInstallerName: только Kallisto-Setup-<числа>.exe', () => {
    assert.strictEqual(updates.assetVersion('Kallisto-Setup-1.1.8.exe'), '1.1.8');
    assert.strictEqual(updates.assetVersion('Kallisto-Setup-1.1.8.exe.sha256'), null);
    assert.strictEqual(updates.safeInstallerName('Kallisto-Setup-1.1.8.exe'), 'Kallisto-Setup-1.1.8.exe');
    assert.strictEqual(updates.safeInstallerName('../../evil.exe'), '');
    assert.strictEqual(updates.safeInstallerName('Kallisto-Setup-1.1.8.exe.exe'), '');
});

// ==================== Контрольная сумма ====================

test('verifyChecksum: совпадение → hex, несовпадение → code checksum', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-updates-'));
    try {
        const file = path.join(dir, 'file.exe');
        fs.writeFileSync(file, 'kallisto-test-bytes', 'utf8');
        const hex = createHash('sha256').update('kallisto-test-bytes').digest('hex');

        const ok = await updates.verifyChecksum(file, hex + '  file.exe\n');
        assert.strictEqual(ok, hex, 'совпадение вернуло hex');

        // Формат сайдкара GitHub: «<hex>  <имя>», регистр не важен.
        const ok2 = await updates.verifyChecksum(file, hex.toUpperCase() + '  file.exe');
        assert.strictEqual(ok2, hex, 'регистр hex не важен');

        await assert.rejects(
            () => updates.verifyChecksum(file, '0'.repeat(64) + '  file.exe'),
            (error) => error.code === 'checksum');

        // Пустой/нестандартный текст — проверка пропускается.
        assert.strictEqual(await updates.verifyChecksum(file, ''), null);
        assert.strictEqual(await updates.verifyChecksum(file, null), null);
        assert.strictEqual(await updates.verifyChecksum(file, 'мусор'), null);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ==================== Папка загрузок ====================

test('isInstallerInDir: внутри папки — да, снаружи и «..» — нет', () => {
    const dir = path.join(os.tmpdir(), 'kallisto-updates-dir');
    assert(updates.isInstallerInDir(path.join(dir, 'Kallisto-Setup-1.1.8.exe'), dir), 'внутри — да');
    assert(!updates.isInstallerInDir(path.join(dir, '..', 'x.exe'), dir), '«..» — нет');
    assert(updates.isInstallerInDir(path.join(dir, 'sub', 'x.exe'), dir), 'подпапка внутри dir — да');
    assert(!updates.isInstallerInDir('C:\\Windows\\system32\\x.exe', dir), 'абсолютный чужой путь — нет');
    assert(!updates.isInstallerInDir(path.join(dir, 'x.txt'), dir), 'не .exe — нет');
    assert(!updates.isInstallerInDir('', dir), 'пусто — нет');
});

// ==================== Запуск ====================

(async () => {
    for (const t of tests) {
        try {
            await t.fn();
            passed++;
            console.log('  ✓ ' + t.name);
        } catch (error) {
            failed++;
            console.log('  ✗ ' + t.name + '\n      ' + error.message);
        }
    }
    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    process.exit(failed ? 1 : 0);
})();
