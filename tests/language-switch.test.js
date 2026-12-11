/*
 * Смена языка интерфейса (сборка 1.0.6).
 *
 * Дефект с приёмки 1.0.5: после установки с украинским языком и переключения
 * языка в самом приложении часть подписей оставалась на прежнем языке.
 * Причины разные, поэтому проверки разбиты по ним:
 *
 * 1. Кнопки «подсказка холста» и «Снимки» задают подпись через t() ещё до
 *    первого прохода i18n — при смене языка их нужно пересчитать вручную.
 * 2. Подписи наконечников соединителя собирались из внутреннего кода
 *    (none/arrow/circle) — теперь это ключи словаря.
 * 3. У canvas, contenteditable и поля подписи соединителя i18n пропускает
 *    атрибуты (там пользовательский текст) — их aria-label переводим отдельно.
 * 4. Меню страниц не пересобиралось, пока было закрыто.
 * 5. Надписи группы «соединитель» в index.html заданы по-украински; каждая
 *    должна быть ключом словаря, иначе в en/ru она останется украинской.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dictSrc = fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8');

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

/** Тело большого обработчика wb:languagechange в app.js. */
function languageHandler() {
    // Якорь — строка, которая есть только в этом обработчике.
    const anchor = appSrc.indexOf('renderPageMenu(true)');
    assert.ok(anchor > 0, 'обработчик wb:languagechange найден');
    const start = appSrc.lastIndexOf("window.addEventListener('wb:languagechange'", anchor);
    const end = appSrc.indexOf('\n});', anchor);
    assert.ok(start > 0 && end > anchor, 'границы обработчика найдены');
    return appSrc.slice(start, end);
}

