/* Снимает в Electron все состояния окна обновления и «О программе» с мок-IPC
 * (без сети, temp-профиль): окно новой версии при входе (available), About
 * available/up-to-date/error, загрузка в About и автообновление при входе
 * (downloading/installing). Мок-обработчики updates:check/download/install и
 * host:get-setting ставятся в main-процесс через app.evaluate.
 * Запуск: node tools/verify-update-states.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'verification', 'update-states');
fs.mkdirSync(OUT, { recursive: true });

const LANGS = ['uk', 'en', 'ru'];
const THEMES = ['dark', 'light'];

// Мок-результаты updates:check (настоящий обработчик electron/main.js:869
// заменён: там запрос к GitHub, здесь — фиксированные данные для кадров).
const CHECK_AVAILABLE = {
    ok: true,
    available: true,
    currentVersion: '2.0.0',
    currentBuild: 1,
    latestVersion: '2.1.0',
    latestBuild: 1,
    releaseName: 'Mirvella 2.1.0',
    releaseUrl: 'https://github.com/DamaskkCode/mirvella/releases/tag/v2.1.0',
    releaseBody: '',
    releaseBodyHtml: '<h3>Что нового</h3><ul><li>Ускорена отрисовка штрихов.</li><li>Исправлены мелкие ошибки.</li></ul>',
    installed: true,
    asset: {
        name: 'Mirvella-Setup-2.1.0.exe',
        url: 'https://example.invalid/Mirvella-Setup-2.1.0.exe',
        size: 129234658
    }
};
const CHECK_UPTODATE = Object.assign({}, CHECK_AVAILABLE, {
    latestVersion: '2.0.0',
    available: false
});
const CHECK_ERROR = { ok: false, code: 'offline', status: 0 };

// «О программе» грузится отложенно (chrome.js ensureAbout); подгружаем сами,
// если вдруг не успел.
async function ensureAbout(page) {
    await page.evaluate(async () => {
        if (window.WBAbout) return;
        const load = (src) => new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.onload = resolve;
            s.onerror = reject;
            document.body.appendChild(s);
        });
        if (!window.WBUpdateCore) await load('update-core.js');
        if (!window.WBAbout) await load('about.js');
    });
}

// Язык/тема — в localStorage, ключи «видел ли» и «проверял ли при входе» —
// в хранилищах about.js; затем reload (после setLang страница перерисовывается
// не всегда — тот же приём, что в tools/verify-mirvella-ui.js).
async function preparePage(page, { lang, theme, entry }) {
    await page.evaluate(({ lang, theme, entry }) => {
        try {
            localStorage.setItem('whiteboard-language', lang);
            localStorage.setItem('whiteboard-theme', theme);
            localStorage.removeItem('whiteboard-update-seen');
            if (entry) sessionStorage.removeItem('whiteboard-entry-update-checked');
            else sessionStorage.setItem('whiteboard-entry-update-checked', '1');
        } catch (error) { /* приватный режим */ }
    }, { lang, theme, entry });
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1100);
}

// Подмена результата проверки и/autoUpdate для следующего сценария.
async function setFake(app, check, autoUpdate) {
    await app.evaluate((electron, arg) => {
        const fake = globalThis.__updateFake;
        fake.check = arg.check;
        fake.autoUpdate = arg.autoUpdate;
        fake.resetDownload();
    }, { check, autoUpdate });
}

