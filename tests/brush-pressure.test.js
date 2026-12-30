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

console.log('\nПост-корекція, flick-тейпер і маркер:');

test('пост-корекція: кінці фіксовані, тремтіння зменшується, час збережено', () => {
    const ctx = load(['brushPresetSettings', 'brushPointPressure', 'simplifyStrokePointsPressureAware', 'postCorrectBrushStroke']);
    const points = [];
    for (let index = 0; index <= 20; index++) {
        points.push({ x: index * 2, y: index % 2 === 0 ? 0 : 1.2, p: 1, t: index * 8 });
    }
    const result = ctx.postCorrectBrushStroke(points, 'paint', 6, 2);
    assert(result.length >= 2, 'штрих зник');
    assert(result[0].x === points[0].x && result[0].y === points[0].y, 'початок зсунувся');
    assert(result[0].t === 0, 'час початку загублено');
    const last = result[result.length - 1];
    const rawLast = points[points.length - 1];
    assert(last.x === rawLast.x && last.y === rawLast.y, 'кінець зсунувся');
    assert(last.t === rawLast.t, 'час кінця загублено');
    assert(Math.max(...result.map(point => Math.abs(point.y))) < 1.1,
        'тремтіння не зменшилося');
});

test('RDP з урахуванням тиску зберігає перепад натиску на прямій', () => {
    const ctx = load(['brushPointPressure', 'simplifyStrokePointsPressureAware']);
    const points = [
        { x: 0, y: 0, p: 1 },
        { x: 10, y: 0, p: 1 },
        { x: 20, y: 0, p: 0.2 },
        { x: 30, y: 0, p: 1 },
        { x: 40, y: 0, p: 1 }
    ];
    const withPressure = ctx.simplifyStrokePointsPressureAware(points, 0.5, 10);
    assert(withPressure.length > 2, 'перепад тиску зник: лишилось ' + withPressure.length);
    assert(withPressure.some(point => point.x === 20 && point.p === 0.2), 'точка перепаду тиску загублена');
    const flat = ctx.simplifyStrokePointsPressureAware(points.map(point => ({ ...point, p: 1 })), 0.5, 10);
    assert(flat.length === 2, 'рівний тиск на прямій має стиснутися до 2 точок: ' + flat.length);
});

test('flick: стилус — за кінцевим тиском, миша — за швидкістю останніх 35 мс', () => {
    const ctx = load(['computeBrushExitFlick', 'brushPointPressure']);
    const pen = ctx.computeBrushExitFlick([{ x: 0, y: 0, p: 1 }, { x: 10, y: 0, p: 0.3 }], 'pen', 1);
    assert(Math.abs(pen - 0.7) < 1e-9, 'перо: очікувалось 1 − 0.3 = 0.7, отримано ' + pen);
    const fast = ctx.computeBrushExitFlick([
        { x: 0, y: 0, p: 1, t: 0 },
        { x: 13, y: 0, p: 1, t: 16 },
        { x: 29, y: 0, p: 1, t: 32 }
    ], 'mouse', 1);
    const slow = ctx.computeBrushExitFlick([
        { x: 0, y: 0, p: 1, t: 0 },
        { x: 1, y: 0, p: 1, t: 16 },
        { x: 2, y: 0, p: 1, t: 32 }
    ], 'mouse', 1);
    assert(fast === 1, 'швидкий мах має дати flick = 1, отримано ' + fast);
    assert(slow === 0, 'повільна зупинка має дати flick = 0, отримано ' + slow);
    const legacy = ctx.computeBrushExitFlick([{ x: 0, y: 0, p: 1 }, { x: 10, y: 0, p: 1 }], 'mouse', 1);
    assert(legacy === 1, 'старий штрих без часу має поводитись як раніше (flick = 1)');
    const zoomed = ctx.computeBrushExitFlick([
        { x: 0, y: 0, p: 1, t: 0 },
        { x: 1, y: 0, p: 1, t: 16 }
    ], 'mouse', 10);
    assert(zoomed > 0.5 && zoomed < 0.8, 'zoom має переводити світову швидкість в екранну: ' + zoomed);
});

test('tipMin: мінімум товщини на кінцях заданий у пресетах', () => {
    const ctx = load(['brushPresetSettings']);
    assert(ctx.brushPresetSettings('paint').tipMin === 0.08, 'paint: tipMin має бути 0.08');
    assert(ctx.brushPresetSettings('pencil').tipMin === 0.25, 'pencil: tipMin має бути 0.25');
    assert(ctx.brushPresetSettings('marker').tipMin === 1, 'marker: tipMin має бути 1');
    assert(ctx.brushPresetSettings('soft').tipMin === 0.08, 'soft: tipMin має бути 0.08');
});

