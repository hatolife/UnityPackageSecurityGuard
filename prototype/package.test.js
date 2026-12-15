const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const bundle = require('./build');

function run(t, script, args = []) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'upsg-'));
  t.after(() => fs.rmSync(cwd, {recursive:true, force:true}));
  const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args],
    {cwd, encoding:'utf8', timeout:10000});
  assert.ifError(result.error);
  return {...result, cwd};
}

test('単体HTMLは同じソースを含み、外部スクリプト不要', t => {
  const result = run(t, 'build.js');
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(path.join(result.cwd, 'UnityPackageSecurityGuard.html'), 'utf8');
  assert.equal(html, bundle());
  assert.ok(html.includes(require('./inventory').toString()));
  assert.doesNotMatch(html, /<script[^>]+src=/);
});

test('CLIは入力がなければ失敗をJSONで返す', t => {
  const result = run(t, 'cli.js');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).verdict, '未判定');
});
