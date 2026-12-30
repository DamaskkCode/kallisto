/*
 * Память настроек инструментов на каждую доску + обмен цветов в режиме выбора.
 *
 * Модель:
 *   - при повторному вході на дошку налаштування відновлюються вибірково:
 *     кисть (pen) зберігає всі неколірні поля (включно з brushType і lineStyle),
 *     лінія/полілінія/крива — lastTool і lineStyle, текст — лише textHandwriting;
 *     решта інструментів (shape, connector, laser, emoji) — як раніше;
 *   - кольори в дошку не пишуться: перший колір задає тема полотна, другий
 *     відновлює applyStoredSecondaryColor();
 *   - стрілка обміну кольорів працює і в режимі «Вибору» з виділеним
 *     двоколірним об'єктом.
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
assert.ok = assert;

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function extractFunction(name) {
    const start = appSource.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `функция ${name} не найдена в app.js`);
    const open = appSource.indexOf('{', start);
    let depth = 0;
    let quote = '';
    for (let index = open; index < appSource.length; index++) {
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
    const marker = 'const ' + name + ' = ';
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `константа ${name} не найдена в app.js`);
    const exprStart = start + marker.length;
    let depth = 0;
    let quote = '';
    for (let index = exprStart; index < appSource.length; index++) {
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
        if (ch === '{' || ch === '[' || ch === '(') depth++;
        else if (ch === '}' || ch === ']' || ch === ')') depth--;
        else if (ch === ';' && depth === 0) return appSource.slice(exprStart, index);
    }
    throw new Error('не найден конец константы ' + name);
}

function countOccurrences(haystack, needle) {
    return haystack.split(needle).length - 1;
}

function section(startMarker, endMarker) {
    const start = appSource.indexOf(startMarker);
    if (start < 0) throw new Error('не найдено начало: ' + startMarker);
    const end = appSource.indexOf(endMarker, start + startMarker.length);
    if (end < 0) throw new Error('не найдено конец: ' + endMarker);
    return appSource.slice(start, end);
}

// ---------- Песочница для swapActiveColors ----------

function loadSwap(options) {
    const opts = options || {};
    const calls = [];
    const objects = opts.objects || new Map();
    const state = {
        tool: opts.tool || 'select',
        stroke: opts.stroke || '#111111',
        secondaryColor: opts.secondaryColor || '#222222',
        toolSettings: opts.toolSettings || {
            line: { width: 5, stroke: '#111111', secondaryColor: '#222222' },
            shape: { shapeSize: 90, stroke: '#111111', secondaryColor: '#222222' },
            pen: { width: 3, stroke: '#111111', secondaryColor: '#222222' }
        },
        selectedIds: new Set(opts.selectedIds || []),
        width: 3,
        fill: '#111111',
        fillEnabled: false,
        lineStyle: 'solid'
    };
    const sandbox = {
        state,
        calls,
        console,
        shapeTools: new Set(['rectangle', 'square', 'circle']),
        solidTools: new Set(['cube', 'sphere']),
        getDefaultToolSettings: () => ({ width: 3, shapeSize: 80, stroke: '#000000', secondaryColor: '#ffffff' }),
        findSelectedObject: () => {
            const id = [...state.selectedIds][0];
            const entry = id ? objects.get(id) : null;
            return entry ? { id, object: entry } : null;
        },
        findObjectById: (id) => {
            const object = objects.get(id);
            return object ? { id, object } : null;
        },
        invalidateSelectionCacheRects: () => calls.push('invalidate'),
        persistToolSettings: () => calls.push('persist'),
        updatePanels: () => calls.push('panels'),
        redraw: () => calls.push('redraw'),
        scheduleBoardSave: () => calls.push('save')
    };
    const context = vm.createContext(sandbox);
    vm.runInContext([
        'const TWO_COLOR_TOOL_KEYS = (' + extractConst('TWO_COLOR_TOOL_KEYS') + ');',
        'const TOOL_SETTINGS_KEYS = (' + extractConst('TOOL_SETTINGS_KEYS') + ');',
        extractFunction('getToolSettingsKey'),
        extractFunction('getSelectedTwoColorSettingsKey'),
        extractFunction('activeTwoColorSettingsKey'),
        extractFunction('swapActiveColors')
    ].join('\n\n'), context);
    return { state, objects, calls, context };
}

// ---------- Песочница для applyStoredToolSettings ----------

function loadStoredToolSettings() {
    const calls = [];
    const state = {
        tool: 'select',
        lastLineTool: 'line',
        toolSettings: {
            text: { stroke: '#123456', secondaryColor: '#abcdef', fill: '#111111' },
            line: { stroke: '#000000', secondaryColor: '#d83200' },
            pen: { stroke: '#000000', width: 9 }
        }
    };
    const sandbox = {
        state,
        calls,
        console,
        applyToolSettingsToState: () => calls.push('applyState')
    };
    const context = vm.createContext(sandbox);
    vm.runInContext([
        'let boardStoredToolSettingsPresent = false;',
        'const TOOL_SETTINGS_KEYS = (' + extractConst('TOOL_SETTINGS_KEYS') + ');',
        'const TOOL_SETTINGS_COLOR_FIELDS = (' + extractConst('TOOL_SETTINGS_COLOR_FIELDS') + ');',
        'const BOARD_TOOL_SETTINGS_FIELDS = (' + extractConst('BOARD_TOOL_SETTINGS_FIELDS') + ');',
        extractFunction('isBoardStoredToolField'),
        extractFunction('isLineTool'),
        extractFunction('applyStoredToolSettings'),
        'this.__api = { applyStoredToolSettings, isPresent: () => boardStoredToolSettingsPresent };'
    ].join('\n\n'), context);
    return { state, calls, api: sandbox.__api };
}

// ---------- Песочница для boardToolSettingsSnapshot ----------

function loadSnapshot() {
    const state = {
        tool: 'text',
        stroke: '#000000',
        secondaryColor: '#d83200',
        fill: '#000000',
        fillEnabled: false,
        width: 3,
        lineStyle: 'solid',
        textSize: 48,
        textHandwriting: true,
        textLineHeight: 1.2,
        textSnapLines: true,
        textLineRows: 1,
        textFill: '#ffffff',
        textFillEnabled: false,
        textCorners: 'sharp',
        textHyphenate: false,
        brushType: 'paint',
        shapeSize: 80,
        shapeMeasure: 'radius',
        fixedShapeSize: false,
        showShapeCenter: false,
        connectorStartCap: 'none',
        connectorEndCap: 'arrow',
        connectorRoute: 'smooth',
        connectorLabelEnabled: false,
        connectorAnimated: false,
        connectorAnimationMode: 'marker',
        connectorAnimationMarker: 'arrow',
        connectorAnimationColor: null,
        connectorAnimationSpeed: 90,
        connectorAnimationDirection: 'forward',
        emojiChar: '😀',
        emojiSize: 72,
        lastLineTool: 'line',
        toolSettings: {
            text: { textSize: 32, textHandwriting: false, stroke: '#000000', textFill: '#ffffff' }
        }
    };
    const sandbox = { state, console, shapeTools: new Set(['rectangle', 'circle']), solidTools: new Set(['cube']) };
    const context = vm.createContext(sandbox);
    vm.runInContext([
        'const TOOL_SETTINGS_KEYS = (' + extractConst('TOOL_SETTINGS_KEYS') + ');',
        'const TOOL_SETTINGS_COLOR_FIELDS = (' + extractConst('TOOL_SETTINGS_COLOR_FIELDS') + ');',
        'const BOARD_TOOL_SETTINGS_FIELDS = (' + extractConst('BOARD_TOOL_SETTINGS_FIELDS') + ');',
        extractFunction('isBoardStoredToolField'),
        extractFunction('getToolSettingsKey'),
        extractFunction('getCurrentToolSettings'),
        extractFunction('syncCurrentToolSettings'),
        extractFunction('boardToolSettingsSnapshot')
    ].join('\n\n'), context);
    return { state, api: sandbox };
}

// ---------- Песочница для resetToolSettingsOnBoardEntry ----------

function loadBoardEntryReset() {
    const calls = [];
    const state = {
        tool: 'text',
        lastLineTool: 'curve',
        penAssist: 'shapes',
        stroke: '#000000',
        fill: '#000000',
        fillEnabled: false,
        secondaryColor: '#d83200',
        toolSettings: {
            pen: { stroke: '#000000', secondaryColor: '#d83200', width: 9, lineStyle: 'wavy', brushType: 'marker' },
            line: { stroke: '#000000', secondaryColor: '#d83200', width: 7, lineStyle: 'dashed', lastTool: 'curve' },
            text: { stroke: '#000000', textHandwriting: true, textSize: 48, textLineHeight: 1.5, textCorners: 'round', textFill: '#ffffff' },
            shape: { shapeSize: 120, stroke: '#000000' }
        }
    };
    const sandbox = {
        state,
        calls,
        console,
        shapeTools: new Set(['rectangle', 'circle']),
        solidTools: new Set(['cube']),
        defaultBoardInk: () => '#000000',
        defaultBoardSecondary: () => '#d83200',
        isNeutralBoardColor: (color) => ['#000000', '#ffffff', '#fff', '#000'].includes(String(color || '').toLowerCase()),
        persistToolSettings: () => calls.push('persist'),
        updateLineToolButton: () => calls.push('lineButton')
    };
    const context = vm.createContext(sandbox);
    vm.runInContext([
        'let boardStoredToolSettingsPresent = true;',
        'const TWO_COLOR_TOOL_KEYS = (' + extractConst('TWO_COLOR_TOOL_KEYS') + ');',
        'const DEFAULT_SECONDARY_TOOL_COLOR = (' + extractConst('DEFAULT_SECONDARY_TOOL_COLOR') + ');',
        'const TOOL_SETTINGS_KEYS = (' + extractConst('TOOL_SETTINGS_KEYS') + ');',
        'const TOOL_SETTINGS_COLOR_FIELDS = (' + extractConst('TOOL_SETTINGS_COLOR_FIELDS') + ');',
        'const BOARD_TOOL_SETTINGS_FIELDS = (' + extractConst('BOARD_TOOL_SETTINGS_FIELDS') + ');',
        extractFunction('isBoardStoredToolField'),
        extractFunction('isLineTool'),
        extractFunction('normalizeLineTool'),
        extractFunction('getToolSettingsKey'),
        extractFunction('getDefaultToolSettings'),
        extractFunction('applyToolSettingsToState'),
        extractFunction('resetToolSettingsOnBoardEntry'),
        'this.__api = { resetToolSettingsOnBoardEntry, setPresent: value => { boardStoredToolSettingsPresent = value; } };'
    ].join('\n\n'), context);
    return { state, calls, api: sandbox.__api };
}

console.log('Обмен цветов (swapActiveColors):');

test('в режиме выбора с выделенной линией меняет цвета и цвет объекта', () => {
    const objects = new Map([['o1', { type: 'line', color: '#111111', width: 4 }]]);
    const runtime = loadSwap({ tool: 'select', selectedIds: ['o1'], objects });
    vm.runInContext('swapActiveColors()', runtime.context);
    assert(runtime.state.stroke === '#222222', 'первый цвет не стал вторым: ' + runtime.state.stroke);
    assert(runtime.state.secondaryColor === '#111111', 'второй цвет не стал первым: ' + runtime.state.secondaryColor);
    assert(objects.get('o1').color === '#222222', 'выделенный объект не получил новый первый цвет');
    assert(runtime.state.toolSettings.line.secondaryColor === '#111111', 'второй цвет не сохранён в toolSettings.line');
    assert(runtime.state.toolSettings.line.width === 5, 'неколірні налаштування лінії зіпсовано');
    assert(runtime.calls.includes('save'), 'обмен не планирует сохранение доски');
});

test('в режиме выбора с выделенной фигурой меняет цвета', () => {
    const objects = new Map([['s1', { type: 'shape', shape: 'rectangle', color: '#111111' }]]);
    const runtime = loadSwap({ tool: 'select', selectedIds: ['s1'], objects });
    vm.runInContext('swapActiveColors()', runtime.context);
    assert(runtime.state.stroke === '#222222' && runtime.state.secondaryColor === '#111111', 'цвета фигуры не обменялись');
    assert(runtime.state.toolSettings.shape.shapeSize === 90, 'размер фигуры потерян');
    assert(runtime.calls.includes('save'), 'сохранение не запланировано');
});

test('в режиме выбора с текстом (один цвет) обмен не срабатывает', () => {
    const objects = new Map([['t1', { type: 'text', color: '#111111' }]]);
    const runtime = loadSwap({ tool: 'select', selectedIds: ['t1'], objects });
    vm.runInContext('swapActiveColors()', runtime.context);
    assert(runtime.state.stroke === '#111111' && runtime.state.secondaryColor === '#222222', 'цвета текста не должны меняться');
    assert(!runtime.calls.includes('save'), 'лишнее сохранение для одноцветного инструмента');
});

test('прямой инструмент «Лінія» обменивает цвета и сохраняет доску', () => {
    const runtime = loadSwap({ tool: 'line' });
    vm.runInContext('swapActiveColors()', runtime.context);
    assert(runtime.state.stroke === '#222222' && runtime.state.secondaryColor === '#111111', 'цвета линии не обменялись');
    assert(runtime.state.toolSettings.line.secondaryColor === '#111111', 'второй цвет не записан в настройки линии');
    assert(runtime.state.toolSettings.line.width === 5, 'ширина линии потеряна');
    assert(runtime.calls.includes('save'), 'сохранение не запланировано');
});

console.log('\nНастройки инструментов на доску:');

test('applyStoredToolSettings переносит только разрешённые поля и не трогает цвета', () => {
    const runtime = loadStoredToolSettings();
    runtime.api.applyStoredToolSettings({
        toolSettings: {
            pen: { width: 9, lineStyle: 'wavy', brushType: 'marker', stroke: '#ff0000', secondaryColor: '#00ff00' },
            text: { textHandwriting: true, textSize: 48, textLineHeight: 1.5, stroke: '#ff0000', secondaryColor: '#00ff00' },
            line: { width: 7, lineStyle: 'dashed', lastTool: 'curve' }
        }
    });
    const ts = runtime.state.toolSettings;
    assert(ts.text.textHandwriting === true, 'textHandwriting не перенесён');
    assert(!('textSize' in ts.text), 'textSize не должен переноситься на доску');
    assert(!('textLineHeight' in ts.text), 'textLineHeight не должен переноситься на доску');
    assert(ts.text.stroke === '#123456', 'чужой первый цвет перезаписал цвет');
    assert(ts.text.secondaryColor === '#abcdef', 'чужой второй цвет перезаписал цвет');
    assert(ts.line.lastTool === 'curve', 'lastTool линии не перенесён');
    assert(!('width' in ts.line), 'ширина линии не должна переноситься на доску');
    assert(ts.line.lineStyle === 'dashed', 'штрих линии не перенесён');
    assert(ts.line.secondaryColor === '#d83200', 'второй цвет линии перезаписан');
    assert(ts.pen.width === 9, 'ширина кисти не перенесена');
    assert(ts.pen.lineStyle === 'wavy', 'штрих кисти не перенесён');
    assert(ts.pen.brushType === 'marker', 'тип кисти не перенесён');
    assert(ts.pen.stroke === '#000000', 'чужой цвет кисти перезаписал цвет');
    assert(runtime.state.lastLineTool === 'curve', 'lastLineTool не восстановлен');
    assert(runtime.api.isPresent() === true, 'флаг наличия настроек доски не выставлен');
    assert(runtime.calls.includes('applyState'), 'настройки не применены к state');
});

test('applyStoredToolSettings без поля toolSettings оставляет старые настройки', () => {
    const runtime = loadStoredToolSettings();
    const before = JSON.stringify(runtime.state.toolSettings);
    runtime.api.applyStoredToolSettings({ layers: [] });
    assert(JSON.stringify(runtime.state.toolSettings) === before, 'старые настройки изменены');
    assert(runtime.api.isPresent() === false, 'флаг должен быть сброшен для старой доски');
});

test('boardToolSettingsSnapshot синхронизирует текущий инструмент и вырезает цвета', () => {
    const runtime = loadSnapshot();
    runtime.state.toolSettings.pen = { width: 5, lineStyle: 'wavy', brushType: 'marker', stroke: '#000000' };
    runtime.state.toolSettings.line = { width: 7, lineStyle: 'dashed', lastTool: 'curve', stroke: '#000000' };
    const snapshot = runtime.api.boardToolSettingsSnapshot();
    assert(snapshot.text.textHandwriting === true, 'текущий textHandwriting не попал в снимок');
    assert(!('textSize' in snapshot.text), 'textSize не должен попадать в снимок доски');
    assert(snapshot.pen.width === 5, 'ширина кисти не попала в снимок');
    assert(snapshot.pen.lineStyle === 'wavy', 'штрих кисти не попал в снимок');
    assert(snapshot.pen.brushType === 'marker', 'тип кисти не попал в снимок');
    assert(snapshot.line.lastTool === 'curve', 'lastTool линии не попал в снимок');
    assert(snapshot.line.lineStyle === 'dashed', 'штрих линии не попал в снимок');
    assert(!('width' in snapshot.line), 'ширина линии не должна попадать в снимок доски');
    const colorFields = ['stroke', 'secondaryColor', 'fill', 'fillEnabled', 'textFill', 'textFillEnabled', 'connectorAnimationColor'];
    for (const [key, settings] of Object.entries(snapshot)) {
        for (const field of colorFields) {
            assert(!(field in settings), `поле цвета ${field} попало в снимок (${key})`);
        }
    }
});

test('resetToolSettingsOnBoardEntry: кисть и штрих линий сохраняются, остальное сбрасывается', () => {
    const runtime = loadBoardEntryReset();
    runtime.api.resetToolSettingsOnBoardEntry();
    const ts = runtime.state.toolSettings;
    assert(ts.pen.width === 9 && ts.pen.lineStyle === 'wavy' && ts.pen.brushType === 'marker',
        'настройки кисти потеряны: ' + JSON.stringify(ts.pen));
    assert(ts.line.width === 3 && ts.line.lineStyle === 'dashed',
        'ширина линии сбрасывается, а штрих сохраняется: ' + JSON.stringify(ts.line));
    assert(ts.line.lastTool === 'curve', 'выбранный инструмент группы линий потерян: ' + ts.line.lastTool);
    assert(ts.text.textHandwriting === true, 'рукописный режим текста не сохранён');
    assert(ts.text.textSize === 26 && ts.text.textLineHeight === 1 && ts.text.textCorners === 'sharp',
        'остальные настройки текста не сброшены: ' + JSON.stringify(ts.text));
    assert(ts.shape.shapeSize === 120, 'настройки фигур не должны меняться');
    assert(runtime.state.textHandwriting === true, 'textHandwriting не применён к активному тексту');
    assert(runtime.state.textSize === 26, 'textSize активного текста не сброшен');
    assert(runtime.calls.includes('persist') && runtime.calls.includes('lineButton'),
        'reset не обновляет сохранение/кнопку линий');
});

test('resetToolSettingsOnBoardEntry: старая доска без toolSettings начинает с дефолтов', () => {
    const runtime = loadBoardEntryReset();
    runtime.api.setPresent(false);
    runtime.api.resetToolSettingsOnBoardEntry();
    const ts = runtime.state.toolSettings;
    assert(ts.pen.width === 3 && ts.pen.lineStyle === 'solid', 'кисть не сброшена к дефолтам');
    assert(ts.text.textHandwriting === true && ts.text.textSize === 26, 'текст не сброшен к дефолтам');
    assert(runtime.state.textHandwriting === true, 'активный текст не перешёл на рукописный дефолт');
});

test('resetToolSettingsOnBoardEntry: стара дошка з друкованим текстом лишається на 32', () => {
    const runtime = loadBoardEntryReset();
    runtime.state.toolSettings.text.textHandwriting = false;
    runtime.api.resetToolSettingsOnBoardEntry();
    const ts = runtime.state.toolSettings;
    assert(ts.text.textHandwriting === false, 'друкований режим старої дошки збережено');
    assert(ts.text.textSize === 32, 'друкованому тексту потрібен кегль 32: ' + ts.text.textSize);
    assert(runtime.state.textHandwriting === false && runtime.state.textSize === 32,
        'активний текст старої дошки має лишитися друкованим 32');
});

test('настройки инструментов пишутся в четыре сериализатора и восстанавливаются на четырёх путях', () => {
    assert(countOccurrences(appSource, 'toolSettings: boardToolSettingsSnapshot()') === 4,
        'ожидалось 4 записи toolSettings в сериализаторы доски');
    for (const call of ['applyStoredToolSettings(draft)', 'applyStoredToolSettings(saved)',
        'applyStoredToolSettings(data)', 'applyStoredToolSettings(boardData)']) {
        assert(appSource.includes(call), 'нет вызова ' + call);
    }
    assert(countOccurrences(appSource, 'applyStoredToolSettings(') === 5,
        'ожидалось 5 вхождений (определение + 4 вызова)');
});

test('вход на доску сохраняет настройки доски, а старым доскам даёт дефолты', () => {
    const resetBlock = section('function resetToolSettingsOnBoardEntry(', 'function syncCurrentToolSettings(');
    assert(resetBlock.includes('boardStoredToolSettingsPresent'), 'reset не учитывает наличие настроек доски');
    assert(resetBlock.includes('isBoardStoredToolField'), 'reset не фильтрует поля по политике');
    assert(resetBlock.includes('defaults.lastTool = lastLineTool'), 'reset не переносит lastTool');
    assert(resetBlock.includes('state.lastLineTool = lastLineTool'), 'reset не сохраняет lastLineTool');
});

test('изменения настроек инструментов сохраняются в доску', () => {
    assert(countOccurrences(appSource, 'commitToolSettings();') >= 15,
        'обработчики настроек должны вызывать commitToolSettings()');
    const commitBlock = section('function commitToolSettings(', '/** Ключ инструмента');
    assert(commitBlock.includes('scheduleBoardSave()'), 'commitToolSettings не планирует запись доски');
    assert(commitBlock.includes('activeToolSettingsKey()'), 'commitToolSettings не работает в режиме выбора');
    const penAssistBlock = section('// Помічники пензля взаємовиключні', 'const activeOption');
    assert(penAssistBlock.includes('scheduleBoardSave()'), 'помічник кисті не сохраняется в доску');
});

test('обмен цветов в режиме выбора сохраняет выбранный инструмент и цвет объекта', () => {
    const swapBlock = section('function swapActiveColors()', 'function runShortcutAction(');
    assert(swapBlock.includes('activeTwoColorSettingsKey()'), 'swapActiveColors не учитывает режим выбора');
    assert(swapBlock.includes('invalidateSelectionCacheRects()'), 'swap не сбрасывает кеш выделения');
    assert(swapBlock.includes('entry.object.color = state.stroke'), 'swap не обновляет цвет выделенного объекта');
    assert(swapBlock.includes('scheduleBoardSave()'), 'swap не сохраняет доску');
    const colorBranch = section("if (activeColorTarget === 'secondary') {", '} else if');
    assert(colorBranch.includes('getSelectedTwoColorSettingsKey'), 'второй цвет в режиме выбора не пишется в его инструмент');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
