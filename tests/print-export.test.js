/*
 * Печать из диалога экспорта (сборка 1.0.7).
 *
 * Дефект с приёмки 1.0.6: кнопка «Print» в диалоге экспорта ничего не делала.
 * Причина — печать шла через `window.open('', '_blank')`, а приложение запрещает
 * открытие окон (main отклоняет все попытки через setWindowOpenHandler), поэтому
 * окно всегда было null и пользователь видел только подсказку «Allow pop-ups
 * to print».
 *
 * Теперь документ печатает main-процесс: он собирает HTML в отдельном окне и
 * вызывает системный диалог печати. Проверяем весь путь по исходникам:
 *   1. main — обработчик host:print-html и параметры печати;
 *   2. preload — хост-API printHtml;
 *   3. app.js — печать идёт через хост, а не через window.open;
 *   4. словарь — сообщения о печати переведены на uk/en/ru.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const dictSrc = fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

const ctx = {};
ctx.global = ctx;
ctx.window = ctx;
vm.createContext(ctx);
new vm.Script(dictSrc).runInContext(ctx);
const DICT = ctx.WB_I18N_DICT || {};

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ==================== 1. main-процесс ====================

test('main: есть обработчик печати host:print-html', () => {
    assert.ok(/ipcMain\.handle\('host:print-html'/.test(mainSrc),
        'обработчик host:print-html зарегистрирован');
    assert.ok(/win\.webContents\.print\(options/.test(mainSrc),
        'печать выполняется через системный диалог (webContents.print)');
});

test('main: печать идёт с системным диалогом и печатает фон', () => {
    const start = mainSrc.indexOf("ipcMain.handle('host:print-html'");
    const end = mainSrc.indexOf('\n});', start);
    const block = mainSrc.slice(start, end);
    assert.ok(/silent:\s*false/.test(block), 'диалог печати показывается пользователю (silent: false)');
    assert.ok(/printBackground:\s*true/.test(block), 'фон доски печатается');
    assert.ok(/marginType:\s*'none'/.test(block), 'поля не добавляются поверх листа');
    assert.ok(/options\.usePrinterDefaultPageSize = true/.test(block),
        'без заданного формата берётся бумага принтера по умолчанию');
});

test('main: окно-превью видимое и показывается до печати', () => {
    const start = mainSrc.indexOf("ipcMain.handle('host:print-html'");
    const end = mainSrc.indexOf('\n});', start);
    const block = mainSrc.slice(start, end);
    assert.ok(/win\.show\(\)/.test(block), 'окно с документом показывается');
    assert.ok(/win\.focus\(\)/.test(block), 'окно получает фокус — диалог печати будет поверх');
    assert.ok(/executeJavaScript/.test(block), 'ожидаем загрузки картинок перед печатью');
    assert.ok(/rmSync\(dir/.test(block), 'временный файл удаляется после печати');
});

test('main: формат бумаги берётся из стандартных имён', () => {
    assert.ok(/function normalizePrintPageSize/.test(mainSrc), 'есть нормализация формата бумаги');
    const start = mainSrc.indexOf('function normalizePrintPageSize');
    const end = mainSrc.indexOf('\n}', start);
    const block = mainSrc.slice(start, end);
    for (const name of ['A3', 'A4', 'A5']) {
        assert.ok(block.includes("'" + name + "'"), 'формат ' + name + ' поддерживается');
    }
    assert.ok(/known\.includes\(name\)/.test(block), 'неизвестный формат не попадает в диалог');
});

test('main: путь профиля переопределяется для тестов', () => {
    // APPDATA на Windows системный путь игнорирует, поэтому автотесты должны
    // уметь увести профиль в отдельную папку — иначе они пишут в профиль
    // пользователя (так менялся режим страниц у доски при проверке печати).
    assert.ok(/process\.env\.KALLISTO_USER_DATA_DIR/.test(mainSrc),
        'путь профиля переопределяется переменной окружения');
    assert.ok(/app\.setPath\('userData', USER_DATA_DIR\)/.test(mainSrc),
        'и переопределение применяется к userData');
});

// ==================== 2. preload ====================

test('preload: хост умеет печатать документ', () => {
    assert.ok(/printHtml:\s*\(payload\)\s*=>\s*ipcRenderer\.invoke\('host:print-html', payload\)/.test(preloadSrc),
        'хост-API printHtml вызывает host:print-html');
});

// ==================== 3. renderer ====================

test('app.js: печать идёт через хост, а не через window.open', () => {
    assert.ok(/async function sendDocumentToPrinter/.test(appSrc), 'есть отдельная функция печати');
    assert.ok(/host\.printHtml\(\{ html, pageSize, title \}\)/.test(appSrc),
        'рендерер просит хоста напечатать документ');
    const start = appSrc.indexOf('async function sendDocumentToPrinter');
    const end = appSrc.indexOf('\n}', start);
    const block = appSrc.slice(start, end);
    assert.ok(!/window\.open/.test(block),
        'в основном пути печати window.open не используется (в приложении он запрещён)');
});

test('app.js: отмена печати не считается ошибкой', () => {
    const start = appSrc.indexOf('async function sendDocumentToPrinter');
    const end = appSrc.indexOf('\n}', start);
    const block = appSrc.slice(start, end);
    assert.ok(/cancel\|closed/i.test(block), 'отмена пользователем и закрытие окна обрабатываются');
    assert.ok(/result\.ok !== true/.test(block), 'неуспех печати показывается отдельным сообщением');
});

test('app.js: кнопка «Print» вызывает новую печать', () => {
    assert.ok(/\$\('#export-print'\)\?\.addEventListener\('click', printCurrentExport\)/.test(appSrc),
        'кнопка печати подписана на printCurrentExport');
    assert.ok(/function printCurrentExport\(\)/.test(appSrc), 'есть обработчик кнопки');
    assert.ok(/printCurrentExportAsync/.test(appSrc), 'обработчик запускает асинхронную печать');
});

test('app.js: документ печатается с правильным форматом бумаги', () => {
    assert.ok(/pageSize = printPaperSize\(state\.page\.size\)/.test(appSrc),
        'для страниц документа берётся формат листа доски');
    assert.ok(/function printPaperSize/.test(appSrc), 'есть helper выбора формата');
    assert.ok(/page-break-after:always/.test(appSrc), 'каждая страница печатается на своём листе');
    assert.ok(/toDataURL\('image\/png'\)/.test(appSrc), 'страницы печатаются картинками');
});

test('index.html: кнопка печати есть в диалоге экспорта', () => {
    assert.ok(/id="export-print"/.test(htmlSrc), 'кнопка «Print» есть в разметке');
});

// ==================== 4. словарь ====================

test('словарь: сообщения о печати переведены на uk/en/ru', () => {
    const keys = [
        'Готуємо документ до друку…',
        'Не вдалося відкрити діалог друку.',
        'Не вдалося надрукувати документ.'
    ];
    const missing = [];
    for (const key of keys) {
        const entry = DICT[key];
        if (!entry) { missing.push(key + ' (нет ключа)'); continue; }
        for (const lang of ['uk', 'en', 'ru']) {
            if (!entry[lang] || !String(entry[lang]).trim()) missing.push(key + ' (' + lang + ')');
        }
    }
    assert.strictEqual(missing.length, 0, 'без перевода:\n      ' + missing.join('\n      '));
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
