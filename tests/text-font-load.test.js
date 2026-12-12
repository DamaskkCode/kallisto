/*
 * Загрузка рукописного шрифта: на доске без текста она не должна ничего ждать,
 * а после загрузки перерисовываются только текстовые блоки (а не вся доска).
 *
 * Тесты вырезают настоящие функции из app.js и проверяют их на подменённых
 * зависимостях (кеш, границы, redraw).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

function extractFunction(name) {
    const marker = `function ${name}(`;
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `Функция ${name} не найдена в app.js`);
    let depth = 0;
    let started = false;
    let quote = '';
    for (let index = start; index < appSource.length; index++) {
        const char = appSource[index];
        if (quote) {
            if (char === '\\') index++;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && appSource[index + 1] === '/') {
            while (index < appSource.length && appSource[index] !== '\n') index++;
            continue;
        }
        if (char === '{') { depth++; started = true; continue; }
        if (char === '}') {
            depth--;
            if (started && depth === 0) return appSource.slice(start, index + 1);
        }
    }
    throw new Error(`Не удалось разобрать тело функции ${name}`);
}

// ---------- Sandbox ----------

const sandbox = {
    console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakMap, Date,
    Infinity, NaN, isFinite, isNaN
};
sandbox.global = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);

sandbox.state = { layers: [] };
sandbox.textLayoutMemo = new WeakMap();
sandbox.objectBoundsMemo = new WeakMap();
sandbox.dirtyRects = [];
sandbox.redrawCount = 0;
sandbox.queueStaticCacheDirty = (bounds) => { if (bounds) sandbox.dirtyRects.push(bounds); };
sandbox.redraw = () => { sandbox.redrawCount++; };
sandbox.cachedObjectBounds = (object) => (object.__bounds || null);
sandbox.getStaticCacheObjectBounds = (object) => object.__nextBounds || null;
sandbox.textBaselineRatioCache = new Map([['Propysy', 0.7]]);
sandbox.resetHandwritingFontProfile = () => {};

const EXPORTED = ['boardHasTextObjects', 'refreshTextLayoutAfterFontLoad', 'scheduleDefaultTextAutoFit'];
const script = EXPORTED.map(extractFunction).join('\n\n');
vm.runInContext(script + '\nthis.__api = { ' + EXPORTED.join(', ') + ' };', sandbox);
const api = sandbox.__api;

function reset({ dirty = [], redraws = 0 } = {}) {
    sandbox.dirtyRects.length = 0;
    sandbox.redrawCount = redraws;
    sandbox.__dirty = dirty;
}

// ---------- Тесты ----------

console.log('text font load');

test('boardHasTextObjects различает доски с текстом и без', () => {
    sandbox.state.layers = [{ objects: [{ type: 'stroke' }, { type: 'graph' }] }];
    assert.strictEqual(api.boardHasTextObjects(), false);
    sandbox.state.layers = [{ objects: [{ type: 'stroke' }] }, { objects: [{ type: 'text', text: 'a' }] }];
    assert.strictEqual(api.boardHasTextObjects(), true);
    sandbox.state.layers = [];
    assert.strictEqual(api.boardHasTextObjects(), false);
});

test('на доске без текста автоподгонка не трогает шрифт', () => {
    const calls = [];
    sandbox.state.layers = [{ objects: [{ type: 'stroke' }] }];
    sandbox.document = { fonts: { load: (...args) => { calls.push(args); return Promise.resolve(); } } };
    sandbox.boardSaveGeneration = 1;
    reset();
    api.scheduleDefaultTextAutoFit();
    assert.strictEqual(calls.length, 0, 'document.fonts.load не должен вызываться без текста');
});

test('на доске с текстом автоподгонка по-прежнему ждёт шрифт', () => {
    const calls = [];
    sandbox.state.layers = [{ objects: [{ type: 'text', text: 'a' }] }];
    sandbox.document = { fonts: { load: (...args) => { calls.push(args); return Promise.resolve(); } } };
    sandbox.boardSaveGeneration = 1;
    sandbox.wbPerfTime = (name, operation) => operation();
    sandbox.fitDefaultTextObjects = () => false;
    api.scheduleDefaultTextAutoFit();
    assert.deepStrictEqual(calls, [['40px "Propysy"'], ['40px "Marck Script"']]);
});

test('после загрузки шрифта перерисовываются только текстовые блоки', () => {
    const text = { id: 'tx', type: 'text', __bounds: { x: 0, y: 0, width: 10, height: 10 }, __nextBounds: { x: 0, y: 0, width: 12, height: 10 } };
    const stroke = { id: 'st', type: 'stroke' };
    sandbox.state.layers = [{ objects: [stroke, text] }];
    reset();
    const oldMemo = sandbox.textLayoutMemo;
    api.refreshTextLayoutAfterFontLoad();
    assert.notStrictEqual(sandbox.textLayoutMemo, oldMemo, 'раскладка текста должна быть сброшена');
    assert.strictEqual(sandbox.redrawCount, 1, 'ожидался один redraw');
    assert.strictEqual(sandbox.dirtyRects.length, 2, 'должны быть помечены старые и новые границы текста');
    assert.deepStrictEqual(sandbox.dirtyRects[0], text.__bounds);
    assert.deepStrictEqual(sandbox.dirtyRects[1], text.__nextBounds);
    assert.strictEqual(sandbox.textBaselineRatioCache.size, 0, 'кеш базовой линии сбрасывается');
});

test('после загрузки шрифта доска без текста не перерисовывается', () => {
    sandbox.state.layers = [{ objects: [{ id: 'st', type: 'stroke' }] }];
    reset();
    api.refreshTextLayoutAfterFontLoad();
    assert.strictEqual(sandbox.redrawCount, 0);
    assert.strictEqual(sandbox.dirtyRects.length, 0);
    assert.strictEqual(sandbox.textBaselineRatioCache.size, 0);
});

test('source guard: обработчик шрифта использует точечное обновление', () => {
    const at = appSource.indexOf("wbPerfTime('font.loadPropysy.initial'");
    assert.ok(at > 0, 'не найден предзагрузчик шрифта');
    const tail = appSource.slice(at, at + 700);
    assert.ok(tail.includes('refreshTextLayoutAfterFontLoad()'), 'обработчик должен звать refreshTextLayoutAfterFontLoad');
    assert.ok(!/invalidateAllObjectBounds\(\);\s*redraw\(\);/.test(tail), 'полный redraw после шрифта больше не нужен');
    const fit = extractFunction('scheduleDefaultTextAutoFit');
    assert.ok(fit.includes('boardHasTextObjects()'), 'автоподгонка должна проверять наличие текста');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
