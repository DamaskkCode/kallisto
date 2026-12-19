/*
 * Автообновление (Этап 6): модуль electron/updates.js не требует Electron —
 * только node:https/fs/path/crypto — поэтому гоняется тестами напрямую.
 *
 * Проверяем чистые функции: разбор и сравнение версий, выбор установщика
 * среди ассетов релиза, безопасное имя файла, проверку контрольной суммы,
 * запрет путей вне папки загрузок, цепочку редиректов при загрузке (через
 * внедряемый httpsGet) и запуск установщика. Сеть не дёргаем: downloadFile
 * и launchInstaller проверяются подменой сети/процесса.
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

test('parseVersion: массив [major, minor, patch] принимается', () => {
    // versionFromRelease возвращает версию массивом — compareVersions и
    // parseVersion обязаны принимать его наравне со строкой.
    assert.deepStrictEqual(updates.parseVersion([1, 1, 9]), [1, 1, 9]);
    assert.deepStrictEqual(updates.parseVersion(['1', '2', '0']), [1, 2, 0]);
    assert.strictEqual(updates.parseVersion([1, 1]), null);
    assert.strictEqual(updates.parseVersion([]), null);
    assert.strictEqual(updates.parseVersion([1, 'x', 9]), null);
});

test('compareVersions: массив из versionFromRelease (регрессия 1.1.9)', () => {
    // Баг: обработчик updates:check передавал в compareVersions массив
    // [1,1,9] вместо строки. String([1,1,9]) === "1,1,9" не парсился,
    // сравнение давало 0 — available всегда было false, и «новая версия»
    // не появлялась даже после публикации релиза.
    const latest = updates.versionFromRelease({ tag_name: 'v1.1.9' });
    assert.deepStrictEqual(latest, [1, 1, 9]);
    assert.strictEqual(updates.compareVersions(latest, '1.1.8'), 1);
    assert.strictEqual(updates.compareVersions(latest, '1.1.9'), 0);
    assert.strictEqual(updates.compareVersions(latest, '1.2.0'), -1);
    assert.strictEqual(updates.compareVersions(latest.join('.'), '1.1.8'), 1);
});

test('available: расчёт updates:check — latest 1.1.9 против установленной 1.1.8', () => {
    // Точная копия вычислений обработчика updates:check в electron/main.js:
    // сборка строки версии, выбор установщика по точному имени и флаг available.
    const release = {
        tag_name: 'v1.1.9',
        assets: [
            { name: 'Kallisto-Setup-1.1.9.exe.blockmap', size: 100 },
            { name: 'Kallisto-Setup-1.1.9.exe', size: 129157832 }
        ]
    };
    const currentVersion = '1.1.8';
    const latestVersion = updates.versionFromRelease(release);
    const latestVersionText = latestVersion ? latestVersion.join('.') : null;
    const asset = updates.pickInstallerAsset(release, latestVersionText);
    const available = latestVersionText
        ? updates.compareVersions(latestVersionText, currentVersion) > 0
        : false;
    assert.strictEqual(latestVersionText, '1.1.9');
    assert(asset && asset.name === 'Kallisto-Setup-1.1.9.exe',
        'установщик выбран по точному имени строки версии');
    assert.strictEqual(available, true, '1.1.9 новее 1.1.8 → обновляется');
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

test('releaseBuild/isUpdateAvailable: перевыпуск той же версии с новой сборкой', () => {
    // Версия 1.2.1 остаётся той же, но исправленная сборка помечается в
    // описании релиза: <!-- kallisto-build:2 -->. Установленная сборка 1
    // должна увидеть обновление, а сборка 2 — считать себя актуальной.
    assert.strictEqual(updates.releaseBuild({ body: 'Описание\n<!-- kallisto-build:2 -->\n' }), 2);
    assert.strictEqual(updates.releaseBuild({ body: 'без метки' }), 0);
    assert.strictEqual(updates.releaseBuild(null), 0);
    assert.strictEqual(updates.parseBuild('2'), 2);
    assert.strictEqual(updates.parseBuild(0), 0);
    assert.strictEqual(updates.parseBuild('abc'), 0);

    assert.strictEqual(updates.isUpdateAvailable('1.2.1', '1.2.1', 2, 0), true);
    assert.strictEqual(updates.isUpdateAvailable('1.2.1', '1.2.1', 2, 1), true);
    assert.strictEqual(updates.isUpdateAvailable('1.2.1', '1.2.1', 2, 2), false);
    assert.strictEqual(updates.isUpdateAvailable('1.2.1', '1.2.1', 1, 2), false);
    assert.strictEqual(updates.isUpdateAvailable('1.2.1', '1.2.1', 0, 0), false);
    assert.strictEqual(updates.isUpdateAvailable('1.2.2', '1.2.1', 0, 2), true);
    assert.strictEqual(updates.isUpdateAvailable('1.2.1', '1.2.2', 9, 1), false);
});

test('versionFromRelease: метка kallisto-version важнее tag_name', () => {
    // Нужна для переходного релиза-мостика: тег может быть v1.2.2, чтобы
    // старые 1.2.1 увидели обновление, а продукт остаётся 1.2.1.
    assert.deepStrictEqual(
        updates.versionFromRelease({
            tag_name: 'v1.2.2',
            body: '<!-- kallisto-version:1.2.1 -->\n<!-- kallisto-build:2 -->'
        }),
        [1, 2, 1]);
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

// ==================== Загрузка установщика ====================

/** Фейковый httpsGet: отдаёт 3xx-ответ или поток с телом. */
function fakeGetSequence(handlers) {
    const calls = [];
    const get = (target, options) => {
        calls.push({ target, options });
        const index = Math.min(calls.length - 1, handlers.length - 1);
        return Promise.resolve(handlers[index](target));
    };
    get.calls = calls;
    return get;
}

