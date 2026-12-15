'use strict';
// UPSG_REVIEW holds the analyzer command as a JSON array. UPSG_DLL is a trusted .NET DLL to read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {spawnSync} = require('node:child_process');
const command = process.env.UPSG_REVIEW && JSON.parse(process.env.UPSG_REVIEW);
const options = {skip:command ? false : '解析器の指定がありません。', timeout:60000};

function review(kind, input) {
  const started = Date.now();
  const result = spawnSync(command[0], [...command.slice(1), '--review', kind], {input, timeout:30000, stdio:['pipe','pipe','ignore'],
    env:{...process.env, DOTNET_GCHeapHardLimit:'10000000'}});
  assert.ifError(result.error);
  return {ok:result.status === 0 && result.stdout.length > 0, ms:Date.now() - started,
    report:result.stdout.length ? JSON.parse(result.stdout) : null};
}
function reasons(kind, input) {
  const {ok, report} = review(kind, input);
  assert.ok(ok);
  assert.equal(report.status, '部分解析');
  return report.findings.map(f => f.id + ' ' + f.reason + ' ' + f.line);
}
const has = (list, ...parts) => assert.ok(list.some(r => parts.every(p => r.includes(p))), parts + ' がありません。\n' + list.join('\n'));
const lacks = (list, part) => assert.ok(!list.some(r => r.includes(part)), part + ' は不要です。\n' + list.join('\n'));
const wrap = body => Buffer.from('class A {\n' + body + '\n}');
const reachable = '自動実行候補から到達可能';

const scripts = {
  '属性から別メソッドを経由した起動': ['[UnityEditor.InitializeOnLoadMethod] static void F(){ G("x"); }\nstatic void G(string s){ System.Diagnostics.Process.Start(s); }', reachable, '外部起動', ' 3'],
  '再読み込み時の処理': ['[UnityEditor.Callbacks.DidReloadScripts] static void F(){ System.IO.File.Delete("x"); }', reachable, 'ファイル変更'],
  '素材の取り込み処理': ['void OnPreprocessTexture(){ new System.Net.WebClient(); }', reachable, '通信'],
  'イベントへの登録': ['[InitializeOnLoadMethod] static void F(){ EditorApplication.update += G; }\nstatic void G(){ System.IO.File.Delete("x"); }', reachable, 'ファイル変更'],
  'メソッド名の引き渡し': ['[InitializeOnLoadMethod] static void F(){ Later.Add(G); }\nstatic void G(){ System.IO.File.Delete("x"); }', reachable, 'ファイル変更'],
  'フィールドのラムダ': ['System.Action p = () => System.IO.File.Delete("x");', '呼び出し', 'ファイル変更'],
  'プロパティ': ['int P { get { new System.Net.Http.HttpClient(); return 1; } }', '呼び出し', '通信'],
  '文字コードで書かれた名前': ['void F(){ System.Diagnostics.Process.St\\u0061rt("x"); }', '外部起動'],
  '補間文字列の中': ['string F(){ return $"{System.Diagnostics.Process.Start("x")}"; }', '外部起動'],
  '条件付きアクセス': ['void F(dynamic p){ p?.Start(); }', '外部起動'],
  'エディター限定の条件': ['#if UNITY_EDITOR\nvoid F(){ System.IO.File.Delete("x"); }\n#endif', 'ファイル変更'],
  '通信先の候補': ['string s = "https://example.invalid/path";', 'HOST', 'example.invalid', ' 2'],
  '確認していない条件': ['#if OTHER_SYMBOL\nvoid F(){}\n#endif', 'SYNTAX', 'コンパイル条件']
};
for (const [name, [body, ...parts]] of Object.entries(scripts))
  test('C# ' + name, options, () => has(reasons('cs', wrap(body)), ...parts));

test('C# 静的初期化は印の付いた型だけを自動実行とする', options, () => {
  const body = '{ static object x = System.Diagnostics.Process.Start("x"); }';
  has(reasons('cs', Buffer.from('[InitializeOnLoad] class A ' + body)), reachable);
  lacks(reasons('cs', Buffer.from('class A ' + body)), reachable);
});
test('C# 無関係な処理を能力として扱わない', options, () => {
  const list = reasons('cs', wrap('void Start(){ Move(); var t = Resources.Load("x"); }\nvoid Move(){ }\n// Process.Start("x")\nstring s = "File.Delete";'));
  lacks(list, 'CALL 呼び出し');
  lacks(list, reachable);
});
test('C# 所見の上限を明示し、自動実行を優先する', options, () => {
  const hosts = Array.from({length:60}, (_, i) => `string s${i} = "https://h${i}.example.invalid/";`).join('\n');
  const list = reasons('cs', wrap(hosts + '\n[InitializeOnLoadMethod] static void F(){ System.IO.File.Delete("x"); }'));
  assert.equal(list.length, 33);
  has(list, 'LIMIT');
  has(list, reachable);
});

