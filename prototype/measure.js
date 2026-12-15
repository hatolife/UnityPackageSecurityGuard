'use strict';
// node prototype/measure.js [--quick] [--export DIR]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const inventory = require('./inventory');
const {cases, pack} = require('./corpus');
const MiB = 1024 ** 2;

// Synthetic samples have fixed contents, sizes and item counts. Payload bytes are random.
const workloads = {
  'text-1k': () => Array.from({length:1000}, (_, i) => ['Assets/' + i + '.txt', 'example\n']),
  'items-6k': () => Array.from({length:6000}, (_, i) => ['Assets/' + i + '.txt', 'example\n']),
  'script-8MiB': () => Array.from({length:40}, (_, i) => ['Assets/' + i + '.cs', 'class A { int value; }\n'.repeat(9000)]),
  'data-16MiB': () => [['Assets/a.bytes', randomBytes(16 * MiB)]],
  'data-64MiB': () => [['Assets/a.bytes', randomBytes(64 * MiB)]],
  'data-120MiB': () => [['Assets/a.bytes', randomBytes(120 * MiB)]],
  'expand-480MiB': () => Array.from({length:4}, (_, i) => ['Assets/' + i + '.bytes', Buffer.alloc(120 * MiB)])
};

// Linux carries maxRSS over from the parent process, so read the peak of this image.
function peakMiB() {
  if (process.platform === 'linux')
    return Math.round(Number(/VmHWM:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1]) / 1024);
  return Math.round(process.resourceUsage().maxRSS / 1024);
}

async function one(file, cancelAfter) {
  const blob = await fs.openAsBlob(file);
  const abort = new AbortController();
  let canceled;
  if (cancelAfter !== undefined) setTimeout(() => { canceled = performance.now(); abort.abort(); }, cancelAfter);
  const start = performance.now();
  let verdict;
  try { verdict = (await inventory(blob, undefined, abort.signal)).verdict; }
  catch (error) {
    if (!abort.signal.aborted) throw error;
    verdict = '未判定';
  }
  const end = performance.now();
  return {verdict, ms:Math.round(end - start), peakMiB:peakMiB(),
    cancelMs:canceled && verdict === '未判定' ? Math.round(end - canceled) : undefined};
}

function child(file, cancelAfter) {
  const args = [__filename, '--one', file];
  if (cancelAfter !== undefined) args.push(String(cancelAfter));
  const result = spawnSync(process.execPath, args, {encoding:'utf8', timeout:90000});
  if (result.status !== 0) throw Error(result.stderr || '測定を完了できませんでした。');
  return JSON.parse(result.stdout);
}

// Rates use samples for misses and false alarms, and assets for incomplete analysis.
async function accuracy() {
  const missed = [], extra = [];
  let risky = 0, clean = 0, assets = 0, incomplete = 0;
  for (const item of cases) {
    const report = await inventory(new Blob([item.data()]));
    const ids = report.assets.flatMap(a => a.findings.map(f => f.id));
    if (item.clean) {
      clean++;
      if (ids.some(rule => ![...item.expect, ...(item.allow ?? [])].includes(rule))) extra.push(item.name);
    } else {
      risky++;
      if (!item.expect.every(rule => ids.includes(rule))) missed.push(item.name);
    }
    assets += report.assets.length;
    incomplete += report.inspection.incomplete;
  }
  return {missRate:missed.length / risky, missed, risky, falseAlarmRate:extra.length / clean, extra, clean,
    incompleteRate:incomplete / assets, incomplete, assets};
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--one') return console.log(JSON.stringify(await one(args[1], args[2] && Number(args[2]))));
  if (args[0] === '--export') {
    if (!args[1]) throw Error('出力先を指定してください。');
    fs.mkdirSync(args[1], {recursive:true});
    for (const item of cases) fs.writeFileSync(path.join(args[1], item.name + '.unitypackage'), item.data(), {flag:'wx'});
    fs.writeFileSync(path.join(args[1], 'expected.json'), JSON.stringify(cases.map(
      ({name, clean = false, verdict, expect, windowsExpect = [], allow = []}) =>
        ({name, clean, verdict, expect, windowsExpect, allow})), null, 2), {flag:'wx'});
    return;
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'upsg-measure-'));
  try {
    const performanceResults = {};
    for (const [name, build] of Object.entries(workloads)) {
      if (args.includes('--quick') && !/^(text|script|data-16)/.test(name)) continue;
      const file = path.join(directory, name + '.unitypackage');
      fs.writeFileSync(file, pack(build(), 1));
      const runs = [child(file), child(file), child(file)].sort((a, b) => a.ms - b.ms);
      const expected = /^(text|items)/.test(name) ? '問題未検出' : '注意';
      if (runs.some(r => r.verdict !== expected)) throw Error(name + ': 想定した判定と一致しません。');
      const canceled = child(file, Math.max(1, Math.floor(runs[1].ms / 2)));
      performanceResults[name] = {inputMiB:+(fs.statSync(file).size / MiB).toFixed(1), ...runs[1],
        peakMiB:Math.max(...runs.map(r => r.peakMiB)), cancelMs:canceled.cancelMs ?? null};
      fs.rmSync(file);
    }
    const results = await accuracy();
    console.log(JSON.stringify({environment:{os:os.version(), cpu:os.cpus()[0]?.model, cores:os.cpus().length,
      memoryMiB:Math.round(os.totalmem() / MiB), node:process.version}, performance:performanceResults, accuracy:results}, null, 2));
    if (results.missed.length || results.extra.length ||
        Object.values(performanceResults).some(r => r.cancelMs === null)) {
      throw Error('期待結果の不一致、または中止時間を測定できない項目があります。');
    }
  } finally { fs.rmSync(directory, {recursive:true, force:true}); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
