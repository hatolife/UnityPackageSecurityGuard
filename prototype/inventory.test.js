const test = require('node:test');
const assert = require('node:assert/strict');
const {gzipSync} = require('node:zlib');
const inventory = require('./inventory');

function sample(...entries) {
  const blocks = [];
  for (const [kind, value, type = '0'] of entries) {
    const h = Buffer.alloc(512);
    const body = Buffer.from(value);
    h.write('a'.repeat(32) + '/' + kind);
    h.write(body.length.toString(8).padStart(11, '0'), 124);
    h.fill(32, 148, 156);
    h.write(type, 156);
    h.write(h.reduce((a,b) => a+b, 0).toString(8).padStart(6, '0') + '\0', 148);
    blocks.push(h, body, Buffer.alloc((512 - body.length % 512) % 512));
  }
  return new Blob([gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))]);
}
const path = ['pathname', 'Assets/素材.txt'];
test('順不同の項目と日本語、入力保持', async () => {
  const file = sample(['asset', 'x'.repeat(70000)], path);
  const before = await file.arrayBuffer();
  const result = await inventory(file);
  assert.equal(result.verdict, '注意');
  assert.equal(result.assets[0].path, path[1]);
  assert.equal(result.assets[0].files.asset, 70000);
  assert.deepEqual(await file.arrayBuffer(), before);
});
for (const [name, file] of Object.entries({
  '空': sample(), '重複': sample(path, path), 'パス欠落': sample(['asset','']),
  '範囲外': sample(['pathname','Assets/../other']),
  'リンク': sample(path,['asset','','2']), '途中切断': sample(path).slice(0,-5)
})) test(name, () => assert.rejects(inventory(file)));

test('読み取り中の中止', async () => {
  const c = new AbortController();
  await assert.rejects(inventory(sample(path), () => c.abort(), c.signal));
});

test('管理情報付きの素材でも安全とは判定しない', async () => {
  const file = sample(path, ['asset', 'hello'], ['asset.meta', 'fileFormatVersion: 2']);
  const result = await inventory(file);
  assert.equal(result.verdict, '未判定');
  assert.equal(result.complete, false);
  assert.equal(result.sha256, require('node:crypto').createHash('sha256')
    .update(Buffer.from(await file.arrayBuffer())).digest('hex'));
});

test('本文が先でも分類し、本文は出力しない', async () => {
  const result = await inventory(sample(['asset','// InitializeOnLoad HttpClient Process.Start'],
    ['pathname','Assets/Editor/Example.cs'], ['asset.meta','fileFormatVersion: 2']));
  assert.deepEqual(result.assets[0].findings.map(f => f.id),
    ['CS', 'EDITOR', 'HOOK', 'NETWORK', 'PROCESS']);
  assert.equal(JSON.stringify(result).includes('HttpClient'), false);
  assert.equal(result.flagged, 1);
});

test('本文の上限とプラグイン設定', async () => {
  const result = await inventory(sample(['asset',' '.repeat(262145)],
    ['pathname','Assets/Test.cs'], ['asset.meta','PluginImporter:']));
  assert.deepEqual(result.assets[0].findings.map(f => f.id), ['CS','NO_TEXT','PLUGIN']);
});

test('拡張子以外の形式情報も表示する', async () => {
  const result = await inventory(sample(path, ['asset','MZ'], ['asset.meta','test']));
  assert.equal(result.assets[0].findings[0].id, 'BINARY');
});
