/*
 * Тесты единичной окружности (обычный `node tests/unit-circle.test.js`):
 *   1) нормализация и привязка угла;
 *   2) настройки по умолчанию и геометрия окружности;
 *   3) точные значения sin/cos/tg/ctg для стандартных углов;
 *   4) попадание курсора в точку на окружности;
 *   5) точки значений tg/ctg и неопределённые полюсы.
 *
 * Функции извлекаются из реального app.js и выполняются в vm, поэтому тест
 * проверяет именно рабочий код, а не его отдельную копию.
 */
'use strict';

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

function section(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    if (start < 0) throw new Error('Не найден начальный маркер: ' + startMarker);
    const end = source.indexOf(endMarker, start + startMarker.length);
    if (end < 0) throw new Error('Не найден конечный маркер: ' + endMarker);
    return source.slice(start, end);
}

function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

function assertClose(actual, expected, epsilon = 1e-10) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > epsilon) {
        throw new Error('ожидалось ' + expected + ', получено ' + actual);
    }
}

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const layoutSource = fs.readFileSync(path.join(root, 'unit-circle-layout.js'), 'utf8');

const ucContext = vm.createContext({
    t: value => value,
    state: { camera: { zoom: 1 } },
    // Окружность считается в системе координат объекта: без поворота это
    // обычный сдвиг, поэтому в тесте достаточно identity-преобразования.
    toObjectSpace: (point, object) => ({
        x: point.x - (object.rotation || 0),
        y: point.y - (object.rotation || 0)
    })
});
ucContext.window = ucContext;
// Общий модуль разметки: из него берётся и радиус круга.
vm.runInContext(layoutSource, ucContext);
vm.runInContext(
    section(appSource, '// [unit-circle:math:start]', '// [unit-circle:math:end]'),
    ucContext
);

function makeGraph(overrides = {}) {
    return Object.assign({
        id: 'g1',
        type: 'graph',
        mode: 'unit-circle',
        x: 0,
        y: 0,
        width: 560,
        height: 560,
        unit: 160
    }, overrides);
}

console.log('1) Угол:');
test('угол нормализуется в диапазон [0, 2π)', () => {
    assertClose(ucContext.normalizeUnitCircleAngle(-Math.PI / 2), Math.PI * 1.5);
    assertClose(ucContext.normalizeUnitCircleAngle(Math.PI * 2.25), Math.PI * 0.25);
    assertClose(ucContext.normalizeUnitCircleAngle(Math.PI / 6), Math.PI / 6);
    assertClose(ucContext.normalizeUnitCircleAngle(NaN), 0);
});
test('привязка срабатывает в пределах 4° от кратного 15°', () => {
    assertClose(ucContext.snapUnitCircleAngle(Math.PI / 6 + 0.03), Math.PI / 6);
    assertClose(ucContext.snapUnitCircleAngle(Math.PI / 6 - 0.05), Math.PI / 6);
    assertClose(ucContext.snapUnitCircleAngle(0.05), 0);
    assertClose(ucContext.snapUnitCircleAngle(Math.PI / 4), Math.PI / 4);
});
test('привязка идёт к ближайшему кратному 15°', () => {
    // 41.5° — до 45° меньше 4°, поэтому привязка к 45°.
    assertClose(ucContext.snapUnitCircleAngle(Math.PI / 6 + 0.2), Math.PI / 4);
});
test('привязка не срабатывает, если до кратных 15° больше 4°', () => {
    // 7.5° — ровно посередине между 0° и 15°.
    const angle = (7.5 * Math.PI) / 180;
    assertClose(ucContext.snapUnitCircleAngle(angle), angle);
});
test('привязка корректно работает через ноль', () => {
    assertClose(ucContext.snapUnitCircleAngle(Math.PI * 2 - 0.02), 0);
});

