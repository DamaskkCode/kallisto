/*
 * Тесты навигации «← Назад до дошок».
 *
 * Раніше цей файл містив ще перевірки блоку «Колір штриха»; після переходу
 * на тему полотна вони переїхали в tests/board-theme.test.js.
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

// ---------- Кнопка «Назад до дошок» (app.js back handler) ----------
function backHref(backFolder) {
    backFolder = backFolder || '';
    return backFolder
        ? 'manager.html?folder=' + encodeURIComponent(backFolder)
        : 'manager.html';
}
// manager init: повертає true, якщо ?folder= дійсний (має відкрити папку)
function managerShouldOpenFolder(search, folderExists) {
    const params = new URLSearchParams(search);
    const id = params.get('folder');
    return !!(id && folderExists);
}

console.log('1) Навігація «Назад до дошок»:');
test('відкрит з папки -> повертає в папку', () => {
    const url = backHref('MVTWSO11-01r_folder');
    if (url !== 'manager.html?folder=MVTWSO11-01r_folder')
        throw new Error('отримано: ' + url);
});
test('відкрит з центральної -> повертає на центральну', () => {
    if (backHref('') !== 'manager.html')
        throw new Error('має бути простий manager.html');
});
test('manager.html?folder=ID з реальною папкою -> відкриває папку', () => {
    if (!managerShouldOpenFolder('?folder=ABC', true))
        throw new Error('має відкрити папку');
});
test('manager.html?folder=НЕІСНУВАРУ -> залишає загальний список', () => {
    if (managerShouldOpenFolder('?folder=NOPE', false))
        throw new Error('недійсна папка не має відкриватися');
});

// ---------- Source guards: реальні файли мають містити фікси ----------
console.log('\n2) Джерельні гарантії (реальні файли):');
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const mgrSrc = fs.readFileSync(path.join(__dirname, '..', 'manager.js'), 'utf8');

test('app.js: обробник «На назад» будує URL з ?folder=', () => {
    if (!appSrc.includes('manager.html?folder=${encodeURIComponent(backFolder)}'))
        throw new Error('не знайдено побудову URL з ?folder=');
});
test('manager.js: KEY BACK_FOLDER + запис джерела в openBoard', () => {
    if (!mgrSrc.includes("BACK_FOLDER: 'whiteboard-back-folder'"))
        throw new Error('не знайдено KEY BACK_FOLDER');
    if (!mgrSrc.includes('STORAGE_KEYS.BACK_FOLDER, this.activeFolderId ||'))
        throw new Error('openBoard не записує джерело');
});
test('manager.js: init читає ?folder= і відкриває папку', () => {
    if (!mgrSrc.includes("params.get('folder')"))
        throw new Error('init не читає ?folder=');
    if (!mgrSrc.includes('this.openFolder(returnFolder)'))
        throw new Error('init не відкриває папку');
});

// ---------- Підсумок ----------
console.log('\n' + passed + ' пройдено, ' + failed + ' не вдалося');
if (failed > 0) process.exit(1);
