/* update-core.js — чистые функции проверки обновлений для браузерного режима.
 *
 * Electron-часть (electron/updates.js) и локальный сервер браузерного режима
 * проверяют один и тот же релиз GitHub. Разбор версий, меток релиза и выбор
 * установщика здесь повторены без node:https/fs, чтобы about.js мог работать
 * прямо в браузере (и проверяться тестами как обычный CommonJS-модуль).
 */
(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.WBUpdateCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    /** «v1.1.8», «1.1.8», «1.1.8-beta.2» → [1, 1, 8]. Нечитаемый набор → null. */
    function parseVersion(raw) {
        if (Array.isArray(raw)) {
            const parts = raw.slice(0, 3).map((part) => Number(part));
            if (parts.length === 3 && parts.every((part) => Number.isInteger(part) && part >= 0)) {
                return parts;
            }
            return null;
        }
        const match = String(raw == null ? '' : raw).trim().replace(/^v/i, '')
            .match(/^(\d+)\.(\d+)\.(\d+)/);
        if (!match) return null;
        return [Number(match[1]), Number(match[2]), Number(match[3])];
    }

    /** Сравнение версий: >0 если a новее b, <0 если старше, 0 если равны/сбой. */
    function compareVersions(a, b) {
        const va = parseVersion(a);
        const vb = parseVersion(b);
        if (!va || !vb) return 0;
        for (let i = 0; i < 3; i++) {
            if (va[i] !== vb[i]) return va[i] > vb[i] ? 1 : -1;
        }
        return 0;
    }

    /** Номер сборки из значения («2», 2) → целое >= 1, иначе 0. */
    function parseBuild(raw) {
        if (typeof raw === 'number') {
            return Number.isInteger(raw) && raw > 0 ? raw : 0;
        }
        const text = String(raw == null ? '' : raw).trim();
        if (!/^\d+$/.test(text)) return 0;
        const value = Number(text);
        return Number.isInteger(value) && value > 0 ? value : 0;
    }

    /** Служебная метка в описании релиза: <!-- mirvella-build:2 -->. */
    function releaseMarker(release, key) {
        if (!release || typeof release !== 'object') return '';
        const body = typeof release.body === 'string' ? release.body : '';
        const pattern = new RegExp('<!--\\s*mirvella-' + key + '\\s*:\\s*([^\\s<>]+)\\s*-->', 'i');
        const match = body.match(pattern);
        return match ? match[1].trim() : '';
    }

    /** Номер сборки релиза из метки в описании; без метки — 0. */
    function releaseBuild(release) {
        return parseBuild(releaseMarker(release, 'build'));
    }

    /** Доступно ли обновление: версия новее или та же версия с большим номером сборки. */
    function isUpdateAvailable(latestVersion, currentVersion, latestBuild, currentBuild) {
        const comparison = compareVersions(latestVersion, currentVersion);
        if (comparison !== 0) return comparison > 0;
        const latest = parseBuild(latestBuild);
        const current = parseBuild(currentBuild);
        return latest > 0 && latest > current;
    }

    /** Версия релиза: метка mirvella-version, иначе tag_name, иначе name. */
    function versionFromRelease(release) {
        if (!release || typeof release !== 'object') return null;
        const fromMarker = parseVersion(releaseMarker(release, 'version'));
        if (fromMarker) return fromMarker;
        const fromTag = parseVersion(release.tag_name);
        if (fromTag) return fromTag;
        const match = String(release.name == null ? '' : release.name)
            .match(/(\d+)\.(\d+)\.(\d+)/);
        if (match) return [Number(match[1]), Number(match[2]), Number(match[3])];
        return null;
    }

    /** Имя установщика из имени ассета: «Mirvella-Setup-1.1.8.exe» → «1.1.8». */
    function assetVersion(assetName) {
        const match = String(assetName || '').match(/^Mirvella-Setup-(\d+(?:\.\d+)*)\.exe$/i);
        return match ? match[1] : null;
    }

    /** Имя файла установщика для записи: только «Mirvella-Setup-<числа>.exe». */
    function safeInstallerName(assetName) {
        const name = String(assetName || '');
        return /^Mirvella-Setup-\d+(?:\.\d+)*\.exe$/i.test(name) ? name : '';
    }

    /** Выбор установщика среди ассетов релиза (та же логика, что в Electron). */
    function pickInstallerAsset(release, version) {
        const assets = release && Array.isArray(release.assets) ? release.assets : [];
        const exes = assets.filter((asset) => asset
            && typeof asset.name === 'string'
            && /\.exe$/i.test(asset.name)
            && asset.state !== 'pending');

        if (!exes.length) return null;

        if (version) {
            const wanted = ('Mirvella-Setup-' + String(version).replace(/^v/i, '') + '.exe').toLowerCase();
            const exact = exes.find((asset) => asset.name.toLowerCase() === wanted);
            if (exact) return exact;
        }

        const named = exes
            .map((asset) => ({ asset, version: assetVersion(asset.name) }))
            .filter((item) => item.version)
            .sort((left, right) => compareVersions(right.version, left.version));
        if (named.length) return named[0].asset;

        return exes[0];
    }

    return {
        parseVersion,
        compareVersions,
        parseBuild,
        releaseMarker,
        releaseBuild,
        isUpdateAvailable,
        versionFromRelease,
        assetVersion,
        safeInstallerName,
        pickInstallerAsset
    };
});
