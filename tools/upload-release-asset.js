/*
 * Дозагрузка крупного ассета релиза через GitHub API: browse-расширение
 * принимает за один вызов не более 50 MB, а установщик весит ~123 MB.
 * Токен берётся из git credential (тот же источник, что у smoke-тестов).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'dist', 'Kallisto-Setup-1.1.9.exe');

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

    const release = await fetch('https://api.github.com/repos/DamaskkCode/kallisto/releases/tags/v1.1.9', {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
    }).then(r => r.json());
    if (!release.id) { console.error('релиз не найден:', JSON.stringify(release).slice(0, 300)); process.exit(1); }
    console.log('релиз id:', release.id, 'ассетов:', release.assets.length);

    // Загрузочный endpoint живёт на uploads.github.com (поле upload_url
    // в JSON релиза), а не на api.github.com.
    const uploadUrl = release.upload_url.replace(/\{\?name,label\}$/, '') +
        '?name=' + encodeURIComponent(path.basename(EXE));
    const body = fs.readFileSync(EXE);
    const response = await fetch(uploadUrl, {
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
    if (!response.ok) { console.error('ошибка загрузки:', response.status, JSON.stringify(asset).slice(0, 400)); process.exit(1); }
    console.log('ассет загружен:', asset.name, asset.size, 'bytes');
    console.log('список ассетов:', (await fetch(release.assets_url, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
    }).then(r => r.json())).map(a => a.name + ' ' + a.size).join('\n  '));
})().catch(error => { console.error(error); process.exit(1); });