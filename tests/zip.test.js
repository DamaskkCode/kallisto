/*
 * ZIP (Этап 4): читатель/писатель в electron/zip.js на чистом Node, без
 * зависимостей. Тест гоняет реальную функцию через roundtrip: собрали архив —
 * разобрали обратно, данные и имена совпали. Проверяем пустой архив, вложенные
 * пути, бинарные данные (не только текст) и контрольную сумму crc32.
 */
'use strict';

const assert = require('assert');
const zip = require('../electron/zip.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  \u2713 ' + name); }
    catch (error) { failed++; console.log('  \u2717 ' + name + '\n      ' + error.message); }
}

// Проверочная сумма ZIP для «123456789».
test('crc32 даёт проверочную сумму 0xCBF43926', () => {
    const c = zip.crc32(Buffer.from('123456789'));
    assert.strictEqual(c, 0xCBF43926);
});

test('roundtrip: текст, несколько файлов, вложенные пути', () => {
    const files = [
        { name: 'manifest.json', data: Buffer.from('{"schema":4}', 'utf8') },
        { name: 'projects.json', data: Buffer.from('[{"id":"f1"}]', 'utf8') },
        { name: 'boards/board-1.json', data: Buffer.from('{"board":{"id":"b1"}}', 'utf8') },
        { name: 'settings.json', data: Buffer.from('{"lang":"ru"}', 'utf8') },
    ];
    const unpacked = zip.extractZip(zip.createZip(files));
    assert.strictEqual(unpacked.length, files.length, 'число файлов совпадает');
    for (let i = 0; i < files.length; i++) {
        assert.strictEqual(unpacked[i].name, files[i].name, 'имя: ' + files[i].name);
        assert.strictEqual(Buffer.compare(Buffer.from(unpacked[i].data), files[i].data), 0, 'данные: ' + files[i].name);
        assert.strictEqual(unpacked[i].size, files[i].data.length, 'размер: ' + files[i].name);
    }
});

test('roundtrip: бинарные данные через бит в бит, а не через текст', () => {
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i++) bytes[i] = i;
    const data = Buffer.from(bytes);
    const unpacked = zip.extractZip(zip.createZip([{ name: 'blob.bin', data }]));
    assert.strictEqual(unpacked.length, 1);
    assert.strictEqual(Buffer.compare(Buffer.from(unpacked[0].data), data), 0, 'бинарь совпадает');
});

test('пустой архив: без файлов — разбирается в пустой список', () => {
    const unpacked = zip.extractZip(zip.createZip([]));
    assert.strictEqual(unpacked.length, 0, 'пустой архив без записей');
});

test('большой повторяющийся блок сжимается и читается без потерь', () => {
    const base = Buffer.from('Kallisto доска '.repeat(2000));
    const data = Buffer.concat([base, base]);
    const archive = zip.createZip([{ name: 'big.json', data }]);
    const unpacked = zip.extractZip(archive);
    assert.strictEqual(Buffer.compare(Buffer.from(unpacked[0].data), data), 0, 'данные не потерялись');
    assert.ok(archive.length < data.length * 0.6, 'повторы сжались заметно');
});

test('не-ZIP буфер вызывает ошибку', () => {
    let threw = false;
    try { zip.extractZip(Buffer.from('this is not a zip file at all')); }
    catch (error) { threw = true; assert(/ZIP/i.test(error.message || ''), 'упало с пометкой ZIP'); }
    assert.strictEqual(threw, true, 'должно упасть на не-ZIP');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
