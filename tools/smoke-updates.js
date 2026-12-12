/*
 * Смоук-тест автообновления (Этап 6): запускает настоящее Electron-приложение
 * с изолированным профилем, открывает «О программе» и ждёт результата проверки
 * GitHub. Дополнительно проверяет браузерный режим (без KallistoHost) через
 * статический сервер и Chromium.
 *
 * Запуск:  node tools/smoke-updates.js
 * Требуется: playwright (--no-save), токен GitHub через `git credential fill`
 * (без токена приватный репозиторий вернёт 404 — тест это допускает).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const http = require('http');
const { execSync } = require('child_process');
const { _electron, chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const APP_VERSION = require(path.join(ROOT, 'package.json')).version;
let PROFILE = path.join(process.env.TEMP || ROOT, 'kallisto-smoke-updates');

let passed = 0;
let failed = 0;

function check(name, condition, detail) {
    if (condition) { passed++; console.log('  ✓ ' + name); }
    else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

function gitToken() {
    try {
        const out = execSync('git credential fill', {
            input: 'protocol=https\nhost=github.com\n\n',
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'ignore']
        });
        const match = out.match(/^password=(.+)$/m);
        return match ? match[1].trim() : '';
    } catch (error) {
        return '';
    }
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.otf': 'font/otf',
    '.ttf': 'font/ttf'
};

function staticServer(dir) {
    const server = http.createServer((req, res) => {
        const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
        const file = path.join(dir, urlPath === '/' ? 'index.html' : urlPath);
        if (!file.startsWith(dir)) { res.writeHead(403); res.end(); return; }
        fs.readFile(file, (error, data) => {
            if (error) { res.writeHead(404); res.end('not found'); return; }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
            res.end(data);
        });
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
    });
}

(async () => {
    try {
        fs.rmSync(PROFILE, { recursive: true, force: true });
    } catch (error) {
        // Старий профіль може бути заблокований антивірусом або залишковим
        // хендлом попереднього прогону: тоді беремо каталог із суфіксом.
        PROFILE = PROFILE + '-' + Date.now();
        console.log('профіль зайнятий, новий:', path.basename(PROFILE));
    }
    const token = gitToken();
    console.log('токен GitHub:', token ? 'есть' : 'нет (приватный репозиторий вернёт 404)');

    // ---------- 1. Desktop-режим: настоящее приложение ----------
    const app = await _electron.launch({
        cwd: ROOT,
        args: ['.'],
        env: {
            ...process.env,
            KALLISTO_USER_DATA_DIR: PROFILE,
            ...(token ? { KALLISTO_GITHUB_TOKEN: token } : {})
        }
    });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1500);

    const hasHost = await page.evaluate(() => !!(window.KallistoHost && window.KallistoHost.isDesktop));
    check('desktop: KallistoHost есть', hasHost);
    if (hasHost) {
        const hostVersion = await page.evaluate(() => window.KallistoHost.version);
        check('desktop: версия хоста = ' + APP_VERSION, hostVersion === APP_VERSION, 'получено: ' + hostVersion);

        // Открываем «О программе» — автопроверка запустится сама.
        await page.evaluate(() => window.WBAbout.open());
        await page.waitForSelector('#about-dialog[open]', { timeout: 5000 });

        // Ждём завершения проверки: статус «Проверка обновлений…» сменяется
        // результатом, либо появляется сообщение об ошибке.
        await page.waitForFunction(() => {
            const d = document.getElementById('about-dialog');
            if (!d) return false;
            const status = d.querySelector('#about-updates-status');
            const message = d.querySelector('#about-updates-message');
            const checking = /Проверка обновлений|Перевірка оновлень|Checking for updates/.test(status.textContent);
            return (!status.hidden && status.textContent.trim() && !checking)
                || (!message.hidden && message.textContent.trim());
        }, null, { timeout: 30000 });

        const state = await page.evaluate(() => {
            const d = document.getElementById('about-dialog');
            return {
                version: d.querySelector('#about-version').textContent,
                statusHidden: d.querySelector('#about-updates-status').hidden,
                status: d.querySelector('#about-updates-status').textContent,
                messageHidden: d.querySelector('#about-updates-message').hidden,
                message: d.querySelector('#about-updates-message').textContent,
                label: d.querySelector('#about-updates-button-label').textContent
            };
        });
        console.log('  состояние:', JSON.stringify(state));

        check('версия в диалоге = ' + APP_VERSION, state.version === APP_VERSION, state.version);
        if (token) {
            // С токеном API отвечает. Если APP_VERSION >= latest — фаза
            // «последняя версия»; если latest новее — фаза «доступна новая
            // версия» с кнопкой «Скачать и установить» (один клик: скачать,
            // установить и перезапуститься). Оба исхода корректны — язык
            // профиля по умолчанию uk, шаблоны даны для всех трёх языков.
            const upToDate = !state.statusHidden && state.status.includes(APP_VERSION);
            const available = /нова версія|новая версия|is available/i.test(state.status);
            check('desktop: статус «последняя версия» или «доступна новая»',
                upToDate || available, state.status);
            const labelUpToDate = /^(Проверить снова|Перевірити знову|Check again)$/.test(state.label);
            const labelAvailable = /^(Скачать и установить|Завантажити та встановити|Download and install)$/.test(state.label);
            check('desktop: кнопка соответствует фазе',
                upToDate ? labelUpToDate : labelAvailable, state.label);
        } else {
            check('desktop: без токена — сообщение об ошибке',
                !state.messageHidden && state.message.length > 0,
                state.message);
        }

        // Смена языка: динамические строки перерисовываются через t().
        await page.evaluate(() => window.WBI18N.setLang('en'));
        await page.waitForTimeout(400);
        const en = await page.evaluate(() => {
            const d = document.getElementById('about-dialog');
            return {
                status: d.querySelector('#about-updates-status').textContent,
                statusHidden: d.querySelector('#about-updates-status').hidden,
                label: d.querySelector('#about-updates-button-label').textContent
            };
        });
        console.log('  EN-состояние:', JSON.stringify(en));
        if (token) {
            const enUpToDate = new RegExp('latest version ' + APP_VERSION.replace(/\./g, '\\.'), 'i').test(en.status);
            const enAvailable = /is available/i.test(en.status);
            check('EN: статус соответствует фазе', enUpToDate || enAvailable, en.status);
        }
        check('EN: кнопка соответствует фазе',
            /^(Check again|Download and install)$/.test(en.label), en.label);

        await page.screenshot({ path: path.join(PROFILE, 'about-dialog.png') });
        console.log('  скриншот: ' + path.join(PROFILE, 'about-dialog.png'));
    }
    await app.close();

    // ---------- 2. Браузерный режим: без KallistoHost ----------
    const { server, port } = await staticServer(ROOT);
    // headless-shell у playwright может не быть скачан — пробуем системные браузеры.
    let browser = null;
    for (const opts of [{ channel: 'chrome' }, { channel: 'msedge' }, {}]) {
        try { browser = await chromium.launch(opts); break; } catch (error) { /* следующий */ }
    }
    if (!browser) throw new Error('Не найден браузер для браузерного теста');
    try {
        const bPage = await browser.newPage();
        await bPage.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'domcontentloaded' });
        await bPage.waitForFunction(() => !!window.WBAbout, null, { timeout: 20000 });
        const noHost = await bPage.evaluate(() => !window.KallistoHost);
        check('browser: KallistoHost отсутствует', noHost);

        await bPage.evaluate(() => window.WBAbout.open());
        await bPage.waitForSelector('#about-dialog[open]', { timeout: 5000 });
        await bPage.waitForTimeout(300);
        const browserState = await bPage.evaluate(() => {
            const d = document.getElementById('about-dialog');
            return {
                version: d.querySelector('#about-version').textContent,
                messageHidden: d.querySelector('#about-updates-message').hidden,
                message: d.querySelector('#about-updates-message').textContent,
                buttonDisabled: d.querySelector('#about-updates-button').disabled
            };
        });
        console.log('  browser-состояние:', JSON.stringify(browserState));
        check('browser: версия 0.0.0', browserState.version === '0.0.0', browserState.version);
        check('browser: кнопка отключена', browserState.buttonDisabled);
        check('browser: сообщение о настольной версии',
            !browserState.messageHidden
            && /(настольной версии|настільній версії|desktop app)/i.test(browserState.message),
            browserState.message);

        // Кнопка «Открыть страницу релизов» есть и ведёт на GitHub.
        const pageHref = await bPage.evaluate(() => {
            const d = document.getElementById('about-dialog');
            const button = d.querySelector('#about-updates-page');
            return { exists: !!button, label: button ? button.textContent : '' };
        });
        check('browser: кнопка страницы релизов', pageHref.exists && pageHref.label.length > 0,
            JSON.stringify(pageHref));
    } finally {
        await browser.close();
        server.close();
    }

    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    process.exit(failed ? 1 : 0);
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
