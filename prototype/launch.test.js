const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {mkdtemp, writeFile, rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const launch = require('./launch');

async function fixture(t, timeout) {
  const dir = await mkdtemp(path.join(tmpdir(), 'upsg-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const file = path.join(dir, '素材 #1.unitypackage');
  await writeFile(file, 'fixture');
  const session = await launch(file, timeout);
  t.after(() => session.server.close());
  return session;
}

test('1回限りの受け渡しと終了', async t => {
  const {url, server} = await fixture(t);
  assert.equal((await fetch(url + 'input')).status, 404);
  assert.equal((await fetch(url + 'other')).status, 404);
  const html = await (await fetch(url)).text();
  assert.ok(html.includes('async function inventory'));
  assert.ok(!html.includes('素材 #1'));
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(url + 'input')).status, 404);
  const closed = once(server, 'close');
  const response = await fetch(url + 'input', {headers:{'Sec-Fetch-Site':'same-origin'}});
  assert.equal(await response.text(), 'fixture');
  await closed;
  assert.equal(server.listening, false);
});

test('時間切れで終了', async t => {
  const {server} = await fixture(t, 50);
  await once(server, 'close');
  assert.equal(server.listening, false);
});

test('対象外の引数は受け付けない', async () => {
  await assert.rejects(launch('test.txt'));
  await assert.rejects(launch('//example.invalid/share/test.unitypackage'));
});
