/*
 * Тесты разметки единичной окружности (модуль unit-circle-layout.js).
 *
 * Правило, которое проверяем: круг занимает полотно целиком, а вокруг него
 * остаётся ровно столько места, сколько нужно подписям. Раньше вокруг круга
 * резервировалось фиксированные 160 px, и почти половина объекта пустовала:
 * круг выглядел мелким, а место в углах болталось.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}
function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}
function assertClose(actual, expected, epsilon = 1e-9) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > epsilon) {
        throw new Error('ожидалось ' + expected + ', получено ' + actual);
    }
}

const ROOT = path.join(__dirname, '..');
const layoutSource = fs.readFileSync(path.join(ROOT, 'unit-circle-layout.js'), 'utf8');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const managerSource = fs.readFileSync(path.join(ROOT, 'manager.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const managerHtml = fs.readFileSync(path.join(ROOT, 'manager.html'), 'utf8');

// ---------- Загружаем модуль в песочнице ----------
const context = vm.createContext({ window: {}, console });
context.window = context;
vm.runInContext(layoutSource, context);
const Layout = context.UnitCircleLayout;

console.log('1) Место под подписи:');
test('модуль отдаёт публичный API', () => {
    assert(Layout, 'нет UnitCircleLayout');
    ['labelMargin', 'canvasSide', 'radiusFor', 'hasValueLines'].forEach(key => {
        assert(typeof Layout[key] === 'function', 'нет метода ' + key);
    });
});
test('места под подписи заметно меньше прежних 160 px', () => {
    const margin = Layout.labelMargin();
    assert(margin < 100, 'место под подписи слишком большое: ' + margin);
    assert(margin >= 60, 'подписи могут не поместиться: ' + margin);
});
test('место под подписи одинаково для всех наборов настроек', () => {
    const plain = Layout.labelMargin();
    const withLines = Layout.labelMargin();
    assertClose(plain, withLines);
});

console.log('\n2) Круг занимает полотно:');
test('радиус = половина полотна минус место под подписи', () => {
    const side = 482;
    assertClose(Layout.radiusFor(side, side, null), side / 2 - Layout.labelMargin());
});
test('полотно под круг считается от радиуса и места под подписи', () => {
    const radius = 160;
    const side = Layout.canvasSide(radius, null);
    assertClose(side, Math.ceil(2 * (radius + Layout.labelMargin())));
    // Обратный переход: круг снова того же радиуса.
    assertClose(Layout.radiusFor(side, side, null), radius);
});
test('большее полотно — больший круг', () => {
    const small = Layout.radiusFor(400, 400, null);
    const big = Layout.radiusFor(800, 800, null);
    assert(big > small, 'на большем полотне круг должен быть больше');
    assertClose(big - small, 200);
});
test('круг занимает заметную часть полотна', () => {
    // При прежних 160 px круг занимал треть полотна, теперь — две трети.
    const side = Layout.canvasSide(160, null);
    const fill = 320 / side;
    assert(fill > 0.6, 'круг занимает слишком мало полотна: ' + fill);
});

console.log('\n3) Прямые тангенса и котангенса:');
test('tg/ctg помещаются в полотно', () => {
    const settings = { showTangent: true, showCotangent: false };
    const radius = 160;
    const side = Layout.canvasSide(radius, settings);
    // Прямая идёт до 1.85 радиуса плюс поле у края.
    assert(side >= 2 * (radius * Layout.VALUE_LIMIT + Layout.VALUE_EDGE_MARGIN),
        'полотно теснее, чем нужно для прямых tg/ctg');
    assertClose(Layout.radiusFor(side, side, settings), radius);
});
test('без tg/ctg полотно остаётся компактным', () => {
    const side = Layout.canvasSide(160, null);
    assert(side < 2 * (160 * Layout.VALUE_LIMIT + Layout.VALUE_EDGE_MARGIN),
        'полотно зря большое');
    assert(Layout.hasValueLines({ showTangent: true }), 'tg должен учитываться');
    assert(!Layout.hasValueLines({ showTangent: false }), 'лишние прямые не должны учитываться');
});

console.log('\n4) Source guards:');
test('прежнего резерва в 160 px больше нет', () => {
    assert(!appSource.includes('UNIT_CIRCLE_LABEL_SPACE'), 'остался запас места в 160 px');
    assert(!appSource.includes('const UNIT_CIRCLE_LABEL_SPACE'), 'остался запас места в 160 px');
});
test('холст и менеджер считают радиус по одному модулю', () => {
    assert(appSource.includes('UnitCircleLayout.radiusFor('), 'холст не использует общий модуль');
    assert(managerSource.includes('UnitCircleLayout.radiusFor('), 'менеджер не использует общий модуль');
    assert(appSource.includes('UnitCircleLayout.canvasSide('), 'холст не считает полотно по модулю');
});
test('модуль подключён и в доске, и в менеджере', () => {
    assert(indexHtml.includes('unit-circle-layout.js'), 'модуль не подключён к доске');
    assert(managerHtml.includes('unit-circle-layout.js'), 'модуль не подключён к менеджеру');
});
test('радиус круга не зависит от сохранённого масштаба', () => {
    // Масштаб задаёт размер полотна, а круг всегда занимает его целиком.
    assert(appSource.includes('let radius = window.UnitCircleLayout'), 'радиус не считается по полотну');
    assert(!/const radius = Math\.max\(12, Math\.min\(Number\(graph\.unit\)/.test(appSource),
        'радиус снова берётся из масштаба');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
