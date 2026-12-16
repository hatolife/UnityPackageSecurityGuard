'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {cases} = require('./corpus');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upsg-private-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const rows = [
    {name:'秘密の資料 A', clean:true, verdict:'問題未検出', expect:[]},
    {name:'非公開 B', clean:false, verdict:'注意', expect:['HOOK']}
  ];
  const files = rows.map(row => path.join(dir, row.name + '.unitypackage'));
  fs.writeFileSync(files[0], cases.find(x => x.name === 'clean-text').data());
  fs.writeFileSync(files[1], cases.find(x => x.name === 'hook').data());
  fs.writeFileSync(path.join(dir, 'unlisted.unitypackage'), 'not a package');
  function run(expectedStatus, input = rows) {
    fs.writeFileSync(path.join(dir, 'expected.json'), JSON.stringify(input));
    const {status, stdout, stderr} = spawnSync(process.execPath,
      [path.join(__dirname, 'measure.js'), '--local', dir], {encoding:'utf8', timeout:30000});
    assert.equal(status, expectedStatus);
    assert.ok(!(stdout + stderr).includes(dir));
    assert.doesNotMatch(stdout + stderr, /秘密|非公開|HOOK|Assets\/|\.unitypackage|[a-f\d]{64}/iu);
    if (status === 1) {
      assert.equal(stdout, '');
      assert.match(stderr, /集計できません/);
      return;
    }
    assert.equal(stderr, '');
    return JSON.parse(stdout);
  }
  return {rows, files, run};
}

test('手元素材は指定されたものだけを集計し、内容と識別情報を出さない', t => {
  const {files, run} = setup(t);
  const before = files.map(p => fs.readFileSync(p));
  const result = run(0);
  assert.deepEqual(files.map(p => fs.readFileSync(p)), before);
  assert.equal(result.samples, 2);
  assert.equal(result.clean, 1);
  assert.equal(result.risky, 1);
  assert.equal(result.assets, 3);
  assert.equal(result.missRate + result.falseAlarmRate + result.wrongVerdict, 0);
  assert.equal(result.incompleteRate, result.incomplete / 3);
});

test('期待との相違は件数だけを返し、測定不能と区別する', t => {
  const {rows, run} = setup(t);
  rows[0].clean = false;
  rows[0].expect = ['HOOK'];
  rows[0].verdict = '注意';
  rows[1].clean = true;
  rows[1].expect = [];
  const result = run(2);
  assert.equal(result.missRate, 1);
  assert.equal(result.falseAlarmRate, 1);
  assert.equal(result.wrongVerdict, 1);
});

test('手元素材の一方の分類が空・所見未指定・期待定義不正は合格にしない', t => {
  const {rows, run} = setup(t);
  run(1, [rows[0], {...rows[1], clean:true}]);
  run(1, [rows[0], {...rows[1], expect:[]}]);
  run(1, [rows[0], {...rows[1], clean:'false'}]);
  run(1, [rows[0], {...rows[1], verdict:'ok'}]);
  run(1, [rows[0], {...rows[1], path:'file'}]);
});

test('手元素材は単一ディレクトリの通常ファイルに限定し重複を除外せず拒否する', t => {
  const {rows, files, run} = setup(t);
  for (const name of ['../資料','a:b','a\\b','CON',rows[0].name.toLowerCase()])
    run(1, [rows[0], {...rows[1], name}]);
  fs.copyFileSync(files[0], files[1]);
  run(1);
  fs.writeFileSync(files[1], 'invalid package');
  run(1);
  fs.unlinkSync(files[1]);
  run(1);
  if (process.platform !== 'win32') {
    fs.symlinkSync(files[0], files[1]);
    run(1);
  }
});
