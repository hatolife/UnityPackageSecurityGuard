'use strict';
const http = require('node:http');
const {randomUUID} = require('node:crypto');
const {stat} = require('node:fs/promises');
const {openAsBlob} = require('node:fs');
const {Readable} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {execFile} = require('node:child_process');
const path = require('node:path');
const bundle = require('./build');

async function launch(filename, timeout = 60000) {
  if (!/\.unitypackage$/i.test(filename) || /^[\\/]{2}/.test(filename))
    throw Error('ローカルの .unitypackage を1つ指定してください。');
  if (!(await stat(filename)).isFile()) throw Error('通常ファイルを指定してください。');
  const file = await openAsBlob(filename);
  if (file.size > 128 * 1024 ** 2) throw Error('入力上限は128 MiBです。');
  const route = '/' + randomUUID() + '/';
  const html = bundle().replace("connect-src 'none'", "connect-src 'self'")
    .replace('</html>', `<script>
    choose.disabled = true;
    statusLine.textContent = '指定ファイルを受け取り中…';
    fetch('./input', {cache:'no-store'}).then(async response => {
      if (!response.ok) throw Error();
      const blob = await response.blob();
      const name = decodeURIComponent(response.headers.get('X-Input-Name'));
      choose.disabled = false;
      run(new File([blob], name));
    }).catch(() => {
      choose.disabled = false;
      statusLine.textContent = '未判定　ファイルを受け取れませんでした。選択し直してください。';
    });
    </script></html>`);
  let host, opened = false, used = false;
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Connection', 'close');
    if (req.headers.host === host && req.method === 'GET') {
      if (req.url === route && !opened) {
        opened = true;
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
        return res.end(html);
      }
      if (req.url === route + 'input' && opened && !used &&
          req.headers['sec-fetch-site'] === 'same-origin') {
        used = true;
        res.writeHead(200, {
          'Content-Type':'application/octet-stream',
          'Content-Length':file.size,
          'X-Input-Name':encodeURIComponent(path.basename(filename))
        });
        pipeline(Readable.fromWeb(file.stream()), res)
          .catch(() => res.destroy()).finally(() => server.close());
        return;
      }
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  host = '127.0.0.1:' + server.address().port;
  const timer = setTimeout(() => {
    server.close();
    server.closeAllConnections();
  }, timeout);
  server.once('close', () => clearTimeout(timer));
  return {server, url: 'http://' + host + route};
}
module.exports = launch;

if (require.main === module) {
  async function main() {
    if (process.argv.length !== 3) throw Error('node prototype/launch.js FILE.unitypackage');
    const {url} = await launch(process.argv[2]);
    console.log('60秒以内にこの端末で開いてください。URLは共有しないでください。\n' + url);
    if (process.platform === 'win32') {
      execFile(path.join(process.env.SystemRoot, 'explorer.exe'), [url], error => {
        if (error) console.error('開かない場合は上記URLをブラウザに貼り付けてください。');
      });
    }
  }
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
