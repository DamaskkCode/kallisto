/*
 * Обновление (Этап 6): папка релизов downloadsUrl живёт в settings.json и
 * переживает перезапуск. Тест гоняет реальную electron/settings.js прямо через
 * require — getSettings(dir)/setSettings(dir, data) опираются на node:fs и
 * node:path, поэтому vm здесь не нужен.
 *
 * Проверяем: default null, атомарная запись и возврат пути, сохранение соседних
 * ключей, что null очищает значение, и что битый settings.json не блочит запуск.
 *
 * Важно: пустая/пробельная строка settings.js сохраняет (guard != null), поэтому
 * реальную защиту от пустяка даёт main.js normalizeSetting (value.trim()).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}
function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

// settings.js — CommonJS-модуль, требуем напрямую.
const settings = require('../electron/settings.js');

let workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-settings-'));

test('по умолчанию downloadsUrl равен null', () => {
    const s = settings.getSettings(workDir);
    assert(s.downloadsUrl === null, 'папка релизов по умолчанию пустая');
    assert(s.version === 1, 'версия схемы настроек = 1');
});

test('запись downloadsUrl атомарно и чтение назад даёт тот же путь', () => {
    const url = 'C:\\Users\\Demo\\Documents\\Kallisto Releases';
    const merged = settings.setSettings(workDir, { downloadsUrl: url });
    assert(merged.downloadsUrl === url, 'setSettings вернул установленное значение');

    // Отдельный вызов getSettings — имитация нового запуска процесса.
    const reloaded = settings.getSettings(workDir);
    assert(reloaded.downloadsUrl === url, 'путь пережил «перезапуск»');

    // Файл на диске — валидный JSON, а не temp-хвост.
    const onDisk = JSON.parse(fs.readFileSync(path.join(workDir, 'settings.json'), 'utf8'));
    assert(onDisk.downloadsUrl === url, 'settings.json содержит путь в чистом виде');

    // Атомарная запись: после rename temp-файла на диске не остаётся.
    assert(!fs.existsSync(path.join(workDir, 'settings.json.tmp')), 'temp-файл не остаётся');
});

test('сохраняет соседние ключи (foldersPath, language) вместе с downloadsUrl', () => {
    settings.setSettings(workDir, { downloadsUrl: 'D:\\Rel', foldersPath: 'D:\\Docs\\Whiteboard', language: 'ru' });
    const s = settings.getSettings(workDir);
    assert(s.downloadsUrl === 'D:\\Rel', 'downloadsUrl на месте');
    assert(s.foldersPath === 'D:\\Docs\\Whiteboard', 'foldersPath не затёрся');
    assert(s.language === 'ru', 'language не затерся');
});

test('пустое значение (null) очищает ранее заданную папку', () => {
    settings.setSettings(workDir, { downloadsUrl: 'E:\\Fresh' });
    assert(settings.getSettings(workDir).downloadsUrl === 'E:\\Fresh', 'папка задана');
    const cleared = settings.setSettings(workDir, { downloadsUrl: null });
    assert(cleared.downloadsUrl === null, 'null очищает downloadsUrl');
    assert(settings.getSettings(workDir).downloadsUrl === null, 'очищено и на диске');
});

test('битый settings.json не блочит запуск — возвращаются значения по умолчанию', () => {
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-bad-'));
    fs.writeFileSync(path.join(badDir, 'settings.json'), '{ не json', 'utf8');
    const s = settings.getSettings(badDir);
    assert(s.downloadsUrl === null, 'битый файл → дефолты, а не исключение');
    // Старый битый файл не перезаписывается.
    assert(fs.readFileSync(path.join(badDir, 'settings.json'), 'utf8') === '{ не json', 'битый файл не трогается');
    fs.rmSync(badDir, { recursive: true, force: true });
});

test('регресс: последовательные частичные записи не стирают соседние ключи', () => {
    // Настройки пишутся частями: тема, язык, геометрия окна, путь зеркала.
    // Раньше setSettings сливал только со значениями по умолчанию, поэтому
    // запись геометрии при закрытии окна стирала выбранную папку зеркала.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-partial-'));
    settings.setSettings(dir, { foldersPath: 'D:\\Docs\\Whiteboard' });
    settings.setSettings(dir, { language: 'ru' });
    settings.setSettings(dir, { window: { width: 1600, height: 900 } });
    settings.setSettings(dir, { theme: 'dark' });

    const s = settings.getSettings(dir);
    assert(s.foldersPath === 'D:\\Docs\\Whiteboard', 'путь зеркала уцелел: ' + s.foldersPath);
    assert(s.language === 'ru', 'язык уцелел: ' + s.language);
    assert(s.theme === 'dark', 'тема уцелел: ' + s.theme);
    assert(s.window.width === 1600, 'геометрия записана: ' + s.window.width);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('регресс: явный null очищает значение, а не игнорируется', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-clear-'));
    settings.setSettings(dir, { foldersPath: 'D:\\Docs\\Whiteboard', downloadsUrl: 'D:\\Rel' });
    const cleared = settings.setSettings(dir, { foldersPath: null });
    assert(cleared.foldersPath === null, 'foldersPath очищен: ' + cleared.foldersPath);
    assert(cleared.downloadsUrl === 'D:\\Rel', 'соседний ключ не задет');
    assert(settings.getSettings(dir).foldersPath === null, 'очищено и на диске');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('autoUpdate: по умолчанию выключен, сохраняется строго boolean', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kallisto-autoupdate-'));
    assert(settings.getSettings(dir).autoUpdate === false, 'дефолт false');

    settings.setSettings(dir, { autoUpdate: true });
    assert(settings.getSettings(dir).autoUpdate === true, 'включение сохранилось');

    settings.setSettings(dir, { autoUpdate: false });
    assert(settings.getSettings(dir).autoUpdate === false, 'выключение сохранилось');

    // Соседние настройки не страдают, а не-boolean не превращается в true.
    settings.setSettings(dir, { language: 'en', autoUpdate: 'yes' });
    const s = settings.getSettings(dir);
    assert(s.language === 'en', 'язык не затёрся');
    assert(s.autoUpdate === false, 'строка не считается включённой');

    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert(raw.autoUpdate === false, 'на диске именно boolean');
    fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- Запуск ----------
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
fs.rmSync(workDir, { recursive: true, force: true });
console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
