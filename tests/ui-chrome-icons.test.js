/*
 * Иконки хрома Mirvella: один штриховой набор .ui-icon вместо эмодзи и
 * юникод-глифов. Проверяем разметку, JS-присваивания, словарь и базовые стили.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

const indexHtml = read('index.html');
const managerHtml = read('manager.html');
const appJs = read('app.js');
const managerJs = read('manager.js');
const chromeCss = read('chrome.css');
const appCss = read('app.css');
const managerCss = read('manager.css');
const dictSrc = read('i18n-dict.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

const GLYPH_RE = /[\u2190-\u21FF\u2300-\u27BF\u2B00-\u2BFF\uFE0F\u{1F000}-\u{1FAFF}\u2600-\u26FF]/u;
const SVG_ICON_RE = /<svg class="ui-icon"[\s\S]*?<\/svg>/g;

function checkSvgIcons(html, name) {
    const icons = html.match(SVG_ICON_RE) || [];
    assert.ok(icons.length > 0, name + ': есть svg.ui-icon');
    let bad = 0;
    for (const svg of icons) {
        if (!/viewBox="0 0 24 24"/.test(svg)
            || !/aria-hidden="true"/.test(svg)
            || !/focusable="false"/.test(svg)
            || /stroke-width=/.test(svg)) {
            bad++;
        }
    }
    assert.strictEqual(bad, 0, name + ': у всех svg.ui-icon единые атрибуты (24×24, aria-hidden, focusable=false)');
    return icons.length;
}

test('index.html: 50+ SVG-иконок .ui-icon с едиными атрибутами', () => {
    const count = checkSvgIcons(indexHtml, 'index.html');
    assert.ok(count >= 50, 'ожидается не меньше 50 иконок, найдено ' + count);
});

test('manager.html: SVG-иконки .ui-icon с едиными атрибутами', () => {
    const count = checkSvgIcons(managerHtml, 'manager.html');
    assert.ok(count >= 3, 'ожидается не меньше 3 иконок, найдено ' + count);
});

test('index/manager: кнопки без эмодзи и юникод-глифов (кроме emoji-пикера)', () => {
    for (const [name, html] of [['index.html', indexHtml], ['manager.html', managerHtml]]) {
        const buttons = html.match(/<button[\s\S]*?<\/button>/g) || [];
        assert.ok(buttons.length > 10, name + ': кнопки найдены');
        for (const button of buttons) {
            if (/id="selection-emoji-preview"/.test(button)) continue; // превью выбранного эмодзи — контент
            assert.ok(!GLYPH_RE.test(button), name + ': глиф в кнопке — ' + button.replace(/\s+/g, ' ').slice(0, 120));
        }
    }
    assert.ok(/id="emoji-text-catalog"/.test(indexHtml), 'emoji-пикер (контент) сохранён');
});

test('index.html: ключевые кнопки управляются SVG-иконками', () => {
    const need = [
        /class="back-to-manager"[^>]*>\s*<svg class="ui-icon"/,
        /class="connector-cap-icon"><svg class="ui-icon"/,
        /class="shortcut-dialog-close"[^>]*>[\s\S]{0,120}<svg class="ui-icon"/,
        /id="export-download"[^>]*>[\s\S]{0,60}<svg class="ui-icon"/,
        /id="export-print"[^>]*>[\s\S]{0,60}<svg class="ui-icon"/,
        /id="page-add"[^>]*>[\s\S]{0,60}<svg class="ui-icon"/,
        /id="zoom-out"[^>]*>[\s\S]{0,60}<svg class="ui-icon"/,
        /class="layers-add-plus"[^>]*>[\s\S]{0,60}<svg class="ui-icon"/,
        /class="board-mode-icon"[^>]*>[\s\S]{0,60}<svg class="ui-icon"/
    ];
    for (const re of need) assert.ok(re.test(indexHtml), 'не найдено: ' + re);
    assert.ok(!/data-action="[^"]*"[^>]*>\s*<span class="context-menu-icon">[^<]*[♙✂⛶✓]/.test(indexHtml), 'в контекстном меню нет глифов');
});

test('app.js: UI_ICONS и CONNECTOR_CAP_ICONS — SVG-строки', () => {
    assert.ok(/function uiIcon\(body\)/.test(appJs), 'хелпер uiIcon');
    assert.ok(/const UI_ICONS = \{/.test(appJs), 'набор UI_ICONS');
    assert.ok(/const CONNECTOR_CAP_ICONS = \{/.test(appJs));
    assert.ok(/none: uiIcon\('</.test(appJs) && /arrow: uiIcon\('</.test(appJs) && /diamond: uiIcon\('</.test(appJs), 'наконечники коннектора — SVG');
    assert.ok(/modeIcon\.innerHTML = documentMode \? UI_ICONS\.page : UI_ICONS\.infinite/.test(appJs));
    assert.ok(/videoPlayButton\.innerHTML = isInlineVideoActive\(selected\.id\) \? \(UI_ICONS\.stop/.test(appJs));
    assert.ok(/eye\.innerHTML = layer\.visible \? UI_ICONS\.eye : UI_ICONS\.eyeOff/.test(appJs));
    assert.ok(/editBtn\.innerHTML = favoritesEditMode \? UI_ICONS\.check : UI_ICONS\.pencil/.test(appJs));
});

test('manager.js: стрелки, закрытие и бейдж формата — SVG, а не глифы', () => {
    assert.ok(/const CLOSE_ICON = /.test(managerJs));
    assert.ok(/const CHEVRON_RIGHT_ICON = /.test(managerJs));
    assert.ok(/const INFINITE_ICON = /.test(managerJs));
    assert.ok(/arrow\.innerHTML = CHEVRON_RIGHT_ICON/.test(managerJs));
    assert.ok(/remove\.innerHTML = CLOSE_ICON/.test(managerJs));
    assert.ok(/badge\.innerHTML = INFINITE_ICON/.test(managerJs));
});

test('app.js/manager.js: в textContent/innerHTML не осталось глифовых иконок', () => {
    const lines = [];
    for (const [name, src] of [['app.js', appJs], ['manager.js', managerJs]]) {
        src.split(/\r?\n/).forEach((line, i) => {
            if (/\.(textContent|innerHTML)\s*=/.test(line)) lines.push([name, i + 1, line]);
        });
    }
    const banned = /[×✓✕★☆▶■◉○▤∞➤●◆↗＋✂♙⛶📁]/u;
    for (const [name, no, line] of lines) {
        assert.ok(!banned.test(line), name + ':' + no + ': глиф в присваивании — ' + line.trim().slice(0, 120));
    }
});

test('.ui-icon: базовая система в chrome.css и размеры в app/manager.css', () => {
    const start = chromeCss.indexOf('.ui-icon {');
    assert.ok(start > 0, 'базовый класс .ui-icon в chrome.css');
    const block = chromeCss.slice(start, chromeCss.indexOf('}', start));
    for (const rule of ['fill: none', 'stroke: currentColor', 'stroke-width: 1.75', 'stroke-linecap: round', 'stroke-linejoin: round', 'width: 16px', 'height: 16px']) {
        assert.ok(block.includes(rule), 'базовый .ui-icon содержит ' + rule);
    }
    assert.ok(/\.connector-cap-icon\s*\{[\s\S]{0,120}display:\s*inline-flex/.test(appCss), 'капсы выровнены флексом');
    assert.ok(/\.video-play-button\s*\{[\s\S]{0,160}display:\s*inline-flex/.test(appCss));
    assert.ok(/\.page-menu-add\s*\{[\s\S]{0,160}display:\s*inline-flex/.test(appCss));
    assert.ok(/\.board-mode-icon \.ui-icon\s*\{[^}]*width:\s*16px/.test(appCss));
    assert.ok(/\.nav-icon \.ui-icon[^{]*\{[^}]*width:\s*15px/.test(managerCss));
    assert.ok(/\.board-format-badge \.ui-icon\s*\{[^}]*width:\s*14px/.test(managerCss));
    assert.ok(/\.folder-delete \.ui-icon\s*\{[^}]*width:\s*12px/.test(managerCss));
});

function hasKey(src, key) {
    const idx = src.indexOf('"' + key + '":');
    if (idx < 0) return false;
    const block = src.slice(idx, idx + 420);
    return /"uk":\s*"/.test(block) && /"en":\s*"/.test(block) && /"ru":\s*"/.test(block);
}

test('i18n-dict.js: ключи для текста без глифовых префиксов', () => {
    for (const key of ['Завантажити', 'Підтвердити', 'Остановить видео', 'Воспроизвести видео', 'Додати сторінку', 'Скасувати', 'Друк']) {
        assert.ok(hasKey(dictSrc, key), 'ключ словаря отсутствует: ' + key);
    }
    const stop = dictSrc.slice(dictSrc.indexOf('"Остановить видео":'), dictSrc.indexOf('"Остановить видео":') + 260);
    assert.ok(/"uk":\s*"Зупинити відео"/.test(stop), 'uk для «Остановить видео»');
    assert.ok(/"en":\s*"Stop video"/.test(stop), 'en для «Остановить видео»');
    const play = dictSrc.slice(dictSrc.indexOf('"Воспроизвести видео":'), dictSrc.indexOf('"Воспроизвести видео":') + 280);
    assert.ok(/"en":\s*"Play video"/.test(play), 'en для «Воспроизвести видео»');
    const download = dictSrc.slice(dictSrc.indexOf('"Завантажити":'), dictSrc.indexOf('"Завантажити":') + 180);
    assert.ok(/"en":\s*"Download"/.test(download) && /"ru":\s*"Скачать"/.test(download));
    const confirm = dictSrc.slice(dictSrc.indexOf('"Підтвердити":'), dictSrc.indexOf('"Підтвердити":') + 180);
    assert.ok(/"en":\s*"Confirm"/.test(confirm) && /"ru":\s*"Подтвердить"/.test(confirm));
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
