/*
 * Фирменный знак Kallisto (этап 1).
 *
 * Проверяется то, что просил пользователь:
 *
 * 1. Название приложения — Kallisto в обеих страницах (доска и менеджер),
 *    теперь в верхней рамке окна, а не в шапке страницы.
 * 2. Название не кликабельное: это обычный текст, по нему ничего не открывается.
 * 3. В шапке доски остались «Назад к доскам» и название доски; в менеджере —
 *    возврат к доске и панель управления.
 * 4. Локализация не поехала: заголовок окна — «Kallisto | {название доски}»,
 *    подпись знака переведена, старого названия «Креслярська» в словаре нет.
 * 5. Витрина «О программе» красива при обоих рукописных шрифтах: описан замер
 *    Propysy и запасного Marck Script, а chrome.css перестраивает заголовок
 *    и монограмму под запасной шрифт классом brand-font-fallback.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const managerHtml = fs.readFileSync(path.join(ROOT, 'manager.html'), 'utf8');
const typographyCss = fs.readFileSync(path.join(ROOT, 'typography.css'), 'utf8');
const chromeCss = fs.readFileSync(path.join(ROOT, 'chrome.css'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const managerCss = fs.readFileSync(path.join(ROOT, 'manager.css'), 'utf8');
const dictSrc = fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8');
const aboutSrc = fs.readFileSync(path.join(ROOT, 'about.js'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ==================== Знак в разметке ====================

test('index: название Kallisto стоит в рамке окна, а не в шапке доски', () => {
    assert.ok(/class="kallisto-wordmark__name">Kallisto</.test(indexHtml), 'имя Kallisto есть в разметке');
    assert.ok(/class="kallisto-lockup kallisto-lockup--chrome"/.test(indexHtml), 'знак обёрнут в блок рамки');
    const chrome = indexHtml.indexOf('class="win-chrome"');
    const brand = indexHtml.indexOf('kallisto-lockup--chrome');
    const header = indexHtml.indexOf('<header class="topbar"');
    assert.ok(chrome >= 0 && brand > chrome && brand < header, 'знак стоит между меню окна и шапкой');
});

test('index: подпись «Інтерактивна дошка» осталась как была', () => {
    assert.ok(/class="kallisto-wordmark__caption">ИНТЕРАКТИВНАЯ ДОСКА</.test(indexHtml),
        'подпись под названием не переписана');
});

test('index: название не ссылка — кликать по нему нельзя', () => {
    const start = indexHtml.indexOf('kallisto-lockup--chrome');
    assert.ok(start > 0, 'блок с названием найден');
    const block = indexHtml.slice(start - 120, start + 120);
    assert.ok(!/<a\b[^>]*kallisto-lockup--chrome/.test(block), 'название не обёрнуто в <a>');
});

test('index: в шапке доски остались возврат и название доски', () => {
    const header = indexHtml.indexOf('<header class="topbar"');
    const end = indexHtml.indexOf('</header>', header);
    const block = indexHtml.slice(header, end);
    assert.ok(block.indexOf('class="back-to-manager"') > 0, 'возврат к доскам на месте');
    assert.ok(block.indexOf('class="document-name"') > 0, 'блок названия доски на месте');
    assert.ok(block.indexOf('kallisto-lockup') < 0, 'логотипа в шапке доски больше нет');
});

test('manager: название Kallisto стоит в рамке окна', () => {
    assert.ok(/class="kallisto-lockup kallisto-lockup--chrome"/.test(managerHtml),
        'имя в разметке менеджера есть');
    assert.ok(/class="kallisto-wordmark__name">Kallisto</.test(managerHtml), 'имя Kallisto есть');
    const chrome = managerHtml.indexOf('class="win-chrome"');
    const brand = managerHtml.indexOf('kallisto-lockup--chrome');
    const header = managerHtml.indexOf('<header class="manager-header"');
    assert.ok(chrome >= 0 && brand > chrome && brand < header, 'знак стоит в рамке над шапкой');
});

test('manager: возврат к доске остался слева, логотип ушёл в рамку', () => {
    const header = managerHtml.indexOf('<header class="manager-header"');
    const end = managerHtml.indexOf('</header>', header);
    const block = managerHtml.slice(header, end);
    assert.ok(block.indexOf('class="back-to-board"') > 0, 'возврат к доске на месте');
    assert.ok(block.indexOf('class="header-right"') > 0, 'панель управления на месте');
    assert.ok(block.indexOf('manager-brand') < 0, 'старого блока с логотипом в шапке нет');
    assert.ok(/<a class="back-to-board" href="index\.html"/.test(managerHtml),
        'возврат к доске остался ссылкой');
});

test('manager: название не ссылка', () => {
    const start = managerHtml.indexOf('kallisto-lockup--chrome');
    const block = managerHtml.slice(start - 80, start + 80);
    assert.ok(!/<a\b[^>]*kallisto-lockup--chrome/.test(block), 'блок с названием не <a>');
});

// ==================== Оформление ====================

test('typography: знак описан один раз и для обеих страниц', () => {
    assert.ok(/\.kallisto-lockup\s*\{/.test(typographyCss), 'есть общий блок знака');
    assert.ok(/\.kallisto-mark\s*\{/.test(typographyCss), 'есть монограмма');
    assert.ok(/\.kallisto-wordmark__name\s*\{/.test(typographyCss), 'есть словесная марка');
    assert.ok(/linear-gradient/.test(typographyCss), 'у названия есть градиент');
});

test('typography: светлая тема читаема — свой градиент и контраст подписи', () => {
    assert.ok(/data-theme="light"\]\s*\.kallisto-wordmark__name/.test(typographyCss),
        'для светлой темы свой градиент названия');
    assert.ok(/data-theme="light"\]\s*\.kallisto-wordmark__caption/.test(typographyCss),
        'для светлой темы подпись сделана заметнее');
    assert.ok(/data-theme="light"\]\s*\.kallisto-mark stop/.test(typographyCss),
        'для светлой темы свой цвет монограммы');
});

test('chrome.css: знак в рамке компактный и не мешает перетаскиванию', () => {
    const start = chromeCss.indexOf('.win-drag .kallisto-lockup');
    assert.ok(start > 0, 'есть правило для знака в рамке');
    const block = chromeCss.slice(start, start + 200);
    assert.ok(/--kallisto-size:\s*20px/.test(block), 'размер знака задан в рамке');
    assert.ok(/pointer-events:\s*none/.test(block), 'знак не перехватывает клики у рамки');
    const drag = chromeCss.indexOf('.win-drag {');
    assert.ok(/justify-content:\s*center/.test(chromeCss.slice(drag, drag + 260)),
        'знак центрируется в области перетаскивания');
});

test('app.css: «Назад к доскам» и название доски — одна форма', () => {
    const back = appCss.indexOf('.back-to-manager {');
    const doc = appCss.indexOf('.document-name {');
    assert.ok(back > 0 && doc > 0, 'оба правила найдены');
    const backBlock = appCss.slice(back, back + 420);
    const docBlock = appCss.slice(doc, doc + 420);
    for (const block of [backBlock, docBlock]) {
        assert.ok(/border-radius:\s*10px/.test(block), 'одинаковое скругление');
        assert.ok(/min-height:\s*34px/.test(block), 'одинаковая высота');
        assert.ok(/border:\s*1px solid var\(--line\)/.test(block), 'одинаковая рамка');
        assert.ok(/background:\s*var\(--panel-raised\)/.test(block), 'одинаковый фон');
    }
});

test('manager.css: старых правил для знака в шапке не осталось', () => {
    assert.ok(!/\.manager-brand\s*\{/.test(managerCss), 'правило .manager-brand удалено');
    assert.ok(!/\.kallisto-lockup--manager/.test(managerCss), 'старый размер знака удалён');
});

// ==================== Витрина при двух рукописных шрифтах ====================

test('about.js: описан замер Propysy и запасного Marck Script', () => {
    assert.ok(/refreshBrandFontClass/.test(aboutSrc), 'есть функция обновления класса шрифта');
    assert.ok(/document\.fonts\.load\('72px Propysy'\)/.test(aboutSrc),
        'замер ждёт загрузки семейства Propysy');
    assert.ok(/document\.fonts\.load\('72px "Marck Script"'\)/.test(aboutSrc),
        'замер ждёт загрузки запасного шрифта');
    assert.ok(/classList\.toggle\('brand-font-fallback'/.test(aboutSrc),
        'класс fallback ставится на <html>');
    assert.ok(/refreshBrandFontClass\(\);/.test(aboutSrc),
        'замер запускается при загрузке страницы');
});

test('chrome.css: витрина перестраивается под запасной шрифт', () => {
    assert.ok(/html\.brand-font-fallback \.about-title\s*\{/.test(chromeCss),
        'есть блок заголовка для запасного шрифта');
    assert.ok(/html\.brand-font-fallback \.about-art-stamp-k\s*\{/.test(chromeCss),
        'есть блок монограммы для запасного шрифта');
    // Базовая вёрстка под Propysy осталась нетронутой: на ПК с установленным
    // Propysy витрина выглядит ровно так же, как до этой проверки.
    assert.ok(/font:\s*400 3\.7rem\/1 Propysy/.test(chromeCss), 'кегль Propysy не изменён');
    assert.ok(/letter-spacing:\s*-0\.035em/.test(chromeCss), 'трекинг Propysy не изменён');
    // На узком экране fallback-кегль тоже уменьшается, иначе строка переполнит
    // колонку витрины.
    const media = chromeCss.indexOf('@media (max-width: 760px)');
    assert.ok(media > 0, 'медиазапрос узкого экрана есть');
    assert.ok(/html\.brand-font-fallback \.about-title \{ font-size:/.test(chromeCss.slice(media, media + 400)),
        'для fallback есть свой кегль на узком экране');
});

// ==================== Локализация ====================

test('dict: заголовок окна — «Kallisto | {название доски}»', () => {
    const start = dictSrc.indexOf('"app.title"');
    assert.ok(start > 0, 'ключ app.title есть');
    const block = dictSrc.slice(start, start + 220);
    for (const lang of ['uk', 'en', 'ru']) {
        assert.ok(new RegExp('"' + lang + '":\\s*"Kallisto \\| \\{title\\}"').test(block),
            'в языке ' + lang + ' заголовок начинается с Kallisto');
    }
});

test('dict: подпись знака переведена во всех языках', () => {
    const start = dictSrc.indexOf('"УПРАВЛЕНИЕ ДОСКАМИ"');
    assert.ok(start > 0, 'ключ подписи есть');
    const block = dictSrc.slice(start, start + 220);
    assert.ok(/"uk":\s*"КЕРУВАННЯ ДОШКАМИ"/.test(block), 'есть украинский перевод');
    assert.ok(/"en":\s*"BOARD MANAGER"/.test(block), 'есть английский перевод');
    assert.ok(/"ru":\s*"УПРАВЛЕНИЕ ДОСКАМИ"/.test(block), 'есть русский перевод');
});

test('dict: старого названия «Креслярська» в словаре не осталось', () => {
    assert.ok(!/Креслярська/.test(dictSrc), 'старый бренд вычищен из словаря');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
