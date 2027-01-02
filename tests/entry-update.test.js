/*
 * Окно новой версии при входе + автообновление при входе (браузер и Electron).
 *
 * Проверяем связку по исходникам и моделям:
 *   - about.js: обе модели обновлений (MirvellaHost.updates и браузерный
 *     /api/*), окно #update-dialog с заметками релиза и полосой прогресса,
 *     переключатель «Автообновление при входе» (по умолчанию выкл.),
 *     checkOnEntry (один раз за запуск, один раз на версию, автостарт при
 *     включённом переключателе), санитизация body_html;
 *   - chrome.js: update-core.js грузится перед about.js, init() вызывает
 *     проверку при входе;
 *   - app-server.ps1: /api/version и /api/update/{status,start,cancel} с
 *     проверкой same-origin, имени и URL установщика;
 *   - update-helper.ps1: скачивание с прогрессом, отмена, SHA-256,
 *     остановка старых серверов, тихая установка --updated /S /D=,
 *     перезапуск Mirvella-Browser.bat, подъём серверов при ошибке;
 *   - electron: full+json для описания релиза, autoUpdate в settings/main;
 *   - словарь: все msg('...') из about.js переведены на uk/en/ru.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
function read(file) { return fs.readFileSync(path.join(ROOT, file), 'utf8'); }

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

const about = read('about.js');
const chrome = read('chrome.js');
const appServer = read('app-server.ps1');
const helper = read('update-helper.ps1');
const mainJs = read('electron/main.js');
const updatesJs = read('electron/updates.js');
const settingsJs = read('electron/settings.js');

// ==================== about.js ====================

test('about.js: экспортирует checkOnEntry и обе модели обновлений', () => {
    assert(/window\.WBAbout\s*=\s*\{\s*open,\s*close,\s*checkOnEntry\s*\}/.test(about),
        'window.WBAbout = { open, close, checkOnEntry }');
    assert(/MirvellaHost\.updates/is.test(about) || /api\.updates/.test(about), 'desktop: MirvellaHost.updates');
    assert(/api\.updates\.check|desktopUpdateApi\(\)/.test(about), 'desktop check');
    assert(/'\/api\/version'/.test(about), 'browser: /api/version');
    assert(/'\/api\/update\/start'/.test(about), 'browser: /api/update/start');
    assert(/'\/api\/update\/status'/.test(about), 'browser: /api/update/status');
    assert(/'\/api\/update\/cancel'/.test(about), 'browser: /api/update/cancel');
});

test('about.js: браузерная проверка просит у GitHub полное описание релиза', () => {
    assert(/Accept:\s*'application\/vnd\.github\.full\+json'/.test(about), 'Accept full+json');
    assert(/api\.github\.com\/repos\/DamaskkCode\/mirvella\/releases\/latest/.test(about), 'URL релиза');
    assert(/releaseBodyHtml/.test(about) && /releaseBody\b/.test(about), 'поля описания релиза');
});

test('about.js: окно новой версии #update-dialog с заметками и полосой прогресса', () => {
    assert(/'update-dialog'/.test(about), 'id окна');
    assert(/aria-labelledby/.test(about) && /'update-title'/.test(about), 'доступное имя');
    assert(/id=\\?"update-notes\\?"/.test(about) || /#update-notes/.test(about), 'контейнер заметок');
    assert(/'update-progress'/.test(about), 'полоса прогресса');
    assert(/data-update-close|id="update-later"/.test(about), 'кнопка закрытия');
    assert(/openReleasePage/.test(about) && /Открыть на GitHub|Открыть страницу релизов/.test(about), 'ссылка на GitHub');
    for (const phase of ['downloading', 'verifying', 'installing', 'restarting']) {
        assert(new RegExp("'" + phase + "'").test(about), 'фаза ' + phase);
    }
});

test('about.js: заметки релиза очищаются перед вставкой (allowlist + ссылки)', () => {
    assert(/DROPPED_RELEASE_TAGS/.test(about), 'список удаляемых тегов');
    assert(/ALLOWED_RELEASE_TAGS/.test(about), 'allowlist тегов');
    const dropped = about.slice(about.indexOf('DROPPED_RELEASE_TAGS'), about.indexOf('DROPPED_RELEASE_TAGS') + 400);
    assert(/'SCRIPT'/.test(dropped) && /'IFRAME'/.test(dropped), 'опасные теги удаляются с содержимым');
    const allowedStart = about.indexOf('const ALLOWED_RELEASE_TAGS');
    const allowedEnd = about.indexOf(']);', allowedStart);
    const allowed = about.slice(allowedStart, allowedEnd);
    assert(allowedStart > 0 && allowedEnd > allowedStart, 'блок allowlist найден');
    assert(!/SCRIPT|IFRAME|OBJECT|STYLE/.test(allowed), 'опасных тегов нет в allowlist');
    assert(/child\.removeAttribute\(attr\.name\)/.test(about), 'лишние атрибуты (on*) снимаются');
    assert(/sanitizeReleaseHtml/.test(about), 'ручная санитизация (fallback)');
    assert(/'http:'\s*&&\s*parsed\.protocol\s*===\s*'https:'/.test(about) || /parsed\.protocol === 'http:' \|\| parsed\.protocol === 'https:'/.test(about),
        'ссылки только http/https');
    assert(/noopener noreferrer/.test(about), 'rel для внешних ссылок');
    assert(/setHTML/.test(about) && /sanitizer/.test(about), 'Sanitizer API с fallback');
});

test('about.js: переключатель «Автообновление при входе» (по умолчанию выкл.)', () => {
    assert(/'whiteboard-auto-update'/.test(about), 'ключ localStorage браузера');
    assert(/'autoUpdate'/.test(about), 'ключ settings.json Electron');
    assert(/localStorage\.getItem\(AUTO_UPDATE_KEY\) === '1'/.test(about), 'браузер: включено только при «1»');
    assert(/role="switch"/.test(about) && /\bswitch>/.test(about), 'нативный switch + role');
    assert(/Автообновление при входе/.test(about), 'подпись переключателя');
    assert(/value === true/.test(about), 'Electron: строго boolean true');
    assert(/autoUpdateOnEntry|entryState\.autoUpdate|getAutoUpdateSetting/.test(about), 'чтение настройки при входе');
});

test('about.js: checkOnEntry — один раз за запуск, один раз на версию, автостарт при toggle', () => {
    assert(/ENTRY_SESSION_KEY/.test(about) && /sessionStorage\.getItem\(ENTRY_SESSION_KEY\) === '1'/.test(about),
        'один раз за запуск (sessionStorage)');
    assert(/sessionStorage\.setItem\(ENTRY_SESSION_KEY, '1'\)/.test(about), 'флаг сессии ставится');
    assert(/SEEN_VERSION_KEY/.test(about) && /localStorage\.setItem\(SEEN_VERSION_KEY, seenId\)/.test(about),
        'один раз на версию (localStorage version#build)');
    assert(/latestBuild/.test(about) && /seenId/.test(about), 'идентификатор версии учитывает сборку');
    assert(/if \(!autoUpdate && seen === seenId\) return;/.test(about),
        'повторно не показывать, если не включено автообновление');
    assert(/if \(entryState\.autoUpdate\)/.test(about), 'автостарт при включённом toggle');
    assert(/startDownload\(true\)/.test(about), 'скачивание → установка → перезапуск одним действием');
    assert(/if \(!result \|\| !result\.ok \|\| !result\.available\) return;/.test(about),
        'ошибки/офлайн при входе молчат');
});

test('about.js: диалоги закрываются по клику на фон через closedby + fallback', () => {
    assert((about.match(/setAttribute\('closedby', 'any'\)/g) || []).length >= 2, 'closedby="any" на обоих диалогах');
    assert(/'closedBy' in HTMLDialogElement\.prototype/.test(about), 'fallback только без поддержки closedby');
});

// ==================== chrome.js ====================

test('chrome.js: update-core.js грузится перед about.js, вход запускает проверку', () => {
    const aboutIdx = chrome.indexOf('update-core.js?v=');
    const aboutJsIdx = chrome.indexOf('about.js?v=');
    assert(aboutIdx > 0 && aboutJsIdx > 0, 'оба скрипта в ensureAbout');
    assert(aboutIdx < aboutJsIdx, 'update-core.js раньше about.js');
    assert(/WBAbout\.checkOnEntry/.test(chrome), 'checkOnEntry вызывается из chrome.js');
    const initStart = chrome.indexOf('function init()');
    assert(initStart > 0, 'init() есть');
    const initBlock = chrome.slice(initStart, initStart + 800);
    assert(/checkUpdateOnEntry\(\)/.test(initBlock), 'init() запускает проверку при входе');
    assert(/\.catch\(\(\) => \{/.test(chrome), 'ошибки проверки при входе подавляются');
});

// ==================== app-server.ps1 ====================

test('app-server.ps1: версия, статус, старт и отмена обновления', () => {
    assert(/'\$path -eq '\/api\/version'/.test(appServer) || /\/api\/version/.test(appServer), '/api/version');
    assert(/\/api\/update\/status/.test(appServer), '/api/update/status');
    assert(/\/api\/update\/start/.test(appServer), '/api/update/start');
    assert(/\/api\/update\/cancel/.test(appServer), '/api/update/cancel');
    assert(/Get-AppVersionInfo/.test(appServer), 'версия из package.json');
    assert(/mirvellaBuild/.test(appServer), 'номер сборки');
    assert(/installed = /.test(appServer) && /Mirvella-Browser\.bat/.test(appServer), 'признак установленной сборки');
    assert(/origin -eq "http:\/\/127\.0\.0\.1:\$Port"/.test(appServer), 'same-origin для POST');
    assert(/\^Mirvella-Setup-\\d\+/.test(appServer), 'валидация имени установщика');
    assert(/https:\/\/github\.com\/DamaskkCode\/mirvella\/releases\/download\//.test(appServer), 'валидация URL');
    assert(/update-helper\.ps1/.test(appServer) && /mirvella-update-helper\.ps1/.test(appServer),
        'копия помощника во временную папку');
    assert(/-WindowStyle Hidden/.test(appServer), 'помощник запускается скрыто');
    assert(/cancel\.flag/.test(appServer), 'флаг отмены');
});

// ==================== update-helper.ps1 ====================

test('update-helper.ps1: скачивание с прогрессом и отмена', () => {
    assert(/ConfigPath/.test(helper), 'путь к конфигу');
    assert(/assetUrl/.test(helper) && /assetName/.test(helper), 'поля конфига');
    assert(/Write-Status 'downloading'/.test(helper), 'фаза downloading');
    assert(/Write-Status 'verifying'/.test(helper), 'фаза verifying');
    assert(/Write-Status 'installing'/.test(helper), 'фаза installing');
    assert(/Write-Status 'restarting'/.test(helper), 'фаза restarting');
    assert(/Write-Status 'cancelled'/.test(helper), 'фаза cancelled');
    assert(/cancelPath/.test(helper) && /Test-Path -LiteralPath \$cancelPath/.test(helper), 'слушает отмену');
    assert(/\$tmpPath = \$destPath \+ '\.part'/.test(helper), 'временный .part');
    assert(/Move-Item -LiteralPath \$tmpPath/.test(helper), 'атомарная замена .part');
});

test('update-helper.ps1: SHA-256, остановка старых серверов и тихая установка', () => {
    assert(/\.sha256/.test(helper), 'сайдкар .sha256');
    assert(/Get-FileHash/.test(helper) && /SHA256/.test(helper), 'проверка SHA-256');
    assert(/'checksum'/.test(helper), 'код ошибки checksum');
    assert(/app-server\.ps1/.test(helper) && /server\.ps1/.test(helper), 'ищет старые серверы');
    assert(/Win32_Process/.test(helper) && /CommandLine/.test(helper), 'по CommandLine');
    assert(/Stop-Process/.test(helper), 'останавливает серверы');
    assert(/'--updated \/S \/D=' \+ \$installDir/.test(helper), 'тихая установка --updated /S /D=');
    assert(/Start-OldServers/.test(helper), 'поднимает серверы при ошибке');
    assert(/Mirvella-Browser\.bat/.test(helper), 'запускает браузерную версию после установки');
    assert(/Write-Status 'error'/.test(helper), 'пишет ошибку');
    assert(/Start-Sleep -Milliseconds 400/.test(helper), 'даёт серверам освободить порты');
});

// ==================== Electron ====================

test('electron: updates:check отдаёт описание релиза GitHub', () => {
    assert(/application\/vnd\.github\.full\+json/.test(updatesJs), 'Accept full+json в updates.js');
    assert(/releaseBody:/.test(mainJs) && /releaseBodyHtml:/.test(mainJs), 'поля в updates:check');
});

test('electron: autoUpdate в settings.json (по умолчанию false) и host:set-setting', () => {
    assert(/autoUpdate:\s*false/.test(settingsJs), 'дефолт false');
    assert(/out\.autoUpdate = data\.autoUpdate === true/.test(settingsJs), 'mergeDefaults: только boolean');
    assert(/key === 'autoUpdate'/.test(mainJs) && /persistSettings\(\{ autoUpdate: value === true \}\)/.test(mainJs),
        'main сохраняет autoUpdate строго boolean');
    const invoke = mainJs.indexOf("ipcMain.handle('host:get-setting'");
    assert(invoke > 0 && /return s\[key\]/.test(mainJs.slice(invoke, invoke + 200)), 'get-setting отдаёт ключ');
});

// ==================== Словарь ====================

test('словарь: все msg(...) из about.js переведены на uk/en/ru', () => {
    const ctx = {};
    ctx.global = ctx;
    ctx.window = ctx;
    vm.createContext(ctx);
    new vm.Script(read('i18n-dict.js')).runInContext(ctx);
    const DICT = ctx.WB_I18N_DICT || {};
    const PLURAL = ctx.WB_I18N_PLURAL || {};
    const keys = new Set();
    const re = /\bmsg\(\s*'((?:[^'\\]|\\.)+)'/g;
    let m;
    while ((m = re.exec(about))) keys.add(m[1].replace(/\\(['"\\])/g, '$1'));
    // После унификации фаз describeUpdate(s) хранит ключи строковыми
    // константами (labelKey/statusKey/messageKey) — i18n-тест обязан их видеть.
    const keyRe = /(?:labelKey|statusKey|messageKey)\s*[:=]\s*'((?:[^'\\]|\\.)+)'/g;
    while ((m = keyRe.exec(about))) keys.add(m[1].replace(/\\(['"\\])/g, '$1'));
    assert(keys.size > 10, 'msg-ключей достаточно: ' + keys.size);
    const missing = [];
    for (const key of keys) {
        if (key.indexOf('${') >= 0) continue;
        const entry = DICT[key] || PLURAL[key];
        if (!entry) { missing.push(key + ' (нет в словаре)'); continue; }
        if (!entry.uk || !entry.en || !entry.ru) missing.push(key + ' (нет перевода)');
        if (entry.en === key && /[А-Яа-яЁё]/.test(key)) missing.push(key + ' (en совпадает с русским)');
    }
    assert.strictEqual(missing.length, 0, 'проблемы:\n      ' + missing.join('\n      '));
});

// ==================== Запуск ====================

for (const t of tests) {
    try {
        t.fn();
        passed++;
        console.log('  ✓ ' + t.name);
    } catch (error) {
        failed++;
        console.log('  ✗ ' + t.name + '\n      ' + error.message);
    }
}

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
