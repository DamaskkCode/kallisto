/*
 * Независимые тесты без зависимостей (обычный `node tests/graph-layers.test.js`):
 *   1) дробные основания логарифма и показательной функции;
 *   2) миграция старых досок к двум слоям и корректная нумерация;
 *   3) фон полотна графика в превью менеджера следует теме;
 *   5) приоритет унарного знака и степени;
 *   6) все функции 11 класса;
 *   7) типовые комбинации 11 класса.
 *
 * Функции извлекаются из реальных app.js / manager.js и выполняются в vm,
 * поэтому тест проверяет именно рабочий код, а не его отдельную копию.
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
const managerSource = fs.readFileSync(path.join(root, 'manager.js'), 'utf8');

const mathContext = vm.createContext({
    // Так же, как в приложении: подставляет {name} и прочие значения.
    t: (key, values) => String(key).replace(/\{(\w+)\}/g, (match, name) =>
        values && values[name] !== undefined ? String(values[name]) : match)
});
vm.runInContext(
    section(appSource, 'function isMathIdentifierCharacter', 'function drawImplicitGraphFunction'),
    mathContext
);

function evaluateExplicit(source, x) {
    const parsed = mathContext.parseGraphFormula(source);
    if (parsed.implicit) throw new Error('Формула была разобрана как неявное уравнение: ' + source);
    return mathContext.evaluateAst(parsed.ast, x);
}

const managerMathContext = vm.createContext({});
vm.runInContext(
    section(managerSource, 'function previewEvaluateAst', '/** Мини-версия marching squares'),
    managerMathContext
);

console.log('1) Математика графиков:');
test('log_{1/2} x вычисляется с дробным основанием', () => {
    assertClose(evaluateExplicit('y = log_{1/2} x', 4), -2);
    assertClose(evaluateExplicit('y = log_{1/2} x', 0.25), 2);
    assert(!Number.isFinite(evaluateExplicit('y = log_{1/2} x', 0)));
});
test('log_{1/2}(x) поддерживается с аргументом в скобках', () => {
    assertClose(evaluateExplicit('y = log_{1/2}(x)', 4), -2);
});
test('LaTeX-основание \\log_{\\frac{1}{2}} поддерживается без скобок', () => {
    assertClose(evaluateExplicit('y = \\log_{\\frac{1}{2}}x', 4), -2);
});
test('LaTeX-обёртка \\left(x\\right) вокруг аргумента поддерживается', () => {
    assertClose(evaluateExplicit('y = \\log_{\\frac{1}{2}}\\left(x\\right)', 4), -2);
});
test('основание в обычных скобках log_(1/2)(x) поддерживается', () => {
    assertClose(evaluateExplicit('y = log_(1/2)(x)', 4), -2);
});
test('целое основание log_2 x не ломает разбор', () => {
    assertClose(evaluateExplicit('y = log_2 x', 8), 3);
});
test('целое основание log_2(x) поддерживается со скобками', () => {
    assertClose(evaluateExplicit('y = log_2(x)', 8), 3);
});
test('обычный log(x) остаётся натуральным логарифмом', () => {
    assertClose(evaluateExplicit('y = log(x)', Math.E), 1);
});
test('показательная функция (1/2)^x вычисляется правильно', () => {
    assertClose(evaluateExplicit('y = (1/2)^x', 0), 1);
    assertClose(evaluateExplicit('y = (1/2)^x', 1), 0.5);
    assertClose(evaluateExplicit('y = (1/2)^x', 2), 0.25);
});
test('логарифм с дробным основанием строит непустую последовательность точек', () => {
    const parsed = mathContext.parseGraphFormula('y = log_{1/2} x');
    const points = mathContext.graphSamples({x: 0, y: 0, width: 640, height: 400, unit: 32}, parsed.ast);
    const validPoints = points.filter(Boolean);
    assert(validPoints.length > 0, 'график логарифма должен содержать точки');
    assert(validPoints.some(point => Math.abs(point.y - 296) < 1e-9), 'ожидалась точка y=-3 при x=8');
});
test('показательная функция с дробной основой строит непустую последовательность точек', () => {
    const parsed = mathContext.parseGraphFormula('y = (1/2)^x');
    const points = mathContext.graphSamples({x: 0, y: 0, width: 640, height: 400, unit: 32}, parsed.ast);
    const validPoints = points.filter(Boolean);
    assert(validPoints.length > 0, 'график показательной функции должен содержать точки');
    assert(validPoints.some(point => Math.abs(point.y - 192) < 1e-9), 'ожидалась точка y=0.25 при x=2');
});
test('LaTeX-показательная функция с дробной основой поддерживается', () => {
    assertClose(evaluateExplicit('y = \\left(\\frac{1}{2}\\right)^x', 3), 0.125);
});
test('обычная группировка {1/2}^x поддерживается', () => {
    assertClose(evaluateExplicit('y = {1/2}^x', 3), 0.125);
});
test('цифра перед логарифмом читается как умножение', () => {
    assertClose(evaluateExplicit('y = 2log_2 x', 4), 4);
    assertClose(evaluateExplicit('y = 2\\log_2 x', 8), 6);
});
test('явная функция y=... не путается с неявным уравнением', () => {
    const parsed = mathContext.parseGraphFormula('y = x^2');
    assert(!parsed.implicit, 'y=x^2 должен быть явной функцией');
    assertClose(mathContext.evaluateAst(parsed.ast, 3), 9);
});
test('неявное уравнение x^2+y^2=25 сохраняет режим кривой', () => {
    const parsed = mathContext.parseGraphFormula('x^2+y^2=25');
    assert(parsed.implicit, 'уравнение должно быть неявным');
    assertClose(mathContext.evaluateAst(parsed.left, 3, 4) - mathContext.evaluateAst(parsed.right, 3, 4), 0);
});

let generatedId = 0;
const layerContext = vm.createContext({
    t: (key, values) => key + ':' + values.n,
    makeId: () => 'generated-' + (++generatedId)
});
vm.runInContext(
    section(appSource, 'const LAYER_SCHEMA_VERSION', 'function layerDisplayName'),
    layerContext
);

console.log('\n2) Слои и миграция старых досок:');
test('старая доска с одним слоем получает второй слой', () => {
    const source = [{ id: 'legacy-1', name: 'Layer 1', visible: true, objects: [] }];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 0 });
    assert(result.layers.length === 2, 'ожидалось два слоя');
    assert(result.layers[0].autoIndex === 1, 'первый слой должен остаться №1');
    assert(result.layers[1].autoIndex === 2, 'добавленный слой должен быть №2');
    assert(result.nextLayer === 3, 'следующий номер должен быть 3');
    assert(result.changed, 'миграция должна отмечаться как изменение');
});
test('старая доска [1, 3] восстанавливает отсутствующий слой 2', () => {
    const source = [
        { id: 'legacy-1', autoIndex: 1, visible: true, objects: [] },
        { id: 'legacy-3', autoIndex: 3, visible: true, objects: [] }
    ];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 0 });
    const indexes = result.layers.map(layer => layer.autoIndex).sort((a, b) => a - b);
    assert(JSON.stringify(indexes) === JSON.stringify([1, 2, 3]), 'ожидались слои 1, 2 и 3');
    assert(result.nextLayer === 4, 'следующий номер должен быть 4');
});
test('слой 2 из старой доски [1, 3] встаёт между слоями, а не поверх', () => {
    const bottom = [{ id: 'object-1', type: 'stroke' }];
    const top = [{ id: 'object-3', type: 'stroke' }];
    const source = [
        { id: 'legacy-1', autoIndex: 1, visible: true, objects: bottom },
        { id: 'legacy-3', autoIndex: 3, visible: true, objects: top }
    ];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 0 });
    assert(JSON.stringify(result.layers.map(layer => layer.autoIndex)) === JSON.stringify([1, 2, 3]),
        'порядок слоёв должен быть 1, 2, 3');
    assert(result.layers[0].objects === bottom, 'нижний слой должен сохранить содержимое');
    assert(result.layers[1].objects.length === 0, 'средний слой должен быть пустым');
    assert(result.layers[2].objects === top, 'верхний слой должен остаться сверху');
});
test('единственный слой №3 получает №1 и №2 под собой', () => {
    const source = [{ id: 'legacy-3', autoIndex: 3, visible: true, objects: [] }];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 0 });
    assert(JSON.stringify(result.layers.map(layer => layer.autoIndex)) === JSON.stringify([1, 2, 3]),
        'порядок должен быть 1, 2, 3');
});
test('актуальная схема не добавляет слой без необходимости', () => {
    const source = [
        { id: 'one', name: 'Custom', visible: true, objects: [], autoIndex: 1 },
        { id: 'two', name: 'Another', visible: true, objects: [], autoIndex: 2 }
    ];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 2 });
    assert(result.layers.length === 2, 'количество слоёв изменилось');
    assert(result.nextLayer === 3, 'ожидался следующий номер 3');
    assert(!result.changed, 'структура уже актуальна');
});
test('конфликтующие авто-номера в актуальной схеме исправляются', () => {
    const source = [
        { id: 'one', name: 'Custom', visible: true, objects: [], autoIndex: 1 },
        { id: 'two', name: 'Another', visible: true, objects: [], autoIndex: 1 }
    ];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 2 });
    const indexes = result.layers.map(layer => layer.autoIndex);
    assert(JSON.stringify(indexes) === JSON.stringify([1, 2]), 'ожидались уникальные номера 1 и 2');
    assert(result.nextLayer === 3, 'ожидался следующий номер 3');
    assert(result.changed, 'исправление должно отмечаться как изменение');
});
test('сохранённый nextLayer не переиспользуется', () => {
    const source = [
        { id: 'one', autoIndex: 1, visible: true, objects: [] },
        { id: 'two', autoIndex: 2, visible: true, objects: [] }
    ];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 2, nextLayer: 10 });
    assert(result.nextLayer === 10, 'ожидался сохранённый nextLayer=10');
});
test('содержимое старого слоя не изменяется при миграции', () => {
    const objects = [{ id: 'object-1', type: 'stroke' }];
    const source = [{ id: 'legacy-1', name: 'Legacy', visible: true, objects }];
    const result = layerContext.normalizeBoardLayers(source, { schemaVersion: 0 });
    assert(result.layers[0].objects === objects, 'массив объектов должен сохраниться');
    assert(result.layers[0].name === 'Legacy', 'пользовательское имя должно сохраниться');
});

let previewPaper = '#101317';
const previewContext = vm.createContext({
    currentDocumentPalette: () => ({ paper: previewPaper }),
    // Прев'ю графика бере колір поверхні дошки; без WBSurface — колір палітри.
    window: { WBSurface: null },
    previewSurface: { type: 'plain' },
    previewBoardTheme: 'light'
});
vm.runInContext(
    section(managerSource, 'const LEGACY_GRAPH_BACKGROUND', '    // Тема, под которую'),
    previewContext
);

console.log('\n3) Фон графика в превью менеджера:');
test('тёмная тема использует белое полотно графика', () => {
    previewPaper = '#FFFFFF';
    const color = previewContext.previewGraphBackground({ fillEnabled: true, fillColor: null });
    assert(color === '#FFFFFF', 'ожидался фон темы #FFFFFF');
    previewPaper = '#101317';
});
test('пустой явный цвет использует фон темы', () => {
    const color = previewContext.previewGraphBackground({ fillEnabled: true, fillColor: null });
    assert(color === '#101317', 'ожидался фон темы #101317');
});
test('прозрачная заливка использует фон темы', () => {
    const color = previewContext.previewGraphBackground({ fillEnabled: true, fillColor: 'transparent' });
    assert(color === '#101317', 'ожидался фон темы #101317');
});
test('выключенная заливка использует фон темы', () => {
    const color = previewContext.previewGraphBackground({ fillEnabled: false, fillColor: '#000000' });
    assert(color === '#101317', 'ожидался фон темы #101317');
});
test('явный пользовательский цвет сохраняется', () => {
    const color = previewContext.previewGraphBackground({ fillEnabled: true, fillColor: '#123456' });
    assert(color === '#123456', 'ожидался явный цвет #123456');
});
test('старая кремовая заливка считается темой', () => {
    const color = previewContext.previewGraphBackground({ fillEnabled: true, fillColor: '#fffefa' });
    assert(color === '#101317', 'ожидался фон темы #101317');
});

console.log('\n4) Source guards:');
test('app.js сохраняет версию схемы и nextLayer', () => {
    assert(appSource.includes('layerSchemaVersion: LAYER_SCHEMA_VERSION'), 'нет layerSchemaVersion в данных доски');
    assert(appSource.includes('nextLayer: state.nextLayer'), 'нет nextLayer в данных доски');
});
test('app.js мигрирует слои при загрузке доски', () => {
    assert(appSource.includes('normalizeBoardLayers(boardData.layers'), 'нет вызова миграции слоёв');
    assert(appSource.includes('if (layersNeedSave || graphDataNeedsSave) scheduleBoardSave(200);'), 'миграция не сохраняется');
});
test('app.js не позволяет удалить слой ниже минимальных двух', () => {
    assert(appSource.includes('if (state.layers.length <= 2) return;'), 'можно удалить слой из доски с двумя слоями');
});
test('manager.js рисует фон графика через тему', () => {
    assert(managerSource.includes('ctx.fillStyle = previewGraphBackground(graph);'), 'превью всё ещё использует фиксированную заливку');
    assert(managerSource.includes("graphLegend: 'rgba(9, 11, 14, 0.90)'"), 'нет тёмной легенды для светлой темы');
});

console.log('\n5) Приоритет унарного знака и степени:');
test('-x^2 = -(x^2), а не (-x)^2', () => {
    assertClose(evaluateExplicit('y = -x^2', 3), -9);
});
test('-x^-2 = -(x^-2)', () => {
    assertClose(evaluateExplicit('y = -x^-2', 3), -1 / 9);
});
test('-x^2+1 = -(x^2)+1', () => {
    assertClose(evaluateExplicit('y = -x^2+1', 3), -8);
});
test('-2^-x = -(2^-x)', () => {
    assertClose(evaluateExplicit('y = -2^-x', 3), -1 / 8);
});
test('-(x+1)^2 = -((x+1)^2)', () => {
    assertClose(evaluateExplicit('y = -(x+1)^2', 0), -1);
});
test('-x^x = -(x^x)', () => {
    assertClose(evaluateExplicit('y = -x^x', 3), -27);
});
test('-(x+2)^2+3 вычисляется как -(x+2)^2+3', () => {
    assertClose(evaluateExplicit('y = -(x+2)^2+3', 0), -1);
});
test('-x^2+2x-1 вычисляется как -(x^2)+2x-1', () => {
    assertClose(evaluateExplicit('y = -x^2+2x-1', 3), -4);
});
test('-sin(x)^2 = -(sin(x)^2)', () => {
    assertClose(evaluateExplicit('y = -sin(x)^2', Math.PI / 2), -1);
});
test('-cos(x)^2 = -(cos(x)^2)', () => {
    assertClose(evaluateExplicit('y = -cos(x)^2', 0), -1);
});
test('-sqrt(x)^2 = -(sqrt(x)^2)', () => {
    assertClose(evaluateExplicit('y = -sqrt(x)^2', 3), -3);
});
test('-log(x)^2 = -(log(x)^2)', () => {
    assertClose(evaluateExplicit('y = -log(x)^2', Math.E), -1);
});
test('-(x^2)^2 = -((x^2)^2)', () => {
    assertClose(evaluateExplicit('y = -(x^2)^2', 3), -81);
});
test('-x^2-2 вычисляется как -(x^2)-2', () => {
    assertClose(evaluateExplicit('y = -x^2-2', 3), -11);
});
test('скобки возвращают обычный смысл: (-x)^2 = x^2', () => {
    assertClose(evaluateExplicit('y = (-x)^2', 3), 9);
});
test('-(-x)^2 = -((-x)^2)', () => {
    assertClose(evaluateExplicit('y = -(-x)^2', 3), -9);
});
test('-(sin x)^2 = -(sin(x))^2', () => {
    assertClose(evaluateExplicit('y = -(sin x)^2', Math.PI / 2), -1);
});
test('минус перед дробью не меняет знак степени', () => {
    assertClose(evaluateExplicit('y = -\\frac{x}{2}', 4), -2);
});

console.log('\n6) Функции 11 класса:');
const functionCases = [
    ['sin(x)', Math.PI / 2, 1],
    ['cos(x)', 0, 1],
    ['tan(x)', Math.PI / 4, 1],
    ['cot(x)', Math.PI / 4, 1],
    ['sec(x)', 0, 1],
    ['csc(x)', Math.PI / 2, 1],
    ['arcsin(x)', 1, Math.PI / 2],
    ['arccos(x)', 1, 0],
    ['arctan(x)', 1, Math.PI / 4],
    ['asin(x)', 1, Math.PI / 2],
    ['acos(x)', 1, 0],
    ['atan(x)', 1, Math.PI / 4],
    ['sinh(x)', 1, Math.sinh(1)],
    ['cosh(x)', 1, Math.cosh(1)],
    ['tanh(x)', 1, Math.tanh(1)],
    ['log(x)', Math.E, 1],
    ['ln(x)', Math.E, 1],
    ['lg(x)', 10, 1],
    ['exp(x)', 1, Math.E],
    ['abs(x)', -3, 3],
    ['sqrt(x)', 9, 3]
];
functionCases.forEach(([formula, x, expected]) => {
    test('функция ' + formula + ' вычисляется', () => {
        assertClose(evaluateExplicit('y = ' + formula, x), expected);
    });
});
test('min(x, 2) возвращает меньшее', () => {
    assertClose(evaluateExplicit('y = min(x, 2)', 5), 2);
    assertClose(evaluateExplicit('y = min(x, 2)', 1), 1);
});
test('max(x, 2) возвращает большее', () => {
    assertClose(evaluateExplicit('y = max(x, 2)', 5), 5);
    assertClose(evaluateExplicit('y = max(x, 2)', 1), 2);
});
test('lg(x) — это десятичный логарифм', () => {
    assertClose(evaluateExplicit('y = lg(x)', 1000), 3);
});
test('ln(x) — это натуральный логарифм', () => {
    assertClose(evaluateExplicit('y = ln(x)', Math.E ** 3), 3);
});
test('неизвестная переменная даёт понятную ошибку', () => {
    let error = null;
    try { evaluateExplicit('y = z', 1); } catch (caught) { error = caught; }
    assert(error, 'ожидалась ошибка разбора');
    assert(error.message.includes('Неизвестная переменная'), 'ожидалось сообщение о неизвестной переменной');
});
test('неизвестная функция даёт понятную ошибку', () => {
    let error = null;
    try { evaluateExplicit('y = f(x)', 1); } catch (caught) { error = caught; }
    assert(error, 'ожидалась ошибка разбора');
    assert(error.message.includes('не поддерживается'), 'ожидалось сообщение о неподдерживаемой функции');
});
test('имя из нескольких букв без скобок — это неявное умножение', () => {
    // ab читается как a*b, а не как «функция ab», поэтому ругается на a.
    let error = null;
    try { evaluateExplicit('y = ab', 1); } catch (caught) { error = caught; }
    assert(error, 'ожидалась ошибка разбора');
    assert(error.message.includes('Неизвестная переменная'), 'ожидалось сообщение о неизвестной переменной');
});

console.log('\n7) Типовые комбинации 11 класса:');
test('sin^2 x = (sin x)^2', () => {
    assertClose(evaluateExplicit('y = sin^2 x', Math.PI / 2), 1);
});
test('cos^2 x + sin^2 x = 1', () => {
    assertClose(evaluateExplicit('y = cos^2 x + sin^2 x', 0.7), 1);
});
test('sin^2(x) = (sin(x))^2', () => {
    assertClose(evaluateExplicit('y = sin^2(x)', Math.PI / 2), 1);
});
test('sin 2x — коэффициент относится к аргументу', () => {
    assertClose(evaluateExplicit('y = sin 2x', Math.PI / 4), 1);
});
test('tan x без скобок', () => {
    assertClose(evaluateExplicit('y = tan x', Math.PI / 4), 1);
});
test('неявное умножение 2x', () => {
    assertClose(evaluateExplicit('y = 2x', 3), 6);
});
test('неявное умножение 1/2 x', () => {
    assertClose(evaluateExplicit('y = 1/2 x', 4), 2);
});
test('log_2 x = 3 при x = 8', () => {
    assertClose(evaluateExplicit('y = log_2 x', 8), 3);
});
test('\\log_{2}x = 3 при x = 8', () => {
    assertClose(evaluateExplicit('y = \\log_{2}x', 8), 3);
});
test('\\frac{x}{2} = 2 при x = 4', () => {
    assertClose(evaluateExplicit('y = \\frac{x}{2}', 4), 2);
});
test('\\frac{1}{x} = 0.25 при x = 4', () => {
    assertClose(evaluateExplicit('y = \\frac{1}{x}', 4), 0.25);
});
test('\\sqrt[3]{x} = 2 при x = 8', () => {
    assertClose(evaluateExplicit('y = \\sqrt[3]{x}', 8), 2);
});
test('\\sqrt[3]{x} = -2 при x = -8 (нечётная степень)', () => {
    assertClose(evaluateExplicit('y = \\sqrt[3]{x}', -8), -2);
    assertClose(evaluateExplicit('y = \\sqrt[3]{x}', -27), -3);
});
test('\\sqrt[3]{x+1} сохраняет знак при отрицательных x', () => {
    assertClose(evaluateExplicit('y = \\sqrt[3]{x+1}', -9), -2);
    assertClose(evaluateExplicit('y = \\sqrt[3]{x+1}', 7), 2);
});
test('\\sqrt[3]{-x} = -2 при x = 8', () => {
    assertClose(evaluateExplicit('y = \\sqrt[3]{-x}', 8), -2);
});
test('\\sqrt[5]{x} = -2 при x = -32', () => {
    assertClose(evaluateExplicit('y = \\sqrt[5]{x}', -32), -2);
});
test('\\sqrt[4]{x} считает положительные и не даёт отрицательные x', () => {
    assertClose(evaluateExplicit('y = \\sqrt[4]{x}', 16), 2);
    assert(!Number.isFinite(evaluateExplicit('y = \\sqrt[4]{x}', -16)),
        'чётный корень из отрицательного числа должен быть NaN');
});
test('\\sqrt[2]{x} = 3 при x = 9 и NaN при x = -9', () => {
    assertClose(evaluateExplicit('y = \\sqrt[2]{x}', 9), 3);
    assert(!Number.isFinite(evaluateExplicit('y = \\sqrt[2]{x}', -9)),
        'чётный корень из отрицательного числа должен быть NaN');
});
test('nthroot(n, x) вычисляется как корень n-й степени', () => {
    assertClose(evaluateExplicit('y = nthroot(3, -8)', 0), -2);
    assertClose(evaluateExplicit('y = nthroot(4, 16)', 0), 2);
    assert(!Number.isFinite(evaluateExplicit('y = nthroot(4, -16)', 0)),
        'чётный корень из отрицательного числа должен быть NaN');
});
test('nthroot требует ровно два аргумента', () => {
    for (const formula of ['y = nthroot(3)', 'y = nthroot(3, x, 1)', 'y = nthroot x']) {
        let error = null;
        try { evaluateExplicit(formula, 8); } catch (caught) { error = caught; }
        assert(error, 'ожидалась ошибка разбора: ' + formula);
        assert(error.message.includes('два аргумента'), 'ожидалось сообщение об аргументах: ' + formula);
    }
});
test('график \\sqrt[3]{x} строится по обе стороны оси Y', () => {
    const parsed = mathContext.parseGraphFormula('y = \\sqrt[3]{x}');
    const points = mathContext.graphSamples({ x: 0, y: 0, width: 640, height: 400, unit: 32 }, parsed.ast)
        .filter(Boolean);
    assert(points.some(point => point.x < 320), 'нет точек при отрицательных x');
    assert(points.some(point => point.x > 320), 'нет точек при положительных x');
});
test('превью менеджера понимает nthroot для отрицательных x', () => {
    const odd = mathContext.parseGraphFormula('y = \\sqrt[3]{x}');
    assertClose(managerMathContext.previewEvaluateAst(odd.ast, -8), -2);
    assertClose(managerMathContext.previewEvaluateAst(odd.ast, 8), 2);
    const even = mathContext.parseGraphFormula('y = \\sqrt[4]{x}');
    assertClose(managerMathContext.previewEvaluateAst(even.ast, 16), 2);
    assert(Number.isNaN(managerMathContext.previewEvaluateAst(even.ast, -16)),
        'превью: чётный корень из отрицательного числа должен быть NaN');
});
test('\\sqrt{x} = 3 при x = 9', () => {
    assertClose(evaluateExplicit('y = \\sqrt{x}', 9), 3);
});
test('|x| = 3 при x = -3', () => {
    assertClose(evaluateExplicit('y = |x|', -3), 3);
});
test('\\left|x\\right| = 3 при x = -3', () => {
    assertClose(evaluateExplicit('y = \\left|x\\right|', -3), 3);
});
test('e^x = e^2 при x = 2', () => {
    assertClose(evaluateExplicit('y = e^x', 2), Math.E ** 2);
});
test('e^{x} = e^2 при x = 2', () => {
    assertClose(evaluateExplicit('y = e^{x}', 2), Math.E ** 2);
});
test('2^{x} = 8 при x = 3', () => {
    assertClose(evaluateExplicit('y = 2^{x}', 3), 8);
});
test('(-2)^x = -8 при x = 3', () => {
    assertClose(evaluateExplicit('y = (-2)^x', 3), -8);
});
test('x^{2} = 9 при x = 3', () => {
    assertClose(evaluateExplicit('y = x^{2}', 3), 9);
});
test('\\sin\\left(x\\right) вычисляется', () => {
    assertClose(evaluateExplicit('y = \\sin\\left(x\\right)', Math.PI / 2), 1);
});
test('\\ln\\left(x\\right) вычисляется', () => {
    assertClose(evaluateExplicit('y = \\ln\\left(x\\right)', Math.E), 1);
});
test('\\lg\\left(x\\right) вычисляется', () => {
    assertClose(evaluateExplicit('y = \\lg\\left(x\\right)', 10), 1);
});
test('min(x+1, 2x) сравнивает выражения', () => {
    assertClose(evaluateExplicit('y = min(x+1, 2x)', 3), 4);
});
test('max(x, 2) с числовым аргументом', () => {
    assertClose(evaluateExplicit('y = max(x, 2)', 5), 5);
});
test('f(x) = ... считается явной функцией', () => {
    assertClose(evaluateExplicit('f(x) = -x^2', 3), -9);
});
test('\\pi в формуле равно числу пи', () => {
    assertClose(evaluateExplicit('y = \\pi x', 2), 2 * Math.PI);
});
test('неравенства не поддерживаются и дают ошибку', () => {
    let error = null;
    try { mathContext.parseGraphFormula('y = x^2 + 1 > 0'); } catch (caught) { error = caught; }
    assert(error, 'ожидалась ошибка разбора');
    assert(error.message.includes('Неравенства'), 'ожидалось сообщение о неравенствах');
});
test('пустая формула даёт ошибку', () => {
    let error = null;
    try { mathContext.parseGraphFormula('y = '); } catch (caught) { error = caught; }
    assert(error, 'ожидалась ошибка разбора');
});
test('y справа от равенства — это неявное уравнение', () => {
    const parsed = mathContext.parseGraphFormula('y = x + y');
    assert(parsed.implicit, 'формула должна разбираться как неявное уравнение');
    // F(x,y) = y - (x + y) = -x, поэтому кривая — прямая x = 0.
    assertClose(mathContext.evaluateAst(parsed.left, 0, 5) - mathContext.evaluateAst(parsed.right, 0, 5), 0);
    assertClose(mathContext.evaluateAst(parsed.left, 2, 5) - mathContext.evaluateAst(parsed.right, 2, 5), -2);
});
test('одиночная y не считается функцией от x', () => {
    let error = null;
    try { mathContext.parseGraphFormula('y'); } catch (caught) { error = caught; }
    assert(error, 'ожидалась ошибка разбора');
    assert(error.message.includes('не может содержать y'), 'ожидалось сообщение о y в формуле');
});
test('f(x) = ... с y в правой части даёт ошибку', () => {
    let error = null;
    try { mathContext.parseGraphFormula('f(x) = x + y'); } catch (caught) { error = caught; }
    assert(error, 'ожидалась ошибка разбора');
    assert(error.message.includes('не может содержать y'), 'ожидалось сообщение о y в формуле');
});
test('явная функция с y не считается неявной', () => {
    const parsed = mathContext.parseGraphFormula('y = x^2');
    assert(!parsed.implicit, 'y = x^2 — явная функция');
    assertClose(mathContext.evaluateAst(parsed.ast, 3), 9);
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
