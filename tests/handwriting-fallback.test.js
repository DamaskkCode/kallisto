/*
 * Калібрування рукописного шрифта для дошки та прев'ю.
 *
 * Propysy — основний рукописний шрифт, його метрики (x-height ≈0.72 em) задають
 * кеглі 26 / 15.8 і посадку тексту на лінійки зошита. На ПК без Propysy
 * сімейство малюється запасним Marck Script, у якого x-height ≈0.39 em: без
 * поправки текст виглядав би вдвічі дрібнішим, а рядки «пливли» б на сітках
 * «Лінійка» і «Коса». Тести перевіряють чисту математику калібрування та те,
 * що вона справді підключена і в app.js, і в manager.js.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const managerSource = fs.readFileSync(path.join(ROOT, 'manager.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const managerHtml = fs.readFileSync(path.join(ROOT, 'manager.html'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

/** Исходник функции из файла по имени (со скобками). */
function extractFunction(source, name) {
    const marker = `function ${name}(`;
    const start = source.indexOf(marker);
    assert.ok(start >= 0, `Функция ${name} не найдена`);
    let depth = 0;
    let started = false;
    let quote = '';
    for (let index = start; index < source.length; index++) {
        const char = source[index];
        if (quote) {
            if (char === '\\') index++;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && source[index + 1] === '/') {
            while (index < source.length && source[index] !== '\n') index++;
            continue;
        }
        if (char === '{') { depth++; started = true; continue; }
        if (char === '}') {
            depth--;
            if (started && depth === 0) return source.slice(start, index + 1);
        }
    }
    throw new Error(`Не удалось разобрать тело функции ${name}`);
}

function sourceNumber(source, name) {
    const match = source.match(new RegExp('const ' + name + ' = ([0-9.]+);'));
    assert.ok(match, `Константа ${name} не найдена`);
    return Number(match[1]);
}

// ---------- Sandbox ----------

const sandbox = {
    console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map,
    Infinity, NaN, isFinite, isNaN
};
sandbox.global = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);

sandbox.HANDWRITING_REFERENCE_X_HEIGHT = sourceNumber(appSource, 'HANDWRITING_REFERENCE_X_HEIGHT');
sandbox.HANDWRITING_TOP_TO_BASELINE = sourceNumber(appSource, 'HANDWRITING_TOP_TO_BASELINE');
sandbox.HANDWRITING_SCALE_MIN = sourceNumber(appSource, 'HANDWRITING_SCALE_MIN');
sandbox.HANDWRITING_SCALE_MAX = sourceNumber(appSource, 'HANDWRITING_SCALE_MAX');
sandbox.TEXT_EMOJI_SIDE_RATIO = sourceNumber(appSource, 'TEXT_EMOJI_SIDE_RATIO');
sandbox.TEXT_EMOJI_ADVANCE_RATIO = sourceNumber(appSource, 'TEXT_EMOJI_ADVANCE_RATIO');

const EXPORTED = ['computeHandwritingProfile', 'textRenderSize', 'textTopPadding', 'textEmojiMetrics'];
const script = EXPORTED.map(name => extractFunction(appSource, name)).join('\n\n');
vm.runInContext(script + '\nthis.__api = { ' + EXPORTED.join(', ') + ' };', sandbox);
const api = sandbox.__api;

// ---------- Метрики еталонів ----------

const PROPYSY_X_HEIGHT = 0.72;
const MARCK_X_HEIGHT = 0.39;
const MARCK_SCALE = PROPYSY_X_HEIGHT / MARCK_X_HEIGHT;

test('Propysy і Marck Script мають різні ширини — це не fallback', () => {
    const profile = api.computeHandwritingProfile(900, 420, PROPYSY_X_HEIGHT, 0.64);
    assert.strictEqual(profile.fallback, false);
    assert.strictEqual(profile.scale, 1, 'для Propysy кегль не масштабується');
});

test('однакові ширини — Propysy підмінений Marck Script', () => {
    const profile = api.computeHandwritingProfile(420, 420, MARCK_X_HEIGHT, 0.7);
    assert.strictEqual(profile.fallback, true);
    assert.ok(Math.abs(profile.scale - MARCK_SCALE) < 1e-6,
        'кегль Marck має компенсувати різницю x-height: ' + profile.scale);
});

test('масштаб ніколи не зменшує текст і не виходить за межі', () => {
    assert.strictEqual(api.computeHandwritingProfile(1, 1, 2, 0.7).scale, 1,
        'шрифт із більшим x-height не зменшується');
    assert.strictEqual(api.computeHandwritingProfile(1, 1, 0.06, 0.7).scale, 3,
        'абсурдно малий x-height обмежений зверху');
    assert.strictEqual(api.computeHandwritingProfile(1, 1, NaN, 0.7).scale, 1,
        'невідомий x-height лишає кегль як є');
});

test('невідома частка baseline береться з Propysy', () => {
    assert.strictEqual(api.computeHandwritingProfile(1, 1, 0, undefined).baselineRatio, 0.64);
    assert.strictEqual(api.computeHandwritingProfile(1, 1, 0, 0.7).baselineRatio, 0.7);
});

// ---------- Застосування ----------

sandbox.handwritingFontProfile = () => api.computeHandwritingProfile(900, 420, PROPYSY_X_HEIGHT, 0.64);
sandbox.textTopToBaselineRatio = () => 0.64;
sandbox.textFontFamily = () => 'Propysy, "Marck Script", cursive';

