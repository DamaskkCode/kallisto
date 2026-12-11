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

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);