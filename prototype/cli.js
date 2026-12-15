'use strict';
const {openAsBlob} = require('node:fs');
const {execFile} = require('node:child_process');
const path = require('node:path');
const inventory = require('./inventory');

// The operator supplies a trusted installed application, never a package member.
function analyzer(exe, signal) {
  if (process.platform !== 'win32' || !path.isAbsolute(exe) ||
      path.basename(exe) !== 'UnityPackageSecurityGuard.exe')
    throw Error('Windows版のインストール済みexeを絶対パスで指定してください。');
  return (kind, bytes) => new Promise((resolve, reject) => {
    const processHandle = execFile(exe, ['--review',kind], {
      signal, timeout:8000, maxBuffer:262144, windowsHide:true,
      env:{...process.env, DOTNET_GCHeapHardLimit:'10000000'}
    }, (error, stdout) => {
      if (error) return reject(error);
      try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
    });
    processHandle.stdin.on('error', reject);
    processHandle.stdin.end(bytes);
  });
}

async function main() {
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  try {
    const args = process.argv.slice(2);
    const native = args.length === 3 && args[0] === '--windows';
    if (!native && args.length !== 1)
      throw Error('node prototype/cli.js [--windows EXE] FILE.unitypackage');
    const file = await openAsBlob(args.at(-1));
    const result = await inventory(file, undefined, abort.signal,
      native ? analyzer(args[1],abort.signal) : null);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.log(JSON.stringify({schema:2, complete:false, verdict:'未判定',error:error.message}));
    process.exitCode = abort.signal.aborted ? 130 : 1;
  }
}
if (require.main === module) main();
module.exports = {analyzer};
