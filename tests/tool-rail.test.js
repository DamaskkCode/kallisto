/*
 * Левая панель инструментов: только иконки SVG, без подписей и без
 * горизонтальной полосы прокрутки; название инструмента показывает
 * подсказка через 0,6 секунды наведения.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const tooltipPath = path.join(ROOT, 'rail-tooltip.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ---------- Разметка панели ----------

const railStart = indexHtml.indexOf('<aside class="tool-rail"');
const railEnd = indexHtml.indexOf('</aside>', railStart);
assert.ok(railStart > 0 && railEnd > railStart, 'левая панель найдена в index.html');
const railHtml = indexHtml.slice(railStart, railEnd);

const buttons = [...railHtml.matchAll(/<button\b[\s\S]*?<\/button>/g)].map(match => match[0]);

console.log('\n1) Панель только из иконок:');

test('в панели есть все инструменты', () => {
    assert.ok(buttons.length >= 12, 'кнопок в панели: ' + buttons.length);
    for (const tool of ['select', 'pen', 'laser', 'connector', 'eraser', 'eyedropper']) {
        assert.ok(railHtml.includes('data-tool="' + tool + '"'), 'нет инструмента ' + tool);
    }
    for (const id of ['line-menu-toggle', 'shape-menu-toggle', 'emoji-menu-toggle', 'text-tool', 'video-tool', 'image-tool',
        'graph-tool', 'shortcut-settings-button']) {
        assert.ok(railHtml.includes('id="' + id + '"'), ' нет кнопки ' + id);
    }
    // Линия, полилиния и кривая объединены в одну кнопку с выпадающим меню.
    assert.ok(indexHtml.includes('id="line-menu"'), 'нет меню группы линий #line-menu');
    for (const tool of ['line', 'polyline', 'curve']) {
        assert.ok(indexHtml.includes('data-tool="' + tool + '"'), 'нет пункта меню линий ' + tool);
    }
});

test('у каждой кнопки есть имя для accessibility и иконка SVG', () => {
    for (const button of buttons) {
        const label = button.match(/aria-label="([^"]+)"/);
        assert.ok(label && label[1].trim(), 'кнопка без aria-label: ' + button.slice(0, 80));
        assert.ok(/<svg\b/.test(button), 'кнопка без SVG-иконки: ' + button.slice(0, 80));
    }
});

test('видимых подписей и подсказок с клавишами в разметке нет', () => {
    assert.ok(!/rail-caption/.test(railHtml), 'остались заголовки групп');
    assert.ok(!/ОСНОВНЫЕ/.test(railHtml) && !/ФИГУРЫ/.test(railHtml), 'остались слова-разделители');
    // Текстовые подписи внутри кнопок убраны: внутри только .tool-glyph.
    for (const button of buttons) {
        const text = button.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim();
        assert.ok(!text, 'в кнопке остался текст: ' + text);
    }
    assert.ok(!/title="[^"]*\([A-Za-zЀ-ӿ]\)"/.test(railHtml), 'осталась подсказка с клавишей');
});

test('текстовые глифы заменены на SVG', () => {
    for (const glyph of ['／', '⬡', '▧', 'ƒ(x)', '⚙']) {
        assert.ok(!railHtml.includes(glyph), 'остался текстовый знак ' + glyph);
    }
});

test('кнопка клавиш — клавиатура, а не шестерёнка', () => {
    const button = buttons.find(item => item.includes('id="shortcut-settings-button"'));
    assert.ok(button, 'нет кнопки клавиш');
    assert.ok(/<svg\b/.test(button), 'у кнопки клавиш нет SVG');
    assert.ok(/rect/.test(button), 'иконка клавиш должна быть клавиатурой (прямоугольник с клавишами)');
    const settingsButton = /id="board-settings-button"[\s\S]*?<\/svg>/.exec(indexHtml);
    assert.ok(settingsButton && /circle/.test(settingsButton[0]), 'в правой панели осталась шестерёнка');
});

console.log('\n2) Раскладка и полосы прокрутки:');

test('панель узкая, ширина задаётся переменной', () => {
    assert.ok(/--rail-width:\s*\d+px/.test(appCss), 'нет переменной --rail-width');
    const width = Number(/--rail-width:\s*(\d+)px/.exec(appCss)[1]);
    assert.ok(width <= 72, 'панель слишком широкая: ' + width + 'px');
    assert.ok(/grid-template-columns:\s*var\(--rail-width\)/.test(appCss), 'сетка не использует --rail-width');
    assert.ok(/\.tool-flyout\s*\{[^}]*left:\s*var\(--rail-width\)/.test(appCss),
        'выпадающие меню не следуют за шириной панели');
});

test('горизонтальной прокрутки у панели нет', () => {
    const block = /\.tool-rail\s*\{[^}]*\}/.exec(appCss);
    assert.ok(block, 'нет правила .tool-rail');
    assert.ok(/overflow-x:\s*hidden/.test(block[0]), 'панель не отключает горизонтальную прокрутку');
    // Полосы в панели нет: она сдвигала бы иконки влево и ломала симметрию.
    assert.ok(/scrollbar-width:\s*none/.test(block[0]), 'панель не скрывает вертикальную полосу');
    assert.ok(/\.tool-rail::-webkit-scrollbar\s*\{[^}]*width:\s*0/.test(appCss),
        'полоса панели не скрыта в Chromium');
    assert.ok(!/grid-template-columns:\s*120px/.test(appCss), 'осталась старая ширина панели');
});

test('иконки крупнее, подписи не режут иконку', () => {
    const glyph = /\.tool-glyph\s*\{[^}]*\}/.exec(appCss);
    const svg = /\.tool-glyph svg\s*\{[^}]*\}/.exec(appCss);
    assert.ok(glyph && svg, 'нет правил иконок');
    const glyphSize = Number(/width:\s*(\d+)px/.exec(glyph[0])[1]);
    const svgSize = Number(/width:\s*(\d+)px/.exec(svg[0])[1]);
    assert.ok(glyphSize >= 24, 'иконка не увеличена: ' + glyphSize + 'px');
    assert.ok(svgSize >= 24, 'SVG не увеличен: ' + svgSize + 'px');
    assert.ok(!/\.tool-button span:last-child/.test(appCss), 'старое правило для подписи осталось');
    // Кнопка не должна вылезать за панель, когда появляется полоса прокрутки.
    const button = /\.tool-button\s*\{[^}]*\}/.exec(appCss);
    assert.ok(button && /max-width:\s*100%/.test(button[0]), 'кнопка не ограничена шириной панели');
});

console.log('\n3) Подсказка к иконке:');

test('модуль подсказок подключён и отдаёт API', () => {
    assert.ok(fs.existsSync(tooltipPath), 'нет файла rail-tooltip.js');
    assert.ok(indexHtml.includes('rail-tooltip.js'), 'модуль не подключён к доске');
    const context = { window: {}, document: { readyState: 'complete', querySelector: () => null,
        addEventListener: () => {}, createElement: () => ({ setAttribute() {}, addEventListener() {},
            getAttribute: () => null, style: {}, appendChild() {} }) } };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(tooltipPath, 'utf8'), context);
    const api = context.window.WBRailTooltip;
    assert.ok(api, 'нет window.WBRailTooltip');
    assert.strictEqual(api.TIP_DELAY_MS, 600, 'задержка подсказки не 0,6 секунды');
});

test('текст подсказки берётся из aria-label и не содержит клавиш', () => {
    const context = { window: {}, document: { readyState: 'complete', querySelector: () => null,
        addEventListener: () => {}, createElement: () => ({ setAttribute() {}, addEventListener() {},
            getAttribute: () => null, style: {}, appendChild() {} }) } };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(tooltipPath, 'utf8'), context);
    const api = context.window.WBRailTooltip;
    const element = { getAttribute: name => (name === 'aria-label' ? '  Кисть  ' : null) };
    assert.strictEqual(api.labelFor(element), 'Кисть', 'подсказка не берётся из aria-label');
    for (const button of buttons) {
        const label = /aria-label="([^"]+)"/.exec(button);
        assert.ok(label, 'кнопка без aria-label');
        assert.ok(!/\([A-Za-zА-Яа-яІіЇїЄєҐґ]\)/.test(label[1]),
            'в подписи осталась клавиша: ' + label[1]);
    }
});

test('подсказка не перехватывает мышь и прячется по Esc', () => {
    const css = /\.rail-tooltip\s*\{[^}]*\}/.exec(appCss);
    assert.ok(css, 'нет стилей подсказки');
    assert.ok(/pointer-events:\s*none/.test(css[0]), 'подсказка перехватывает мышь');
    const source = fs.readFileSync(tooltipPath, 'utf8');
    assert.ok(/Escape/.test(source), 'подсказка не прячется по Esc');
    assert.ok(/hide/.test(source), 'нет функции hide');
});

console.log('\n4) Локализация:');

test('у всех иконок панели есть перевод', () => {
    const dictContext = { window: {} };
    dictContext.window = dictContext;
    vm.createContext(dictContext);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8'), dictContext);
    const dict = dictContext.WB_I18N_DICT || {};
    const missing = [];
    for (const button of buttons) {
        const label = /aria-label="([^"]+)"/.exec(button);
        if (!label) continue;
        const entry = dict[label[1]];
        if (!entry || !entry.uk || !entry.en || !entry.ru) missing.push(label[1]);
    }
    assert.deepStrictEqual(missing, [], 'нет перевода: ' + missing.join(' | '));
});

console.log(passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
