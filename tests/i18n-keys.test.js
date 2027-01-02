/*
 * Локализация: каждый ключ, который код просит у t()/tr(), должен быть в
 * WB_I18N_DICT.
 *
 * Находка этапов 5–6: переводы диалога «Снимки» и «О программе» попали в
 * объект WB_I18N_PLURAL (там, где живут формы множественного числа), поэтому
 * t() их не находил и в украинском и английском интерфейсе показывался
 * русский ключ. Тест ловит такое по коду: собирает литеральные вызовы t()/tr()
 * и сверяет со словарём.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SOURCES = ['app.js', 'manager.js', 'local-backup-core.js', 'chrome.js', 'about.js'];

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ---------- Словарь ----------
const ctx = {};
ctx.global = ctx;
ctx.window = ctx;
vm.createContext(ctx);
new vm.Script(fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8')).runInContext(ctx);
const DICT = ctx.WB_I18N_DICT || {};
const PLURAL = ctx.WB_I18N_PLURAL || {};

// ---------- Ключи, которые просит код ----------
function usedKeys(source) {
    const keys = new Set();
    // Литеральные аргументы t('...'), tr('...') и translate('...');
    // вызовы с переменной пропускаем.
    const re = /\b(?:t|tr|translate)\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*(?:,|\))/g;
    let m;
    while ((m = re.exec(source))) {
        // В исходнике экранированная кавычка пишется как \' — в значении
        // строки это обычная кавычка, и именно она есть в словаре.
        const key = m[2].replace(/\\(['"\\])/g, '$1');
        if (!key || key.indexOf('${') >= 0 || key.indexOf('\n') >= 0) continue;
        keys.add(key);
    }
    return keys;
}

const allKeys = new Map(); // ключ -> файлы, где используется
for (const file of SOURCES) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const key of usedKeys(source)) {
        if (!allKeys.has(key)) allKeys.set(key, []);
        allKeys.get(key).push(file);
    }
}

test('словарь не пуст и содержит переводы для uk/en/ru', () => {
    assert(Object.keys(DICT).length > 100, 'ключей в DICT: ' + Object.keys(DICT).length);
    const sample = DICT['Снимки'];
    assert(sample, 'ключ «Снимки» есть');
    assert(sample.uk && sample.en && sample.ru, 'у ключа есть uk/en/ru');
});

test('в WB_I18N_PLURAL только формы множественного числа', () => {
    const wrong = Object.keys(PLURAL).filter((key) => {
        const value = PLURAL[key];
        return !(value && typeof value === 'object'
            && Object.values(value).some((lang) => lang && typeof lang === 'object' && !Array.isArray(lang)));
    });
    assert.strictEqual(wrong.length, 0,
        'плоские переводы в WB_I18N_PLURAL (их t() не найдёт): ' + wrong.join(' | '));
});

test('все ключи из t()/tr() есть в словаре', () => {
    const missing = [];
    for (const [key, files] of allKeys) {
        if (!Object.prototype.hasOwnProperty.call(DICT, key)
            && !Object.prototype.hasOwnProperty.call(PLURAL, key)) {
            missing.push(key + ' (' + files.join(', ') + ')');
        }
    }
    assert.strictEqual(missing.length, 0,
        'ключей нет в словаре (' + missing.length + '):\n      ' + missing.join('\n      '));
});

test('ключи этапов 5–6 переводятся (диалоги «Снимки» и «О программе»)', () => {
    const keys = [
        'Снимки доски', 'Снимки', 'Снимки доски (страховка от ошибок)', 'При открытии',
        'Очистка', 'Восстановить', 'Снимок восстановлен', 'Не удалось восстановить снимок',
        'О программе', 'Настольная версия Whiteboard', 'Версия', 'Папка с обновлениями',
        'Папка с обновлениями сохранена', 'Предупреждение SmartScreen'
    ];
    const missing = keys.filter((key) => !Object.prototype.hasOwnProperty.call(DICT, key));
    assert.strictEqual(missing.length, 0, 'нет в DICT: ' + missing.join(' | '));
    for (const key of keys) {
        const entry = DICT[key];
        // Украинский перевод может совпадать с ключом (например, «Снимки»),
        // поэтому проверяем только английский: он обязан отличаться.
        assert(entry.uk, 'есть украинский перевод: ' + key);
        assert(entry.en && entry.en !== key, 'есть английский перевод: ' + key);
    }
});

test('ключи welcome-панели менеджера переводятся', () => {
    // Ключи заголовка/подсказки и карточек сценариев в createWelcomePanel().
    const keys = [
        'С чего начать', 'Выберите готовый сценарий или создайте пустую доску.',
        'Урок', 'Документ A4', 'Лекция', 'Бесконечное полотно', 'Скетч', 'Чистый холст'
    ];
    // Ожидаемый английский: en обязан отличаться от ключа на всех восьми.
    const expectedEn = {
        'С чего начать': 'Where to start',
        'Выберите готовый сценарий или создайте пустую доску.': 'Pick a ready scenario or create an empty board.',
        'Урок': 'Lesson',
        'Документ A4': 'A4 document',
        'Лекция': 'Lecture',
        'Бесконечное полотно': 'Endless canvas',
        'Скетч': 'Sketch',
        'Чистый холст': 'Blank canvas'
    };
    const missing = keys.filter((key) => !Object.prototype.hasOwnProperty.call(DICT, key));
    assert.strictEqual(missing.length, 0, 'нет в DICT: ' + missing.join(' | '));
    for (const key of keys) {
        const entry = DICT[key];
        // uk/ru могут совпадать с ключом (например, «Урок», «Скетч»,
        // «Документ A4») — проверяем только непустоту.
        assert(entry.uk, 'есть украинский перевод: ' + key);
        assert(entry.ru, 'есть русский перевод: ' + key);
        assert(entry.en && entry.en !== key, 'есть английский перевод, отличающийся от ключа: ' + key);
        assert.strictEqual(entry.en, expectedEn[key], 'английский перевод совпадает со словарём: ' + key);
    }
});

test('index.html: кнопка возврата и её подсказка переводятся', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const match = html.match(/class="back-to-manager"[^>]*title="([^"]+)"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/);
    assert(match, 'в index.html найдена кнопка .back-to-manager с title и span');
    const [, titleKey, labelKey] = match;
    for (const key of [labelKey, titleKey]) {
        const entry = DICT[key];
        assert(entry, 'ключ кнопки возврата есть в словаре: ' + key);
        assert(entry.uk && entry.en && entry.ru, 'есть uk/en/ru: ' + key);
        assert(entry.en !== key, 'английский перевод отличается от ключа: ' + key);
        assert(!/^←/.test(entry.en), 'стрелка не дублируется в переводе (она в SVG): ' + key);
    }
});

test('chrome.js: подписи меню «⋮» переводятся на все языки', () => {
    // Подписи меню заданы русскими исходниками — по ним ищется перевод.
    const chromeSrc = fs.readFileSync(path.join(ROOT, 'chrome.js'), 'utf8');
    const start = chromeSrc.indexOf('const MENU = [');
    assert(start > 0, 'в chrome.js есть структура меню');
    const block = chromeSrc.slice(start, chromeSrc.indexOf('];', start));
    const labels = new Set();
    for (const m of block.matchAll(/\b(?:title|label):\s*'([^']*)'/g)) {
        if (m[1]) labels.add(m[1]);
    }
    assert(labels.size >= 9, 'подписей в меню достаточно: ' + labels.size);
    const missing = [];
    for (const key of labels) {
        const entry = DICT[key];
        if (!entry) { missing.push(key + ' (нет ключа)'); continue; }
        if (!entry.uk || !entry.en || !entry.ru) missing.push(key + ' (нет перевода)');
    }
    assert.strictEqual(missing.length, 0, 'подписи без перевода:\n      ' + missing.join('\n      '));
});

console.log('\nПроверено ключей из кода: ' + allKeys.size);
console.log(passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