test('app.js: подсказка холста пересчитывается при смене языка', () => {
    assert.ok(/const updateCanvasHintToggle = \(\) => \{/.test(appSrc),
        'подпись кнопки задаётся отдельной функцией');
    assert.ok(/window\.addEventListener\('wb:languagechange', updateCanvasHintToggle\)/.test(appSrc),
        'функция подписана на wb:languagechange (иначе остаётся старый перевод)');
});

test('app.js: подписи кнопки «Снимки» пересчитываются при смене языка', () => {
    assert.ok(/const updateHistoryButtonLabels = \(\) => \{/.test(appSrc),
        'подписи «Снимки» вынесены в функцию');
    assert.ok(/historyButton\.textContent = t\('Снимки'\)/.test(appSrc),
        'текст кнопки переводится');
    assert.ok(/historyButton\.title = t\('Снимки доски \(страховка от ошибок\)'\)/.test(appSrc),
        'подсказка кнопки переводится');
    assert.ok(/window\.addEventListener\('wb:languagechange', updateHistoryButtonLabels\)/.test(appSrc),
        'функция подписана на wb:languagechange');
});

test('app.js: подписи наконечников соединителя переводятся', () => {
    assert.ok(/const CONNECTOR_CAP_NAMES = \{/.test(appSrc), 'есть таблица названий наконечников');
    for (const cap of ['none', 'arrow', 'circle', 'ring', 'square', 'diamond']) {
        assert.ok(new RegExp(cap + ": '[^']+'").test(appSrc), 'название задано: ' + cap);
    }
    assert.ok(/t\('Початок: \{cap\}', \{ cap: connectorCapName\(startCap\) \}\)/.test(appSrc),
        'подсказка начала переводится');
    assert.ok(/t\('Кінець: \{cap\}', \{ cap: connectorCapName\(endCap\) \}\)/.test(appSrc),
        'подсказка конца переводится');
});

test('app.js: подписи доступности вне обхода i18n переводятся', () => {
    assert.ok(/function updateLocalizedAriaLabels\(\)/.test(appSrc),
        'есть отдельная функция для aria-label');
    for (const key of ['Полотно дошки', 'Попередній перегляд експорту',
        'Текст на холсте', 'Подпись соединителя']) {
        assert.ok(appSrc.includes("t('" + key + "')"), 'переводится подпись: ' + key);
    }
    assert.ok(/updateLocalizedAriaLabels\(\);/.test(appSrc), 'функция вызывается на старте');
    assert.ok(/updateLocalizedAriaLabels\(\);/.test(languageHandler()),
        'функция вызывается при смене языка');
});

test('app.js: меню страниц и подпись рамки обновляются при смене языка', () => {
    const handler = languageHandler();
    assert.ok(/renderPageMenu\(true\)/.test(handler),
        'меню страниц пересобирается, даже когда закрыто');
    assert.ok(/function updatePageRegionLabel\(\)/.test(appSrc),
        'подпись рамки вынесена в функцию');
    const uiStart = appSrc.indexOf('function updatePageUI()');
    const uiBody = appSrc.slice(uiStart, appSrc.indexOf('\n}', uiStart));
    assert.ok(/updatePageRegionLabel\(\);/.test(uiBody),
        'подпись рамки обновляется вместе с интерфейсом страниц');
    const domStart = appSrc.lastIndexOf("document.addEventListener('DOMContentLoaded'");
    const domBody = appSrc.slice(domStart, appSrc.indexOf('\n});', domStart));
    assert.ok(/updatePageRegionLabel\(\);/.test(domBody),
        'статическая подпись приводится к языку сразу после загрузки');
});

test('словарь: новые подписи соединителя есть на uk/en/ru', () => {
    const keys = [
        'Колір', 'Товщина', 'Колір заднього плану', 'Колір переднього плану',
        'Поміняти кольори місцями', 'Коло', 'Вибрати колір заднього плану',
        'Вибрати колір з\'єднувача', 'Вибрати стиль лінії з\'єднувача',
        'Вибрати товщину з\'єднувача', 'Вигляд маркера',
        'З\'єднання (C) — стрілка між фігурами', 'Колір лінії з\'єднувача',
        'Колір маркера анімації', 'Маршрут', 'Наконечники',
        'Наконечник на початку', 'Наконечник у кінці', 'Початок: {cap}',
        'Кінець: {cap}', 'Ортогональний маршрут', 'Плавна крива', 'Показати',
        'Показувати підпис біля лінії', 'Поміняти напрям стрілки',
        'Прямі відрізки', 'Режим анімації', 'Рух по лінії',
        'Будут удалены все объекты на всех слоях.', 'ДОСКА',
        'Помощники кисти', 'Подпись соединителя', '＋ Додати сторінку'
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

test('index.html: все подписи группы «соединитель» есть в словаре', () => {
    const start = htmlSrc.indexOf('data-tools="connector"');
    const end = htmlSrc.indexOf('<!-- Группа для фигур -->', start);
    assert.ok(start > 0 && end > start, 'блок соединителя найден');
    const block = htmlSrc.slice(start, end);
    const strings = new Set();
    for (const m of block.matchAll(/(?:title|aria-label)="([^"]+)"/g)) strings.add(m[1]);
    for (const m of block.matchAll(/<span class="tb-label"[^>]*>([^<]+)<\/span>/g)) strings.add(m[1].trim());
    for (const m of block.matchAll(/<option[^>]*>([^<]+)<\/option>/g)) strings.add(m[1].trim());
    for (const m of block.matchAll(/<span>([^<]+)<\/span>/g)) strings.add(m[1].trim());
    const cyrillic = [...strings].filter((s) => /[\u0400-\u04FF]/.test(s));
    assert.ok(cyrillic.length >= 25, 'подписей в блоке достаточно: ' + cyrillic.length);
    const missing = cyrillic.filter((s) => !Object.prototype.hasOwnProperty.call(DICT, s));
    assert.strictEqual(missing.length, 0,
        'нет в словаре (' + missing.length + '):\n      ' + missing.join('\n      '));
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
