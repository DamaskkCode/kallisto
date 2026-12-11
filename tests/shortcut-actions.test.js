/*
 * Инструмент «Клавіші»: какие действия можно назначить и как они
 * подхватывают сохранённые сочетания.
 *
 * Проблема, которую закрывает тест: новые инструменты (лазер, единичная
 * окружность, кривая, эмодзи) появились в приложении, но в списке
 * назначаемых действий их не было — назначить им клавишу было нельзя.
 * Плюс новое действие с клавишей по умолчанию не должно «съедать»
 * сочетание, которое пользователь уже занял сам.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ---------- Вырезаем нужные куски из app.js ----------

/** Исходник функции по имени. */
function extractFunction(name) {
    const marker = `function ${name}(`;
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `Функция ${name} не найдена в app.js`);
    let depth = 0;
    let started = false;
    let quote = '';
    for (let index = start; index < appSource.length; index++) {
        const char = appSource[index];
        if (quote) {
            if (char === '\\') index++;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && appSource[index + 1] === '/') {
            while (index < appSource.length && appSource[index] !== '\n') index++;
            continue;
        }
        if (char === '{') { depth++; started = true; continue; }
        if (char === '}') {
            depth--;
            if (started && depth === 0) return appSource.slice(start, index + 1);
        }
    }
    throw new Error(`Не удалось разобрать тело функции ${name}`);
}

/** Исходник массива-константы по имени (до конца выражения). */
function extractConst(name) {
    const marker = `const ${name} = `;
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `Константа ${name} не найдена в app.js`);
    const end = appSource.indexOf(';', start);
    assert.ok(end > start, `Не удалось разобрать ${name}`);
    return appSource.slice(start, end + 1);
}

const sandbox = {
    console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map,
    Infinity, NaN, isFinite, parseFloat, parseInt
};
sandbox.global = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);

sandbox.SHORTCUT_SLOT_COUNT = 2;
sandbox.SHORTCUT_PEN = 'Pen';
sandbox.SHORTCUT_PEN_ERASER = 'PenEraser';
sandbox.normalizeShortcutKey = (key) => String(key).toUpperCase();

const code = [
    extractConst('shortcutToolActions'),
    extractFunction('normalizeSavedShortcut'),
    extractFunction('normalizeBindingSlots'),
    extractFunction('applySavedShortcutBindings'),
    'this.__api = { shortcutToolActions, applySavedShortcutBindings, normalizeBindingSlots };'
].join('\n\n');
vm.runInContext(code, sandbox);
const api = sandbox.__api;

/** Пересобирает окружение с набором действий и сохранённых клавиш. */
function setup(actions, saved) {
    const box = {
        console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map,
        SHORTCUT_SLOT_COUNT: 2, SHORTCUT_PEN: 'Pen', SHORTCUT_PEN_ERASER: 'PenEraser',
        normalizeShortcutKey: (key) => String(key).toUpperCase()
    };
    box.global = box;
    box.window = box;
    vm.createContext(box);
    box.shortcutActions = actions;
    box.shortcutBindings = Object.fromEntries(actions.map(action => [action.id, [action.key || '', '']]));
    vm.runInContext([
        extractFunction('normalizeSavedShortcut'),
        extractFunction('normalizeBindingSlots'),
        extractFunction('applySavedShortcutBindings')
    ].join('\n\n'), box);
    const migrated = box.applySavedShortcutBindings(saved || {});
    return { bindings: box.shortcutBindings, migrated };
}

// ---------- Список назначаемых действий ----------

test('в списке есть лазер, окружность, кривая и эмодзи', () => {
    const ids = api.shortcutToolActions.map(action => action.id);
    ['tool:laser', 'tool:unit-circle', 'tool:curve', 'tool:emoji'].forEach(id => {
        assert.ok(ids.includes(id), 'нет действия ' + id);
    });
});

test('у новых действий есть клавиши по умолчанию, и они не повторяются', () => {
    const keys = api.shortcutToolActions.map(action => action.key).filter(Boolean);
    assert.strictEqual(new Set(keys).size, keys.length, 'клавиши по умолчанию не должны повторяться');
    ['tool:laser', 'tool:unit-circle', 'tool:curve', 'tool:emoji'].forEach(id => {
        const action = api.shortcutToolActions.find(item => item.id === id);
        assert.ok(action.key, 'у ' + id + ' должна быть клавиша по умолчанию');
    });
});

test('у каждого действия есть подпись', () => {
    api.shortcutToolActions.forEach(action => {
        assert.ok(action.label && action.label.length > 1, 'нет подписи у ' + action.id);
    });
});

// ---------- Сохранённые клавиши ----------

test('сохранённые клавиши пользователя сохраняются', () => {
    const actions = [
        { id: 'tool:pen', key: 'B', label: 'Кисть' },
        { id: 'tool:laser', key: 'K', label: 'Лазер' }
    ];
    const { bindings } = setup(actions, { 'tool:pen': ['Z'] });
    assert.deepStrictEqual(bindings['tool:pen'], ['Z', '']);
});

test('новое действие не занимает клавишу пользователя', () => {
    const actions = [
        { id: 'tool:pen', key: 'B', label: 'Кисть' },
        { id: 'tool:laser', key: 'K', label: 'Лазер' }
    ];
    // Пользователь сам занял K (например, на «Линию»).
    const { bindings } = setup(actions, { 'tool:pen': ['K'] });
    assert.deepStrictEqual(bindings['tool:pen'], ['K', ''], 'клавиша пользователя должна остаться');
    assert.deepStrictEqual(bindings['tool:laser'], ['', ''], 'лазер не должен перехватывать K');
});

test('свободная клавиша по умолчанию остаётся у нового действия', () => {
    const actions = [
        { id: 'tool:pen', key: 'B', label: 'Кисть' },
        { id: 'tool:laser', key: 'K', label: 'Лазер' }
    ];
    const { bindings } = setup(actions, { 'tool:pen': ['Z'] });
    assert.deepStrictEqual(bindings['tool:laser'], ['K', '']);
});

test('старый формат (одна строка) помечается как миграция', () => {
    const actions = [{ id: 'tool:pen', key: 'B', label: 'Кисть' }];
    const { bindings, migrated } = setup(actions, { 'tool:pen': 'Shift+B' });
    assert.strictEqual(migrated, true);
    assert.deepStrictEqual(bindings['tool:pen'], ['Shift+B', '']);
});

// ---------- Source guards ----------

test('единичная окружность обрабатывается как отдельный тип графика', () => {
    assert.ok(appSource.includes("else if (tool === 'unit-circle') {"),
        'runShortcutAction должен уметь создавать единичную окружность');
    assert.ok(appSource.includes("rememberGraphMode('unit-circle');"),
        'выбор типа графика должен запоминаться');
});

test('клавиши по умолчанию не отдают сочетания пользователя', () => {
    assert.ok(appSource.includes('function applySavedShortcutBindings(savedShortcuts)'),
        'загрузка сохранённых клавиш вынесена в отдельную функцию');
    assert.ok(appSource.includes('if (takenBindings.has(binding)) { slots[index] = \'\'; continue; }'),
        'занятая клавиша должна освобождаться');
});

console.log(`\n  клавиши: ${passed} успешно, ${failed} провалено`);
if (failed) process.exit(1);
