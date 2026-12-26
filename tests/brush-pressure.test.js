/*
 * Тесты кисти v1.2.1 (этап 2 ТЗ): давление/скорость, пресеты,
 * адаптивная аппроксимация Bezier с сохранением углов.
 *
 * Функции извлекаются из настоящего app.js и выполняются в vm-песочнице.
 *
 * Замечание по интерфейсу (решение этапа 2.6): отдельного элемента выбора
 * пресета кисти в UI нет — popover «Штрих» содержит только стили линии.
 * Пресеты переключаются горячей клавишей Shift+B, поэтому здесь проверяется
 * и сам переключатель, и отсутствие «второго контрола» в разметке.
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
function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractFunction(name) {
    const start = appSource.indexOf('function ' + name + '(');
    if (start < 0) throw new Error('не найдена функция ' + name);
    const open = appSource.indexOf('{', start);
    let depth = 0;
    let quote = '';
    let index = open;
    for (; index < appSource.length; index++) {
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
    const start = appSource.indexOf('const ' + name + ' =');
    if (start < 0) throw new Error('не найдена константа ' + name);
    const open = appSource.indexOf('{', start);
    let depth = 0;
    for (let index = open; index < appSource.length; index++) {
        if (appSource[index] === '{') depth++;
        else if (appSource[index] === '}') {
            depth--;
            if (depth === 0) return appSource.slice(start, index + 1) + ';';
        }
    }
    throw new Error('не найден конец константы ' + name);
}

function load(names, extra = {}) {
    const sandbox = Object.assign({
        console,
        t: value => value,
        state: { brushType: 'paint', camera: { zoom: 1 }, draft: null }
    }, extra);
    const context = vm.createContext(sandbox);
    // Таблица пресетов нужна почти всем проверкам давления.
    vm.runInContext(extractConst('BRUSH_PRESETS'), context);
    for (const name of names) {
        if (name === 'BRUSH_PRESETS') continue;
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

const GEOMETRY_FUNCTIONS = [
    'simplifyPolylineRdp', 'strokeCornerAngle', 'strokeStableCornerAngle',
    'centripetalBezierControls', 'brushPointPressure',
    'simplifyStrokePointsAdaptive', 'fitStrokeBezierSegments'
];

console.log('Давление кисти:');

test('стилус: давление берётся из события', () => {
    const ctx = load(['brushPresetSettings', 'brushPressure']);
    const value = ctx.brushPressure({ pointerType: 'pen', pressure: 0.42, timeStamp: 10 }, { x: 1, y: 1 });
    assert(Math.abs(value - 0.42) < 1e-6, 'ожидалось 0.42, получено ' + value);
});

test('стилус: давление ограничивается диапазоном 0.16…1', () => {
    const ctx = load(['brushPresetSettings', 'brushPressure']);
    const low = ctx.brushPressure({ pointerType: 'pen', pressure: 0.01, timeStamp: 10 }, { x: 1, y: 1 });
    const high = ctx.brushPressure({ pointerType: 'pen', pressure: 4, timeStamp: 10 }, { x: 1, y: 1 });
    assert(low >= 0.16 && low <= 1, 'низкое давление вне диапазона: ' + low);
    assert(high >= 0.16 && high <= 1, 'высокое давление вне диапазона: ' + high);
});

test('мышь: быстрый штрих даёт меньшее давление', () => {
    const ctx = load(['brushPresetSettings', 'brushPressure']);
    const slow = ctx.brushPressure({ pointerType: 'mouse', pressure: 0, timeStamp: 100 }, { x: 0, y: 0 });
    const fast = ctx.brushPressure({ pointerType: 'mouse', pressure: 0, timeStamp: 110 }, { x: 60, y: 0 });
    assert(fast < slow, 'быстрый штрих должен быть тоньше: ' + fast + ' vs ' + slow);
    const preset = ctx.brushPresetSettings('paint');
    assert(fast >= preset.pressureMin - 1e-9 && fast <= preset.pressureMax + 1e-9,
        'давление вне диапазона пресета: ' + fast);
});

test('мышь: обычная скорость не упирается в минимум пресета', () => {
    const ctx = load(['brushPresetSettings', 'brushPressure']);
    // 400 px/с — спокойное рисение: мазок должен оставаться почти полной толщины.
    const value = ctx.brushPressure({ pointerType: 'mouse', pressure: 0, timeStamp: 100 }, { x: 0, y: 0 });
    const normal = ctx.brushPressure({ pointerType: 'mouse', pressure: 0, timeStamp: 116 }, { x: 6.4, y: 0 });
    const preset = ctx.brushPresetSettings('paint');
    assert(value === preset.pressureMax, 'первый сэмпл должен быть полной толщины: ' + value);
    assert(normal > preset.pressureMin, 'обычная скорость не должна давать минимум: ' + normal);
    assert(normal < preset.pressureMax, 'обычная скорость должна быть тоньше максимума: ' + normal);
});

test('appendStrokePoint сохраняет давление в точке', () => {
    const ctx = load(['appendStrokePoint'], {
        state: { camera: { zoom: 1 }, draft: { points: [{ x: 0, y: 0 }] } }
    });
    ctx.appendStrokePoint({ x: 10, y: 0 }, 0.37);
    const points = ctx.state.draft.points;
    assert(points.length === 2, 'точка не добавлена');
    assert(points[1].p === 0.37, 'ожидалось p = 0.37, получено ' + points[1].p);
    assert(points[1].x === 10 && points[1].y === 0, 'координаты искажены');
});

test('appendStrokePoint не добавляет точки ближе 0.8 px', () => {
    const ctx = load(['appendStrokePoint'], {
        state: { camera: { zoom: 1 }, draft: { points: [{ x: 0, y: 0 }] } }
    });
    ctx.appendStrokePoint({ x: 0.4, y: 0 }, 0.5);
    assert(ctx.state.draft.points.length === 1, 'точка добавлена слишком близко');
});

test('appendStrokePoint без давления пишет p = 1', () => {
    const ctx = load(['appendStrokePoint'], {
        state: { camera: { zoom: 1 }, draft: { points: [{ x: 0, y: 0 }] } }
    });
    ctx.appendStrokePoint({ x: 5, y: 0 });
    assert(ctx.state.draft.points[1].p === 1, 'ожидалось p = 1');
});

console.log('\nПресеты и геометрия:');

test('все 4 пресета заданы с толщиной и прозрачностью', () => {
    const ctx = load(['brushPresetSettings']);
    for (const type of ['paint', 'pencil', 'marker', 'soft']) {
        const preset = ctx.brushPresetSettings(type);
        assert(preset && preset.widthScale > 0, 'пресет ' + type + ' без widthScale');
        assert(preset.opacity > 0 && preset.opacity <= 1, 'пресет ' + type + ' с неверной opacity');
        assert(preset.pressureMin >= 0 && preset.pressureMax <= 1, 'пресет ' + type + ' с неверным диапазоном давления');
    }
    assert(ctx.brushPresetSettings('unknown').widthScale === ctx.brushPresetSettings('paint').widthScale,
        'неизвестный пресет должен fall back на paint');
});

test('острый угол сохраняется (есть line-сегмент)', () => {
    const ctx = load(GEOMETRY_FUNCTIONS);
    const points = [];
    for (let x = 0; x <= 40; x++) points.push({ x, y: 0, p: 1 });
    for (let y = 1; y <= 40; y++) points.push({ x: 40, y, p: 1 });
    const segments = ctx.fitStrokeBezierSegments(points, 1.2);
    assert(segments.length >= 1, 'сегменты не построены');
    assert(segments.some(segment => segment.kind === 'line'), 'угол не сохранён: нет line-сегмента');
});

test('плавная дуга даёт bezier-сегменты', () => {
    const ctx = load(GEOMETRY_FUNCTIONS);
    const points = [];
    for (let index = 0; index <= 30; index++) {
        const angle = Math.PI * index / 30;
        points.push({ x: 50 + 40 * Math.cos(angle), y: 40 * Math.sin(angle), p: 1 });
    }
    const segments = ctx.fitStrokeBezierSegments(points, 1.2);
    assert(segments.length >= 1, 'сегменты не построены');
    assert(segments.some(segment => segment.kind === 'bezier'), 'нет bezier-сегмента для гладкой дуги');
});

test('давление попадает в сегменты (p переносится)', () => {
    const ctx = load(GEOMETRY_FUNCTIONS);
    const points = [];
    for (let index = 0; index <= 12; index++) {
        points.push({ x: index * 10, y: Math.sin(index / 3) * 4, p: 0.2 + index * 0.05 });
    }
    const segments = ctx.fitStrokeBezierSegments(points, 1.2);
    const first = segments[0];
    assert(first && typeof first.from.p === 'number', 'давление не перенесено в сегменты');
});

test('сходинка миші не вважається кутом: усі сегменти bezier', () => {
    const ctx = load(GEOMETRY_FUNCTIONS);
    const points = [];
    for (let index = 0; index < 20; index++) {
        const step = Math.floor(index / 2);
        points.push(index % 2 === 0
            ? { x: step, y: step, p: 1 }
            : { x: step + 1, y: step, p: 1 });
    }
    const segments = ctx.fitStrokeBezierSegments(points, 1.2);
    assert(segments.length > 0, 'сегменты не построены');
    assert(segments.every(segment => segment.kind === 'bezier'),
        'сходинки не должны перетворюватися на line-сегменти');
});

test('фінальний рендер не викидає дрібні точки (без RDP)', () => {
    const ctx = load(GEOMETRY_FUNCTIONS);
    const points = [];
    for (let index = 0; index <= 30; index++) {
        points.push({ x: index * 5, y: Math.sin(index) * 0.4, p: 1 });
    }
    const segments = ctx.fitStrokeBezierSegments(points, 1.2);
    assert(segments.length === points.length - 1, 'усі вузли мають лишитися');
    assert(segments.every(segment => segment.kind === 'bezier'), 'дрібні хвилі не є кутами');
});

console.log('\nВходной стабилизатор и отличия пресетов:');

test('стабілізатор миші прибирає сходинки, стилус не змінює', () => {
    const ctx = load(['brushPresetSettings', 'startBrushStabilizer', 'stabilizeBrushScreenPoint'], {
        state: { brushType: 'paint', brushStabilizer: null }
    });
    ctx.startBrushStabilizer({ x: 0, y: 0 }, 'mouse');
    const raw = [
        { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 },
        { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 }
    ];
    for (const sample of raw) {
        const point = ctx.stabilizeBrushScreenPoint(sample, 'mouse');
        assert(Math.abs(point.x - point.y) <= 0.75,
            'сходинка не згладжена: ' + point.x + ',' + point.y);
    }
    ctx.startBrushStabilizer({ x: 0, y: 0 }, 'pen');
    const penRaw = { x: 1, y: 0 };
    const pen = ctx.stabilizeBrushScreenPoint(penRaw, 'pen');
    assert(pen === penRaw && pen.x === 1 && pen.y === 0, 'стилус не має згладжуватися');
    ctx.startBrushStabilizer({ x: 0, y: 0 }, 'mouse');
    const fast = ctx.stabilizeBrushScreenPoint({ x: 20, y: 0 }, 'mouse');
    assert(fast.x === 20 && fast.y === 0, 'швидкий рух не має відставати');
});

test('«Мазок кистью» и «Карандаш» визуально разведены', () => {
    const ctx = load(['brushPresetSettings']);
    const paint = ctx.brushPresetSettings('paint');
    const pencil = ctx.brushPresetSettings('pencil');
    assert(paint.widthScale >= pencil.widthScale * 1.8,
        'мазок должен быть заметно шире карандаша');
    assert(paint.opacity > pencil.opacity,
        'мазок должен быть плотнее карандаша');
    assert(paint.grain === 0 && pencil.grain > 0,
        'карандаш должен иметь зерно, мазок — нет');
});

console.log('\nSource guards:');

test('brushPressure реально вызывается при вводе', () => {
    const calls = appSource.split('brushPressure(').length - 1;
    assert(calls >= 2, 'ожидалось определение + вызов(ы), найдено ' + calls);
    const body = extractFunction('appendPointerStrokeSamples');
    assert(body.includes('brushPressure(sample, rawWorld)'),
        'coalesced-сэмплы не меряют давление');
    assert(body.includes('brushPressure(event, fallbackWorld)'),
        'обычный сэмпл не меряет давление');
    assert(body.includes('stabilizeBrushScreenPoint('),
        'сэмплы не проходят через входной стабилизатор');
});

test('рендер использует object.brush и пресеты', () => {
    assert(/object\.type === 'stroke' && object\.brush/.test(appSource),
        'drawObjectContent не выбирает кисть по object.brush');
    assert(/function drawVariableBrushStroke/.test(appSource), 'нет функции drawVariableBrushStroke');
    assert(/const BRUSH_PRESETS = \{/.test(appSource), 'нет таблицы BRUSH_PRESETS');
});

test('стили линии (волна/каллиграфия/пунктир) не перекрыты кистью', () => {
    const body = extractFunction('drawObjectContent');
    const calligraphy = body.indexOf("lineStyle === 'calligraphy'");
    const wavy = body.indexOf("lineStyle === 'wavy'");
    const brush = body.indexOf('drawVariableBrushStroke(ctx, object)');
    assert(calligraphy >= 0 && wavy >= 0, 'стили линии должны остаться в ветке штриха');
    assert(brush > wavy && brush > calligraphy, 'кисть не должна перекрывать волну/каллиграфию');
    assert(/lineStyle === 'solid'/.test(body), 'кисть должна применяться только к сплошному штриху');
});

test('старые штрихи без давления рисуются старым рендером', () => {
    assert(/function strokeHasPressure/.test(appSource), 'нет функции strokeHasPressure');
    assert(/strokeHasPressure\(points\)/.test(appSource), 'старая проверка давления не используется в рендере');
});

test('в popover «Штрих» нет пресетов кисти (стили линии не тронуты)', () => {
    const start = htmlSource.indexOf('id="line-style-popover"');
    assert(start >= 0, 'нет popover «Штрих»');
    const end = htmlSource.indexOf('</div>', start);
    const popover = htmlSource.slice(start, end);
    assert(!/data-brush/.test(popover), 'в popover «Штрих» не должно быть пресетов кисти');
    assert(!/brush-choice/.test(popover), 'в popover «Штрих» не должно быть кнопок кисти');
    const styles = popover.match(/data-style="([a-z]+)"/g) || [];
    assert(styles.length === 6, 'ожидалось 6 стилей линии, найдено ' + styles.length);
});

test('в интерфейсе нет второго контрола кисти', () => {
    assert(!/id="brush-type-trigger"/.test(htmlSource), 'второй контрол выбора кисти не нужен');
    assert(!/id="brush-menu"/.test(htmlSource), 'отдельное меню кистей не нужно');
    assert(!/class="brush-choice/.test(htmlSource), 'кнопок выбора пресета в разметке нет');
});

test('Shift+B переключает пресет и показывает подсказку', () => {
    assert(/Object\.keys\(BRUSH_PRESETS\)/.test(appSource), 'переключатель не использует таблицу пресетов');
    assert(/flashStatusText\(t\('Кисть: \{brush\}'/.test(appSource), 'нет подсказки о текущей кисти');
    assert(/function flashStatusText/.test(appSource), 'нет функции flashStatusText');
});

test('названия пресетов локализованы', () => {
    const ctx = load(['brushTypeName']);
    assert(ctx.brushTypeName('paint') === 'Мазок кистью', 'нет названия для paint');
    assert(ctx.brushTypeName('pencil') === 'Карандаш', 'нет названия для pencil');
    assert(ctx.brushTypeName('marker') === 'Маркер', 'нет названия для marker');
    assert(ctx.brushTypeName('soft') === 'Мягкая кисть', 'нет названия для soft');
});

test('старый комментарий про «pressure не сохраняем» удалён', () => {
    assert(!/pressure не сохраняем/.test(appSource), 'комментарий устарел');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
