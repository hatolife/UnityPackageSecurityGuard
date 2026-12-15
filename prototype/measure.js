'use strict';
// node prototype/measure.js [--quick] [--windows EXE] | --export DIR
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const inventory = require('./inventory');
const {analyzer} = require('./cli');
const {cases, pack} = require('./corpus');
const MiB = 1024 ** 2;

// Synthetic samples have fixed contents, sizes and item counts. Payload bytes are random.
const workloads = {
  'text-1k': () => Array.from({length:1000}, (_, i) => ['Assets/' + i + '.txt', 'example\n']),
  'items-6k': () => Array.from({length:6000}, (_, i) => ['Assets/' + i + '.txt', 'example\n']),
  'script-6': () => Array.from({length:6}, (_, i) => ['Assets/A' + i + '.cs', 'class A' + i + ' { int value; }']),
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

async function one(file, cancelAfter, exe) {
  const blob = await fs.openAsBlob(file);
  const abort = new AbortController();
  const review = exe ? analyzer(exe, abort.signal) : null;
  let canceled, timer, report;
  if (cancelAfter !== undefined) timer = setTimeout(() => { canceled = performance.now(); abort.abort(); }, cancelAfter);
  const start = performance.now();
  try { report = await inventory(blob, undefined, abort.signal, review); }
  catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally { clearTimeout(timer); }
  const end = performance.now();
  return {verdict:report?.verdict ?? '未判定', ms:Math.round(end - start), peakMiB:peakMiB(),
    detailed:report?.inspection.detailed, failed:report?.inspection.failed, skipped:report?.inspection.skipped,
    cancelMs:canceled && !report ? Math.round(end - canceled) : undefined};
}

function child(file, cancelAfter, exe) {
  const args = [__filename, '--one', file, cancelAfter === undefined ? '' : String(cancelAfter)];
  if (exe) args.push('--windows', exe);
  const result = spawnSync(process.execPath, args, {encoding:'utf8', timeout:90000});
  if (result.status !== 0) throw Error(result.stderr || '測定を完了できませんでした。');
  return JSON.parse(result.stdout);
}

// Rates use samples for misses and false alarms, and assets for incomplete analysis.
async function accuracy(review = null) {
  const missed = [], extra = [], wrongVerdict = [];
  let risky = 0, clean = 0, assets = 0, incomplete = 0, detailed = 0;
  for (const item of cases) {
    const report = await inventory(new Blob([item.data()]), undefined, null, review);
    const ids = report.assets.flatMap(a => a.findings.map(f => f.id));
    const required = [...item.expect, ...(review ? item.windowsExpect ?? [] : [])];
    if (report.verdict !== item.verdict) wrongVerdict.push(item.name);
    if (item.clean) {
      clean++;
      if (ids.some(rule => ![...required, ...(item.allow ?? [])].includes(rule))) extra.push(item.name);
      if (!required.every(rule => ids.includes(rule))) throw Error(item.name + ': 必須の所見がありません。');
    } else {
      risky++;
      if (!required.every(rule => ids.includes(rule))) missed.push(item.name);
    }
    assets += report.assets.length;
    incomplete += report.inspection.incomplete;
    detailed += report.inspection.detailed;
  }
  if (!risky || !clean || !assets || (review && !detailed)) throw Error('測定に必要な検査結果がありません。');
  return {missRate:missed.length / risky, missed, risky, falseAlarmRate:extra.length / clean, extra, clean,
    incompleteRate:incomplete / assets, incomplete, assets, detailed, wrongVerdict};
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--export') {
    if (args.length !== 2 || !args[1]) throw Error('出力先を指定してください。');
    fs.mkdirSync(args[1], {recursive:true});
    for (const item of cases) fs.writeFileSync(path.join(args[1], item.name + '.unitypackage'), item.data(), {flag:'wx'});
    fs.writeFileSync(path.join(args[1], 'expected.json'), JSON.stringify(cases.map(
      ({name, clean = false, verdict, expect, windowsExpect = [], allow = []}) =>
        ({name, clean, verdict, expect, windowsExpect, allow})), null, 2), {flag:'wx'});
    return;
  }
  const flag = args.indexOf('--windows');
  let exe;
  if (flag !== -1) {
    exe = args[flag + 1];
    if (!exe) throw Error('--windows に本アプリの絶対パスを指定してください。');
    args.splice(flag, 2);
  }
  const review = exe ? analyzer(exe, new AbortController().signal) : null;
  if (args[0] === '--one' && args.length === 3)
    return console.log(JSON.stringify(await one(args[1], args[2] ? Number(args[2]) : undefined, exe)));
  if (args.length && !(args.length === 1 && args[0] === '--quick'))
    throw Error('node prototype/measure.js [--quick] [--windows EXE] または --export DIR');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'upsg-measure-'));
  try {
    const performanceResults = {};
    for (const [name, build] of Object.entries(workloads)) {
      if (name === 'script-6' && !exe) continue;
      if (args.includes('--quick') && !/^(text|data-16)/.test(name) &&
          name !== (exe ? 'script-6' : 'script-8MiB')) continue;
      const file = path.join(directory, name + '.unitypackage');
      fs.writeFileSync(file, pack(build(), 1));
      const runs = Array.from({length:3}, () => child(file, undefined, exe)).sort((a, b) => a.ms - b.ms);
      const expected = /^(text|items)/.test(name) ? '問題未検出' : '注意';
      if (runs.some(r => r.verdict !== expected)) throw Error(name + ': 想定した判定と一致しません。');
      if (runs.some(r => !Number.isFinite(r.peakMiB) || r.peakMiB <= 0 || r.failed > 0 ||
          (review && name.startsWith('script-') && !r.detailed))) throw Error(name + ': 測定できなかった項目があります。');
      const canceled = child(file, Math.max(1, Math.floor(runs[1].ms / 2)), exe);
      performanceResults[name] = {inputMiB:+(fs.statSync(file).size / MiB).toFixed(1), ...runs[1],
        peakMiB:Math.max(...runs.map(r => r.peakMiB)), cancelMs:canceled.cancelMs ?? null};
      fs.rmSync(file);
    }
    const results = await accuracy(review);
    console.log(JSON.stringify({environment:{os:os.version(), cpu:os.cpus()[0]?.model, cores:os.cpus().length,
      memoryMiB:Math.round(os.totalmem() / MiB), node:process.version, analysis:exe ? 'windows' : 'portable',
      peakScope:'node-only'}, performance:performanceResults, accuracy:results}, null, 2));
    if (results.missed.length || results.extra.length || results.wrongVerdict.length ||
        Object.values(performanceResults).some(r => r.cancelMs === null)) {
      throw Error('期待結果の不一致、または中止時間を測定できない項目があります。');
    }
  } finally { fs.rmSync(directory, {recursive:true, force:true}); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
