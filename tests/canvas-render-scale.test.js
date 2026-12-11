/*
 * Резкость полотна на доске (дефект при масштабе интерфейса 4).
 *
 * Масштаб интерфейса сделан через `html { zoom }` (app.css). В Chromium
 * `zoom` НЕ меняет window.devicePixelRatio, поэтому битмап холста, посчитанный
 * только по DPR, браузер растягивал на экране: на 4-м уровне (zoom 1.125) —
 * в 1.125 раза. Текст, штрихи, фигуры и линии сетки мылились, и тем заметнее,
 * чем меньше зум доски (50–70 %).
 *
 * Лечение: единый множитель растеризации renderScale = DPR × zoom интерфейса.
 * Он используется и для размера битмапа, и для трансформации отрисовки, и для
 * статического кеша — тогда пиксель на экране равен пикселю в битмапе.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const chromeCss = fs.readFileSync(path.join(ROOT, 'chrome.css'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

/** Тело функции app.js по имени (до следующей функции верхнего уровня). */
function appFunction(name) {
    const start = appSrc.indexOf('function ' + name);
    assert.ok(start >= 0, 'в app.js есть функция ' + name);
    const rest = appSrc.slice(start + 9);
    const next = rest.search(/\nfunction\s|\n\/\/ ={4,}|\nconst\s|\nlet\s/);
    return next > 0 ? rest.slice(0, next) : rest;
}

/** Исходник без комментариев: чтобы mentions в тексте не считались кодом. */
const codeOnly = appSrc
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');

test('app.css: масштаб интерфейса сделан через html { zoom }', () => {
    assert.ok(/html\s*\{\s*zoom:\s*var\(--wb-interface-zoom/.test(appCss),
        'html масштабируется через --wb-interface-zoom');
});

// ==================== 1. Единый множитель растеризации ====================

test('app.js: множитель растеризации учитывает и DPR, и масштаб интерфейса', () => {
    assert.ok(/function computeRenderScale/.test(appSrc), 'есть функция computeRenderScale');
    const body = appFunction('computeRenderScale');
    assert.ok(/window\.devicePixelRatio/.test(body), 'учитывается плотность экрана (DPR)');
    assert.ok(/interfaceZoomFactor\(\)/.test(body), 'учитывается масштаб интерфейса');
});

test('app.js: масштаб интерфейса берётся из вычисленного zoom документа', () => {
    const body = appFunction('interfaceZoomFactor');
    assert.ok(/getComputedStyle\(document\.documentElement\)\.zoom/.test(body),
        'читается вычисленный zoom корневого элемента');
    assert.ok(/Number\.isFinite\(zoom\)/.test(body), 'некорректное значение отбрасывается');
});

// ==================== 2. Битмап совпадает с экраном ====================

test('app.js: размер битмапа холста считается по renderScale', () => {
    const body = appFunction('resizeCanvasImpl');
    assert.ok(/renderScale\s*=\s*computeRenderScale\(\)/.test(body),
        'множитель пересчитывается при каждом изменении размера полотна');
    assert.ok(/const ratio = renderScale/.test(body), 'размер битмапа берётся по renderScale');
    assert.ok(/Math\.round\(width \* ratio\)/.test(body), 'ширина битмапа = ширина сцены × множитель');
    assert.ok(/Math\.round\(height \* ratio\)/.test(body), 'высота битмапа = высота сцены × множитель');
});

test('app.js: лазерный слой считается по тому же множителю', () => {
    const body = appFunction('resizeLaserCanvas');
    assert.ok(/const ratio = renderScale/.test(body), 'лазер использует renderScale');
    assert.ok(/Math\.round\(width \* ratio\)/.test(body), 'лазерный битмап того же размера, что и холст');
});

// ==================== 3. Отрисовка и кеш в тех же пикселях ====================

test('app.js: трансформация отрисовки масштабируется renderScale', () => {
    const start = appSrc.indexOf('function redrawImpl');
    assert.ok(start > 0, 'есть redrawImpl');
    const body = appSrc.slice(start, appSrc.indexOf('\nfunction ', start + 10));
    assert.ok(/const ratio = renderScale/.test(body), 'коэффициент перевода берётся из renderScale');
    assert.ok(/state\.camera\.zoom \* ratio/.test(body),
        'мировые координаты переводятся в пиксели битмапа тем же коэффициентом');
    assert.ok(/const redrawRatio = renderScale/.test(body),
        'размер битмапа при перерисовке сверяется по renderScale');
});

test('app.js: статический кеш и zoom-preview считаются по renderScale', () => {
    for (const name of ['updateStaticCacheImpl', 'buildZoomPreview', 'drawZoomAnimationCaches']) {
        const body = appFunction(name);
        assert.ok(/renderScale/.test(body), name + ' использует renderScale');
    }
    assert.ok(/const scale = state\.camera\.zoom \* \(renderScale\)/.test(appSrc),
        'масштаб кеша — зум доски × renderScale');
});

test('app.js: в путях отрисовки не осталось голого devicePixelRatio', () => {
    // Прямые чтения DPR допустимы в трёх местах: computeRenderScale (там DPR
    // и умножается на масштаб интерфейса), медиазапрос следит за сменой
    // плотности экрана, а плитка настроек рисуется в отдельном маленьком холсте.
    const allowed = ['computeRenderScale', 'watchDevicePixelRatio', 'renderObliquePreview'];
    const uses = [...codeOnly.matchAll(/window\.devicePixelRatio/g)].map(m => m.index);
    assert.ok(uses.length >= 2, 'прямые чтения DPR ещё есть в коде');
    for (const index of uses) {
        const before = codeOnly.slice(0, index);
        const matches = [...before.matchAll(/^function\s+([A-Za-z0-9_$]+)/gm)];
        const owner = matches.length ? matches[matches.length - 1][1] : null;
        assert.ok(allowed.includes(owner),
            'прямое чтение DPR внутри ' + owner + ' лишнее: там нужен renderScale');
    }
});

// ==================== 4. Режим презентации без рамки окна ====================

test('chrome.css: в режиме презентации полоса окна скрыта', () => {
    assert.ok(/body\.presentation-mode\s+\.win-chrome\s*\{[^}]*display:\s*none/.test(chromeCss),
        'рамка окна прячется в режиме презентации');
});

test('app.js: режим презентации вешает класс на body', () => {
    const body = appFunction('setPresentationMode');
    assert.ok(/PRESENTATION_CLASS/.test(body), 'класс презентации определён');
    assert.ok(/classList\.toggle\(PRESENTATION_CLASS/.test(body), 'класс переключается на body');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