console.log('2) Настройки и геометрия:');
test('по умолчанию угол равен 30°, подпись угла включена', () => {
    const settings = ucContext.unitCircleSettings(makeGraph());
    assertClose(settings.angle, Math.PI / 6);
    assert(settings.showAngle === true, 'подпись угла должна быть включена');
    assert(settings.showTangent === false, 'тангенс выключен по умолчанию');
    assert(settings.showCotangent === false, 'котангенс выключен по умолчанию');
    assert(settings.showValues === false, 'значения выключены по умолчанию');
    assert(settings.showSin === false, 'проекция sin выключена');
    assert(settings.showCos === false, 'проекция cos выключена');
});
test('старые доски без unitCircle не падают', () => {
    const settings = ucContext.unitCircleSettings(makeGraph({ unitCircle: undefined }));
    assertClose(settings.angle, Math.PI / 6);
    assert(settings.showAngle === true, 'у старых досок угол показывается');
});
test('угол можно выключить кнопкой в верхней панели', () => {
    const settings = ucContext.unitCircleSettings(makeGraph({ unitCircle: { showAngle: false } }));
    assert(settings.showAngle === false, 'угол должен быть выключен');
});
test('точка лежит на окружности: cos по X, sin по Y', () => {
    const graph = makeGraph();
    const geometry = ucContext.unitCircleGeometry(graph);
    const radius = ucContext.UnitCircleLayout.radiusFor(560, 560, ucContext.unitCircleSettings(graph));
    assertClose(geometry.cx, 280);
    assertClose(geometry.cy, 280);
    assertClose(geometry.radius, radius);
    assertClose(geometry.point.x, 280 + radius * Math.cos(Math.PI / 6));
    assertClose(geometry.point.y, 280 - radius * Math.sin(Math.PI / 6));
});
test('круг занимает полотно: радиус = половина минус место под подписи', () => {
    const graph = makeGraph();
    const geometry = ucContext.unitCircleGeometry(graph);
    const margin = ucContext.UnitCircleLayout.labelMargin();
    assertClose(geometry.radius, 280 - margin);
    // Места под подписи должно хватать на все элементы, но не больше нужного:
    // раньше вокруг круга резервировалось 160 px, и половина полотна пустовала.
    assert(margin < 100, 'место под подписи слишком большое: ' + margin);
    assert(margin >= 60, 'подписи могут не поместиться: ' + margin);
});
test('радиус не выходит за границы полотна', () => {
    const graph = makeGraph({ width: 200, height: 200, unit: 400 });
    const geometry = ucContext.unitCircleGeometry(graph);
    const margin = ucContext.UnitCircleLayout.labelMargin();
    assert(geometry.radius <= 100 - margin + 1e-9, 'радиус должен умещаться в рамку: ' + geometry.radius);
});
test('круг растёт вместе с полотном', () => {
    const small = ucContext.unitCircleGeometry(makeGraph({ width: 400, height: 400 }));
    const big = ucContext.unitCircleGeometry(makeGraph({ width: 800, height: 800 }));
    assert(big.radius > small.radius, 'на большем полотне круг должен быть больше');
    const margin = ucContext.UnitCircleLayout.labelMargin();
    assertClose(big.radius, 400 - margin);
});
test('таблица значений стоит в левом верхнем углу полотна', () => {
    const graph = makeGraph({ x: 40, y: 25 });
    const origin = ucContext.unitCircleTableOrigin(graph, 136, 67);
    // Отступ от края полотна: карточка не липнет к рамке.
    assertClose(origin.left, graph.x + 14);
    assertClose(origin.top, graph.y + 14);
});
test('таблица не вылезает за полотно, если карточка большая', () => {
    const graph = makeGraph({ x: 0, y: 0, width: 200, height: 200 });
    const origin = ucContext.unitCircleTableOrigin(graph, 170, 180);
    assert(origin.left >= graph.x + 6 - 1e-9, 'карточка вылезла слева');
    assert(origin.left + 170 <= graph.x + graph.width - 6 + 1e-9, 'карточка вылезла справа');
    assert(origin.top >= graph.y + 6 - 1e-9, 'карточка вылезла сверху');
    assert(origin.top + 180 <= graph.y + graph.height - 6 + 1e-9, 'карточка вылезла снизу');
});
test('таблица не зависит от угла точки', () => {
    for (const degrees of [0, 30, 90, 135, 180, 225, 270, 330]) {
        const graph = makeGraph({ unitCircle: { angle: degrees * Math.PI / 180 } });
        const origin = ucContext.unitCircleTableOrigin(graph, 130, 70);
        assertClose(origin.left, graph.x + 14);
        assertClose(origin.top, graph.y + 14);
    }
});
test('угол по координатам точки восстанавливается', () => {
    const graph = makeGraph();
    const point = { x: 280 + 100 * Math.cos(Math.PI / 3), y: 280 - 100 * Math.sin(Math.PI / 3) };
    assertClose(ucContext.unitCircleAngleAt(graph, point), Math.PI / 3);
});

