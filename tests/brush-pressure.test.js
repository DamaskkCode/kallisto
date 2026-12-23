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

function extractConstScalar(name) {
    const match = appSource.match(new RegExp('const ' + name + ' = [^;]+;'));
    if (!match) throw new Error('не найдена скалярная константа ' + name);
    return match[0];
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
    // Константы рендер-конвейера использует згладжування маршруту.
    vm.runInContext(extractConstScalar('STROKE_MICRO_CORNER_ARM'), context);
    vm.runInContext(extractConstScalar('STROKE_RENDER_SPACING'), context);
    // var (а не const): test читає marks з хоста через властивість контексту.
    vm.runInContext(extractConstScalar('strokeRenderRouteMarks').replace('const ', 'var '), context);
    for (const name of names) {
        if (name === 'BRUSH_PRESETS') continue;
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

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
    const ctx = load(['simplifyPolylineRdp', 'strokeCornerAngle', 'brushPointPressure', 'simplifyStrokePointsAdaptive', 'fitStrokeBezierSegments']);
    const points = [];
    for (let x = 0; x <= 40; x++) points.push({ x, y: 0, p: 1 });
    for (let y = 1; y <= 40; y++) points.push({ x: 40, y, p: 1 });
    const segments = ctx.fitStrokeBezierSegments(points, 1.2);
    assert(segments.length >= 1, 'сегменты не построены');
    assert(segments.some(segment => segment.kind === 'line'), 'угол не сохранён: нет line-сегмента');
});

test('плавная дуга даёт bezier-сегменты', () => {
    const ctx = load(['simplifyPolylineRdp', 'strokeCornerAngle', 'brushPointPressure', 'simplifyStrokePointsAdaptive', 'fitStrokeBezierSegments']);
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
    const ctx = load(['simplifyPolylineRdp', 'strokeCornerAngle', 'brushPointPressure', 'simplifyStrokePointsAdaptive', 'fitStrokeBezierSegments']);
    const points = [];
    for (let index = 0; index <= 12; index++) {
        points.push({ x: index * 10, y: Math.sin(index / 3) * 4, p: 0.2 + index * 0.05 });
    }
    const segments = ctx.fitStrokeBezierSegments(points, 1.2);
    const first = segments[0];
    assert(first && typeof first.from.p === 'number', 'давление не перенесено в сегменты');
});

console.log('\nЗгладжування квантованого входу (рендер):');

test('сходовий квантований вхід не дає кутів >= 0.61 рад після ФНЧ', () => {
    const ctx = load(['strokeCornerAngle', 'brushPointPressure', 'smoothStrokePointsForRender']);
    // Миша рапортує діагональ «сходами» вздовж осей: кожна внутрішня
    // точка — поворот 90°, і до ФНЧ кисть трактує їх як навмисні кути.
    const points = [];
    let x = 0;
    let y = 0;
    points.push({ x, y, p: 1 });
    for (let step = 0; step < 8; step++) {
        x += 2; points.push({ x, y, p: 1 });
        y += 1; points.push({ x, y, p: 1 });
    }
    const cornersBefore = points.filter((point, index) => {
        if (index === 0 || index === points.length - 1) return false;
        return ctx.strokeCornerAngle(points[index - 1], point, points[index + 1]) >= 0.61;
    }).length;
    assert(cornersBefore >= 10, 'сходи мусять давати багато кутів, отримано ' + cornersBefore);
    const smoothed = ctx.smoothStrokePointsForRender(points);
    const cornersAfter = smoothed.filter((point, index) => {
        if (index === 0 || index === smoothed.length - 1) return false;
        return ctx.strokeCornerAngle(smoothed[index - 1], point, smoothed[index + 1]) >= 0.61;
    }).length;
    assert(cornersAfter === 0, 'після ФНЧ кутів >= 0.61 не лишилось, отримано ' + cornersAfter);
});