// A minimal PE32+ image with one section. It has no entry point or code.
function image({functions = [], flags = 0x60000020, fill}) {
  const b = Buffer.alloc(0x200 + 0x2000);
  b.write('MZ'); b.writeUInt32LE(64, 60); b.write('PE', 64);
  b.writeUInt16LE(0x8664, 68); b.writeUInt16LE(1, 70); b.writeUInt16LE(240, 84); b.writeUInt16LE(0x2022, 86);
  const o = 88;
  b.writeUInt16LE(0x20b, o); b.writeUInt32LE(0x1000, o + 32); b.writeUInt32LE(0x200, o + 36);
  b.writeUInt32LE(0x3000, o + 56); b.writeUInt32LE(0x200, o + 60); b.writeUInt16LE(2, o + 68); b.writeUInt32LE(16, o + 108);
  const s = o + 240;
  b.write('.text', s); b.writeUInt32LE(0x2000, s + 8); b.writeUInt32LE(0x1000, s + 12);
  b.writeUInt32LE(0x2000, s + 16); b.writeUInt32LE(0x200, s + 20); b.writeUInt32LE(flags, s + 36);
  const at = rva => rva - 0x1000 + 0x200;
  if (fill) for (let i = 0x200, v = 1; i < b.length; i++) { v = Math.imul(v, 1103515245) + 12345 | 0; b[i] = v >>> 16; }
  if (functions.length) {
    b.writeUInt32LE(0x1000, o + 120); b.writeUInt32LE(40, o + 124);
    b.writeUInt32LE(0x1100, at(0x1000)); b.writeUInt32LE(0x1080, at(0x100c)); b.writeUInt32LE(0x1100, at(0x1010));
    b.write('KERNEL32.dll', at(0x1080));
    functions.forEach((name, i) => {
      b.writeBigInt64LE(BigInt(0x1200 + i * 64), at(0x1100 + i * 8));
      b.write(name, at(0x1202 + i * 64));
    });
  }
  return b;
}
test('PE 参照先と関数', options, () => {
  const list = reasons('pe', image({functions:['CreateProcessW','WriteProcessMemory','GetTickCount']}));
  has(list, 'KERNEL32.dll');
  has(list, '外部起動');
  has(list, '他プロセス');
  lacks(list, 'SECTION');
});
test('PE 書き換え可能な実行領域と圧縮の兆候', options, () => {
  has(reasons('pe', image({flags:0xe0000020})), '書き換えと実行');
  has(reasons('pe', image({fill:true})), '圧縮または暗号化');
});
test('.NET 型を区別したIL参照', {...options, skip:options.skip || !process.env.UPSG_DLL}, () => {
  const list = reasons('pe', fs.readFileSync(process.env.UPSG_DLL));
  has(list, 'IL_CALL', '外部起動');
});

const broken = {
  'C# UTF-8以外': ['cs', Buffer.from([255, 254, 255])],
  'C# メソッド数の上限': ['cs', wrap(Array.from({length:513}, (_, i) => `void F${i}(){}`).join('\n'))],
  'C# 呼び出し数の上限': ['cs', wrap('void F(){' + 'G();'.repeat(4097) + '}')],
  'PE 空': ['pe', Buffer.alloc(0)],
  'PE 途中で切断': ['pe', image({}).subarray(0, 100)],
  'PE 範囲外の参照表': ['pe', (() => { const b = image({functions:['A']}); b.writeUInt32LE(0x7fffffff, 0x200); return b; })()],
  'PE PEではない': ['pe', Buffer.from('MZ example')],
  '入力上限': ['pe', Buffer.alloc(8 * 1024 * 1024 + 1)]
};
for (const [name, [kind, input]] of Object.entries(broken))
  test('解析の失敗 ' + name, options, () => assert.equal(review(kind, input).ok, false));
test('解析の失敗 深い入れ子でも終了する', options, () => {
  for (const [open, close] of [['(', ')'], ['-', ''], ['!', ''], ['new[]{', '}']]) {
    const result = review('cs', wrap('object x = ' + open.repeat(20000) + '1' + close.repeat(20000) + ';'));
    assert.ok(!result.ok || result.report.findings.some(f => f.id === 'SYNTAX'));
    assert.ok(result.ms < 8000, open + ' ' + result.ms);
  }
});
test('C# 深さの上限内は解析する', options, () => {
  reasons('cs', wrap('int x = ' + '('.repeat(400) + '1' + ')'.repeat(400) + ';'));
});
