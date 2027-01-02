/*
 * Полосы прокрутки в цветах темы (доска и менеджер).
 *
 * Проверяется то, что просил пользователь:
 *
 * 1. Полосы прокрутки стилизованы не точечно, а для всех прокручиваемых
 *    областей — глобальные правила ::-webkit-scrollbar стоят в app.css и
 *    manager.css. Поэтому полоса выглядит одинаково и там, где она появляется
 *    только при уменьшении окна.
 * 2. Цвета берутся из переменных темы: у тёмной и светлой темы свой трек,
 *    свой ползунок и акцент при перетаскивании.
 * 3. Стрелок нет, трек тонкий, ползунок округлый плоского цвета из токенов
 *    темы — дизайн, а не системная полоса Windows.
 * 4. Узкие списки переопределяют только размер (--scrollbar-size), а не
 *    перекрашивают полосу в обход темы.
 * 5. Старые точечные правила, которые перебивали общий стиль, удалены.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const managerCss = fs.readFileSync(path.join(ROOT, 'manager.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const managerHtml = fs.readFileSync(path.join(ROOT, 'manager.html'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// Возвращает блок от вхождения маркера до закрывающей скобки нужного уровня.
function blockAfter(source, marker, length = 900) {
    const start = source.indexOf(marker);
    assert.ok(start > 0, 'не найден блок ' + marker);
    return source.slice(start, start + length);
}

function countMatches(source, re) {
    return (source.match(re) || []).length;
}

// ==================== Общие правила ====================

test('app.css: полосы прокрутки описаны глобально, а не по одному контейнеру', () => {
    assert.ok(/::-webkit-scrollbar\s*\{[^}]*width:\s*var\(--scrollbar-size\)/.test(appCss),
        'ширина полосы задаётся переменной темы');
    assert.ok(/::-webkit-scrollbar\s*\{[^}]*height:\s*var\(--scrollbar-size\)/.test(appCss),
        'высота горизонтальной полосы тоже задаётся переменной');
    assert.ok(/::-webkit-scrollbar-track[^{]*\{[^}]*background:\s*var\(--scrollbar-track\)/.test(appCss),
        'трек берёт цвет из темы');
    assert.ok(/::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--scrollbar-thumb-to\)\s*padding-box/.test(appCss),
        'ползунок — плоский цвет из токенов темы');
    assert.ok(/::-webkit-scrollbar-thumb:hover\s*\{[^}]*--scrollbar-thumb-hover-to/.test(appCss),
        'при наведении ползунок меняет цвет на hover-токен');
    assert.ok(/::-webkit-scrollbar-thumb:active\s*\{[^}]*--scrollbar-thumb-active/.test(appCss),
        'при перетаскивании ползунок становится акцентным');
});

test('app.css: системные стрелки убраны', () => {
    const buttons = blockAfter(appCss, '::-webkit-scrollbar-button', 120);
    assert.ok(/display:\s*none/.test(buttons), 'кнопки-стрелки скрыты');
    assert.ok(/width:\s*0/.test(buttons) && /height:\s*0/.test(buttons),
        'кнопки не занимают место');
});

test('app.css: обе темы задают свои цвета полосы', () => {
    const darkMatch = /:root \{\s*--scrollbar-size/.exec(appCss);
    assert.ok(darkMatch, 'найден блок переменных полосы');
    const dark = appCss.slice(darkMatch.index, darkMatch.index + 500);
    for (const name of ['--scrollbar-size', '--scrollbar-track', '--scrollbar-thumb-from',
        '--scrollbar-thumb-to', '--scrollbar-thumb-hover-from', '--scrollbar-thumb-hover-to',
        '--scrollbar-thumb-active']) {
        assert.ok(dark.includes(name), 'в тёмной теме есть ' + name);
    }
    const lightMatch = /:root\[data-theme="light"\] \{\s*--scrollbar-track/.exec(appCss);
    assert.ok(lightMatch, 'найден блок светлой темы');
    const light = appCss.slice(lightMatch.index, lightMatch.index + 500);
    assert.ok(/--scrollbar-thumb-from:\s*#C4B8A5/i.test(light), 'светлая тема перекрашивает ползунок в бумажный тон');
    assert.ok(/--scrollbar-thumb-active:\s*#954612/i.test(light), 'акцент светлой темы — жжёная охра');
});

test('app.css: стандартные свойства скроллбара не перебивают кастомный стиль', () => {
    // scrollbar-color/width включают системную полосу и отключают
    // ::-webkit-scrollbar, поэтому вне fallback-блока их быть не должно.
    assert.strictEqual(countMatches(appCss, /scrollbar-color:/g), 1, 'scrollbar-color только в fallback');
    assert.strictEqual(countMatches(appCss, /scrollbar-width:\s*thin/g), 1, 'scrollbar-width: thin только в fallback');
    assert.ok(/@supports not selector\(::-webkit-scrollbar\)/.test(appCss), 'есть fallback для Firefox');
});

// ==================== Узкие контейнеры ====================

test('app.css: узкие списки меняют только размер полосы', () => {
    for (const marker of ['.layers-list', '.thickness-popover',
        '.context-submenu', '.page-menu-list']) {
        const block = blockAfter(appCss, marker + ' {', 800);
        assert.ok(/--scrollbar-size:\s*\d+px/.test(block), marker + ' задаёт свой размер полосы');
        assert.ok(!/scrollbar-color:/.test(block), marker + ' не перекрашивает полосу в обход темы');
    }
});

test('app.css: старые точечные правила полос прокрутки удалены', () => {
    assert.ok(!/\.layers-list::-webkit-scrollbar/.test(appCss), 'слои больше не рисуют полосу сами');
    assert.ok(!/\.thickness-popover::-webkit-scrollbar/.test(appCss), 'пресеты толщины — по общей теме');
    assert.ok(!/\.context-submenu::-webkit-scrollbar/.test(appCss), 'подменю — по общей теме');
});

test('app.css: намеренно скрытые полосы остались скрытыми', () => {
    assert.ok(/\.context-toolbar::-webkit-scrollbar\s*\{\s*display:\s*none/.test(appCss),
        'панель настроек по-прежнему без полосы');
    assert.ok(/\.emoji-catalog::-webkit-scrollbar\s*\{\s*width:\s*0/.test(appCss),
        'у каталога эмодзи своя полоса прокрутки');
    assert.ok(/\.context-toolbar\s*\{[^}]*scrollbar-width:\s*none/.test(appCss),
        'скрытие полосы панели настроек не потеряно');
    // Панель инструментов: полосы нет — она сдвигала бы иконки влево.
    assert.ok(/\.tool-rail::-webkit-scrollbar\s*\{\s*width:\s*0/.test(appCss),
        'у панели инструментов нет полосы прокрутки');
    assert.ok(/\.tool-rail\s*\{[^}]*scrollbar-width:\s*none/.test(appCss),
        'скрытие полосы панели инструментов не потеряно');
});

// ==================== Менеджер ====================

test('manager.css: те же правила и те же переменные темы', () => {
    assert.ok(/::-webkit-scrollbar\s*\{[^}]*width:\s*var\(--scrollbar-size\)/.test(managerCss),
        'глобальная ширина полосы');
    assert.ok(/::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--scrollbar-thumb-to\)\s*padding-box/.test(managerCss),
        'ползунок плоского цвета');
    assert.ok(/:root\[data-theme="light"\] \{\s*--scrollbar-track/.test(managerCss),
        'светлая тема менеджера перекрашивает полосу');
    assert.ok(/@supports not selector\(::-webkit-scrollbar\)/.test(managerCss), 'есть fallback');
    assert.strictEqual(countMatches(managerCss, /scrollbar-color:/g), 1, 'scrollbar-color только в fallback');
});

test('manager.css: колонка папок и список досок используют общий стиль', () => {
    for (const marker of ['.folder-nav', '.item-list', '.context-submenu']) {
        const block = blockAfter(managerCss, marker + ' {', 500);
        assert.ok(/--scrollbar-size:\s*\d+px/.test(block), marker + ' задаёт свой размер полосы');
        assert.ok(!/scrollbar-color:/.test(block), marker + ' не перекрашивает полосу в обход темы');
    }
});

// ==================== Доставка стилей ====================

test('страницы запрашивают свежие CSS после правки полос прокрутки', () => {
    // Версия кеш-бустера меняется при каждой правке — проверяем сам факт
    // версионирования, а не конкретную метку.
    assert.ok(/app\.css\?v=\d{8}-\w+/.test(indexHtml), 'index.html обновил версию app.css');
    assert.ok(/manager\.css\?v=\d{8}-\w+/.test(managerHtml), 'manager.html обновил версию manager.css');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