test('ФНЧ зберігає кінці та згладжує тиск за тією самною формулою', () => {
    const ctx = load(['strokeCornerAngle', 'brushPointPressure', 'smoothStrokePointsForRender']);
    const points = [
        { x: 1, y: 2, p: 0.3 }, { x: 3, y: 4, p: 0.7 },
        { x: 5, y: 6, p: 0.9 }, { x: 7, y: 8, p: 1 }
    ];
    const smoothed = ctx.smoothStrokePointsForRender(points);
    assert(smoothed.length === points.length, 'довжина змінилась');
    assert(smoothed[0] === points[0] && smoothed[3] === points[3],
        'кінці мусять лишитись тими самими обʼєктами');
    // 3-tap ФНЧ для тиску: (0.3 + 2·0.7 + 0.9) / 4 = 0.65 і (0.7 + 2·0.9 + 1) / 4 = 0.875.
    assert(Math.abs(smoothed[1].p - 0.65) < 1e-9, 'тиск не згладжено: ' + smoothed[1].p);
    assert(Math.abs(smoothed[2].p - 0.875) < 1e-9, 'тиск не згладжено: ' + smoothed[2].p);
    assert(smoothed[1].x === 3 && smoothed[1].y === 4,
        'середня точка на прямій не мусить зсуватись');
});

test('шум тиску 0.35/0.46 стає рівним після ФНЧ', () => {
    const ctx = load(['strokeCornerAngle', 'brushPointPressure', 'smoothStrokePointsForRender']);
    const points = [];
    for (let index = 0; index <= 20; index++) {
        points.push({ x: index * 2, y: index, p: index % 2 ? 0.46 : 0.35 });
    }
    const smoothed = ctx.smoothStrokePointsForRender(points);
    // Кінці ФНЧ не чіпає — порівнюємо лише сусідні внутрішні значення.
    let maxJump = 0;
    for (let index = 2; index < smoothed.length - 1; index++) {
        maxJump = Math.max(maxJump, Math.abs(smoothed[index].p - smoothed[index - 1].p));
    }
    assert(maxJump < 0.05, 'стрибки ширини лишились: ' + maxJump);
});

test('мікро-кут з плечем < 2 px видаляється, справжній кут — ні', () => {
    const ctx = load(['strokeCornerAngle', 'brushPointPressure', 'smoothStrokePointsForRender']);
    // Зубчастий «спайк» з плечем 1 px усередині довгих прямих ділянок.
    const points = [
        { x: 0, y: 0, p: 1 }, { x: 10, y: 0, p: 1 }, { x: 20, y: 0, p: 1 },
        { x: 21, y: 1, p: 1 }, { x: 22, y: 0, p: 1 }, { x: 30, y: 0, p: 1 },
        { x: 40, y: 0, p: 1 }
    ];
    const smoothed = ctx.smoothStrokePointsForRender(points);
    // Stage 1 знімає сам спайк і обидві суміжні вершини з коротким плечем:
    // лишаються чотири вершини прямої, жодної відхиленої по Y.
    assert(smoothed.length === 4, 'спайк з короткими плечима мусе зникнути, лишилось ' + smoothed.length);
    assert(smoothed.every(point => point.y === 0), 'відхилений по Y пункт лишився');
    // Справжній кут 90° з плечима 10 px лишається.
    const cornerPoints = [
        { x: 0, y: 0, p: 1 }, { x: 10, y: 0, p: 1 }, { x: 20, y: 0, p: 1 },
        { x: 20, y: 10, p: 1 }, { x: 20, y: 20, p: 1 }
    ];
    const kept = ctx.smoothStrokePointsForRender(cornerPoints);
    assert(kept.length === 5, 'справжній кут не мусе видалятись, лишилось ' + kept.length);
});

test('масив коротший 3 точок (або null) повертається як є', () => {
    const ctx = load(['smoothStrokePointsForRender']);
    const two = [{ x: 0, y: 0, p: 1 }, { x: 1, y: 1, p: 1 }];
    assert(ctx.smoothStrokePointsForRender(two) === two, 'короткий масив мусить повертатись тим самим обʼєктом');
    assert(ctx.smoothStrokePointsForRender(null) === null, 'null повертається як є');
});

test('справжній прямий кут після ФНЧ лишається кутом', () => {
    const ctx = load(['strokeCornerAngle', 'brushPointPressure', 'smoothStrokePointsForRender']);
    // Кут 90° з плечима по 2 точки: ФНЧ підтягує вершину, але поворот
    // лишається вищим за ворота 0.61 рад — навмисний кут не «зʼїжджає».
    const points = [
        { x: 0, y: 0, p: 1 }, { x: 10, y: 0, p: 1 }, { x: 20, y: 0, p: 1 },
        { x: 20, y: 10, p: 1 }, { x: 20, y: 20, p: 1 }
    ];
    const smoothed = ctx.smoothStrokePointsForRender(points);
    const corner = ctx.strokeCornerAngle(smoothed[1], smoothed[2], smoothed[3]);
    assert(corner >= 0.61, 'прямий кут мусить зберегтись як кут, отримано ' + corner);
});

