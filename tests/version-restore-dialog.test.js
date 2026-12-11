/*
 * Диалог снимков доски: закрытое состояние не должно показывать элемент.
 *
 * Нативный <dialog> скрыт браузером, пока у него нет атрибута open. Поэтому
 * авторский CSS не должен задавать display для закрытого диалога: иначе
 * браузер показывает его как обычный блок и заголовок попадает на доску.
 */
'use strict';

const fs = require('fs');
const path = require('path');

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

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'app.css'), 'utf8');
const baseRule = css.match(/\.version-restore-dialog\s*\{([^}]*)\}/);
const openRule = css.match(/\.version-restore-dialog\[open\]\s*\{([^}]*)\}/);

console.log('Диалог снимков доски:');

test('закрытое состояние не переопределяет display', () => {
    assert(baseRule, 'не найден базовый стиль .version-restore-dialog');
    assert(
        !/\bdisplay\s*:/.test(baseRule[1]),
        'display задан без селектора [open], поэтому закрытый диалог виден'
    );
});

test('открытое состояние сохраняет колоночную компоновку', () => {
    assert(openRule, 'не найден стиль .version-restore-dialog[open]');
    assert(
        /\bdisplay\s*:\s*flex\s*;/.test(openRule[1]),
        'в открытом диалоге должен сохраняться display: flex'
    );
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