(async () => {
    const profile = path.join(process.env.TEMP || ROOT, 'mirvella-verify-updates');
    fs.rmSync(profile, { recursive: true, force: true });
    const app = await _electron.launch({
        cwd: ROOT,
        args: ['.'],
        env: { ...process.env, MIRVELLA_USER_DATA_DIR: profile }
    });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');

    // Мок-IPC в main-процессе. Настоящие обработчики updates:* и
    // host:get-setting зарегистрированы в electron/main.js на верхнем уровне,
    // поэтому сначала removeHandler — иначе handle бросит
    // «Attempted to register a second handler».
    await app.evaluate(({ ipcMain }) => {
        globalThis.__updateFake = {
            check: null,             // результат updates:check для следующего вызова
            autoUpdate: false,       // значение host:get-setting('autoUpdate')
            installPending: new Promise(() => {}), // updates:install не резолвится
            pending: null,           // отложенный промис downloadDone()
            downloadDone() {
                if (!globalThis.__updateFake.pending) {
                    let resolve = null;
                    const promise = new Promise((r) => { resolve = r; });
                    globalThis.__updateFake.pending = { promise, resolve };
                }
                return globalThis.__updateFake.pending.promise;
            },
            resolveDownload() {
                if (globalThis.__updateFake.pending) globalThis.__updateFake.pending.resolve({ ok: true });
            },
            resetDownload() {
                globalThis.__updateFake.pending = null;
            }
        };

        ipcMain.removeHandler('updates:check');
        ipcMain.handle('updates:check', () => globalThis.__updateFake.check);

        ipcMain.removeHandler('updates:download');
        ipcMain.handle('updates:download', async (event) => {
            event.sender.send('updates:progress', { received: 54000000, total: 129234658 });
            await globalThis.__updateFake.downloadDone();
            return { ok: true, path: 'C:\\Temp\\Mirvella-Setup-2.1.0.exe', size: 129234658 };
        });

        ipcMain.removeHandler('updates:install');
        ipcMain.handle('updates:install', () => globalThis.__updateFake.installPending);

        ipcMain.removeHandler('host:get-setting');
        ipcMain.handle('host:get-setting', (event, key) => {
            if (key === 'autoUpdate') return globalThis.__updateFake.autoUpdate === true;
            return null;
        });
    });

    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
    });
    await page.waitForTimeout(1200);

    // 1. Окно входа (available) и «О программе» в том же прогоне: закрыть
    // окно входа (#update-later), открыть About — фаза available сохраняется.
    for (const lang of LANGS) {
        for (const theme of THEMES) {
            await setFake(app, CHECK_AVAILABLE, false);
            await preparePage(page, { lang, theme, entry: true });
            await page.waitForSelector('#update-dialog[open]', { timeout: 8000 });
            await page.waitForTimeout(500);
            await page.screenshot({ path: path.join(OUT, `entry-available-${theme}-${lang}.png`) });
            console.log('captured entry-available', theme, lang);

            await page.click('#update-later');
            await page.waitForTimeout(300);
            await ensureAbout(page);
            await page.evaluate(() => { window.WBAbout.open(); });
            await page.waitForSelector('#about-dialog[open]', { timeout: 5000 });
            await page.waitForTimeout(700);
            await page.screenshot({ path: path.join(OUT, `about-available-${theme}-${lang}.png`) });
            console.log('captured about-available', theme, lang);
            await page.evaluate(() => { window.WBAbout.close(); });
            await page.waitForTimeout(300);
        }
    }

    // 2. About: последняя версия (available:false).
    for (const lang of LANGS) {
        for (const theme of THEMES) {
            await setFake(app, CHECK_UPTODATE, false);
            await preparePage(page, { lang, theme, entry: false });
            await ensureAbout(page);
            await page.evaluate(() => { window.WBAbout.open(); });
            await page.waitForSelector('#about-dialog[open]', { timeout: 5000 });
            // Ждём завершения проверки: статус «Проверка обновлений…»
            // сменяется результатом (паттерн tools/smoke-updates.js).
            await page.waitForFunction(() => {
                const d = document.getElementById('about-dialog');
                if (!d) return false;
                const status = d.querySelector('#about-updates-status');
                const checking = /Проверка обновлений|Перевірка оновлень|Checking for updates/.test(status.textContent);
                return !status.hidden && status.textContent.trim() && !checking;
            }, null, { timeout: 8000 });
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT, `about-uptodate-${theme}-${lang}.png`) });
            console.log('captured about-uptodate', theme, lang);
            await page.evaluate(() => { window.WBAbout.close(); });
            await page.waitForTimeout(300);
        }
    }

    // 3. About: ошибка проверки (offline — сообщение danger).
    for (const lang of LANGS) {
        for (const theme of THEMES) {
            await setFake(app, CHECK_ERROR, false);
            await preparePage(page, { lang, theme, entry: false });
            await ensureAbout(page);
            await page.evaluate(() => { window.WBAbout.open(); });
            await page.waitForSelector('#about-dialog[open]', { timeout: 5000 });
            await page.waitForFunction(() => {
                const d = document.getElementById('about-dialog');
                if (!d) return false;
                const message = d.querySelector('#about-updates-message');
                return !message.hidden && message.textContent.trim()
                    && message.classList.contains('is-danger');
            }, null, { timeout: 8000 });
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT, `about-error-${theme}-${lang}.png`) });
            console.log('captured about-error', theme, lang);
            await page.evaluate(() => { window.WBAbout.close(); });
            await page.waitForTimeout(300);
        }
    }

    // 4. About: загрузка (available → клик по кнопке; мок download не завершён).
    for (const theme of THEMES) {
        await setFake(app, CHECK_AVAILABLE, false);
        await preparePage(page, { lang: 'uk', theme, entry: false });
        await ensureAbout(page);
        await page.evaluate(() => { window.WBAbout.open(); });
        await page.waitForSelector('#about-dialog[open]', { timeout: 5000 });
        await page.waitForFunction(() => {
            const d = document.getElementById('about-dialog');
            if (!d) return false;
            const button = d.querySelector('#about-updates-button');
            const status = d.querySelector('#about-updates-status');
            return button && !button.disabled && !button.hidden
                && status && !status.hidden && status.textContent.trim();
        }, null, { timeout: 8000 });
        await page.click('#about-updates-button');
        // Мок-прогресс: 54000000 из 129234658 — ровно 41 %.
        await page.waitForFunction(() => {
            const track = document.getElementById('about-progress-track');
            return track && track.getAttribute('aria-valuenow') === '41';
        }, null, { timeout: 5000 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(OUT, `about-downloading-${theme}-uk.png`) });
        console.log('captured about-downloading', theme);
        await page.evaluate(() => { window.WBAbout.close(); });
        await page.waitForTimeout(300);
    }

    // 5. Автообновление при входе: autoUpdate:true — окно открывается само,
    // идёт загрузка; затем downloadDone() — установка (install не резолвится).
    for (const theme of THEMES) {
        await setFake(app, CHECK_AVAILABLE, true);
        await preparePage(page, { lang: 'uk', theme, entry: true });
        await page.waitForSelector('#update-dialog[open]', { timeout: 8000 });
        await page.waitForFunction(() => {
            const track = document.getElementById('update-progress-track');
            return track && track.getAttribute('aria-valuenow') === '41';
        }, null, { timeout: 5000 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(OUT, `entry-auto-downloading-${theme}-uk.png`) });
        console.log('captured entry-auto-downloading', theme);

        // Загрузка завершена → авто-установка: фаза installing
        // (updates:install не резолвится; кнопка скрыта, отмена скрыта).
        await app.evaluate(() => { globalThis.__updateFake.resolveDownload(); });
        await page.waitForFunction(() => {
            const progress = document.getElementById('update-progress');
            const cancel = document.getElementById('update-progress-cancel');
            return progress && !progress.hidden && cancel && cancel.hidden;
        }, null, { timeout: 5000 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(OUT, `entry-auto-installing-${theme}-uk.png`) });
        console.log('captured entry-auto-installing', theme);
    }

    await app.close();
    console.log('done');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});