test('ресемплінг тримає хорди рівними і зберігає кінці', () => {
    const ctx = load(['resampleStrokePointsForRender']);
    const points = [];
    for (let index = 0; index <= 60; index++) {
        points.push({ x: index * 0.5, y: Math.sin(index / 4) * 2, p: 1 });
    }
    const resampled = ctx.resampleStrokePointsForRender(points, 3);
    assert(resampled[0] === points[0], 'початок мусить лишитись тим самим обʼєктом');
    assert(resampled[resampled.length - 1] === points[points.length - 1], 'кінець мусить лишитись тим самим обʼєктом');
    // Хорда через вершину полілінії коротша за дугу, тому допускаємо
    // [2.5, 3]: рівномірність важливіша за точність до сотих.
    for (let index = 1; index < resampled.length - 2; index++) {
        const step = Math.hypot(resampled[index].x - resampled[index - 1].x,
            resampled[index].y - resampled[index - 1].y);
        assert(step <= 3.001 && step >= 2.5, 'крок ' + step + ' не рівномірний');
    }
    assert(resampled.length >= 8 && resampled.length < points.length,
        'ресемплінг мусить бути щільнішим за сходовий вхід, отримано ' + resampled.length);
});

test('ресемплінг коротких масивів зберігає вхід', () => {
    const ctx = load(['resampleStrokePointsForRender']);
    const one = [{ x: 0, y: 0, p: 1 }];
    assert(ctx.resampleStrokePointsForRender(one, 3) === one, 'одна точка повертається як є');
    assert(ctx.resampleStrokePointsForRender(null, 3) === null, 'null повертається як є');
    const two = [{ x: 0, y: 0, p: 1 }, { x: 1, y: 1, p: 1 }];
    const resampled = ctx.resampleStrokePointsForRender(two, 3);
    assert(resampled.length === 2 && resampled[0] === two[0] && resampled[1] === two[1],
        'два пункти зберігаються без змін');
});

test('ФНЧ + ресемплінг обмежує довжину хорд на швидкісному штриху', () => {
    const ctx = load(['strokeCornerAngle', 'brushPointPressure',
        'smoothStrokePointsForRender', 'resampleStrokePointsForRender']);
    // Сходовий вхід з довгими прямими ділянками: після конвеєра жодна хорда
    // не перевищує крок ресемплінгу — довгих «склеєних» ліній не лишається.
    const points = [];
    let x = 0;
    let y = 0;
    points.push({ x, y, p: 1 });
    for (let step = 0; step < 40; step++) {
        for (let sub = 0; sub < 6; sub++) {
            x += 2; points.push({ x, y, p: 1 });
            y += 1; points.push({ x, y, p: 1 });
        }
    }
    const route = ctx.resampleStrokePointsForRender(ctx.smoothStrokePointsForRender(points), 3);
    let maxStep = 0;
    for (let index = 1; index < route.length; index++) {
        maxStep = Math.max(maxStep, Math.hypot(route[index].x - route[index - 1].x,
            route[index].y - route[index - 1].y));
    }
    assert(maxStep <= 3.01, 'максимальна хорда ' + maxStep + ' перевищує крок ресемплінгу');
});

test('сходи в конвеєрі сегментів дають line-сегменти, згладжені — лише bezier', () => {
    const names = ['simplifyPolylineRdp', 'strokeCornerAngle', 'brushPointPressure',
        'simplifyStrokePointsAdaptive', 'fitStrokeBezierSegments', 'smoothStrokePointsForRender'];
    const ctx = load(names);
    const points = [];
    let x = 0;
    let y = 0;
    points.push({ x, y, p: 1 });
    for (let step = 0; step < 8; step++) {
        x += 2; points.push({ x, y, p: 1 });
        y += 1; points.push({ x, y, p: 1 });
    }
    const rawSegments = ctx.fitStrokeBezierSegments(points, 1.2);
    const smoothSegments = ctx.fitStrokeBezierSegments(ctx.smoothStrokePointsForRender(points), 1.2);
    assert(rawSegments.some(segment => segment.kind === 'line'),
        'сходовий вхід має давати line-сегмент (кути)');
    assert(!smoothSegments.some(segment => segment.kind === 'line'),
        'згладжений вхід не має давати line-сегментів');
});