test('flick подовжує хвіст, tipMin задає радіус на кінці', () => {
    const samples = [0, 10, 25, 40, 45, 50].map(x => ({ x, y: 0, p: 1 }));
    const cmds = [];
    class Path2D {
        moveTo(x, y) { cmds.push({ kind: 'moveTo', x, y }); }
        lineTo(x, y) { cmds.push({ kind: 'lineTo', x, y }); }
        arc(x, y, r) { cmds.push({ kind: 'arc', x, y, r }); }
        closePath() { cmds.push({ kind: 'closePath' }); }
    }
    const ctx = load(['brushPresetSettings', 'brushPointPressure', 'brushPressureFactor', 'buildBrushStrokePath'], {
        Path2D,
        state: { brushType: 'paint', camera: { zoom: 1 }, draft: null }
    });
    const base = ctx.brushPresetSettings('paint');
    const radiusAt = x => Math.max(...cmds
        .filter(cmd => cmd.kind === 'lineTo' && Math.abs(cmd.x - x) < 1e-6)
        .map(cmd => Math.abs(cmd.y)));
    ctx.buildBrushStrokePath(samples, 10, { ...base, flick: 0 });
    const slowRadius = radiusAt(40);
    cmds.length = 0;
    ctx.buildBrushStrokePath(samples, 10, { ...base, flick: 1 });
    const fastRadius = radiusAt(40);
    assert(fastRadius < slowRadius - 0.3,
        'швидкий flick має довший хвіст (тонше ближче до кінця): ' + fastRadius + ' vs ' + slowRadius);
    const endRadius = radiusAt(50);
    assert(Math.abs(endRadius - 0.4) < 0.05, 'на кінці радіус має бути tipMin × ширина / 2 = 0.4, отримано ' + endRadius);
});

test('маркер: multiply на світлій темі, screen на темній, source-over на прозорому експорті', () => {
    const ctx = load(['brushPresetSettings', 'boardThemeName', 'brushBlendMode'], {
        state: { boardTheme: 'light' },
        exportBlendOverride: null
    });
    const marker = ctx.brushPresetSettings('marker');
    assert(marker.blend === 'marker', 'у маркера немає blend: marker');
    assert(ctx.brushBlendMode(marker) === 'multiply', 'світла тема: очікувався multiply');
    ctx.state.boardTheme = 'dark';
    assert(ctx.brushBlendMode(marker) === 'screen', 'темна тема: очікувався screen');
    ctx.exportBlendOverride = 'source-over';
    assert(ctx.brushBlendMode(marker) === null, 'прозорий експорт: очікувався source-over');
    ctx.exportBlendOverride = 'multiply';
    ctx.state.boardTheme = 'dark';
    assert(ctx.brushBlendMode(marker) === 'multiply', 'білий аркуш: очікувався multiply');
    ctx.exportBlendOverride = null;
    assert(ctx.brushBlendMode(ctx.brushPresetSettings('paint')) === null, 'paint не має blend-режиму');
});

