/*
 * Бренд Mirvella: плоский знак, палитра «бумага и графит», иконка, установщик,
 * миграция профиля и запреты, закрывающие находки дизайн-аудита.
 *
 * Тест-сторож: не даёт вернуть градиенты/Inter/индиго/эмодзи-иконки и
 * фиксирует совместимость обновления с 1.2.5 (appId, app://kallisto, порт).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

const pkg = JSON.parse(read('package.json'));
const indexHtml = read('index.html');
const managerHtml = read('manager.html');
const typographyCss = read('typography.css');
const chromeCss = read('chrome.css');
const appCss = read('app.css');
const managerCss = read('manager.css');
const helpCss = read('help.css');
const dictSrc = read('i18n-dict.js');
const aboutSrc = read('about.js');
const themeSrc = read('theme.js');
const mainSrc = read('electron/main.js');
const preloadSrc = read('electron/preload.js');
const pathsSrc = read('electron/paths.js');
const builder = read('electron-builder.yml');
const installerNsh = read('build/installer.nsh');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ==================== Имя и версия ====================

test('package.json: Mirvella 2.0.0, build 2, Apache-2.0, репозиторий mirvella', () => {
    assert.strictEqual(pkg.name, 'mirvella');
    assert.strictEqual(pkg.productName, 'Mirvella');
    assert.strictEqual(pkg.version, '2.0.0');
    assert.strictEqual(pkg.mirvellaBuild, 2);
    assert.strictEqual(pkg.license, 'Apache-2.0');
    assert.ok(/DamaskkCode\/mirvella/.test(pkg.repository.url));
    assert.ok(/DamaskkCode\/mirvella/.test(pkg.homepage));
    assert.ok(/DamaskkCode\/mirvella/.test(pkg.bugs.url));
});

test('index/manager: плоский логлап Mirvella в рамке окна, без ссылки', () => {
    for (const html of [indexHtml, managerHtml]) {
        assert.ok(/class="mirvella-lockup mirvella-lockup--chrome"/.test(html), 'логлап в рамке');
        assert.ok(/class="mirvella-mark"/.test(html), 'плоский знак');
        assert.ok(/class="mirvella-wordmark">Mirvella</.test(html), 'слово Mirvella');
        const start = html.indexOf('mirvella-lockup--chrome');
        assert.ok(start > 0);
        assert.ok(!/<a\b[^>]*mirvella-lockup--chrome/.test(html.slice(start - 80, start + 80)), 'логлап не ссылка');
        assert.ok(!/<a\b[^>]*mirvella-lockup[^>]*>/.test(html.slice(Math.max(0, start - 160), start + 60)), 'обёртка не <a>');
    }
    const chrome = indexHtml.indexOf('class="win-chrome"');
    const brand = indexHtml.indexOf('mirvella-lockup--chrome');
    const header = indexHtml.indexOf('<header class="topbar"');
    assert.ok(chrome >= 0 && brand > chrome && brand < header, 'index: знак в рамке над шапкой');
    const mChrome = managerHtml.indexOf('class="win-chrome"');
    const mBrand = managerHtml.indexOf('mirvella-lockup--chrome');
    const mHeader = managerHtml.indexOf('<header class="manager-header"');
    assert.ok(mChrome >= 0 && mBrand > mChrome && mBrand < mHeader, 'manager: знак в рамке над шапкой');
});

test('логотип: без градиента, обрезки текста, тени и капс-подписи', () => {
    assert.ok(/\.mirvella-lockup\s*\{/.test(typographyCss));
    assert.ok(/\.mirvella-mark\s*\{/.test(typographyCss));
    assert.ok(/\.mirvella-wordmark\s*\{/.test(typographyCss));
    assert.ok(!/linear-gradient|radial-gradient/.test(typographyCss), 'в типографике нет градиентов');
    assert.ok(!/background-clip\s*:\s*text|text-fill-color/.test(typographyCss), 'нет градиентного текста');
    assert.ok(!/drop-shadow/.test(typographyCss), 'нет drop-shadow');
    assert.ok(!/letter-spacing\s*:\s*0\.(1\d|2\d)em/.test(typographyCss), 'нет капс-разрядки 0.1–0.29em');
    assert.ok(/currentColor/.test(indexHtml) && /currentColor/.test(typographyCss), 'знак/слово наследуют цвет');
    assert.ok(/fill="currentColor"/.test(indexHtml), 'знак залит currentColor');
    const mark = indexHtml.match(/class="mirvella-mark"[\s\S]*?<path[^>]*d="([^"]+)"/);
    assert.ok(mark && mark[1].startsWith('M83 0 L0 314'), 'знак Mirvella в разметке');
});

test('typography.css: e-Ukraine + Golos Text + JetBrains Mono, без Inter', () => {
    assert.ok(/font-family:\s*"e-Ukraine"/.test(typographyCss));
    assert.ok(/font-family:\s*"Golos Text"/.test(typographyCss));
    assert.ok(/JetBrains Mono/.test(typographyCss));
    assert.ok(!/@font-face\s*\{[^}]*font-family:\s*["']?Inter/i.test(typographyCss), 'Inter не подключён');
    assert.ok(!/--font-ui:\s*[^;]*\bInter\b/.test(typographyCss), 'Inter не в --font-ui');
    assert.ok(/#F6F1E7/.test(appCss) && /#161512/.test(appCss), 'палитра бумага/уголь в app.css');
    assert.ok(/#B55A1B/.test(appCss) && /#E39A52/.test(appCss), 'акцент охра в app.css');
});

// ==================== Палитра и тема ====================

test('CSS: нет Tailwind indigo и фиолетовых дефолтов', () => {
    for (const [name, css] of [['app.css', appCss], ['manager.css', managerCss], ['chrome.css', chromeCss], ['typography.css', typographyCss]]) {
        assert.ok(!/#6366f1\b/i.test(css), name + ': нет #6366F1');
        assert.ok(!/#4f46e5\b/i.test(css), name + ': нет #4F46E5');
        assert.ok(!/#8b5cf6\b/i.test(css), name + ': нет #8B5CF6');
        assert.ok(!/rgba\(99,\s*102,\s*241/.test(css), name + ': нет rgba indigo-500');
    }
});

test('JS/HTML: нет индиго в canvas-cursor/app/yt-player/about/chrome', () => {
    for (const name of ['canvas-cursor.js', 'app.js', 'yt-player.html', 'about.js', 'chrome.js']) {
        const src = read(name);
        assert.ok(!/#6366f1\b/i.test(src), name + ': нет #6366F1');
        assert.ok(!/#818cf8\b/i.test(src), name + ': нет #818CF8');
        assert.ok(!/#4f46e5\b/i.test(src), name + ': нет #4F46E5');
    }
});

test('тема: по умолчанию системная, prefers-color-scheme слушается', () => {
    assert.ok(/prefers-color-scheme:\s*dark/.test(themeSrc));
    assert.ok(/systemTheme\(\)/.test(themeSrc));
    assert.ok(/return\s+THEMES\.includes\(value\)\s*\?\s*value\s*:\s*systemTheme\(\)/.test(themeSrc), 'нет значения — берём систему');
    assert.ok(/matched.*matches\s*\?\s*'dark'\s*:\s*'light'|media\s*&&\s*media\.matches\s*\?\s*'dark'\s*:\s*'light'/.test(themeSrc), 'системная тема определяется через matchMedia');
    assert.ok(/#1F1D19/.test(themeSrc) && /#F6F1E7/.test(themeSrc), 'theme-color под палитру');
    assert.ok(/nativeTheme\.themeSource/.test(mainSrc), 'Electron слушает системную тему');
    assert.ok(/windowBackgroundColor/.test(mainSrc), 'фон окна зависит от темы');
});

// ==================== Иконки приложения и установщика ====================

function pngSize(buf) {
    assert.strictEqual(buf.toString('hex', 0, 8), '89504e470d0a1a0a', 'PNG-сигнатура');
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('иконка: ICO 16..256, PNG 512 и 256, плоская охра/бумага', () => {
    const ico = fs.readFileSync(path.join(ROOT, 'build/icon.ico'));
    assert.strictEqual(ico.readUInt16LE(0), 0);
    assert.strictEqual(ico.readUInt16LE(2), 1);
    const count = ico.readUInt16LE(4);
    const sizes = [];
    for (let i = 0; i < count; i++) {
        const off = 6 + i * 16;
        sizes.push(ico[off] === 0 ? 256 : ico[off]);
    }
    for (const s of [16, 20, 24, 32, 48, 64, 128, 256]) assert.ok(sizes.includes(s), 'ICO содержит ' + s + 'px');
    assert.deepStrictEqual(pngSize(fs.readFileSync(path.join(ROOT, 'build/icon.png'))), { width: 512, height: 512 });
    assert.deepStrictEqual(pngSize(fs.readFileSync(path.join(ROOT, 'build/icon-256.png'))), { width: 256, height: 256 });
    const maker = read('build/make-icon.ps1');
    assert.ok(/B55A1B/i.test(maker) && /FFFDF8/i.test(maker), 'иконка в палитре Mirvella');
    assert.ok(!/gradient/i.test(maker), 'без градиента');
    assert.ok(fs.existsSync(path.join(ROOT, 'build/brand/mark.svg')));
    assert.ok(fs.existsSync(path.join(ROOT, 'build/sync-icon.mjs')));
});

test('установщик: баннеры Mirvella, appId и артефакт сохранены', () => {
    assert.ok(/^appId:\s*app\.kallisto\.board/m.test(builder), 'appId не меняется для обновления с 1.2.5');
    assert.ok(/^productName:\s*Mirvella/m.test(builder));
    assert.ok(/^artifactName:\s*Mirvella-Setup-\$\{version\}\.\$\{ext\}/m.test(builder));
    assert.ok(/win:\s*\r?\n\s*icon:\s*build\/icon\.ico/.test(builder));
    assert.ok(/installerSidebar:\s*build\/installerSidebar\.bmp/.test(builder));
    assert.ok(/uninstallerSidebar:\s*build\/installerSidebar\.bmp/.test(builder));
    assert.ok(/installerHeader:\s*build\/installerHeader\.bmp/.test(builder));
    assert.ok(/uninstallDisplayName:\s*Mirvella/.test(builder));
    assert.ok(/shortcutName:\s*Mirvella/.test(builder));
    assert.ok(/Mirvella-Browser\.bat/.test(builder));
    for (const file of ['build/installerSidebar.bmp', 'build/installerHeader.bmp', 'build/make-installer-art.ps1']) {
        assert.ok(fs.existsSync(path.join(ROOT, file)), file + ' существует');
    }
    assert.ok(/MirvellaBoard/.test(installerNsh));
    assert.ok(/Mirvella-Browser\.bat/.test(installerNsh));
    assert.ok(/\$APPDATA\\Mirvella/.test(installerNsh));
    assert.ok(/\$APPDATA\\Kallisto/.test(installerNsh), 'миграция учитывает старый профиль');
    assert.ok(!/KallistoBoard|Kallisto-Setup|Kallisto-Browser/.test(installerNsh), 'старых имён в installer.nsh нет');
});

// ==================== Миграция и совместимость ====================

test('профиль: %APPDATA%\\Mirvella, миграция из Kallisto, env fallback', () => {
    assert.ok(/MIRVELLA_USER_DATA_DIR/.test(mainSrc));
    assert.ok(/KALLISTO_USER_DATA_DIR/.test(mainSrc), 'старая env читается как fallback');
    assert.ok(/migrateLegacyProfile\(/.test(mainSrc));
    assert.ok(/'Kallisto'|"Kallisto"/.test(mainSrc), 'старый каталог — источник миграции');
    assert.ok(/Mirvella/.test(mainSrc));
    assert.ok(/const\s*\{[^}]*migrateLegacyProfile|migrateLegacyProfile\s*[,}]/.test(mainSrc) || /paths\.migrateLegacyProfile/.test(mainSrc));
    assert.ok(/function migrateLegacyProfile\(legacyDir, targetDir\)/.test(pathsSrc));
    assert.ok(/module\.exports\s*=\s*\{[^}]*migrateLegacyProfile/.test(pathsSrc));
});

test('совместимость: app://kallisto, порт и локальные ключи не сломаны', () => {
    assert.ok(/app:\/\/kallisto/.test(mainSrc), 'origin app://kallisto сохранён в main');
    assert.ok(/app:\/\/kallisto/.test(preloadSrc), 'origin app://kallisto сохранён в preload');
    assert.ok(/47832/.test(mainSrc) || /47832/.test(read('app-server.ps1')), 'порт 47832 сохранён');
    assert.ok(/MirvellaHost/.test(preloadSrc), 'preload отдаёт MirvellaHost');
    assert.ok(/mirvella:/.test(preloadSrc), 'IPC-каналы mirvella:');
    assert.ok(/kallisto:|MirvellaHost|window\.MirvellaHost/.test(preloadSrc));
    assert.ok(/kallistoBuild/.test(mainSrc), 'старое поле build читается как fallback');
    assert.ok(/mirvellaBuild/.test(mainSrc), 'новое поле build используется');
});

// ==================== «О программе» ====================

test('About: плоская композиция без bento/glow, лицензия Apache 2.0', () => {
    assert.ok(!/about-bento|about-glow|about-art-halo/.test(aboutSrc), 'в about.js нет bento/glow/halo');
    assert.ok(!/about-bento|about-glow|about-art-halo/.test(chromeCss), 'в chrome.css нет bento/glow/halo');
    assert.ok(!/refreshBrandFontClass|brand-font-fallback/.test(aboutSrc + chromeCss), 'замер Propysy удалён');
    assert.ok(/Apache 2\.0/.test(aboutSrc), 'лицензия Apache 2.0 в About');
    assert.ok(!/\bMIT\b/.test(read('NOTICE')) || /Apache/.test(read('NOTICE')), 'NOTICE про Apache');
    assert.ok(/@keyframes\s+aboutDraw/.test(chromeCss), 'один короткий штрих aboutDraw');
    assert.ok(/prefers-reduced-motion:\s*reduce/.test(chromeCss), 'reduced-motion отключает анимацию About');
});

// ==================== Моушн, скругления, моушн-сторож ====================

test('CSS: reduced-motion во всех анимированных файлах, без бесконечных петель', () => {
    for (const [name, css] of [['app.css', appCss], ['manager.css', managerCss], ['chrome.css', chromeCss], ['help.css', helpCss], ['typography.css', typographyCss]]) {
        if (/@keyframes|animation\s*:/.test(css)) {
            assert.ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(css), name + ': есть prefers-reduced-motion');
        }
    }
    for (const [name, css] of [['app.css', appCss], ['manager.css', managerCss]]) {
        assert.ok(!/animation\s*:[^;]*\binfinite\b/.test(css), name + ': нет бесконечных анимаций');
        assert.ok(!/transition:\s*all\b/.test(css), name + ': нет transition: all');
    }
    assert.ok(!/previewShimmer|backupPulse/.test(managerCss), 'декоративные shimmer/pulse удалены');
});

test('CSS: радиусы сведены к 4px / 8px / 999px (и круги 50%)', () => {
    for (const [name, css] of [['app.css', appCss], ['manager.css', managerCss], ['chrome.css', chromeCss]]) {
        const re = /border(?:-[a-z]+)?-radius\s*:\s*([^;{}]+);/g;
        let m;
        while ((m = re.exec(css))) {
            const value = m[1].trim();
            if (/var\(|inherit/.test(value)) continue;
            for (const tok of value.split(/\s+/)) {
                if (!tok || tok === '0' || tok === '50%') continue;
                assert.ok(tok === '4px' || tok === '8px' || tok === '999px', name + ': лишний радиус ' + tok + ' в «' + value + '»');
            }
        }
    }
});

test('i18n: заголовки и бренд — Mirvella, старого имени нет', () => {
    assert.ok(!/Kallisto/.test(dictSrc), 'Kallisto вычищен из словаря');
    assert.ok(!/Kallisto/.test(aboutSrc), 'Kallisto вычищен из about.js');
    assert.ok(!/Kallisto/.test(indexHtml) && !/Kallisto/.test(managerHtml), 'Kallisto вычищен из HTML');
    assert.ok(!/Kallisto/.test(read('app.js')) && !/Kallisto/.test(read('manager.js')), 'Kallisto вычищен из app/manager.js');
    const titleBlock = dictSrc.slice(dictSrc.indexOf('"app.title"'), dictSrc.indexOf('"app.title"') + 220);
    for (const lang of ['uk', 'en', 'ru']) {
        assert.ok(new RegExp('"' + lang + '":\\s*"Mirvella \\| \\{title\\}"').test(titleBlock), 'app.title (' + lang + ') = Mirvella');
    }
    const homeBlock = dictSrc.slice(dictSrc.indexOf('"Зрозуміло"') >= 0 ? dictSrc.indexOf('"Зрозуміло"') : 0, 800);
    assert.ok(/Mirvella/.test(dictSrc), 'Mirvella в словаре');
    assert.ok(!/Креслярська/.test(dictSrc), 'старый бренд «Креслярська» отсутствует');
    assert.ok(homeBlock.length >= 0);
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
