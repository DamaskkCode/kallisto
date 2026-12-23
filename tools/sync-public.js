/*
 * Синхронизация рабочей копии (F:\Whiteboard) с публичной (F:\Whiteboard-github).
 *
 * Публичная копия ведёт отдельную историю (английские сообщения, теги релизов),
 * поэтому вместо git-merge здесь простая зеркальная сверка файлов:
 *   1) обход дерева рабочей копии без .git/node_modules/dist/.codegraph/.opencode/Folders;
 *   2) сверка SHA-256: изменённые и новые файлы копируются;
 *   3) файлы, которых в рабочей копии уже нет, удаляются из публичной копии.
 *
 * Запуск:
 *   node tools/sync-public.js            — только список (dry-run)
 *   node tools/sync-public.js --apply    — скопировать и удалить
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const SRC = args[0] || 'F:\\Whiteboard';
const DST = args[1] || 'F:\\Whiteboard-github';
const APPLY = process.argv.includes('--apply');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.codegraph', '.opencode', 'Folders', '.playwright-cli']);

function walk(dir, base, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(base, full);
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) walk(full, base, out);
        } else if (entry.isFile()) {
            out.push(rel);
        }
    }
    return out;
}

function hash(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const srcFiles = walk(SRC, SRC, []);
const dstFiles = walk(DST, DST, []);
const srcSet = new Set(srcFiles);
const dstSet = new Set(dstFiles);

const toCopy = [];
for (const rel of srcFiles) {
    const srcPath = path.join(SRC, rel);
    const dstPath = path.join(DST, rel);
    if (!dstSet.has(rel)) {
        toCopy.push({ rel, kind: 'new' });
        continue;
    }
    try {
        if (hash(srcPath) !== hash(dstPath)) toCopy.push({ rel, kind: 'diff' });
    } catch (error) {
        toCopy.push({ rel, kind: 'diff (unreadable)' });
    }
}

const toDelete = dstFiles.filter((rel) => !srcSet.has(rel));

console.log('Копировать (' + toCopy.length + '):');
for (const item of toCopy) console.log('  ' + item.kind.padEnd(6) + ' ' + item.rel);
console.log('Удалить (' + toDelete.length + '):');
for (const rel of toDelete) console.log('  del    ' + rel);

if (!APPLY) {
    console.log('\nDry-run. Для применения: node tools/sync-public.js --apply');
    process.exit(0);
}

for (const item of toCopy) {
    const srcPath = path.join(SRC, item.rel);
    const dstPath = path.join(DST, item.rel);
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    fs.copyFileSync(srcPath, dstPath);
}
for (const rel of toDelete) {
    fs.rmSync(path.join(DST, rel), { force: true });
}
console.log('\nПрименено: скопировано ' + toCopy.length + ', удалено ' + toDelete.length + '.');
