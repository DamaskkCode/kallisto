/*
 * Группа линий «Линия / Полилиния / Кривая» (этап 7 ТЗ 1.2.1).
 *
 * Проверяет:
 *  - в рельсе кнопка #line-menu-toggle с data-tool="line" сразу включает
 *    «Линию», а треугольник #line-menu-caret открывает меню #line-menu с
 *    тремя пунктами data-tool="line|polyline|curve";
 *  - state.lastLineTool по умолчанию 'line', запоминается в
 *    state.toolSettings.line.lastTool и переживает смену инструмента;
 *  - основная кнопка всегда показывает «Линию», активность группы и выбор
 *    в меню следуют за последним инструментом;
 *  - title кнопок рельса и пунктов меню содержат горячие клавиши
 *    («Линия (L)», «Полилиния (P)», «Кривая (J)») и обновляются при смене
 *    раскладки клавиш;
 *  - связка в app.js: setTool запоминает инструмент, reset сохраняет lastTool,
 *    assignShortcutBinding и смена языка обновляют подсказки.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  ✓ ' + name);
    } catch (error) {
        failed++;
        console.log('  ✗ ' + name + '\n      ' + error.message);
    }
}

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');

// ---------- Извлечение кода из app.js ----------

function extractFunction(name) {
    const start = appSource.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `функция ${name} не найдена в app.js`);
    const open = appSource.indexOf('{', start);
    let depth = 0;
    let quote = '';
    for (let index = open; index < appSource.length; index++) {
        const ch = appSource[index];
        const next = appSource[index + 1];
        if (quote) {
            if (ch === '\\') { index++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '/' && next === '/') {
            while (index < appSource.length && appSource[index] !== '\n') index++;
            continue;
        }
        if (ch === '/' && next === '*') {
            index += 2;
            while (index < appSource.length && !(appSource[index] === '*' && appSource[index + 1] === '/')) index++;
            index++;
            continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return appSource.slice(start, index + 1);
        }
    }
    throw new Error('не найден конец функции ' + name);
}

function extractConst(name) {
    const marker = 'const ' + name + ' = ';
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `константа ${name} не найдена в app.js`);
    const exprStart = start + marker.length;
    let depth = 0;
    let quote = '';
    for (let index = exprStart; index < appSource.length; index++) {
        const ch = appSource[index];
        const next = appSource[index + 1];
        if (quote) {
            if (ch === '\\') { index++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '/' && next === '/') {
            while (index < appSource.length && appSource[index] !== '\n') index++;
            continue;
        }
        if (ch === '/' && next === '*') {
            index += 2;
            while (index < appSource.length && !(appSource[index] === '*' && appSource[index + 1] === '/')) index++;
            index++;
            continue;
        }
        if (ch === '{' || ch === '[' || ch === '(') depth++;
        else if (ch === '}' || ch === ']' || ch === ')') depth--;
        else if (ch === ';' && depth === 0) return appSource.slice(exprStart, index);
    }
    throw new Error('не найден конец константы ' + name);
}

// ---------- Имитация DOM для кнопки и меню ----------

function makeElement(attrs = {}) {
    const classes = new Set();
    const element = {
        attrs: Object.assign({}, attrs),
        dataset: {},
        title: attrs.title || '',
        innerHTML: '',
        textContent: '',
        hidden: false,
        classList: {
            toggle(name, force) {
                const on = force === undefined ? !classes.has(name) : Boolean(force);
                if (on) classes.add(name); else classes.delete(name);
                return on;
            },
            add(name) { classes.add(name); },
            remove(name) { classes.delete(name); },
            contains(name) { return classes.has(name); }
        },
        setAttribute(name, value) { this.attrs[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
    return element;
}

function createRuntime(translations = null) {
    const map = new Map();
    const add = (selector, element) => { map.set(selector, element); return element; };
    const railSelectors = [
        '.tool-button[data-tool="select"]', '.tool-button[data-tool="pen"]',
        '.tool-button[data-tool="laser"]', '.tool-button[data-tool="connector"]',
        '.tool-button[data-tool="eraser"]', '.tool-button[data-tool="eyedropper"]',
        '#shape-menu-toggle', '#emoji-menu-toggle', '#text-tool', '#video-tool',
        '#image-tool', '#graph-tool', '#shortcut-settings-button'
    ];
    for (const selector of railSelectors) add(selector, makeElement());

    const toggle = add('#line-menu-toggle', makeElement());
    const glyph = makeElement();
    toggle.querySelector = selector => (selector === '.tool-glyph' ? glyph : null);
    const caret = add('#line-menu-caret', makeElement());

    const choices = ['line', 'polyline', 'curve'].map(tool => {
        const button = makeElement();
        button.dataset.tool = tool;
        const key = makeElement();
        button.querySelector = selector => (selector === '[data-line-tool-key]' ? key : null);
        button._key = key;
        return button;
    });
    const menu = add('#line-menu', makeElement());
    menu.querySelectorAll = selector => (selector === '[data-tool]' ? choices : []);

    const sandbox = {
        console, Math, Number, Object, Array, JSON, Set, Map, String, Boolean,
        state: { lastLineTool: 'line', tool: 'select', toolSettings: { line: { width: 3, lastTool: 'line' } } },
        shortcutBindings: {
            'tool:select': ['V', ''], 'tool:pen': ['B', ''], 'tool:laser': ['K', ''],
            'tool:line': ['L', ''], 'tool:polyline': ['P', ''], 'tool:curve': ['J', ''],
            'tool:connector': ['C', ''], 'tool:eraser': ['E', ''], 'tool:eyedropper': ['I', ''],
            'tool:text': ['T', ''], 'tool:emoji': ['M', ''], 'tool:graph': ['G', '']
        },
        t: translations
            ? (key, vars) => {
                let text = Object.prototype.hasOwnProperty.call(translations, key) ? translations[key] : key;
                if (vars) Object.keys(vars).forEach(name => { text = text.replace(new RegExp('\\{' + name + '\\}', 'g'), vars[name]); });
                return text;
            }
            : key => key,
        $: selector => map.get(selector) || null,
        $$: selector => (selector === '#line-menu [data-tool]' ? choices : [])
    };
    vm.createContext(sandbox);
    vm.runInContext([
        'const LINE_TOOL_IDS = (' + extractConst('LINE_TOOL_IDS') + ');',
        'const LINE_TOOL_LABELS = (' + extractConst('LINE_TOOL_LABELS') + ');',
        'const LINE_TOOL_ICONS = (' + extractConst('LINE_TOOL_ICONS') + ');',
        'const RAIL_TOOL_TITLES = (' + extractConst('RAIL_TOOL_TITLES') + ');'
    ].join('\n'), sandbox);
    vm.runInContext([
        extractFunction('isLineTool'),
        extractFunction('normalizeLineTool'),
        extractFunction('rememberLineTool'),
        extractFunction('shortcutTitleForAction'),
        extractFunction('updateToolTitles'),
        extractFunction('updateLineToolButton'),
        'this.__api = { isLineTool, normalizeLineTool, rememberLineTool, shortcutTitleForAction, updateToolTitles, updateLineToolButton };'
    ].join('\n\n'), sandbox);
    return {
        sandbox,
        api: sandbox.__api,
        toggle,
        glyph,
        caret,
        menu,
        choices,
        map
    };
}

// ---------- A. Разметка ----------

console.log('Группа линий:');

test('в рельсе кнопка Линия и отдельный треугольник меню вместо трёх кнопок', () => {
    const railStart = indexHtml.indexOf('<aside class="tool-rail"');
    const railEnd = indexHtml.indexOf('</aside>', railStart);
    assert.ok(railStart > 0 && railEnd > railStart, 'не найден рельс');
    const railHtml = indexHtml.slice(railStart, railEnd);
    assert.ok(/id="line-menu-toggle"[^>]*data-tool="line"/.test(railHtml),
        'основная кнопка #line-menu-toggle должна сразу выбирать line');
    assert.ok(!/id="line-menu-toggle"[^>]*aria-haspopup/.test(railHtml),
        'основная кнопка линии не должна открывать меню');
    assert.ok(/id="line-menu-caret"[^>]*aria-haspopup="true"/.test(railHtml),
        'треугольник #line-menu-caret не открывает меню');
    assert.ok(/id="line-menu-caret"[^>]*aria-expanded="false"/.test(railHtml),
        'нет aria-expanded у треугольника меню');
    for (const tool of ['polyline', 'curve']) {
        assert.ok(!new RegExp('data-tool="' + tool + '"').test(railHtml),
            'в рельсе осталась отдельная кнопка ' + tool);
    }
    const menuStart = indexHtml.indexOf('id="line-menu"');
    assert.ok(menuStart > railEnd, 'меню #line-menu должно быть вне рельса');
    const menuEnd = indexHtml.indexOf('<!--', menuStart);
    const menuHtml = indexHtml.slice(menuStart, menuEnd > 0 ? menuEnd : undefined);
    for (const tool of ['line', 'polyline', 'curve']) {
        assert.ok(new RegExp('class="[^"]*line-choice[^"]*"[^>]*data-tool="' + tool + '"').test(menuHtml),
            'в #line-menu нет пункта ' + tool);
        assert.ok(menuHtml.includes('data-line-tool-key="' + tool + '"'), 'нет бейджа клавиши у ' + tool);
    }
    assert.ok(indexHtml.includes('class="tool-flyout line-flyout" id="line-menu" hidden'), 'нет скрытого меню #line-menu');
});

test('стили меню линий добавляют аккуратную раскладку и бейдж клавиши', () => {
    for (const fragment of ['.line-flyout {', '.line-choice-icon {', '.line-choice-key {', '.line-choice-key[hidden]', '.line-choice.active {',
        '.line-tool-split,', '.graph-tool-split {', '.line-menu-caret {']) {
        assert.ok(appCss.includes(fragment), 'в app.css нет ' + fragment);
    }
});

test('split controls share non-overlapping grid layout and divider', () => {
    assert.ok(/\.line-tool-split,\s*\.graph-tool-split\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+12px;[^}]*width:\s*44px;/.test(appCss),
        'split controls use grid with a separate caret column and match the rail button width');
    assert.ok(/\.tool-button\s*\{[^}]*width:\s*44px;/.test(appCss),
        'regular rail buttons have the same 44px width as split controls');
    assert.ok(/--rail-width:\s*56px;/.test(appCss),
        'rail is wide enough for a symmetric 44px tool column');
    assert.ok(/\.line-tool-split > \.tool-button \.tool-glyph,\s*\.graph-tool-split > \.tool-button \.tool-glyph\s*\{[^}]*transform:\s*translateX\(6px\);/.test(appCss),
        'split glyphs are centered on the same axis as regular tool glyphs');
    const caretBlock = appCss.slice(appCss.indexOf('.line-menu-caret {'), appCss.indexOf('.line-menu-caret {') + 500);
    assert.ok(/position:\s*relative/.test(caretBlock) && !/position:\s*absolute/.test(caretBlock.split('}')[0]),
        'caret participates in the grid flow instead of overlapping the main button');
    assert.ok(/\.line-tool-split > \.tool-button,\s*\.graph-tool-split > \.tool-button\s*\{[^}]*border:\s*0;/.test(appCss),
        'line and graph main buttons share split styling');
    assert.ok(/\.line-tool-split:has\(> \.tool-button\.active\),\s*\.graph-tool-split:has\(> \.tool-button\.active\)/.test(appCss),
        'active state highlights the whole split wrapper');
    assert.ok(/\.line-menu-caret::before\s*\{[^}]*position:\s*absolute;[^}]*width:\s*1px;/.test(appCss),
        'caret has a visual divider from the main button');
});
test('График: основная кнопка создаёт последний тип, треугольник открывает меню', () => {
    const railStart = indexHtml.indexOf('<aside class="tool-rail"');
    const railEnd = indexHtml.indexOf('</aside>', railStart);
    const railHtml = indexHtml.slice(railStart, railEnd);
    assert.ok(/id="graph-tool"[^>]*aria-label="График"/.test(railHtml), 'нет основной кнопки графика');
    assert.ok(!/id="graph-tool"[^>]*aria-haspopup/.test(railHtml),
        'основная кнопка графика не должна открывать меню');
    assert.ok(/id="graph-menu-caret"[^>]*aria-haspopup="true"/.test(railHtml),
        'треугольник #graph-menu-caret не открывает меню');
    assert.ok(/id="graph-menu-caret"[^>]*aria-expanded="false"/.test(railHtml),
        'нет aria-expanded у треугольника графика');
    assert.ok(/\$\('#graph-tool'\)\.addEventListener\('click'[\s\S]{0,260}createGraphObject\(lastGraphMode\(\)\)/.test(appSource),
        'клик по #graph-tool должен сразу создавать график последнего типа');
    assert.ok(/\$\('#graph-menu-caret'\)\.addEventListener\('click'[\s\S]{0,260}openGraphMenu\(event\.currentTarget\)/.test(appSource),
        'треугольник #graph-menu-caret не открывает меню типа графика');
    const closeBlock = appSource.slice(appSource.indexOf('function closeAllPopovers('), appSource.indexOf('function toggleFlyout('));
    assert.ok(/graph-menu-caret'\)\.setAttribute\('aria-expanded', 'false'\)/.test(closeBlock),
        'closeAllPopovers не сбрасывает aria-expanded у треугольника графика');
});

// ---------- B. Память последнего инструмента ----------

test('state.lastLineTool по умолчанию line и нормализует значения', () => {
    const runtime = createRuntime();
    assert.ok(/lastLineTool:\s*'line'/.test(appSource), 'в state нет lastLineTool: line');
    const { isLineTool, normalizeLineTool } = runtime.api;
    for (const tool of ['line', 'polyline', 'curve']) {
        assert.strictEqual(isLineTool(tool), true);
        assert.strictEqual(normalizeLineTool(tool), tool);
    }
    for (const bad of ['select', 'pen', '', undefined, null, 'bogus']) {
        assert.strictEqual(isLineTool(bad), false);
        assert.strictEqual(normalizeLineTool(bad), 'line');
    }
});

test('rememberLineTool запоминает инструмент в state и toolSettings.line.lastTool', () => {
    const runtime = createRuntime();
    const { rememberLineTool } = runtime.api;
    runtime.sandbox.state.lastLineTool = 'line';
    rememberLineTool('polyline');
    assert.strictEqual(runtime.sandbox.state.lastLineTool, 'polyline');
    assert.strictEqual(runtime.sandbox.state.toolSettings.line.lastTool, 'polyline');
    assert.strictEqual(runtime.sandbox.state.toolSettings.line.width, 3, 'настройки линии потеряны');
    rememberLineTool('curve');
    assert.strictEqual(runtime.sandbox.state.lastLineTool, 'curve');
    assert.strictEqual(runtime.sandbox.state.toolSettings.line.lastTool, 'curve');
    rememberLineTool('select');
    assert.strictEqual(runtime.sandbox.state.lastLineTool, 'curve', 'чужой инструмент не должен менять lastLineTool');
    assert.strictEqual(runtime.sandbox.state.toolSettings.line.lastTool, 'curve');
});

test('setTool помнит инструменты группы и сохраняет lastTool при переходе на другой', () => {
    const setToolBlock = appSource.slice(appSource.indexOf('function setTool('), appSource.indexOf('function flashStatusText('));
    assert.ok(/if \(isLineTool\(tool\)\) rememberLineTool\(tool\);/.test(setToolBlock),
        'setTool не вызывает rememberLineTool');
    assert.ok(/updateLineToolButton\(\);/.test(setToolBlock), 'setTool не обновляет кнопку группы линий');
    assert.ok(/previousSettingsKey === 'line'/.test(setToolBlock) && /lastTool = state\.lastLineTool/.test(setToolBlock),
        'при переходе с линии на другой инструмент lastTool должен сохраняться');
    const resetBlock = appSource.slice(appSource.indexOf('function resetToolSettingsOnBoardEntry('), appSource.indexOf('function persistToolSettings('));
    assert.ok(/defaults\.lastTool = lastLineTool/.test(resetBlock), 'reset не переносит lastTool');
    assert.ok(/state\.lastLineTool = lastLineTool/.test(resetBlock), 'reset не сохраняет state.lastLineTool');
    assert.ok(/state\.lastLineTool = normalizeLineTool\(state\.toolSettings && state\.toolSettings\.line/.test(appSource),
        'загрузка lastTool из toolSettings.line.lastTool не выполняется');
});

test('меню группы линий выбирает инструмент, а closeAllPopovers не снимает активность группы', () => {
    assert.ok(/\$\('#line-menu'\)\.addEventListener\('click'[\s\S]{0,220}setTool\(button\.dataset\.tool\)/.test(appSource),
        'клик по пункту #line-menu не вызывает setTool');
    assert.ok(/\$\('#line-menu-caret'\)\.addEventListener\('click'[\s\S]{0,260}toggleFlyout\('line-menu'/.test(appSource),
        'треугольник #line-menu-caret не открывает меню линий');
    const closeBlock = appSource.slice(appSource.indexOf('function closeAllPopovers('), appSource.indexOf('function toggleFlyout('));
    assert.ok(/line-menu-toggle'\)\.classList\.toggle\('active', isLineTool\(state\.tool\)\)/.test(closeBlock),
        'closeAllPopovers снимает активность кнопки линии даже когда линия выбрана');
    assert.ok(/line-menu-caret'\)\.setAttribute\('aria-expanded', 'false'\)/.test(closeBlock),
        'closeAllPopovers не сбрасывает aria-expanded у треугольника меню');
});

// ---------- C. Иконка, активность и подписи ----------

test('основная кнопка линии всегда показывает Линию, а меню и активность следуют за инструментом', () => {
    const runtime = createRuntime();
    const { state } = runtime.sandbox;
    state.lastLineTool = 'curve';
    state.tool = 'curve';
    runtime.api.updateLineToolButton();
    assert.strictEqual(runtime.toggle.dataset.lineTool, 'curve');
    assert.ok(runtime.glyph.innerHTML.includes('M4.8 19.2 19.2 4.8'), 'основная кнопка должна оставаться Линией');
    assert.strictEqual(runtime.toggle.classList.contains('active'), true, 'группа не активна при выбранной кривой');
    assert.strictEqual(runtime.choices[2].classList.contains('active'), true, 'пункт кривой не активен');
    assert.strictEqual(runtime.choices[0].classList.contains('active'), false);
    assert.strictEqual(runtime.toggle.title, 'Линия (L)');
    assert.strictEqual(runtime.toggle.getAttribute('aria-label'), 'Линия');
    assert.strictEqual(runtime.caret.getAttribute('aria-label'), 'Линии');

    state.lastLineTool = 'polyline';
    state.tool = 'select';
    runtime.api.updateLineToolButton();
    assert.strictEqual(runtime.toggle.dataset.lineTool, 'polyline');
    assert.ok(runtime.glyph.innerHTML.includes('M4.8 19.2 19.2 4.8'), 'иконка основной кнопки не должна меняться на полилинию');
    assert.strictEqual(runtime.toggle.classList.contains('active'), false, 'кнопка активна при выбранном select');
    assert.strictEqual(runtime.choices[1].classList.contains('active'), true);
    assert.strictEqual(runtime.toggle.title, 'Линия (L)');
});

test('shortcutTitleForAction формирует подпись с клавишей и без неё', () => {
    const runtime = createRuntime();
    const { shortcutTitleForAction } = runtime.api;
    assert.strictEqual(shortcutTitleForAction('Линия', 'tool:line'), 'Линия (L)');
    assert.strictEqual(shortcutTitleForAction('Полилиния', 'tool:polyline'), 'Полилиния (P)');
    assert.strictEqual(shortcutTitleForAction('Кривая', 'tool:curve'), 'Кривая (J)');
    assert.strictEqual(shortcutTitleForAction('Фигуры', null), 'Фигуры');
    runtime.sandbox.shortcutBindings['tool:line'] = ['Ctrl+Q', ''];
    assert.strictEqual(shortcutTitleForAction('Линия', 'tool:line'), 'Линия (Ctrl+Q)');
    runtime.sandbox.shortcutBindings['tool:curve'] = ['', ''];
    assert.strictEqual(shortcutTitleForAction('Кривая', 'tool:curve'), 'Кривая', 'без клавиши скобок быть не должно');
});

test('updateToolTitles проставляет title всем кнопкам рельса и пунктам меню', () => {
    const runtime = createRuntime();
    runtime.api.updateToolTitles();
    const titleOf = selector => runtime.map.get(selector).title;
    assert.strictEqual(titleOf('.tool-button[data-tool="select"]'), 'Выбор (V)');
    assert.strictEqual(titleOf('.tool-button[data-tool="pen"]'), 'Кисть (B)');
    assert.strictEqual(titleOf('.tool-button[data-tool="laser"]'), 'Лазер (K)');
    assert.strictEqual(titleOf('.tool-button[data-tool="connector"]'), 'Соединение (C)');
    assert.strictEqual(titleOf('.tool-button[data-tool="eraser"]'), 'Ластик (E)');
    assert.strictEqual(titleOf('.tool-button[data-tool="eyedropper"]'), 'Пипетка (I)');
    assert.strictEqual(titleOf('#shape-menu-toggle'), 'Фигуры');
    assert.strictEqual(titleOf('#emoji-menu-toggle'), 'Эмодзи (M)');
    assert.strictEqual(titleOf('#text-tool'), 'Текст (T)');
    assert.strictEqual(titleOf('#video-tool'), 'Видео');
    assert.strictEqual(titleOf('#image-tool'), 'Изображение');
    assert.strictEqual(titleOf('#graph-tool'), 'График (G)');
    assert.strictEqual(titleOf('#shortcut-settings-button'), 'Клавиши');
    assert.strictEqual(runtime.toggle.title, 'Линия (L)');
    assert.strictEqual(runtime.choices[0].title, 'Линия (L)');
    assert.strictEqual(runtime.choices[1].title, 'Полилиния (P)');
    assert.strictEqual(runtime.choices[2].title, 'Кривая (J)');
    assert.strictEqual(runtime.choices[0]._key.textContent, 'L');
    assert.strictEqual(runtime.choices[1]._key.textContent, 'P');
    assert.strictEqual(runtime.choices[2]._key.textContent, 'J');
    assert.strictEqual(runtime.choices[0]._key.hidden, false);
});

test('подсказки следуют за переназначенной клавишей и сменой языка', () => {
    const runtime = createRuntime();
    runtime.sandbox.shortcutBindings['tool:line'] = ['K', ''];
    runtime.sandbox.shortcutBindings['tool:curve'] = ['', ''];
    runtime.sandbox.state.lastLineTool = 'line';
    runtime.api.updateToolTitles();
    assert.strictEqual(runtime.toggle.title, 'Линия (K)');
    assert.strictEqual(runtime.choices[0].title, 'Линия (K)');
    assert.strictEqual(runtime.choices[0]._key.textContent, 'K');
    assert.strictEqual(runtime.choices[2].title, 'Кривая');
    assert.strictEqual(runtime.choices[2]._key.hidden, true, 'пустая клавиша должна скрывать бейдж');

    const localized = createRuntime({ Линия: 'Line', Полилиния: 'Polyline', Кривая: 'Curve', Фигуры: 'Shapes' });
    localized.api.updateToolTitles();
    assert.strictEqual(localized.toggle.title, 'Line (L)');
    assert.strictEqual(localized.toggle.getAttribute('aria-label'), 'Line');
    assert.strictEqual(localized.choices[1].title, 'Polyline (P)');
    assert.strictEqual(localized.map.get('#shape-menu-toggle').title, 'Shapes');
    assert.ok(/updateLineToolButton\(\);/.test(appSource.slice(appSource.indexOf("addEventListener('wb:languagechange'", appSource.indexOf('function updateLocalizedAriaLabels')))),
        'смена языка не обновляет подписи кнопок рельса');
    const assignBlock = appSource.slice(appSource.indexOf('function assignShortcutBinding('), appSource.indexOf('function setShortcutDialogHint('));
    assert.ok(/updateToolTitles\(\);/.test(assignBlock), 'назначение клавиши не обновляет подсказки');
    const resetBlock = appSource.slice(appSource.indexOf("$('#shortcut-reset')?.addEventListener"), appSource.indexOf("const canvasHintToggle = $('#canvas-hint-toggle')"));
    assert.ok(/updateToolTitles\(\);/.test(resetBlock), 'сброс клавиш не обновляет подсказки');
});

test('светлая тема: меню линий, каталог, направляющие и рамка группы контрастны', () => {
    const lightStart = appCss.indexOf(':root[data-theme="light"]');
    assert.ok(lightStart >= 0, 'в app.css нет светлой темы');
    const lightCss = appCss.slice(lightStart);
    assert.ok(/html\[data-theme="light"\] \.line-choice-key\s*\{[^}]*background:\s*rgba\(15,\s*23,\s*42,\s*0\.06\)[^}]*border-color:\s*var\(--line-strong\)[^}]*color:\s*var\(--muted\)/.test(lightCss),
        'бейдж клавиши в светлой теме должен быть контрастным');
    assert.ok(/html\[data-theme="light"\] \.line-choice\.active\s*\{[^}]*background:\s*rgba\(67,\s*81,\s*199,\s*0\.16\)/.test(lightCss),
        'активный пункт меню линий в светлой теме слишком бледный');
    assert.ok(/html\[data-theme="light"\] \.line-choice\.active \.line-choice-key\s*\{[^}]*background:\s*var\(--accent\)[^}]*color:\s*#FFFFFF/.test(lightCss),
        'бейдж активной клавиши в светлой теме должен быть белым на акценте');
    assert.ok(/html\[data-theme="light"\] \.flyout-title\s*\{[^}]*color:\s*var\(--muted\)/.test(lightCss),
        'заголовок меню в светлой теме слишком бледный');
    assert.ok(/html\[data-theme="light"\] \.shape-category-header,\s*html\[data-theme="light"\] \.emoji-category-header\s*\{[^}]*color:\s*var\(--muted\)[^}]*font-weight:\s*700/.test(lightCss),
        'заголовки разделов каталога в светлой теме слишком бледные');
    assert.ok(/html\[data-theme="light"\] \.shape-catalog button,[\s\S]{0,220}background:\s*#FAFAF7 !important;[\s\S]{0,120}border-color:\s*#AEB9C7 !important;/.test(lightCss),
        'карточки фигур в светлой теме сливаются с панелью');
    assert.ok(/html\[data-theme="light"\] \.shape-catalog svg \.hidden-edge\s*\{[^}]*rgba\(15,\s*23,\s*42,\s*0\.58\)/.test(lightCss),
        'скрытые рёбра 3D-превью в светлой теме слишком бледные');
    const guides = appSource.slice(appSource.indexOf('function drawAlignmentGuides('), appSource.indexOf('function moveObject('));
    assert.ok(guides.includes('boardThemeName()') && guides.includes('#E11D48') && guides.includes('#15803D'),
        'направляющие на светлом полотне должны использовать тёмные оттенки');
    assert.ok(guides.includes('#FF3B6B') && guides.includes('#22C55E'), 'тёмное полотно должно сохранить прежние цвета направляющих');
    const groupDraw = appSource.slice(appSource.indexOf('function drawGroupSelection('), appSource.indexOf('function drawSelection('));
    assert.ok(groupDraw.includes('boardThemeName()') && groupDraw.includes('#4F46E5'),
        'рамка группы на светлом полотне должна быть контрастнее');
    const singleDraw = appSource.slice(appSource.indexOf('function drawObjectSelection('), appSource.indexOf('function drawGroupSelection('));
    assert.ok(singleDraw.includes('boardThemeName()') && singleDraw.includes('#4F46E5'),
        'рамка одиночного выделения должна совпадать с групповой');
});

test('pointerdown не закрывает меню графика перед кликом по треугольнику', () => {
    const start = appSource.indexOf("document.addEventListener('pointerdown', event => {");
    assert.ok(start > 0, 'не найден обработчик pointerdown для закрытия поповеров');
    const end = appSource.indexOf('});', start);
    const block = appSource.slice(start, end);
    const popoverMatch = block.match(/const isPopoverClick = event\.target\.closest\(([\s\S]*?)\);/);
    const triggerMatch = block.match(/const isTriggerClick = event\.target\.closest\(([\s\S]*?)\);/);
    assert.ok(popoverMatch && triggerMatch, 'не найдены проверки isPopoverClick/isTriggerClick');
    assert.ok(/#graph-menu(?![-\w])/.test(popoverMatch[1]),
        '#graph-menu должен входить в isPopoverClick, иначе клик внутри меню закрывает его');
    assert.ok(/#graph-menu-caret(?![-\w])/.test(triggerMatch[1]),
        '#graph-menu-caret должен входить в isTriggerClick, иначе pointerdown закрывает меню до click');
});

console.log(`\n  группа линий: ${passed} успешно, ${failed} провалено`);
if (failed) process.exit(1);
