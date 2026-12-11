'use strict';

// Kallisto — минимальный ZIP (чтение/запись) на чистом Node, без зависимостей.
// Опора на zlib (deflateRaw/inflateRaw). Нужен для архивов .wbpack (Этап 4):
// архив собирается и разбирается в main-процессе, где Node доступен.
//
// Формат знаком и стабилен, поэтому код простой: локальные записи + центральный
// каталог + «End of central directory». Сжатие — deflate (метод 8); также
// поддерживаем хранение без сжатия (метод 0) — на случай чужих архивов.

const zlib = require('node:zlib');

/** CRC-32 как в ZIP (полином 0xEDB88320). Нужен для контрольных сумм записей и манифеста. */
function crc32(buf) {
    let c = ~0;
    for (let i = 0; i < buf.length; i++) {
        c ^= buf[i];
        for (let j = 0; j < 8; j++) {
            c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
        }
    }
    return ~c >>> 0;
}

/**
 * Собирает ZIP из списка файлов.
 * @param {Array<{name:string, data:Buffer|Uint8Array}>} files
 * @returns {Buffer} готовый архив
 */
function createZip(files) {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const file of files) {
        const nameBuf = Buffer.from(String(file.name || ''), 'utf8');
        const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
        const compressed = zlib.deflateRawSync(data);
        const crc = crc32(data);

        // Локальная запись перед файлом.
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0); // подпись (signature)
        local.writeUInt16LE(20, 4); // версия для выполнения
        local.writeUInt16LE(0, 6); // флаги
        local.writeUInt16LE(8, 8); // метод сжатия = deflate
        local.writeUInt16LE(0, 10); // время изменения
        local.writeUInt16LE(0, 12); // дата изменения
        local.writeUInt32LE(crc, 14); // контрольная сумма содержимого
        local.writeUInt32LE(compressed.length, 18); // размер после сжатия
        local.writeUInt32LE(data.length, 22); // размер без сжатия
        local.writeUInt16LE(nameBuf.length, 26); // длина имени
        local.writeUInt16LE(0, 28); // длина дополнительного поля
        localChunks.push(local, nameBuf, compressed);

        // Запись центрального каталога.
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0); // подпись
        central.writeUInt16LE(20, 4); // версия создания
        central.writeUInt16LE(20, 6); // версия для выполнения
        central.writeUInt16LE(0, 8); // флаги
        central.writeUInt16LE(8, 10); // метод сжатия
        central.writeUInt16LE(0, 12); // время изменения
        central.writeUInt16LE(0, 14); // дата изменения
        central.writeUInt32LE(crc, 16); // контрольная сумма содержимого
        central.writeUInt32LE(compressed.length, 20); // размер после сжатия
        central.writeUInt32LE(data.length, 24); // размер без сжатия
        central.writeUInt16LE(nameBuf.length, 28); // длина имени
        central.writeUInt16LE(0, 30); // длина дополнительного поля
        central.writeUInt16LE(0, 32); // длина комментария
        central.writeUInt16LE(0, 34); // номер диска
        central.writeUInt16LE(0, 36); // внутренние атрибуты
        central.writeUInt32LE(0, 38); // внешние атрибуты
        central.writeUInt32LE(offset, 42); // смещение локальной записи
        centralChunks.push(central, nameBuf);

        offset += local.length + nameBuf.length + compressed.length;
    }

    const localBuf = Buffer.concat(localChunks);
    const centralBuf = Buffer.concat(centralChunks);

    // End of central directory record — конец каталога.
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); // подпись
    eocd.writeUInt16LE(0, 4); // номер диска
    eocd.writeUInt16LE(0, 6); // диск с началом каталога
    eocd.writeUInt16LE(files.length, 8); // записей на диске
    eocd.writeUInt16LE(files.length, 10); // всего записей
    eocd.writeUInt32LE(centralBuf.length, 12); // размер каталога
    eocd.writeUInt32LE(localBuf.length, 16); // смещение каталога
    eocd.writeUInt16LE(0, 20); // длина комментария

    return Buffer.concat([localBuf, centralBuf, eocd]);
}

/**
 * Разбирает ZIP в список файлов.
 * @param {Buffer} buffer
 * @returns {Array<{name:string, data:Buffer, size:number}>}
 */
function extractZip(buffer) {
    let eocd = -1;
    for (let i = Math.max(0, buffer.length - 22); i >= 0; i--) {
        if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('ZIP: не найдён центральный каталог');

    const count = buffer.readUInt16LE(eocd + 10);
    const centralOffset = buffer.readUInt32LE(eocd + 16);

    const files = [];
    let ptr = centralOffset;
    for (let i = 0; i < count; i++) {
        if (buffer.readUInt32LE(ptr) !== 0x02014b50) throw new Error('ZIP: повреждённая запись каталога');
        const comp = buffer.readUInt16LE(ptr + 10);
        const compSize = buffer.readUInt32LE(ptr + 20);
        const nameLen = buffer.readUInt16LE(ptr + 28);
        const extraLen = buffer.readUInt16LE(ptr + 30);
        const commentLen = buffer.readUInt16LE(ptr + 32);
        const localOffset = buffer.readUInt32LE(ptr + 42);
        const name = buffer.toString('utf8', ptr + 46, ptr + 46 + nameLen);

        const extraAtLocal = buffer.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + nameLen + extraAtLocal;
        const raw = buffer.subarray(dataStart, dataStart + compSize);

        let data;
        if (comp === 0) data = Buffer.from(raw);
        else if (comp === 8) data = zlib.inflateRawSync(raw);
        else throw new Error('ZIP: неподдерживаемый метод сжатия ' + comp);

        files.push({ name, data, size: data.length });
        ptr += 46 + nameLen + extraLen + commentLen;
    }
    return files;
}

module.exports = { createZip, extractZip, crc32 };
