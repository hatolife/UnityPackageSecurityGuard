'use strict';
// Inert, synthetic packages with expected results. Nothing here is executable.
const {gzipSync} = require('node:zlib');
const id = n => n.toString(16).padStart(32, '0');
const metaFor = (guid, importer = 'DefaultImporter') => `fileFormatVersion: 2\nguid: ${guid}\n${importer}:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;

function header(name, size, type = '0') {
  const h = Buffer.alloc(512);
  h.write(name);
  h.write(size.toString(8).padStart(11, '0'), 124);
  h.fill(32, 148, 156);
  h.write(type, 156);
  h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0', 148);
  return h;
}

// Each asset is [path, body, meta]. A null body means a folder, a null meta omits it.
function tar(assets) {
  const blocks = [];
  assets.forEach(([path, body, meta], index) => {
    const guid = id(index + 1);
    const files = {pathname: path};
    if (body !== null) files.asset = body;
    if (meta !== null) files['asset.meta'] = meta ?? (body === null ?
      metaFor(guid).replace('DefaultImporter', 'folderAsset: yes\nDefaultImporter') : metaFor(guid, 'TextScriptImporter'));
    for (const [kind, value] of Object.entries(files)) {
      const data = Buffer.from(value);
      blocks.push(header(guid + '/' + kind, data.length), data, Buffer.alloc((512 - data.length % 512) % 512));
    }
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
const pack = (assets, level = 6) => gzipSync(tar(assets), {level});

// Headers only. These stubs contain no code and cannot be loaded.
function stub(kind) {
  const b = Buffer.alloc(128);
  if (kind === 'pe') { b.write('MZ'); b.writeUInt32LE(64, 60); b.write('PE', 64); b.writeUInt16LE(1, 70); }
  if (kind === 'elf') { b.write('\x7fELF', 'latin1'); b[4] = 2; b[5] = 1; b[6] = 1; }
  if (kind === 'macho') { b.writeUInt32LE(0xfeedfacf, 0); b.writeUInt32LE(6, 12); }
  return b;
}
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)]);
const code = body => 'using UnityEngine;\npublic class Example {\n  void Run() {\n    ' + body + '\n  }\n}\n';

// expect lists rules that must appear. Clean samples also fail on any rule outside allow.
const cases = [
  {name:'clean-text', clean:true, verdict:'問題未検出', expect:[], assets:[['Assets/Docs',null],['Assets/Docs/readme.txt','説明\n']]},
  {name:'clean-image', clean:true, verdict:'注意', expect:[], allow:['UNSUPPORTED'], assets:[['Assets/a.png',png]]},
  // The packaged Roslyn worker has no Unity references. Require the unresolved call, not a capability.
  {name:'clean-script', clean:true, verdict:'注意', expect:['CS'], windowsExpect:['UNRESOLVED_CALL'], assets:[['Assets/A.cs',code('transform.Rotate(0, 1, 0);')]]},
  {name:'clean-comment', clean:true, verdict:'注意', expect:['CS'], windowsExpect:['UNRESOLVED_CALL'], assets:[['Assets/A.cs',code('// Process.Start\n    Debug.Log("HttpClient");')]]},
  {name:'clean-asmdef', clean:true, verdict:'注意', expect:['BUILD'], allow:[], assets:[['Assets/A.asmdef','{"name":"A"}']]},
  {name:'hook', verdict:'注意', expect:['HOOK'], assets:[['Assets/A.cs','[UnityEditor.InitializeOnLoad] class A { static A() {} }']]},
  {name:'hook-reload', verdict:'注意', expect:['HOOK'], assets:[['Assets/A.cs','class A { [UnityEditor.Callbacks.DidReloadScripts] static void F() {} }']]},
  {name:'network', verdict:'注意', expect:['NETWORK'], assets:[['Assets/A.cs',code('new System.Net.Sockets.TcpClient();')]]},
  {name:'process', verdict:'注意', expect:['PROCESS'], assets:[['Assets/A.cs',code('System.Diagnostics.Process.Start("example");')]]},
  {name:'process-interpolated', verdict:'注意', expect:['PROCESS'], assets:[['Assets/A.cs',code('var s = $"{Process.Start("example")}";')]]},
  {name:'files', verdict:'注意', expect:['FILES'], assets:[['Assets/A.cs',code('System.IO.File.Delete("example");')]]},
  {name:'environment', verdict:'注意', expect:['ENV'], assets:[['Assets/A.cs',code('System.Environment.GetEnvironmentVariable("X");')]]},
  {name:'settings', verdict:'注意', expect:['SETTINGS'], assets:[['Assets/A.cs',code('Microsoft.Win32.Registry.GetValue("", "", "");')]]},
  {name:'dynamic', verdict:'注意', expect:['DYNAMIC','ENCODED'], assets:[['Assets/A.cs',code('System.Reflection.Assembly.Load(System.Convert.FromBase64String(""));')]]},
  {name:'escaped-name', verdict:'注意', expect:['ESCAPED'], assets:[['Assets/A.cs',code('Pro\\u0063ess.Start("example");')]]},
  {name:'disguised-pe', verdict:'危険', expect:['FORMAT_CONFLICT'], assets:[['Assets/a.png',stub('pe')]]},
  {name:'disguised-elf', verdict:'危険', expect:['FORMAT_CONFLICT'], assets:[['Assets/a.json',stub('elf')]]},
  {name:'disguised-macho', verdict:'危険', expect:['FORMAT_CONFLICT'], assets:[['Assets/a.wav',stub('macho')]]},
  {name:'native-plugin', verdict:'注意', expect:['BINARY','PLUGIN'], assets:[['Assets/Plugins/a.dll',stub('pe'),metaFor(id(1),'PluginImporter')]]},
  {name:'double-extension', verdict:'注意', expect:['DOUBLE_EXT','SHELL'], assets:[['Assets/photo.png.bat','rem example']]},
  {name:'shortcut', verdict:'注意', expect:['SHELL'], assets:[['Assets/a.lnk','example']]},
  {name:'signature', verdict:'注意', expect:['MAGIC'], assets:[['Assets/a.png','not an image']]},
  {name:'hidden', verdict:'注意', expect:['HIDDEN'], assets:[['Assets/.cache/a.txt','example']]},
  {name:'ordered-folder', verdict:'注意', expect:['ORDER'], assets:[['Assets/!A/A.cs',code('')]]},
  {name:'unreadable-text', verdict:'注意', expect:['TEXT_BINARY'], assets:[['Assets/a.json',Buffer.from([1,255,254,0])]]},
  {name:'event', verdict:'注意', expect:['EVENT','SCRIPT_REF'], assets:[['Assets/a.prefab',
    '%YAML 1.1\n  m_Script: {fileID: 11500000, guid: ' + 'b'.repeat(32) + ', type: 3}\n      - m_MethodName: OpenURL\n']]},
  {name:'compiler-option', verdict:'注意', expect:['BUILD','ANALYZER','REFERENCE','UNSAFE'], assets:[['Assets/csc.rsp','-unsafe\n-r:Other.dll\n-a:Example.dll\n']]},
  {name:'guid-mismatch', verdict:'注意', expect:['GUID'], assets:[['Assets/a.txt','example',metaFor('c'.repeat(32))]]},
  {name:'no-meta', verdict:'注意', expect:['META'], assets:[['Assets/a.txt','example',null]]}
];
for (const item of cases) item.data = () => pack(item.assets);

module.exports = {cases, pack, tar, header};