console.log('3) Точные значения:');
test('для 30° известны sin и cos', () => {
    assert(ucContext.unitCircleFractionText(ucContext.unitCircleExactValue('sin', Math.PI / 6)) === '1/2');
    assert(ucContext.unitCircleFractionText(ucContext.unitCircleExactValue('cos', Math.PI / 6)) === '√3/2');
});
test('для 45° известны sin и cos', () => {
    assert(ucContext.unitCircleFractionText(ucContext.unitCircleExactValue('sin', Math.PI / 4)) === '√2/2');
    assert(ucContext.unitCircleFractionText(ucContext.unitCircleExactValue('cos', Math.PI / 4)) === '√2/2');
});
test('для 120° cos отрицателен', () => {
    assert(ucContext.unitCircleFractionText(ucContext.unitCircleExactValue('cos', 120 * Math.PI / 180)) === '-1/2');
});
test('точные значения хранятся дробями с числителем и знаменателем', () => {
    const value = ucContext.unitCircleExactValue('sin', Math.PI / 6);
    assert(value && typeof value === 'object', 'ожидалась дробь');
    assert(value.num === '1' && value.den === '2');
});
test('для нестандартного угла точного значения нет', () => {
    assert(ucContext.unitCircleExactValue('sin', 0.61) === null);
});
test('подпись угла для стандартного значения содержит π и градусы', () => {
    const label = ucContext.unitCircleAngleText(Math.PI / 6);
    assert(label.indexOf('π/6') >= 0, 'нет π/6: ' + label);
    assert(label.indexOf('30°') >= 0, 'нет 30°: ' + label);
});
test('подпись угла для нестандартного значения содержит "рад"', () => {
    const label = ucContext.unitCircleAngleText(0.61);
    assert(label.indexOf('рад') >= 0, 'нет "рад": ' + label);
    assert(label.indexOf('≈') >= 0, 'нет "≈": ' + label);
});

console.log('4) Попадание в точку:');
test('курсор рядом с точкой попадает в окружность', () => {
    const graph = makeGraph();
    const geometry = ucContext.unitCircleGeometry(graph);
    assert(ucContext.unitCirclePointHit(graph, { x: geometry.point.x + 5, y: geometry.point.y - 4 }) === true);
});
test('курсор в центре не попадает в точку', () => {
    const graph = makeGraph();
    assert(ucContext.unitCirclePointHit(graph, { x: 280, y: 280 }) === false);
});
test('курсор на противоположной стороне круга не попадает в точку', () => {
    const graph = makeGraph();
    const geometry = ucContext.unitCircleGeometry(graph);
    const opposite = { x: 2 * geometry.cx - geometry.point.x, y: 2 * geometry.cy - geometry.point.y };
    assert(ucContext.unitCirclePointHit(graph, opposite) === false);
});