test('Propysy: кегль, відступ і базова лінія лишаються точно як були', () => {
    assert.strictEqual(api.textRenderSize({ handwriting: true, size: 26 }), 26);
    assert.strictEqual(api.textTopPadding({ handwriting: true, size: 26 }), 26);
    const emoji = api.textEmojiMetrics({ handwriting: true, size: 26 });
    assert.strictEqual(emoji.side, 26);
    assert.strictEqual(emoji.advance, 26 * sandbox.TEXT_EMOJI_ADVANCE_RATIO);
});

test('друкований текст не масштабується', () => {
    assert.strictEqual(api.textRenderSize({ handwriting: false, size: 32 }), 32);
    const emoji = api.textEmojiMetrics({ handwriting: false, size: 32 });
    assert.strictEqual(emoji.side, 32);
    assert.strictEqual(emoji.advance, 32 * sandbox.TEXT_EMOJI_ADVANCE_RATIO);
});

test('Marck Script: кегль більший, а базова лінія та сама', () => {
    const profile = api.computeHandwritingProfile(420, 420, MARCK_X_HEIGHT, 0.7);
    sandbox.handwritingFontProfile = () => profile;
    sandbox.textTopToBaselineRatio = () => 0.7;

    const object = { handwriting: true, size: 26 };
    const render = api.textRenderSize(object);
    const pad = api.textTopPadding(object);
    assert.ok(render > 47 && render < 49, 'кегль Marck ≈26×1.846: ' + render);
    assert.ok(pad > 8.9 && pad < 9.2, 'верхній відступ компенсує нижчий шрифт: ' + pad);

    const baseline = pad + 0.7 * render;
    assert.ok(Math.abs(baseline - 1.64 * 26) < 0.1,
        'базова лінія має лишитися на 1.64 кегля від object.y: ' + baseline);

    const emoji = api.textEmojiMetrics(object);
    assert.strictEqual(emoji.side, render, 'емодзі масштабуються разом із текстом');
});

test('Marck Script на «Лінійці»: кегль 15.8 дає ту саму базову лінію', () => {
    const profile = api.computeHandwritingProfile(420, 420, MARCK_X_HEIGHT, 0.7);
    sandbox.handwritingFontProfile = () => profile;
    sandbox.textTopToBaselineRatio = () => 0.7;

    const object = { handwriting: true, size: 15.8 };
    const render = api.textRenderSize(object);
    const baseline = api.textTopPadding(object) + 0.7 * render;
    assert.ok(Math.abs(baseline - 1.64 * 15.8) < 0.1, 'базова лінія: ' + baseline);
});

// ---------- Підключення до реального коду ----------

test('app.js: canvas-шрифт проходить через textRenderSize', () => {
    const body = extractFunction(appSource, 'textCssFont');
    assert.ok(/textRenderSize\(object, size\)/.test(body), 'textCssFont має використовувати реальний кегль');
});

test('app.js: після завантаження шрифта скидається профіль калібрування', () => {
    const body = extractFunction(appSource, 'refreshTextLayoutAfterFontLoad');
    assert.ok(body.includes('resetHandwritingFontProfile()'), 'профіль має перемірятися після fonts.load');
    assert.ok(appSource.includes('document.fonts.load(\'40px "Marck Script"\')'),
        'початкове завантаження має чекати й Marck Script');
});

test('app.js: редактор тексту малює тим самим кеглем, що й canvas', () => {
    assert.ok(appSource.includes('const fontSize = textRenderSize(object) * zoom;'),
        'inline-редактор має використовувати реальний кегль');
});

test("manager.js: прев'ю масштабує шрифт так само, як дошка", () => {
    assert.ok(managerSource.includes('function previewTextSize(object)'), 'є спільний розмір для прев\'ю');
    assert.ok(managerSource.includes('ctx.font = `${previewTextSize(object)}px ${previewTextFont(object)}`;'),
        'обидва місця малювання тексту в прев\'ю мають використовувати previewTextSize');
    assert.ok(managerSource.includes('const size = previewTextSize(object);\n        return { side: size, advance: size * 1.14 };'),
        'емодзі в прев\'ю масштабуються разом із текстом');
});

test('сторінки завантажують Marck Script як запасний шрифт', () => {
    assert.ok(indexHtml.includes('fonts/MarckScript-Regular.ttf'), 'index.html має preload Marck Script');
    // Кеш-бустери мають бути, але конкретна версія змінюється щоразу —
    // перевіряємо лише саму наявність «?v=дата-мітка».
    assert.ok(/app\.js\?v=\d{8}-\w+/.test(indexHtml), 'app.js отримує кеш-бустер');
    assert.ok(/manager\.js\?v=\d{8}-\w+/.test(indexHtml), 'manager.js на дошці отримує кеш-бустер');
    assert.ok(/manager\.js\?v=\d{8}-\w+/.test(managerHtml), 'manager.js на столі отримує кеш-бустер');
    assert.ok(/emoji\.js\?v=\d{8}-\w+/.test(indexHtml), 'emoji.js на дошці отримує кеш-бустер');
    assert.ok(/emoji\.js\?v=\d{8}-\w+/.test(managerHtml), 'emoji.js на столі отримує кеш-бустер');
});

console.log(`\n  калібрування рукописного шрифта: ${passed} успішно, ${failed} провалено`);
if (failed) process.exit(1);
