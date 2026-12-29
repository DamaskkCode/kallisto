'use strict';

// Kallisto — настройки профиля (Этап 2.1, формат §6.1 ТЗ).
//
// settings.json лежит в %APPDATA%\Kallisto (userData). Хранит язык, тему,
// масштаб интерфейса, папку зеркала, папку обновлений, геометрию окна и время
// последней синхронизации. Файт — простой JSON, пишется атомарно (temp + rename),
// чтобы повреждённый файл не блочил запуск: при ошибке чтения возвращаются
// значения по умолчанию, а старый файл не трогается.

const fs = require('node:fs');
const path = require('node:path');

const SETTINGS_VERSION = 1;

const DEFAULTS = {
    version: SETTINGS_VERSION,
    language: 'uk',          // совпадает с DEFAULT_LANG в i18n.js
    theme: null,             // 'light' | 'dark' | null (null — как в браузере)
    interfaceScale: 3,       // 1–4, совпадает с дефолтом ui-scale.js
    foldersPath: null,       // папка зеркала Folders (Этап 3)
    downloadsUrl: null,      // папка с релизами (Этап 6)
    githubToken: null,       // токен GitHub для приватного репозитория релизов (Этап 6)
    autoUpdate: false,       // автообновление при входе: выкл по умолчанию
    window: { width: 1440, height: 900, x: null, y: null, maximized: false },
    lastSyncAt: 0
};

/** Читает settings.json из dir. При ошибке/отсутствии — значения по умолчанию. */
function getSettings(dir) {
    const file = path.join(dir, 'settings.json');
    let loaded = {};
    try {
        const raw = fs.readFileSync(file, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') loaded = parsed;
    } catch (error) {
        loaded = {}; // Файла нет или он битый — работаем со значениями по умолчанию.
    }
    return mergeDefaults(loaded);
}

/**
 * Атомарная запись settings.json (temp-файл + rename). Возвращает слитое состояние.
 *
 * Слияние идёт с текущим содержимым файла, а не только со значениями по
 * умолчанию: запись идёт частями (тема, язык, геометрия окна, путь зеркала),
 * и частичная запись не должна стирать остальные ключи. Иначе, например,
 * перемещение окна возвращало бы выбранную папку зеркала и язык к умолчанию.
 */
function setSettings(dir, data) {
    const file = path.join(dir, 'settings.json');
    const merged = mergeDefaults(Object.assign({}, getSettings(dir), data));
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return merged;
}

function defaultsSnapshot() {
    return JSON.parse(JSON.stringify(DEFAULTS));
}

/**
 * Наложение на значения по умолчанию. Ключ, которого нет в data, не меняется;
 * ключ с явным null — это очистка значения (например, foldersPath: null).
 */
function mergeDefaults(data) {
    const out = defaultsSnapshot();
    if (data.version != null) out.version = data.version;
    // != null — чтобы можно было явно очистить значение (например theme → null = «как в браузере»).
    if ('language' in data && data.language) out.language = data.language;
    if ('theme' in data) out.theme = data.theme;
    if ('interfaceScale' in data && data.interfaceScale != null) out.interfaceScale = data.interfaceScale;
    if ('foldersPath' in data) out.foldersPath = data.foldersPath;
    if ('downloadsUrl' in data) out.downloadsUrl = data.downloadsUrl;
    if ('githubToken' in data) out.githubToken = data.githubToken;
    if ('autoUpdate' in data) out.autoUpdate = data.autoUpdate === true;
    if (data.window && typeof data.window === 'object') {
        out.window = Object.assign({}, out.window, data.window);
    }
    if ('lastSyncAt' in data && data.lastSyncAt != null) out.lastSyncAt = data.lastSyncAt;
    return out;
}

module.exports = { getSettings, setSettings, DEFAULTS };
