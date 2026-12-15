const test = require('node:test');
const assert = require('node:assert/strict');
const {gzipSync} = require('node:zlib');
const inventory = require('./inventory');
const {cases, pack, tar, header} = require('./corpus');

for (const item of cases) test('期待結果 ' + item.name, async () => {
  const report = await inventory(new Blob([item.data()]));
  const ids = new Set(report.assets.flatMap(a => a.findings.map(f => f.id)));
  assert.equal(report.verdict, item.verdict);
  for (const rule of item.expect) assert.ok(ids.has(rule), rule + ' がありません。' + [...ids]);
  if (item.clean) for (const rule of ids)
    assert.ok([...item.expect, ...(item.allow ?? [])].includes(rule), '余分な所見 ' + rule);
  for (const rule of ids) assert.equal(Object.values(report.ruleInfo[rule] ?? {}).filter(Boolean).length, 4, rule);
});

test('ルールの説明は全所見に存在する', () => {
  const source = inventory.toString();
  const known = new Set(Array.from(source.matchAll(/^    ([A-Z_]+): \[/gm), m => m[1]));
  const native = require('node:fs').readFileSync(__dirname + '/../windows/StaticReview.cs', 'utf8');
  const used = [...source.matchAll(/note\('([A-Z_]+)'/g), ...source.matchAll(/\/, '([A-Z_]+)', '/g), ...native.matchAll(/\bAdd\("([A-Z_]+)"/g)];
  assert.ok(used.length > 30);
  for (const [, id] of used) assert.ok(known.has(id), id);
});

test('未解析の集計は本文・管理情報・詳細の欠落を1項目にまとめる', async () => {
  const bytes = pack([
    ['Assets/Docs/readme.txt', 'text'],
    ['Assets/no-meta.txt', 'text', null],
    ['Assets/Script.cs', 'class C {}'],
    ['Assets/Script2.cs', 'class C {}', null],
    ['Assets/demo.png', 'example']
  ]);
  const scan = async fn => inventory(new Blob([bytes]), undefined, null, fn);
  const plain = await scan();
  assert.deepEqual(plain.assets.map(a => a.incomplete), [false,true,true,true,true]);
  assert.equal(plain.inspection.incomplete, 4);
  const partial = await scan(async () => ({status:'部分解析', reason:'試験'}));
  assert.equal(partial.inspection.incomplete, 3);
  assert.equal(partial.verdict, '注意');
  assert.equal(partial.complete, false);
  for (const id of ['UNRESOLVED_CALL','SYNTAX','LIMIT']) {
    const limited = await scan(async () => ({status:'部分解析', findings:[{id, reason:'試験'}]}));
    assert.equal(limited.inspection.incomplete, 4);
    assert.equal(limited.verdict, '注意');
    assert.equal(limited.complete, false);
  }
  const failed = await scan(async () => { throw Error(); });
  assert.equal(failed.inspection.failed, 2);
  assert.equal(failed.inspection.incomplete, 4);
  assert.equal(failed.complete, false);
});

test('確認できない項目のある素材を開封可能にしない', async () => {
  for (const item of cases) {
    const report = await inventory(new Blob([item.data()]));
    assert.equal(report.inspection.incomplete, report.assets.filter(a => a.incomplete).length);
    if (report.inspection.incomplete) {
      assert.equal(report.complete, false);
      assert.notEqual(report.verdict, '問題未検出');
    }
  }
});

// A fixed seed keeps failures reproducible.
function random(seed) {
  return limit => {
    seed = Math.imul(seed ^ seed >>> 15, 2246822519) + 0x9e3779b9 | 0;
    return (seed >>> 0) % limit;
  };
}
test('壊れた入力を問題未検出にせず、平易なエラーで終える', async () => {
  const pick = random(15);
  const targets = cases.filter(c => ['process','disguised-pe','native-plugin','compiler-option'].includes(c.name));
  let rejected = 0, reported = 0;
  for (let i = 0; i < 600; i++) {
    const target = targets[i % targets.length];
    const compressed = i % 3 === 0;
    let bytes = compressed ? Buffer.from(target.data()) : tar(target.assets);
    // Every third case changes only file bodies so that parsing can complete.
    if (i % 3 === 1) bytes[512 * (1 + 2 * pick(3)) + pick(24)] = pick(256);
    else for (let n = 1 + pick(4); n > 0; n--) bytes[pick(bytes.length)] = pick(256);
    if (i % 3 !== 1 && pick(5) === 0) bytes = bytes.subarray(0, pick(bytes.length));
    try {
      const report = await inventory(new Blob([compressed ? bytes : gzipSync(bytes)]));
      assert.notEqual(report.verdict, '問題未検出');
      reported++;
    } catch (error) {
      if (error.code === 'ERR_ASSERTION') throw error;
      assert.match(error.message, /[ぁ-ん]/, error.stack);
      rejected++;
    }
  }
  assert.ok(rejected > 50 && reported > 50, rejected + ' / ' + reported);
});

test('詳細解析の失敗や上限でも重大な所見を残す', async () => {
  const data = new Blob([pack([['Assets/A.cs','class A {}'], ...cases.find(c => c.name === 'disguised-pe').assets])]);
  const clock = Date.now;
  try {
    const failed = await inventory(data, undefined, null, async () => {
      const now = clock();
      Date.now = () => now + 41000;
      throw Error();
    });
    assert.equal(failed.verdict, '危険');
    assert.equal(failed.inspection.failed, 1);
    assert.match(failed.assets[0].analysis.reason, /時間上限/);
  } finally { Date.now = clock; }
});

test('解析中の中止は結果を返さない', async () => {
  const abort = new AbortController();
  await assert.rejects(inventory(new Blob([pack([['Assets/A.cs','class A {}']])]), undefined, abort.signal,
    async () => { abort.abort(); throw Error(); }));
});

test('PE以外は詳細解析へ渡さない', async () => {
  const data = new Blob([pack([['Assets/a.so', Buffer.from('\x7fELF')]])]);
  const report = await inventory(data, undefined, null, () => assert.fail());
  assert.equal(report.assets[0].analysis.status, '未解析');
});

// Prefix a normal package with one PAX entry.
function withPax(records, name = 'PaxHeader/' + '0'.repeat(31) + '1') {
  const data = Buffer.from(records);
  return new Blob([gzipSync(Buffer.concat([header(name, data.length, 'x'), data,
    Buffer.alloc((512 - data.length % 512) % 512), tar([['Assets/a.txt','example']])]))]);
}
test('所有者や日時だけのPAX属性を受け入れる', async () => {
  for (const records of ['14 uid=295031\n', '14 uid=295031\n11 mtime=1\n'])
    assert.equal((await inventory(withPax(records))).verdict, '問題未検出');
});
test('名前やサイズを変えるPAX属性と不正な記録を拒否する', async () => {
  for (const records of ['17 path=Assets/b\n', '10 size=1\n', '14 linkpath=a\n', '22 GNU.sparse.major=1\n', '13 comment=a\n',
    '15 uid=295031\n', '13 uid=295031\n', '0 uid=1\n', 'uid=1\n', '14 uid=295031'])
    await assert.rejects(inventory(withPax(records)), /破損/, records);
  await assert.rejects(inventory(withPax('14 uid=295031\n', '0'.repeat(31) + '1/asset')), /破損/);
});

// Build a package from raw entries to reproduce formats found in published packages.
function raw(entries) {
  return new Blob([gzipSync(Buffer.concat([...entries.flatMap(([name, value]) => {
    const data = Buffer.from(value);
    return [header(name, data.length), data, Buffer.alloc((512 - data.length % 512) % 512)];
  }), Buffer.alloc(1024)]))]);
}
const guid = '0'.repeat(31) + '1';
const apple = Buffer.from('0005160700020000', 'hex');
test('拡張属性の値が文字でないPAX属性を受け入れる', async () => {
  const body = Buffer.concat([Buffer.from(' SCHILY.xattr.com.apple.provenance='), Buffer.from([1, 2, 0, 255, 10]), Buffer.from('\n')]);
  const report = await inventory(withPax(Buffer.concat([Buffer.from(String(body.length + 2)), body])));
  assert.equal(report.verdict, '問題未検出');
});
test('旧形式と付随ファイルは注意として読み取る', async () => {
  for (const [id, entries] of [
    ['LEGACY', [[guid + '/pathname','Assets/a.txt\n' + 'a'.repeat(32)],[guid + '/asset','a'],[guid + '/metaData','a']]],
    ['LEGACY', [[guid + '/pathname','Assets/a.txt\n00'],[guid + '/asset','a']]],
    ['EXTRA', [['._.',apple],['._' + guid,apple],[guid + '/._asset',apple],[guid + '/pathname','Assets/a.txt'],[guid + '/asset','a']]],
    ['EXTRA', [['.icon.png',Buffer.from('89504e470d0a1a0a','hex')],[guid + '/pathname','Assets/a.txt'],[guid + '/asset','a']]]
  ]) {
    const report = await inventory(raw(entries));
    assert.equal(report.verdict, '注意');
    assert.equal(report.assets[0].path, 'Assets/a.txt');
    assert.ok(report.assets[0].findings.some(f => f.id === id), id);
  }
});
test('紛らわしいパスと付随ファイルを拒否する', async () => {
  const asset = [guid + '/pathname','Assets/a.txt'];
  for (const entries of [[[guid + '/pathname','Assets/a.txt\nAssets/b.cs']], [[guid + '/pathname','Assets/a.txt\n00\n']],
    [asset,[guid + '/._asset','class A {}']], [asset,['._' + '2'.repeat(32),apple]], [asset,['.icon.png','example!']],
    [asset,[guid + '/._other',apple]]])
    await assert.rejects(inventory(raw(entries)), /破損/, JSON.stringify(entries));
});

test('詳細解析は懸念のある項目から行い、上限を記録する', async () => {
  const plain = Array.from({length:130}, (_, i) => ['Assets/' + i + '.cs', 'class A {}']);
  const hook = ['Assets/Editor/Z.cs', '[InitializeOnLoad] class Z {}'];
  const order = [];
  const report = await inventory(new Blob([pack([...plain, hook, ['Assets/z.dll','MZ']])]), undefined, null, async (kind, bytes) => {
    order.push(kind + Buffer.from(bytes));
    return {status:'部分解析', reason:'', findings:[]};
  });
  assert.equal(order.length, 128);
  assert.equal(order[0], 'peMZ');
  assert.match(order[1], /class Z/);
  assert.equal(report.inspection.skipped, 4);
  assert.match(report.assets[129].analysis.reason, /件数上限/);
  assert.equal(report.assets[0].path, 'Assets/0.cs');
});