console.log('\nSource guards:');

test('brushPressure реально вызывается при вводе', () => {
    const calls = appSource.split('brushPressure(').length - 1;
    assert(calls >= 2, 'ожидалось определение + вызов(ы), найдено ' + calls);
    assert(/appendStrokePoint\(world, brushPressure\(sample, world\)\)/.test(appSource),
        'coalesced-сэмплы не measures давление');
    assert(/appendStrokePoint\(fallbackWorld, brushPressure\(event, fallbackWorld\)\)/.test(appSource),
        'обычный сэмпл не measures давление');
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

test('рендер штриха проходить через ФНЧ перед детекцією кутів', () => {
    assert(/function smoothStrokePointsForRender/.test(appSource), 'немає функції згладжування');
    assert(/smoothStrokePointsForRender\(\s*resampleStrokePointsForRender\(\s*smoothStrokePointsForRender\(points\),\s*STROKE_RENDER_SPACING\s*\)\s*\)/
        .test(appSource),
        'strokeRenderRoute не будує маршрут як ФНЧ + ресемплінг + ФНЧ');
    assert(/function resampleStrokePointsForRender/.test(appSource), 'немає функції ресемплінгу');
});

test('форма інваріантна: кеш, preview і прорежування рендерять один і той самий маршрут', () => {
    assert(/strokeRenderRouteMarks\.has\(points\)/.test(extractFunction('brushStrokePaths')),
        'brushStrokePaths не пропускає конвеєр для позначених маршрутів');
    assert(/strokeRenderRoute\(object\.points\)/.test(extractFunction('thinStrokePointsPass')),
        'прорежування не зберігає канонічний маршрут рендеру');
    const previewStep = extractFunction('stepZoomPreviewBuild');
    assert(previewStep.includes('drawObject(object)') && !previewStep.includes('previewRenderObject'),
        "preview зуму має малювати точний об'єкт, а не спрощену копію");
    assert(!/staticCacheRenderObject|previewRenderObject/.test(appSource),
        'спрощення за масштабом (previewRenderObject/staticCacheRenderObject) має бути прибране');
});

test('канонічний маршрут інваріантний: рендер не змінюється після прорежування', () => {
    const ctx = load(['strokeCornerAngle', 'brushPointPressure',
        'smoothStrokePointsForRender', 'resampleStrokePointsForRender', 'strokeRenderRoute']);
    // Квантований вхід зі згладженням: як реальний штрих мишею.
    const points = [];
    let x = 0;
    let y = 0;
    points.push({ x, y, p: 0.5 });
    for (let step = 0; step < 60; step++) {
        x += 2; points.push({ x, y, p: step % 2 ? 0.4 : 0.6 });
        y += 1; points.push({ x, y, p: step % 2 ? 0.6 : 0.4 });
    }
    const route = ctx.strokeRenderRoute(points);
    assert(ctx.strokeRenderRouteMarks.has(route), 'маршрут не позначено для пропуску конвеєра');
    assert(route.length < points.length, 'маршрут не зменшив обсяг даних');
    assert(route[0].x === points[0].x && route[0].y === points[0].y, 'початок зсунуто');
    const lastIn = points[points.length - 1];
    const lastOut = route[route.length - 1];
    assert(lastOut.x === lastIn.x && lastOut.y === lastIn.y, 'кінець зсунуто');
    // Ідемпотентність: повторний прохід конвеєра ледве чіпає форму.
    const route2 = ctx.strokeRenderRoute(route);
    let maxShift = 0;
    for (let index = 0; index < route.length; index++) {
        let best = Infinity;
        for (let other = 0; other < route2.length; other++) {
            const dx = route[index].x - route2[other].x;
            const dy = route[index].y - route2[other].y;
            best = Math.min(best, dx * dx + dy * dy);
        }
        maxShift = Math.max(maxShift, Math.sqrt(best));
    }
    assert(maxShift < 0.6, 'повторний конвеєр зсуває форму на ' + maxShift);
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
