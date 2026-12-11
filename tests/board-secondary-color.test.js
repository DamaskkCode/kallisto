/*
 * Другий колір (тло) ліній/поліній зберігається окремо на кожній дошці.
 *
 * Модель:
 *   state.secondaryColor — другий колір інструмента (панель «Лінії»,
 *   «Полілінії», конектори, фігури). Перший колір (state.stroke) походить
 *   від теми полотна (applyBoardThemeColors) і на дошці НЕ запам'ятовується.
 *
 * Другий колір — налаштування конкретної дошки: записується разом із
 * даними доски (історія, знімки, чернетка, IndexedDB) і відновлюється
 * при відкритті. Нейтральні кольори (чорний/білий/сірий) слухаються
 * теми полотна: запис, що суперечить темі, нормалізується.
 *
 * Тест ганяє справжні applyStoredSecondaryColor() та допоміжні функції
 * кольору з app.js у вім-пісочниці (разом зі справжнім WBSurface) та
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
const surfaceSource = fs.readFileSync(path.join(ROOT, 'board-surface.js'), 'utf8');

function section(startMarker, endMarker) {
    const start = appSource.indexOf(startMarker);
    if (start < 0) throw new Error('не знайдено початок: ' + startMarker);
    const end = appSource.indexOf(endMarker, start + startMarker.length);
    if (end < 0) throw new Error('не знайдено кінець: ' + endMarker);
    return appSource.slice(start, end);
}

// Справжні допоміжні функції кольору: boardThemeName(), defaultBoardInk/
// Secondary(), boardColorChannels(), isNeutralBoardColor() та нейтральні
// набори — до boardRelativeLuminance().
const helpersSource = section('function boardThemeName()', '/** Относительная яркость');
// Справжня applyStoredSecondaryColor() — до її сусіда applyBoardThemeValue().
const fnSource = section('function applyStoredSecondaryColor', '/**');

function restore(data, options) {
    const opts = options || {};
    const state = {
        boardTheme: opts.boardTheme || 'light',
        secondaryColor: opts.secondaryColor || '#ffffff',
        toolSettings: opts.noToolSettings
            ? undefined
            : { line: { secondaryColor: opts.secondaryColor || '#ffffff', ...(opts.lineSettings || {}) } }
    };
    const context = vm.createContext({ console });
    context.window = context;
    vm.runInContext(surfaceSource, context);   // справжній WBSurface
    context.state = state;
    vm.runInContext(helpersSource + '\n' + fnSource, context);
    context.applyStoredSecondaryColor(data);
    return state;
}

function countOccurrences(haystack, needle) {
    return haystack.split(needle).length - 1;
}

console.log('Відновлення другого кольору із збережених даних (applyStoredSecondaryColor):');

test('переносить цветний другий колір і синхронізує toolSettings.line', () => {
    const state = restore({ secondaryColor: '#ff0000' });
    assert(state.secondaryColor === '#ff0000', 'колір не перенесено: ' + state.secondaryColor);
    // Без синхронізації setTool() перезаписав би колір доски глобальним
    // значенням «line» при перемиканні інструмента.
    assert(state.toolSettings.line.secondaryColor === '#ff0000',
        'toolSettings.line.secondaryColor не синхронізовано');
});

test('нейтральний другий колір слухається теми полотна', () => {
    assert(restore({ secondaryColor: '#000000' }, { boardTheme: 'light' }).secondaryColor === '#ffffff',
        'светла тема полотна -> другий колір має стати білим');
    assert(restore({ secondaryColor: '#ffffff' }, { boardTheme: 'dark' }).secondaryColor === '#000000',
        'темна тема полотна -> другий колір має стати чорним');
    assert(restore({ secondaryColor: '#808080' }, { boardTheme: 'light' }).secondaryColor === '#ffffff',
        'сірий на світлій темі -> білий');
    assert(restore({ secondaryColor: 'black' }, { boardTheme: 'dark' }).secondaryColor === '#000000',
        'чорний на темній темі -> чорний (дефолт теми)');
});

test('цветний колір не нормалізується темою', () => {
    assert(restore({ secondaryColor: '#ff0000' }, { boardTheme: 'dark' }).secondaryColor === '#ff0000',
        'червоний на темній темі лишається червоним');
    assert(restore({ secondaryColor: '#123456' }).secondaryColor === '#123456',
        'не нейтральний відтінок не чіпається');
});

test('старі доски без валідного поля лишають поточний колір', () => {
    const cases = [null, {}, { secondaryColor: 42 }, { secondaryColor: 'bogus' }, { secondaryColor: '   ' }];
    for (const data of cases) {
        const state = restore(data, { secondaryColor: '#00aa33' });
        assert(state.secondaryColor === '#00aa33',
            'поточний колір втрачено для ' + JSON.stringify(data) + ': ' + state.secondaryColor);
        assert(state.toolSettings.line.secondaryColor === '#00aa33',
            'toolSettings.line не лишився неуважним для ' + JSON.stringify(data));
    }
});

test('пробіли довкола кольору обрізаються', () => {
    assert(restore({ secondaryColor: '  #ff0000  ' }).secondaryColor === '#ff0000',
        'кольір з пробілами не оброблено');
});

test('синхронізація не ламає інші налаштування інструмента «Лінії»', () => {
    const state = restore({ secondaryColor: '#ff0000' },
        { lineSettings: { width: 7, lineStyle: 'dashed' } });
    assert(state.toolSettings.line.width === 7, 'ширину лінії златано');
    assert(state.toolSettings.line.lineStyle === 'dashed', 'стиль лінії златано');
    assert(state.toolSettings.line.secondaryColor === '#ff0000', 'колір не синхронізовано');
});

test('state без toolSettings — без падіння', () => {
    const state = restore({ secondaryColor: '#ff0000' }, { noToolSettings: true });
    assert(state.secondaryColor === '#ff0000', 'колір не перенесено без toolSettings');
});

console.log('\nЗапис і відновлення у сховищі (source guards):');

test('другий колір записується у чотири серіалізатори доски', () => {
    // snapshot() історії, draftSnapshot() чернетки, buildSnapshotData() знімка
    // та boardData у persistCurrentBoard() — усі чотири мусіть писати
    // secondaryColor. Плюс getCurrentToolSettings() — разом 5 входжень.
    // Рахуємо лише частину до window.WBDebug: debug-ручка смок-тестів
    // (кінець файлу) теж читає state.secondaryColor, але серіалізатором
    // доски не є.
    const writes = countOccurrences(appSource.slice(0, appSource.indexOf('window.WBDebug')),
        'secondaryColor: state.secondaryColor');
    assert(writes === 5, 'очікувалось 5 (4 серіалізатори + getCurrentToolSettings), знайдено ' + writes);
    ['function snapshot()', 'function draftSnapshot()', 'function buildSnapshotData()',
        'function persistCurrentBoard()'].forEach(marker => {
        const at = appSource.indexOf(marker);
        assert(at > 0, 'не знайдено ' + marker);
        assert(appSource.slice(at, at + 8000).includes('secondaryColor: state.secondaryColor'),
            marker + ' не пише secondaryColor');
    });
});

test('перший колір на дошці не запам\'ятовується — лишається темі полотна', () => {
    // stroke: state.stroke трапляється лише в getCurrentToolSettings();
    // жоден серіалізатор доски його не пише.
    ['function snapshot()', 'function draftSnapshot()', 'function buildSnapshotData()',
        'function persistCurrentBoard()'].forEach(marker => {
        const at = appSource.indexOf(marker);
        assert(at > 0, 'не знайдено ' + marker);
        assert(!appSource.slice(at, at + 8000).includes('stroke: state.stroke'),
            marker + ' не мав би писати перший колір');
    });
});

test('відновлення викликає applyStoredSecondaryColor на всіх чотирох шляхах', () => {
    ['applyStoredSecondaryColor(draft)', 'applyStoredSecondaryColor(saved)',
        'applyStoredSecondaryColor(data)', 'applyStoredSecondaryColor(boardData)']
        .forEach(call => assert(appSource.includes(call), 'немає виклику ' + call));
    const total = countOccurrences(appSource, 'applyStoredSecondaryColor(');
    assert(total === 5, 'очікувалось 5 входжень (визначення + 4 виклики), знайдено ' + total);
});

test('вибір другого кольору та обмін кольорів автоматично зберігають дошку', () => {
    const at = appSource.indexOf("if (activeColorTarget === 'secondary') {");
    assert(at > 0, 'не знайдено гілку secondary в applyColorSelection');
    const branch = appSource.slice(at, appSource.indexOf('} else if', at));
    assert(branch.includes('scheduleBoardSave()'),
        'гілка secondary не планує автоматичний запис доски');
    const swapAt = appSource.indexOf('function swapActiveColors()');
    assert(swapAt > 0, 'не знайдено swapActiveColors');
    const swapEnd = appSource.indexOf('\n}', swapAt);
    assert(appSource.slice(swapAt, swapEnd).includes('scheduleBoardSave()'),
        'swapActiveColors не планує автоматичний запис доски');
});

test('відновлення синхронізує toolSettings.line (захист від setTool)', () => {
    assert(fnSource.includes('state.toolSettings.line'),
        'applyStoredSecondaryColor не синхронізує toolSettings.line — setTool() затре колір доски');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
