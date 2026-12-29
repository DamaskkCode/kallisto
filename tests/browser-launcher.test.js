/*
 * Браузерный режим в установленной сборке.
 *
 * Electron-оболочка читает app.asar, а локальный PowerShell-сервер умеет
 * отдавать только обычные файлы с диска. Поэтому веб-рантайм распакован в
 * resources/app.asar.unpacked, start.bat копируется в папку установки как
 * Kallisto-Browser.bat, а установщик создаёт на него ярлыки с иконкой
 * Kallisto.exe на рабочем столе и в меню «Пуск».
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const builderSrc = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
const installerSrc = fs.readFileSync(path.join(ROOT, 'build', 'installer.nsh'), 'utf8');
const startBat = fs.readFileSync(path.join(ROOT, 'start.bat'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

function macroBody(name) {
    const start = installerSrc.indexOf(name);
    assert.ok(start >= 0, 'в installer.nsh есть ' + name);
    const end = installerSrc.indexOf('!macroend', start);
    return installerSrc.slice(start, end);
}

test('electron-builder: серверы браузерного режима входят в пакет', () => {
    const files = builderSrc.slice(builderSrc.indexOf('files:'), builderSrc.indexOf('asar:'));
    assert.ok(/^\s*-\s*'\*\.ps1'\s*$/m.test(files),
        '*.ps1 (app-server.ps1 и server.ps1) включены в files');
});

test('electron-builder: веб-рантайм распакован рядом с app.asar', () => {
    const start = builderSrc.indexOf('asarUnpack:');
    assert.ok(start >= 0, 'есть asarUnpack');
    const end = builderSrc.indexOf('extraFiles:', start);
    const block = builderSrc.slice(start, end > start ? end : undefined);
    const patterns = block.split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.startsWith('- '))
        .map(line => line.slice(2).trim().replace(/^'|'$/g, ''));
    for (const pattern of ['*.html', '*.js', '*.css', '*.ps1', 'fonts/**/*', 'vendor/**/*', 'surfaces/*.jpg', 'help/**/*']) {
        assert.ok(patterns.includes(pattern), 'в asarUnpack есть ' + pattern);
    }
});

test('electron-builder: start.bat копируется как Kallisto-Browser.bat', () => {
    assert.ok(/extraFiles:[\s\S]*?from:\s*start\.bat[\s\S]*?to:\s*Kallisto-Browser\.bat/.test(builderSrc),
        'extraFiles кладёт start.bat в папку установки как Kallisto-Browser.bat');
});

test('start.bat: в сборке находит распакованный рантайм и поднимает оба сервера', () => {
    assert.ok(/resources\\app\.asar\.unpacked\\app-server\.ps1/.test(startBat),
        'проверяется наличие app-server.ps1 в resources\\app.asar.unpacked');
    assert.ok(/-File\s+"%APP_ROOT%server\.ps1"/.test(startBat), 'запускается server.ps1 из найденного корня');
    assert.ok(/-File\s+"%APP_ROOT%app-server\.ps1"/.test(startBat), 'запускается app-server.ps1 из найденного корня');
    assert.ok(/http:\/\/127\.0\.0\.1:47832\/manager\.html/.test(startBat), 'открывается manager.html на порту 47832');
});

test('installer.nsh: ярлык браузерного режима создаётся с иконкой приложения', () => {
    assert.ok(/!define\s+KALLISTO_BROWSER_BAT\s+"Kallisto-Browser\.bat"/.test(installerSrc), 'имя батника задано');
    assert.ok(/!define\s+KALLISTO_BROWSER_LNK\s+"Kallisto Browser\.lnk"/.test(installerSrc), 'имя ярлыка задано');
    const body = macroBody('!macro customInstall');
    assert.ok(/CreateShortCut\s+"\$SMPROGRAMS\\\$\{KALLISTO_BROWSER_LNK\}"/.test(body),
        'ярлык в меню «Пуск» создаётся');
    assert.ok(/CreateShortCut\s+"\$DESKTOP\\\$\{KALLISTO_BROWSER_LNK\}"/.test(body),
        'ярлык на рабочем столе создаётся');
    assert.ok((body.match(/\$INSTDIR\\\$\{KALLISTO_BROWSER_BAT\}/g) || []).length === 2,
        'оба ярлыка ведут на Kallisto-Browser.bat');
    assert.ok((body.match(/\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}\"\s+0/g) || []).length === 2,
        'иконка обоих ярлыков — Kallisto.exe, индекс 0');
});

test('installer.nsh: подпись ярлыка переведена на три языка', () => {
    for (const lcid of ['1033', '1049', '1058']) {
        assert.ok(new RegExp('LangString\\s+kallistoBrowserDesc\\s+' + lcid + '\\s+"').test(installerSrc),
            'есть подпись для LCID ' + lcid);
    }
});

test('installer.nsh: ярлыки удаляются при деинсталляции, кроме --keep-shortcuts', () => {
    const body = macroBody('!macro customUnInstall');
    assert.ok(/\$\{ifNot\}\s+\$\{isKeepShortcuts\}/.test(body), 'учитывается --keep-shortcuts при обновлении');
    assert.ok(/Delete\s+"\$DESKTOP\\\$\{KALLISTO_BROWSER_LNK\}"/.test(body), 'ярлык с рабочего стола удаляется');
    assert.ok(/Delete\s+"\$SMPROGRAMS\\\$\{KALLISTO_BROWSER_LNK\}"/.test(body), 'ярлык из меню «Пуск» удаляется');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