test('рендер маркера виставляє globalCompositeOperation і відновлює його', () => {
    const calls = [];
    class Path2D {
        moveTo() {}
        lineTo() {}
        arc() {}
        closePath() {}
    }
    const ctxMock = {
        globalCompositeOperation: 'source-over',
        globalAlpha: 1,
        fillStyle: '',
        save() { calls.push({ op: 'save', composite: this.globalCompositeOperation }); },
        restore() {
            calls.push({ op: 'restore', composite: this.globalCompositeOperation });
            this.globalCompositeOperation = 'source-over';
        },
        beginPath() {},
        arc() {},
        fill() { calls.push({ op: 'fill', composite: this.globalCompositeOperation, alpha: this.globalAlpha }); }
    };
    const ctx = load([
        'brushPresetSettings', 'brushBlendMode', 'boardThemeName',
        'drawVariableBrushStroke', 'brushStrokePaths', 'buildBrushStrokePath',
        'brushSegmentSamples', 'strokeBezierSegments', 'fitStrokeBezierSegments',
        'centripetalBezierControls', 'strokeCornerAngle', 'strokeStableCornerAngle',
        'brushPointPressure', 'brushPressureFactor', 'computeBrushExitFlick'
    ], {
        Path2D,
        state: { boardTheme: 'light', brushType: 'paint', camera: { zoom: 1 }, stroke: '#000000', width: 3 },
        exportBlendOverride: null,
        brushStrokePathMemo: new WeakMap()
    });
    const object = {
        type: 'stroke', brush: 'marker', color: '#ff0000', width: 4, flick: 0.5,
        points: [{ x: 0, y: 0, p: 1 }, { x: 10, y: 0, p: 1 }, { x: 20, y: 0, p: 1 }]
    };
    ctx.drawVariableBrushStroke(ctxMock, object);
    assert(calls.some(call => call.op === 'fill' && call.composite === 'multiply'),
        'маркер не використав multiply: ' + JSON.stringify(calls));
    assert(calls.some(call => call.op === 'restore' && call.composite === 'multiply'),
        'globalCompositeOperation не скидається через restore');
    calls.length = 0;
    ctx.state.boardTheme = 'dark';
    ctx.brushStrokePathMemo = new WeakMap();
    ctx.drawVariableBrushStroke(ctxMock, object);
    assert(calls.some(call => call.op === 'fill' && call.composite === 'screen'),
        'маркер не використав screen на темній темі: ' + JSON.stringify(calls));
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

test('коміт штриха: flick → пост-корекція → помічник → заморозка', () => {
    const body = extractFunction('pointerUp');
    const flick = body.indexOf('computeBrushExitFlick(');
    const post = body.indexOf('postCorrectBrushStroke(');
    const assist = body.indexOf('applyPenAssist(');
    const frozen = body.indexOf('simplifiedStrokeObjects.add(');
    assert(flick >= 0 && post >= 0 && assist >= 0 && frozen >= 0, 'у pointerUp не всі кроки коміту');
    assert(flick < post && post < assist && assist < frozen, 'порядок кроків коміту неправильний');
    assert(/finishedStroke\.flick = /.test(body), 'flick не зберігається у штриху');
    const append = extractFunction('appendStrokePoint');
    assert(/point\.t = Math\.round\(timestamp\)/.test(append), 'час точки не зберігається');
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

test('контрол «Тип» один, лише для інструмента «Кисть» (+ спільний у мультивыделении)', () => {
    const triggers = htmlSource.match(/id="brush-type-trigger"/g) || [];
    assert(triggers.length === 1, 'тригер вибору пресета має бути один у панелі кисті, знайдено ' + triggers.length);
    assert(/id="brush-type-popover"/.test(htmlSource), 'окреме меню пресетів «Тип» немає в розмітці');
    assert(/id="selection-brush-type-trigger"/.test(htmlSource), 'спільний тригер мультивыделения «Тип» немає');
    assert(!/class="brush-choice/.test(htmlSource), 'старих кнопок вибору пресета в разметке немає');
    assert(/function syncBrushTypeControls\(\)[\s\S]{0,220}state\.tool === 'pen'/.test(appSource),
        'контрол «Тип» показується лише для інструмента «Кисть»');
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

test('previewRenderObject: штрих пензля не спрощується під час зуму/кешу', () => {
    const ctx = load(['previewRenderObject', 'simplifyPolylineRdp'], { strokeSimplifyMemo: new WeakMap() });
    const points = [
        { x: 0, y: 0, p: 1 },
        { x: 1, y: 0.05, p: 1 },
        { x: 2, y: 0, p: 1 }
    ];
    const brushStroke = { type: 'stroke', brush: 'paint', points };
    assert(ctx.previewRenderObject(brushStroke, 5) === brushStroke,
        'штрих пензля не повинен проходити RDP у preview');
    const plainStroke = { type: 'stroke', points };
    assert(ctx.previewRenderObject(plainStroke, 5).points.length === 2,
        'звичайний штрих без пензля далі спрощується');
});

test('межі штриха пензля покривають реальний силует (widthScale/softness)', () => {
    const ctx = load(['brushPresetSettings', 'isNodeCurve', 'objectBounds', 'getExportObjectBounds'], {
        state: { width: 3, lineStyle: 'solid', camera: { zoom: 1 }, brushType: 'paint' }
    });
    const points = [{ x: 0, y: 0, p: 1 }, { x: 100, y: 0, p: 1 }];
    const expected = {
        paint: 12 * 1.25 / 2,
        marker: 12 * 1.7 / 2,
        soft: 12 * 1.6 * (1 + 0.6) / 2
    };
    for (const [brush, radius] of Object.entries(expected)) {
        const object = { type: 'stroke', brush, width: 12, points, style: 'solid' };
        const box = ctx.getExportObjectBounds(object);
        assert(box.y <= -radius + 1e-6 && box.y + box.height >= radius - 1e-6,
            `${brush}: межа ${box.y}..${box.y + box.height} не покриває радіус ${radius}`);
    }
    const plain = ctx.getExportObjectBounds({ type: 'stroke', width: 12, points, style: 'solid' });
    assert(plain.y === -6 && plain.height === 12, 'без пензля межі лишились як були');
});

test('eraseAt ставить у dirty-чергу актуальні межі об’єкта перед видаленням', () => {
    const bounds = { x: 1, y: 2, width: 3, height: 4 };
    const object = { id: 's1', type: 'stroke', points: [] };
    const layer = { id: 'l1', objects: [object] };
    let queued = null;
    let unlinked = null;
    let remembers = 0;
    const ctx = load(['eraseAt'], {
        state: {
            selectedIds: new Set(['s1']),
            selected: 's1',
            camera: { zoom: 1 },
            layers: [layer],
            dragMode: { kind: 'erase' }
        },
        findObjectAt: () => ({ object, layer }),
        remember: () => { remembers++; },
        queueStaticCacheDirty: rect => { queued = rect; },
        getStaticCacheObjectBounds: () => bounds,
        unlinkConnectorsFromObject: id => { unlinked = id; },
        updatePanels: () => {}
    });
    ctx.eraseAt({ x: 0, y: 0 });
    assert(remembers === 1, 'перед видаленням має бути один запис історії');
    assert(queued === bounds, 'dirty-прямокутник має братись із getStaticCacheObjectBounds');
    assert(unlinked === 's1', 'конектори відв’язано');
    assert(layer.objects.length === 0, 'об’єкт видалено з шару');
    assert(ctx.state.selectedIds.size === 0 && ctx.state.selected === null, 'виділення очищено');
});

test('eraseAt записує історію один раз за жест ластика і не чіпає її на промаху', () => {
    const objects = [{ id: 'a', type: 'stroke', points: [] }, { id: 'b', type: 'stroke', points: [] }];
    const layer = { id: 'l1', objects };
    let remembers = 0;
    const ctx = load(['eraseAt'], {
        state: {
            selectedIds: new Set(),
            selected: null,
            camera: { zoom: 1 },
            layers: [layer],
            dragMode: { kind: 'erase' }
        },
        findObjectAt: point => {
            const index = point.x === 0 ? -1 : 0;
            return index < 0 || !objects[index] ? null : { object: objects[index], layer };
        },
        remember: () => { remembers++; },
        queueStaticCacheDirty: () => {},
        getStaticCacheObjectBounds: () => ({ x: 0, y: 0, width: 1, height: 1 }),
        unlinkConnectorsFromObject: () => {},
        updatePanels: () => {}
    });
    ctx.eraseAt({ x: 0, y: 0 });
    assert(remembers === 0, 'промах ластика не має створювати запис історії');
    ctx.eraseAt({ x: 1, y: 0 });
    ctx.eraseAt({ x: 2, y: 0 });
    assert(remembers === 1, 'у межах одного жесту історія пишеться один раз');
    ctx.state.dragMode = { kind: 'erase' };
    objects.push({ id: 'c', type: 'stroke', points: [] });
    ctx.eraseAt({ x: 3, y: 0 });
    assert(remembers === 2, 'новий жест ластика створює окремий запис історії');
});

test('moveObject зберігає поля точок штриха (тиск p, час t) — вид кисті не губиться', () => {
    const ctx = load(['moveObject']);
    const object = {
        type: 'stroke', brush: 'paint',
        points: [{ x: 1, y: 2, p: 0.4, t: 10 }, { x: 3, y: 4, p: 0.9, t: 20 }]
    };
    ctx.moveObject(object, 10, -5);
    assert(object.points.length === 2, 'кількість точок збережено');
    assert(Math.abs(object.points[0].x - 11) < 1e-9 && Math.abs(object.points[0].y + 3) < 1e-9, 'координати зсунуто');
    assert(object.points[0].p === 0.4 && object.points[0].t === 10, 'поля першої точки (p, t) збережено');
    assert(object.points[1].p === 0.9 && object.points[1].t === 20, 'поля другої точки (p, t) збережено');
});

test('resizeObjectFromHandle зберігає поля точок штриха (тиск p)', () => {
    const original = {
        id: 's1', type: 'stroke',
        points: [{ x: 0, y: 0, p: 0.3 }, { x: 10, y: 10, p: 0.8 }]
    };
    const object = { id: 's1', type: 'stroke', points: original.points.map(point => ({ ...point })) };
    const ctx = load(['resizeObjectFromHandle'], {
        objectBounds: () => ({ x: 0, y: 0, width: 10, height: 10 }),
        toObjectSpace: point => point
    });
    ctx.resizeObjectFromHandle(object, original, { x: 20, y: 20 }, 2, false, false);
    assert(object.points[0].p === 0.3 && object.points[1].p === 0.8, 'тиск точок збережено після ресайзу');
    assert(Math.abs(object.points[1].x - 20) < 1e-9 && Math.abs(object.points[1].y - 20) < 1e-9, 'точки масштабовано');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
