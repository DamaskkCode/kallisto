'use strict';

// Путь папки зеркала Folders (ТЗ §6.2). Выбранная пользователем папка — это
// корень проекта, а зеркало лежит в подпапке `Folders` внутри него. Если
// пользователь выбрал саму папку `Folders` (частый случай при переносе проекта
// на другой компьютер), второй `Folders` внутри неё не создаётся — так же, как
// в браузерной версии (local-backup-core.js, browserFS.resolveRoot).
//
// Логика вынесена в отдельный модуль, чтобы её можно было покрыть тестом:
// в Electron нет File System Access API, папку создаёт main-процесс.

const fs = require('node:fs');
const path = require('node:path');

const EXPORT_DIR_NAME = 'Folders';

/** Путь папки зеркала — без обращения к диску. */
function resolveMirrorDir(foldersPath) {
    const base = String(foldersPath == null ? '' : foldersPath).trim();
    if (!base) return '';
    // Имя выбранной папки: без слеша на конце, без учёта регистра.
    const name = path.basename(base.replace(/[\\/]+$/, '')).toLowerCase();
    if (name === EXPORT_DIR_NAME.toLowerCase()) return base;
    return path.join(base, EXPORT_DIR_NAME);
}

/**
 * Путь папки зеркала, создавая её при необходимости: в Electron папку создаёт
 * main-процесс, иначе зеркало не запустится на чистой машине (подпапки
 * `Folders` ещё нет, а проверка существования зеркала идёт до первой записи).
 *
 * Бросает ошибку, если создать нельзя — папка на отключённом диске, нет прав.
 * Тогда зеркало уходит в статус «приостановлена» и повторится по таймеру.
 */
function ensureMirrorDir(foldersPath) {
    const target = resolveMirrorDir(foldersPath);
    if (!target) return '';
    fs.mkdirSync(target, { recursive: true });
    return target;
}

/**
 * Лежит ли путь внутри корня зеркала. Рендерер не должен выходить за пределы
 * выбранной папки (ТЗ §1.2 — «fs.* (только в выбранной папке)»), поэтому все
 * адреса из IPC проверяются этой функцией.
 */
function isInsideMirror(mirrorRoot, target) {
    const root = path.resolve(String(mirrorRoot == null ? '' : mirrorRoot));
    const resolved = path.resolve(String(target == null ? '' : target));
    const rel = path.relative(root, resolved);
    if (!rel) return true; // сам корень зеркала
    return !rel.startsWith('..') && !path.isAbsolute(rel);
}

module.exports = { EXPORT_DIR_NAME, resolveMirrorDir, ensureMirrorDir, isInsideMirror };
