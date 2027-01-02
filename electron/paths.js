'use strict';

// Mirvella — структура и пути профиля (Этап 2.3).
//
// Профиль живёт в %APPDATA%\Mirvella (userData). Раскладка на диске:
//   settings.json — язык, тема, масштаб, пути, геометрия (Этап 2.1, модуль settings.js)
//   profile/      — промежуточное состояние профиля (Этапы 3–5)
//   backups/      — снимки досок (Этап 4)
//   logs/         — журналы приложения (Этап 2)
//
// ensureProfileDirs() создаёт каталоги при старте, чтобы структура была понятной
// уже после первого запуска. logger() пишет временные журналы в logs/app.log —
// это единственный способ увидеть, что происходило в профиле, без консоли.

const fs = require('node:fs');
const path = require('node:path');

const PROFILE_DIR = 'profile';
const BACKUPS_DIR = 'backups';
const LOGS_DIR = 'logs';
const LOG_FILE = 'app.log';

/** Создаёт каталог, если его нет. Ошибки не бросаем — каталоги не критичны для запуска. */
function ensureDir(dir) {
    try {
        fs.mkdirSync(dir, { recursive: true });
    } catch (error) {
        /* не критично */
    }
}

/** Создаёт каталоги профиля (profile/, backups/, logs/). */
function ensureProfileDirs(userDataDir) {
    ensureDir(path.join(userDataDir, PROFILE_DIR));
    ensureDir(path.join(userDataDir, BACKUPS_DIR));
    ensureDir(path.join(userDataDir, LOGS_DIR));
}

function profileDir(userDataDir) {
    return path.join(userDataDir, PROFILE_DIR);
}

function backupsDir(userDataDir) {
    return path.join(userDataDir, BACKUPS_DIR);
}

function logsDir(userDataDir) {
    return path.join(userDataDir, LOGS_DIR);
}

/** Пишет одну строку журнала в logs/app.log (атомарное дополнение). */
function log(userDataDir, line) {
    try {
        const ts = new Date().toISOString();
        fs.appendFileSync(path.join(logsDir(userDataDir), LOG_FILE), `[${ts}] ${line}\n`);
    } catch (error) {
        /* не критично — журнал не должен ломать запуск */
    }
}

/**
 * Переносит профиль из %APPDATA%\Kallisto (1.2.5 и раньше) в %APPDATA%\Mirvella.
 * Если нового каталога ещё нет — переименовывает старый (с копированием как
 * запасным путём). Если оба существуют — докладывает недостающие файлы и
 * объединяет settings.json, не перетирая новые значения. Ошибки глотаем:
 * миграция не должна мешать запуску.
 */
function migrateLegacyProfile(legacyDir, targetDir) {
    try {
        if (!legacyDir || !targetDir) return false;
        if (path.resolve(legacyDir) === path.resolve(targetDir)) return false;
        if (!fs.existsSync(legacyDir)) return false;
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(path.dirname(targetDir), { recursive: true });
            try {
                fs.renameSync(legacyDir, targetDir);
            } catch (error) {
                fs.cpSync(legacyDir, targetDir, { recursive: true });
            }
            return true;
        }
        const mergeDir = (from, to) => {
            fs.mkdirSync(to, { recursive: true });
            for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
                const src = path.join(from, entry.name);
                const dst = path.join(to, entry.name);
                if (entry.isDirectory()) {
                    mergeDir(src, dst);
                } else if (!fs.existsSync(dst)) {
                    fs.copyFileSync(src, dst);
                } else if (entry.name === 'settings.json') {
                    try {
                        const oldSettings = JSON.parse(fs.readFileSync(src, 'utf8'));
                        const newSettings = JSON.parse(fs.readFileSync(dst, 'utf8'));
                        fs.writeFileSync(dst, JSON.stringify(Object.assign({}, oldSettings, newSettings), null, 2), 'utf8');
                    } catch (error) {
                        /* битый settings.json не трогаем */
                    }
                }
            }
        };
        mergeDir(legacyDir, targetDir);
        return true;
    } catch (error) {
        return false;
    }
}

module.exports = {
    PROFILE_DIR,
    BACKUPS_DIR,
    LOGS_DIR,
    LOG_FILE,
    ensureProfileDirs,
    profileDir,
    backupsDir,
    logsDir,
    log,
    migrateLegacyProfile
};
