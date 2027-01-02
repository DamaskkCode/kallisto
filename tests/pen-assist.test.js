/*
 * Тести помічників кисті («Лінії»/«Фігури») та їх збереження на кожній дошці.
 *
 * Модель:
 *   state.penAssist — 'none' | 'straighten' | 'shapes' (взаємовиключні;
 *   прапорці «Лінії»/«Фігури» у меню кисті).
 *
 * Помічник — налаштування конкретної дошки: записується разом із даними доски
 * (історія, знімки, чернетка, IndexedDB) і відновлюється при відкритті.
 * Тест ганяє справжню applyStoredPenAssist() з app.js у вім-пісочниці та
 * сверджить записи/відновлення з джерелами (source guards).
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
        console.log('  \u2713 ' + name);
    } catch (error) {
        failed++;
        console.log('  \u2717 ' + name + '\n      ' + error.message);
    }
}
function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

// Витягуємо справжню applyStoredPenAssist() з app.js — до її сусіда
// applyBoardThemeValue(), щоб узяти лише тіло функції.
const fnStart = appSource.indexOf('function applyStoredPenAssist');
if (fnStart < 0) throw new Error('не знайдено applyStoredPenAssist у app.js');
const fnEnd = appSource.indexOf('/**', fnStart + 1);
if (fnEnd < 0) throw new Error('не знайдено кінця applyStoredPenAssist');
const fnSource = appSource.slice(fnStart, fnEnd);

function restore(data, initial) {
    const state = { penAssist: initial || 'shapes' };
    let syncs = 0;
    const sandbox = { state, syncPenAssistControls: () => { syncs++; } };
    const context = vm.createContext(sandbox);
    vm.runInContext(fnSource, context);
    context.applyStoredPenAssist(data);
    return { penAssist: state.penAssist, syncs };
}

function countOccurrences(haystack, needle) {
    return haystack.split(needle).length - 1;
}

console.log('Відновлення помічника із збережених даних (applyStoredPenAssist):');

test('переносить валідні режими без змін', () => {
    assert(restore({ penAssist: 'shapes' }).penAssist === 'shapes', 'shapes не перенесено');
    assert(restore({ penAssist: 'straighten' }).penAssist === 'straighten', 'straighten не перенесено');
    assert(restore({ penAssist: 'none' }).penAssist === 'none', 'none не перенесено');
});

test('старі доски без поля вимикають помічника', () => {
    assert(restore({}).penAssist === 'none', 'без поля -> none');
    assert(restore(null).penAssist === 'none', 'null -> none');
    assert(restore({ penAssist: 'bogus' }).penAssist === 'none', 'сміття -> none');
    assert(restore({ penAssist: 42 }).penAssist === 'none', 'не рядок -> none');
});

test('синхронізує прапорці після відновлення', () => {
    assert(restore({ penAssist: 'shapes' }).syncs === 1, 'syncPenAssistControls не викликано');
});

console.log('\nЗапис і відновлення у сховищі (source guards):');

test('помічник записується у чотири серіалізатори доски', () => {
    // snapshot() історії, draftSnapshot() чернетки, buildSnapshotData() знімка
    // та boardData у persistCurrentBoard() — усі чотири мусіть писати penAssist.
    const writes = countOccurrences(appSource, 'penAssist: state.penAssist');
    assert(writes === 4, 'очікувалось 4 записи penAssist, знайдено ' + writes);
});

test('відновлення викликає applyStoredPenAssist на всіх чотирох шляхах', () => {
    ['applyStoredPenAssist(draft)', 'applyStoredPenAssist(saved)',
        'applyStoredPenAssist(data)', 'applyStoredPenAssist(boardData)']
        .forEach(call => assert(appSource.includes(call), 'немає виклику ' + call));
    const total = countOccurrences(appSource, 'applyStoredPenAssist(');
    assert(total === 5, 'очікувалось 5 входжень (визначення + 4 виклики), знайдено ' + total);
});

test('прапорці «Лінії»/«Фігури» лишаються взаємовиключними', () => {
    assert(appSource.includes("state.penAssist = input.checked ? mode : 'none'"),
        'обробник прапорців більше не пише state.penAssist');
    assert(appSource.includes("const visible = state.tool === 'pen'"),
        'видимість блоку помічників не прив\u2019язана до інструмента');
});

console.log('\nПомічники на реальному потоці штриха:');

function extractFunction(source, name) {
    const start = source.indexOf('function ' + name + '(');
    if (start < 0) throw new Error('не знайдено ' + name + ' у app.js');
    const open = source.indexOf('{', start);
    let depth = 0;
    let quote = '';
    for (let index = open; index < source.length; index++) {
        const char = source[index];
        if (quote) {
            if (char === '\\') { index++; continue; }
            if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && source[index + 1] === '/') {
            while (index < source.length && source[index] !== '\n') index++;
            continue;
        }
        if (char === '/' && source[index + 1] === '*') {
            index += 2;
            while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index++;
            index++;
            continue;
        }
        if (char === '{') depth++;
        else if (char === '}') {
            depth--;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    throw new Error('незакритий ' + name);
}

function extractConst(source, name) {
    const start = source.indexOf('const ' + name + ' =');
    if (start < 0) throw new Error('не знайдено const ' + name);
    let depth = 0;
    let quote = '';
    for (let index = start; index < source.length; index++) {
        const char = source[index];
        if (quote) {
            if (char === '\\') { index++; continue; }
            if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '{') depth++;
        else if (char === '}') {
            depth--;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    throw new Error('незакритий const ' + name);
}

class TestPath2D {
    constructor() { this.ops = []; }
    moveTo(x, y) { this.ops.push(['moveTo', x, y]); }
    lineTo(x, y) { this.ops.push(['lineTo', x, y]); }
    closePath() { this.ops.push(['closePath']); }
}

function penSandbox() {
    const sandbox = { state: { penAssist: 'none', camera: { zoom: 1 } }, console, Path2D: TestPath2D };
    const context = vm.createContext(sandbox);
    vm.runInContext(extractConst(appSource, 'BRUSH_PRESETS') + ';', context);
    [
        'brushPresetSettings', 'brushPointPressure', 'strokeAveragePressure',
        'strokePathLength', 'strokeChordMetrics', 'simplifyPolylineRdp',
        'simplifyStrokePointsPressureAware', 'simplifyClosedStroke',
        'strokeEnclosedArea', 'fitStrokeEllipse', 'ellipseRadialDeviation',
        'polygonTurnAngle', 'mergePolygonVertices', 'strokeSegmentsIntersect',
        'polygonSelfIntersects', 'strokeLooksPolygonal', 'straightenPenStroke',
        'recognizePenShape', 'applyPenAssist', 'postCorrectBrushStroke',
        'densifyStrokePoints', 'buildTaperedStrokePath'
    ].forEach(name => vm.runInContext(extractFunction(appSource, name), context));
    return context;
}

const PEN = penSandbox();
const BRUSHES = ['paint', 'pencil', 'marker', 'soft'];
const STYLES = ['solid', 'wavy', 'calligraphy', 'dotted', 'dashed', 'dashdot'];

function penDraft(points, extra = {}) {
    return {
        id: 'pen-1', type: 'stroke', brush: 'paint', pointerType: 'pen',
        points, color: '#123456', fillColor: '#ffffff', fill: false,
        width: 4, style: 'dashed', ...extra
    };
}

function withAssist(mode, draft, zoom = 1) {
    PEN.state.penAssist = mode;
    PEN.state.camera.zoom = zoom;
    return PEN.applyPenAssist(draft);
}

function polishLine(length = 300, spacing = 2, tremor = 1) {
    const points = [];
    const count = Math.round(length / spacing);
    for (let index = 0; index <= count; index++) {
        const distance = index * spacing;
        points.push({
            x: 30 + distance,
            y: 50 + distance * 0.3 + Math.sin(distance / 9) * tremor,
            p: 1
        });
    }
    return points;
}

function polygonPoints(vertices, spacing = 2) {
    const points = [];
    for (let side = 0; side < vertices.length; side++) {
        const from = vertices[side];
        const to = vertices[(side + 1) % vertices.length];
        const steps = Math.max(2, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / spacing));
        for (let index = 0; index < steps; index++) {
            const t = index / steps;
            points.push({
                x: from.x + (to.x - from.x) * t,
                y: from.y + (to.y - from.y) * t,
                p: 1
            });
        }
    }
    const first = vertices[0];
    points.push({ x: first.x, y: first.y, p: 1 });
    return points;
}

function ellipsePoints(cx, cy, rx, ry, spacing = 2) {
    const points = [];
    const steps = Math.round(Math.PI * (rx + ry) / spacing);
    for (let index = 0; index <= steps; index++) {
        const angle = index / steps * Math.PI * 2;
        points.push({ x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry, p: 1 });
    }
    return points;
}

test('«Лінії» випрямляють 2-точковий штрих після пост-корекції', () => {
    const raw = polishLine();
    BRUSHES.forEach(brush => {
        const corrected = PEN.postCorrectBrushStroke(
            raw.map(point => ({ ...point })), brush, 4, .45
        );
        assert(corrected.length <= raw.length, brush + ': пост-корекція не зменшила точки');
        const draft = penDraft(corrected, { brush });
        const out = withAssist('straighten', draft);
        assert(out.type === 'line' && out.points.length === 2,
            brush + ': очікувалась лінія з 2 точок, отримано ' + out.type + '/' + (out.points || []).length);
        assert(out.id === draft.id && out.color === draft.color && out.style === 'dashed' && out.width === 4,
            brush + ': параметри лінії втрачено');
        assert(out.brush === brush, brush + ': пресет кисті не має губитися в лінії');
        assert(out.pointerType === draft.pointerType, brush + ': pointerType не має губитися в лінії');
    });
});

test('«Лінії»: усі стилі й пресети зберігаються, короткий штрих не прямує', () => {
    BRUSHES.forEach(brush => {
        STYLES.forEach(style => {
            const out = PEN.straightenPenStroke(penDraft(polishLine(), { brush, style }), polishLine(), 1);
            assert(out && out.type === 'line', brush + '/' + style + ': лінія не створена');
            assert(out.style === style && out.brush === brush, brush + '/' + style + ': стиль/brush');
        });
    });
    const short = [{ x: 10, y: 10, p: 1 }, { x: 25, y: 14, p: 1 }];
    assert(PEN.straightenPenStroke(penDraft(short), short, 1) === null, 'короткий 2-точковий штрих випрямлено');
});

test('«Фігури»: чисті трикутник і прямокутник розпізнаються з сирих точок', () => {
    const triangle = polygonPoints([{ x: 150, y: 40 }, { x: 290, y: 250 }, { x: 40, y: 250 }]);
    const rectangle = polygonPoints([{ x: 60, y: 60 }, { x: 280, y: 60 }, { x: 280, y: 180 }, { x: 60, y: 180 }]);
    BRUSHES.forEach(brush => {
        STYLES.forEach(style => {
            const tri = withAssist('shapes', penDraft(triangle, { brush, style }));
            assert(tri.type === 'polyline' && tri.closed && tri.points.length === 3,
                brush + '/' + style + ': трикутник -> ' + tri.type + '/' + (tri.points || []).length);
            assert(tri.style === style && tri.brush === brush && tri.width === 4 && tri.color === '#123456',
                brush + '/' + style + ': параметри трикутника');
            const rect = withAssist('shapes', penDraft(rectangle, { brush, style }));
            assert(rect.type === 'polyline' && rect.closed && rect.points.length === 4,
                brush + '/' + style + ': прямокутник -> ' + rect.type + '/' + (rect.points || []).length);
            assert(rect.style === style && rect.brush === brush,
                brush + '/' + style + ': параметри прямокутника');
        });
    });
});

test('«Фігури»: коло й еліпс розпізнаються з сирих точок у всіх стилях', () => {
    const circle = ellipsePoints(180, 180, 90, 90);
    const ellipse = ellipsePoints(220, 200, 120, 65);
    STYLES.forEach(style => {
        BRUSHES.forEach(brush => {
            const circleOut = withAssist('shapes', penDraft(circle, { style, brush }));
            assert(circleOut.type === 'shape' && circleOut.shape === 'circle',
                style + '/' + brush + ': коло -> ' + circleOut.type + '/' + circleOut.shape);
            assert(circleOut.style === style && circleOut.brush === brush && circleOut.width === 4 && circleOut.color === '#123456',
                style + '/' + brush + ': параметри кола');
            const ellipseOut = withAssist('shapes', penDraft(ellipse, { style, brush }));
            assert(ellipseOut.type === 'shape' && ellipseOut.shape === 'ellipse',
                style + '/' + brush + ': еліпс -> ' + ellipseOut.type + '/' + ellipseOut.shape);
            assert(ellipseOut.style === style && ellipseOut.brush === brush && ellipseOut.rotation !== undefined,
                style + '/' + brush + ': еліпс втратив стиль/поворот/brush');
        });
    });
});

test('«Фігури»: відкрита дуга та зигзаг лишаються штрихом', () => {
    const arc = ellipsePoints(180, 180, 90, 90).slice(0, 70);
    const zigzag = [];
    for (let index = 0; index <= 240; index++) {
        zigzag.push({ x: 40 + index * 1.1, y: 160 + Math.sin(index / 9) * 35, p: 1 });
    }
    assert(withAssist('shapes', penDraft(arc)).type === 'stroke', 'дуга стала фігурою');
    assert(withAssist('shapes', penDraft(zigzag)).type === 'stroke', 'зигзаг став фігурою');
});

test('коміт штриха: «Фігури» бачать сирі точки, «Лінії» — згладжені', () => {
    const start = appSource.indexOf('function pointerUp(event)');
    const end = appSource.indexOf('function resizeObjectFromHandle', start);
    assert(start >= 0 && end > start, 'не знайдено тіло pointerUp');
    const commit = appSource.slice(start, end);
    assert(commit.includes("state.penAssist === 'shapes' ? rawStrokePoints : correctedStrokePoints"),
        'помічник має отримувати сирі точки для фігур і згладжені для ліній');
    assert(commit.includes('finishedStroke.points = correctedStrokePoints'),
        'невпізнаний штрих має отримати пост-корекцію');
});

test('рендер помічників: лінії/фігури з brush малюються пресетом кисті, а не звичайним штрихом', () => {
    const body = extractFunction(appSource, 'drawObjectContent');
    assert(/object\.type === 'line'[\s\S]*?if \(object\.brush\)/.test(body),
        'гілка line має враховувати brush');
    assert(/object\.type === 'polyline'[\s\S]*?if \(object\.brush\)/.test(body),
        'гілка polyline має враховувати brush');
    assert(/object\.type === 'shape'[\s\S]*?if \(object\.brush\)/.test(body),
        'гілка shape має враховувати brush');
    const helper = extractFunction(appSource, 'drawBrushGeometry');
    assert(helper.includes('brushPresetSettings(object.brush)'), 'геометрія має брати поточний пресет кисті');
    assert(helper.includes("lineStyle === 'calligraphy'") && helper.includes("lineStyle === 'wavy'"),
        'геометрія має підтримувати стилі calligraphy/wavy');
    assert(helper.includes('drawVariableBrushGeometry'),
        'суцільний штрих фігури має малюватися варіативним контуром кисті');
    assert(helper.includes('brushGrainPattern') && helper.includes('brushBlendMode'),
        'геометрія має враховувати зерно та режим накладання пресета');
    const variable = extractFunction(appSource, 'drawVariableBrushGeometry');
    assert(variable.includes('buildBrushStrokePath'), 'варіативний контур має будуватися з пресетом');
    assert(variable.includes('densifyBrushGeometrySamples'), 'контур має ущільнюватися, щоб taper/softness працювали на прямій і сторонах');
    assert(variable.includes('computeBrushExitFlick'), 'хвіст кисті має враховувати flick');
});

test('«wavy» на замкненому контурі: без суження на шві й контур замикається', () => {
    const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    const open = PEN.buildTaperedStrokePath(square, 10, false);
    const closed = PEN.buildTaperedStrokePath(square, 10, true);
    const openStart = open.ops[0];
    const closedStart = closed.ops[0];
    const openRadius = Math.hypot(openStart[1], openStart[2]);
    const closedRadius = Math.hypot(closedStart[1], closedStart[2]);
    assert(openRadius < 1, 'відкритий wavy має сужатися на кінці');
    assert(closedRadius > 4, 'замкнений wavy не має сужатися на шві');
    assert(closed.ops.length > open.ops.length, 'замкнений контур має додати ребро замикання');
    assert(appSource.includes('drawTaperedStroke(ctx, points, lineWidth, lineColor, Boolean(object.closed))'),
        'polyline wavy має передавати closed');
    assert(appSource.includes('drawTaperedStroke(ctx, vertices, lineWidth, lineColor, true)'),
        'shape wavy має малювати замкнений контур');
    assert(/ellipseOutlinePoints\(cx, cy, outlineRadiusX, outlineRadiusY, extent, arcStart\),\s*lineWidth,\s*lineColor,\s*extent >= 360/.test(appSource),
        'shape circle/ellipse wavy має малювати замкнений контур без суження');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);