console.log('5) Точки значений tg/ctg:');
test('отмечены все популярные углы', () => {
    const angles = vm.runInContext('UNIT_CIRCLE_VALUE_ANGLES', ucContext);
    for (const degrees of [30, 45, 60, 90, 120, 150, 180, 270]) {
        assert(angles.includes(degrees), 'нет угла ' + degrees + '°');
    }
});
test('tg 180° даёт точку (1, 0) на прямой x = 1', () => {
    const geometry = ucContext.unitCircleGeometry(makeGraph());
    const point = ucContext.unitCircleTangentValuePoint(geometry, 180);
    assert(Boolean(point), 'ожидалась точка');
    assertClose(point.x, geometry.cx + geometry.radius);
    assertClose(point.y, geometry.cy, 1e-9);
    assertClose(point.value, 0, 1e-9);
});
test('tg 90° и 270° не определены — точки нет', () => {
    const geometry = ucContext.unitCircleGeometry(makeGraph());
    assert(ucContext.unitCircleTangentValuePoint(geometry, 90) === null, 'у 90° точка не нужна');
    assert(ucContext.unitCircleTangentValuePoint(geometry, 270) === null, 'у 270° точка не нужна');
});
test('ctg 90° и 270° дают одну точку (0, 1) на прямой y = 1', () => {
    const geometry = ucContext.unitCircleGeometry(makeGraph());
    const top = ucContext.unitCircleCotangentValuePoint(geometry, 90);
    const bottom = ucContext.unitCircleCotangentValuePoint(geometry, 270);
    assert(Boolean(top) && Boolean(bottom), 'ожидались точки');
    assertClose(top.x, geometry.cx, 1e-9);
    assertClose(top.y, geometry.cy - geometry.radius);
    assertClose(bottom.x, geometry.cx, 1e-9);
    assertClose(bottom.y, geometry.cy - geometry.radius);
    assertClose(top.value, 0, 1e-9);
    assertClose(bottom.value, 0, 1e-9);
});
test('ctg 0° и 180° не определены — точки нет', () => {
    const geometry = ucContext.unitCircleGeometry(makeGraph());
    assert(ucContext.unitCircleCotangentValuePoint(geometry, 0) === null, 'у 0° точка не нужна');
    assert(ucContext.unitCircleCotangentValuePoint(geometry, 180) === null, 'у 180° точка не нужна');
});
test('tg 30° и ctg 30° дают точные значения √3/3 и √3', () => {
    const geometry = ucContext.unitCircleGeometry(makeGraph());
    const tangent = ucContext.unitCircleTangentValuePoint(geometry, 30);
    const cotangent = ucContext.unitCircleCotangentValuePoint(geometry, 30);
    assertClose(tangent.value, Math.sqrt(3) / 3, 1e-12);
    assertClose(cotangent.value, Math.sqrt(3), 1e-12);
    assert(ucContext.unitCircleFractionText(ucContext.unitCircleExactValue('tan', Math.PI / 6)) === '√3/3');
    assert(ucContext.unitCircleExactValue('cot', Math.PI / 6) === '√3');
});
test('крайние точки ±√3 не прижимаются к границе полотна', () => {
    const graph = makeGraph({
        width: 560,
        height: 560,
        unit: 160,
        unitCircle: { showTangent: true, showCotangent: true }
    });
    const geometry = ucContext.unitCircleGeometry(graph);
    const tangent = ucContext.unitCircleTangentValuePoint(geometry, 60);
    const cotangent = ucContext.unitCircleCotangentValuePoint(geometry, 30);
    assert(tangent.y >= graph.y + 18 - 1e-9, 'точка tg √3 слишком близко к верхнему краю');
    assert(cotangent.x <= graph.x + graph.width - 18 + 1e-9, 'точка ctg √3 слишком близко к правому краю');
});

console.log('');
if (failed) {
    console.log('Провалено: ' + failed + ', пройдено: ' + passed);
    process.exit(1);
}
console.log('Все проверки пройдены (' + passed + ').');
