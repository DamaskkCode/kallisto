/*
 * Дозагрузка крупных ассетов релиза через GitHub API: browse-расширение
 * принимает за один вызов не более 50 MB, а установщик весит ~123 MB.
 * Токен берётся из git credential (тот же источник, что у smoke-тестов).
 *
 * Запуск:  node tools/upload-release-asset.js [версия]
 * Версия по умолчанию — из package.json. Загружаются все ассеты
 * dist/Mirvella-Setup-<версия>.* (exe, .blockmap, .sha256), а также
 * legacy-копия dist/Kallisto-Setup-<версия>.exe(.sha256) для обновления
 * с последнего Kallisto 1.2.5.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const VERSION = process.argv[2] || require(path.join(ROOT, 'package.json')).version;
const DIST = path.join(ROOT, 'dist');
const PREFIX = 'Mirvella-Setup-' + VERSION;
// Kallisto 1.2.5 (desktop) validates the updater filename against
// /^Kallisto-Setup-<version>\.exe$/ and looks for <asset>.sha256 next to it.
// Keep a legacy-named copy of the same installer in every release so users on
// the last Kallisto build can update in place to Mirvella.
const LEGACY_PREFIX = 'Kallisto-Setup-' + VERSION;

function ensureLegacyAlias() {
    const exe = path.join(DIST, PREFIX + '.exe');
    const legacyExe = path.join(DIST, LEGACY_PREFIX + '.exe');
    if (!fs.existsSync(exe)) return;
    if (!fs.existsSync(legacyExe)) fs.copyFileSync(exe, legacyExe);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(legacyExe)).digest('hex');
    fs.writeFileSync(path.join(DIST, LEGACY_PREFIX + '.exe.sha256'),
        `${hash}  ${LEGACY_PREFIX}.exe\n`, 'utf8');
}

function gitToken() {
    const out = execSync('git credential fill', {
        input: 'protocol=https\nhost=github.com\n\n',
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore']
    });
    const match = out.match(/^password=(.+)$/m);
    return match ? match[1].trim() : '';
}

(async () => {
    const token = gitToken();
    if (!token) { console.error('нет токена GitHub'); process.exit(1); }

    ensureLegacyAlias();
    const files = fs.readdirSync(DIST)
        .filter((name) => name.startsWith(PREFIX) || name.startsWith(LEGACY_PREFIX));
    if (!files.length) { console.error('в dist нет файлов ' + PREFIX + '*'); process.exit(1); }
    console.log('версия', VERSION, '| файлов к загрузке:', files.length);

    const release = await fetch('https://api.github.com/repos/DamaskkCode/mirvella/releases/tags/v' + VERSION, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
    }).then(r => r.json());
    if (!release.id) { console.error('релиз не найден:', JSON.stringify(release).slice(0, 300)); process.exit(1); }
    console.log('релиз id:', release.id, 'ассетов:', release.assets.length);

    // Загрузочный endpoint живёт на uploads.github.com (поле upload_url
    // в JSON релиза), а не на api.github.com.
    const uploadBase = release.upload_url.replace(/\{\?name,label\}$/, '');
    for (const name of files) {
        const exe = path.join(DIST, name);
        const body = fs.readFileSync(exe);
        const response = await fetch(uploadBase + '?name=' + encodeURIComponent(name), {
            method: 'POST',
            headers: {
                Authorization: 'Bearer ' + token,
                Accept: 'application/vnd.github+json',
                'Content-Type': 'application/octet-stream',
                'Content-Length': String(body.length)
            },
            body,
            duplex: 'half'
        });
        const asset = await response.json();
        if (!response.ok) { console.error('ошибка загрузки', name, ':', response.status, JSON.stringify(asset).slice(0, 400)); process.exit(1); }
        console.log('загружен:', asset.name, asset.size, 'bytes');
    }
    console.log('список ассетов:', (await fetch(release.assets_url, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
    }).then(r => r.json())).map(a => a.name + ' ' + a.size).join('\n  '));
})().catch(error => { console.error(error); process.exit(1); });