const test = require('node:test');
const assert = require('node:assert/strict');
const {gzipSync} = require('node:zlib');
const inventory = require('./inventory');
const {cases, pack, tar} = require('./corpus');

for (const item of cases) test('期待結果 ' + item.name, async () => {
  const report = await inventory(new Blob([item.data()]));
  const ids = new Set(report.assets.flatMap(a => a.findings.map(f => f.id)));
  assert.equal(report.verdict, item.verdict);
  // 普通の素材は「確認できない形式のみ」、懸念のある記述は別の注意として区別する。
  if (item.verdict === '注意') assert.equal(report.caution, item.clean ? 'unchecked' : 'concern', item.name);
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
    assert.match(failed.assets[1].analysis.reason, /時間上限/);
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