function redirectResponse(location) {
    return {
        statusCode: 302,
        headers: { location },
        resume() { /* тело редиректа не читаем */ }
    };
}

function okResponse(body) {
    const { Readable } = require('node:stream');
    const res = Readable.from([Buffer.from(body)]);
    res.statusCode = 200;
    res.headers = { 'content-length': String(Buffer.byteLength(body)) };
    return res;
}

test('downloadFile: редирект GitHub → objects, файл и прогресс (регрессия 1.1.10)', async () => {
    // Баг 1.1.10: downloadFile вызывал httpsGet с maxRedirects: 0, а httpsGet
    // сам отклонял первый 3xx («Слишком много редиректов») — загрузка
    // установщика не начиналась вовсе (прогресс замирал на 0 %).
    // Теперь 3xx возвращается в downloadFile и цепочку ведёт он.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-dl-'));
    const dest = path.join(dir, 'Kallisto-Setup-1.1.10.exe');
    const progress = [];
    const get = fakeGetSequence([
        () => redirectResponse('https://objects.githubusercontent.com/signed?token=abc'),
        () => okResponse('installer-bytes')
    ]);
    try {
        const result = await updates.downloadFile(
            'https://github.com/DamaskkCode/kallisto/releases/download/v1.1.10/Kallisto-Setup-1.1.10.exe',
            dest,
            { token: 'ghp-secret', get, onProgress: (p) => progress.push(p) }
        );
        assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'installer-bytes', 'файл записан');
        assert.strictEqual(result.size, 15, 'размер — из тела');
        assert.strictEqual(get.calls.length, 2, 'два запроса: исходный и после редиректа');
        assert.strictEqual(get.calls[0].options.returnRedirects, true, '3xx возвращается в downloadFile');
        assert.strictEqual(get.calls[0].options.token, 'ghp-secret', 'на github.com — с токеном');
        assert.strictEqual(get.calls[1].target, 'https://objects.githubusercontent.com/signed?token=abc');
        assert.strictEqual(get.calls[1].options.token, undefined,
            'на objects (подписанный адрес) — без токена');
        assert.strictEqual(progress.length > 0, true, 'прогресс сообщался');
        assert.strictEqual(progress[progress.length - 1].received, 15, 'итоговый прогресс = размер');
        assert.strictEqual(fs.existsSync(dest + '.part'), false, 'временный файл убран');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('downloadFile: цепочка редиректов ограничена, .part не остаётся', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-dl-'));
    const dest = path.join(dir, 'Kallisto-Setup-1.1.10.exe');
    const get = fakeGetSequence([() => redirectResponse('https://github.com/loop')]);
    try {
        await assert.rejects(
            () => updates.downloadFile('https://github.com/a', dest, { get }),
            (error) => error.code === 'redirect');
        assert.strictEqual(fs.existsSync(dest), false, 'файла нет');
        assert.strictEqual(fs.existsSync(dest + '.part'), false, 'временного файла нет');
        assert.strictEqual(get.calls.length, 6, 'исходный запрос + 5 редиректов');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ==================== Запуск установщика ====================

test('launchInstaller: путь, аргументы и режим запуска передаются spawn', async () => {
    // Флаги обновляются по образцу electron-updater (NsisUpdater.doInstall):
    // ['--updated', '/S', '--force-run'] плюс, последним, '/D=<папка>'.
    // Проверяем, что launchInstaller не теряет и не переупорядочивает их,
    // работает detached с игнорируемым stdio и копирует массив аргументов.
    const cp = require('node:child_process');
    const { EventEmitter } = require('events');
    const origSpawn = cp.spawn;
    let captured = null;
    cp.spawn = (file, args, options) => {
        captured = { file, args, options };
        const child = new EventEmitter();
        child.pid = 4242;
        child.unref = () => {};
        setImmediate(() => child.emit('spawn'));
        return child;
    };
    try {
        const installer = path.join(os.tmpdir(), 'kallisto-fake', 'Kallisto-Setup-1.1.10.exe');
        const args = ['--updated', '/S', '--force-run', '/D=C:\\Program Files\\Kallisto'];
        const child = await updates.launchInstaller(installer, args);
        assert.strictEqual(captured.file, installer, 'путь установщика');
        assert.deepStrictEqual(captured.args, args, 'аргументы без изменений и в том же порядке');
        assert.strictEqual(captured.options.detached, true, 'detached-процесс');
        assert.strictEqual(captured.options.stdio, 'ignore', 'stdio игнорируется');
        assert.strictEqual(captured.options.cwd, path.dirname(installer), 'cwd — папка установщика');
        assert.strictEqual(child.pid, 4242, 'разрешается после события spawn');
        // Массив копируется: изменение вызывающей стороны не влияет на spawn.
        args.push('/D=extra');
        assert.strictEqual(captured.args.length, 4, 'копия аргументов');
    } finally {
        cp.spawn = origSpawn;
    }
});

test('launchInstaller: ошибка запуска отклоняется с code spawn', async () => {
    const cp = require('node:child_process');
    const { EventEmitter } = require('events');
    const origSpawn = cp.spawn;
    cp.spawn = () => {
        const child = new EventEmitter();
        child.unref = () => {};
        setImmediate(() => child.emit('error', Object.assign(new Error('нет такого файла'), { code: 'ENOENT' })));
        return child;
    };
    try {
        await assert.rejects(
            () => updates.launchInstaller(path.join(os.tmpdir(), 'no-such.exe'), []),
            (error) => error.code === 'spawn');
    } finally {
        cp.spawn = origSpawn;
    }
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
