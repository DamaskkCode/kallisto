/*
 * Курсор холста: «кисть» в цвете выбранного карандаша для рисования и
 * адаптивная стрелка мыши для остальных инструментов.
 *
 * Проверяем и чистую логику модуля (цвет подложки → цвет курсора, набор
 * инструментов-кистей, точки опоры), и то, что модуль подключён и что
 * инлайновый курсор не ломает режим панорамы (Space + ЛКМ).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const cursorSource = fs.readFileSync(path.join(ROOT, 'canvas-cursor.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// Модуль рисует картинки только по запросу, поэтому в Node достаточно
// подсунуть пустой объект window — чистые функции работают без DOM.
const sandbox = { window: {} };
vm.runInNewContext(cursorSource, sandbox);
const WBCursor = sandbox.window.WBCursor;

test('модуль отдаёт публичный API WBCursor', () => {
    assert.ok(WBCursor, 'WBCursor создан');
    for (const method of ['isBrushTool', 'cursorFor', 'hotspotFor', 'previewUrl', 'surfacePalette']) {
        assert.strictEqual(typeof WBCursor[method], 'function', 'есть ' + method);
    }
});

test('кисть — только инструменты рисования карандашом', () => {
    assert.ok(WBCursor.isBrushTool('pen'), 'кисть рисует пером');
    assert.ok(WBCursor.isBrushTool('curve'), 'кривая тоже карандашом');
    for (const tool of ['select', 'rectangle', 'circle', 'emoji', 'text', 'eraser', 'line', 'connector', 'laser']) {
        assert.ok(!WBCursor.isBrushTool(tool), tool + ' — обычная стрелка');
    }
});

test('стрелка тёмная на светлом холсте и светлая на тёмном', () => {
    const light = WBCursor.surfacePalette('#FFFFFF');
    const dark = WBCursor.surfacePalette('#101317');
    assert.ok(light.ink.startsWith('rgb('), 'цвет курсора задан');
    assert.ok(/^rgb\(2[0-9],/.test(light.ink), 'на светлом холсте курсор тёмный');
    assert.ok(/^rgb\(2[0-9][0-9], 2[0-9][0-9]/.test(dark.ink), 'на тёмном холсте курсор светлый');
    assert.notStrictEqual(light.ink, dark.ink, 'цвета курсора различаются');
    assert.notStrictEqual(light.halo, dark.halo, 'контур курсора тоже контрастный');
});

test('цвет карандаша разбирается из hex и rgb', () => {
    assert.deepStrictEqual(
        { ...WBCursor.parseColor('#ef4444') },
        { r: 239, g: 68, b: 68, a: 1 });
    assert.deepStrictEqual(
        { ...WBCursor.parseColor('rgb(34, 197, 94)') },
        { r: 34, g: 197, b: 94, a: 1 });
    assert.strictEqual(WBCursor.parseColor('transparent').a, 0);
    assert.ok(WBCursor.luminance(WBCursor.parseColor('#ffffff')) > 0.9, 'белый светлый');
    assert.ok(WBCursor.luminance(WBCursor.parseColor('#000000')) < 0.05, 'чёрный тёмный');
});

test('точка опоры: у кисти — кончик мазка, у стрелки — остриё', () => {
    const brush = WBCursor.hotspotFor('pen');
    const arrow = WBCursor.hotspotFor('select');
    assert.ok(brush.y > arrow.y, 'кисть целится вниз, стрелка — вверх');
    assert.strictEqual(typeof brush.x, 'number');
    assert.strictEqual(typeof brush.y, 'number');
});

test('модуль подключён до app.js', () => {
    const cursorTag = indexHtml.match(/<script src="canvas-cursor\.js[^"]*"><\/script>/);
    const appTag = indexHtml.match(/<script src="app\.js[^"]*"><\/script>/);
    assert.ok(cursorTag, 'canvas-cursor.js подключён');
    assert.ok(appTag, 'app.js подключён');
    assert.ok(indexHtml.indexOf(cursorTag[0]) < indexHtml.indexOf(appTag[0]),
        'модуль грузится раньше app.js');
});

test('app.js обновляет курсор при смене инструмента, цвета и темы', () => {
    assert.ok(/function updateCanvasCursor\(\)/.test(appJs), 'есть функция обновления');
    assert.ok(/WBCursor\.cursorFor\(\{/.test(appJs), 'курсор строится модулем');
    const panelsStart = appJs.indexOf('function updatePanels(');
    const panels = appJs.slice(panelsStart, appJs.indexOf('function updateStatus(', panelsStart));
    assert.ok(/updateCanvasCursor\(\);/.test(panels), 'вызывается из updatePanels (инструмент/тема/палитра)');
    const colorInput = appJs.indexOf("$('#stroke-color')");
    assert.ok(colorInput > 0, 'поле выбора цвета найдено');
    assert.ok(/updateCanvasCursor\(\)/.test(appJs.slice(colorInput, colorInput + 260)),
        'вызывается при смене цвета карандаша в поле выбора цвета');
    assert.ok(/wb:themechange[\s\S]{0,600}updatePanels\(\)/.test(appJs),
        'смена темы проходит через updatePanels → updateCanvasCursor');
});

test('курсор холста не ломает режим панорамы (Space + ЛКМ)', () => {
    assert.ok(/\.canvas-stage\.is-pan-ready #canvas \{ cursor: grab !important; \}/.test(appCss),
        'grab важнее инлайнового курсора');
    assert.ok(/\.canvas-stage\.is-panning #canvas \{ cursor: grabbing !important; \}/.test(appCss),
        'grabbing важнее инлайнового курсора');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
