'use strict';
const {openAsBlob} = require('node:fs');
const inventory = require('./inventory');

async function main() {
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  try {
    if (process.argv.length !== 3) throw Error('node prototype/cli.js FILE.unitypackage');
    const file = await openAsBlob(process.argv[2]);
    console.log(JSON.stringify(await inventory(file, undefined, abort.signal)));
  } catch (error) {
    console.log(JSON.stringify({verdict: '未判定', error: error.message}));
    process.exitCode = abort.signal.aborted ? 130 : 1;
  }
}
main();
