'use strict';

async function inventory(file, progress = () => {}, cancel) {
  const MiB = 1024 ** 2;
  if (file.size > 128 * MiB) throw Error('入力上限は128 MiBです。');
  // Record evidence only. Neither a filename nor an API name proves execution.
  function review(item) {
    const findings = [];
    function note(id, reason) { findings.push({id, reason}); }
    function locate(pattern, id, reason) {
      const index = item.source.search(pattern);
      if (index < 0) return;
      const line = 1 + (item.source.slice(0, index).match(/\r\n|[\n\r\u2028\u2029]/g)?.length ?? 0);
      findings.push({id, reason, line});
    }
    const path = item.path.toLowerCase();
    if (/\.cs$/.test(path)) {
      note('CS', 'C# スクリプトが含まれます。動作は未確認です。');
      if (/\/editor\//.test(path)) note('EDITOR', 'Unityエディター向けの配置です。');
      if (item.source !== undefined) {
        locate(/\b(?:InitializeOnLoad(?:Method)?(?:Attribute)?|AssetPostprocessor)\b/,
          'HOOK', '読み込み時の処理に関連する記述があります。');
        locate(/\b(?:UnityWebRequest|HttpClient|WebClient)\b/,
          'NETWORK', '通信に関連する記述があります。');
        locate(/\bProcess\s*\.\s*Start\b/,
          'PROCESS', '外部プログラムの起動に関連する記述があります。');
      } else note('NO_TEXT', 'C#本文は未解析です。' + (item.skip ?? '本体がありません。'));
    }
    if (/\.(dll|exe|so|dylib|bundle|winmd)$/.test(path) || item.binary)
      note('BINARY', '実行形式の可能性があります。内部の処理は未解析です。');
    if (/\.(asmdef|asmref|rsp)$/.test(path))
      note('BUILD', 'コンパイルに関わる設定が含まれます。');
    if (item.metaSkip) note('NO_META_TEXT', '管理情報は未解析です。' + item.metaSkip);
    if (item.plugin) note('PLUGIN', 'Unityのプラグイン設定があります。');
    if (!item.files['asset.meta']) note('META', 'Unityの管理情報が空か、見つかりません。');
    if (!Object.hasOwn(item.files, 'asset') && !item.folder)
      note('MISSING', '本体がなく、フォルダーか確認できません。');
    return {guid: item.guid, path: item.path, files: item.files, findings};
  }

  const signal = AbortSignal.any([...(cancel ? [cancel] : []), AbortSignal.timeout(60000)]);
  signal.throwIfAborted();
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  signal.throwIfAborted();
  let textBudget = 8 * MiB;
  const entries = new Map();
  const paths = new Set();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  const invalid = () => { throw Error('破損または未対応のUnityPackage形式です。'); };
  let expanded = 0, consumed = 0, count = 0, zeros = 0;
  const meter = new TransformStream({
    transform(chunk, controller) {
      consumed += chunk.length;
      progress(Math.floor(consumed * 100 / file.size));
      controller.enqueue(chunk);
    }
  });
  const reader = file.stream().pipeThrough(meter, {signal})
    .pipeThrough(new DecompressionStream('gzip')).getReader();
  let chunk = new Uint8Array();

  // Read exactly n bytes, discarding asset payloads without retaining them.
  async function read(n, keep = true) {
    const out = keep ? new Uint8Array(n) : null;
    for (let offset = 0; offset < n;) {
      signal?.throwIfAborted();
      if (!chunk.length) {
        const next = await reader.read();
        if (next.done) {
          if (offset || zeros < 2) invalid();
          return null;
        }
        chunk = next.value;
        expanded += chunk.length;
        if (expanded > 512 * MiB) throw Error('展開上限の512 MiBを超えました。');
      }
      const take = Math.min(chunk.length, n - offset);
      if (keep) out.set(chunk.subarray(0, take), offset);
      offset += take;
      chunk = chunk.subarray(take);
    }
    return out;
  }

  try {
    for (;;) {
      const h = await read(512);
      if (!h) break;
      if (!h.some(Boolean)) { zeros++; continue; }
      if (zeros || ++count > 20000) invalid();
      function field(start, end) {
        return decoder.decode(h.subarray(start, end)).trimEnd().replace(/\0+$/, '');
      }
      function octal(start, end) {
        const value = field(start, end).trim();
        if (!/^[0-7]+$/.test(value)) invalid();
        return parseInt(value, 8);
      }
      const checksum = h.reduce((sum, byte, i) =>
        sum + (i >= 148 && i < 156 ? 32 : byte), 0);
      if (checksum !== octal(148, 156) || h.slice(345, 500).some(Boolean)) invalid();
      const size = octal(124, 136);
      const name = field(0, 100).replace(/^\.\//, '');
      if (h[156] === 53 && !size && /^([a-f0-9]{32}\/?)?$/i.test(name)) continue;
      const match = /^([a-f0-9]{32})\/(pathname|asset|asset\.meta|preview\.png)$/i.exec(name);
      if (!match || ![0, 48].includes(h[156])) invalid();
      const [, guid, kind] = match.map(s => s.toLowerCase());
      const item = entries.get(guid) ?? {guid, files: {}};
      if (Object.hasOwn(item.files, kind)) invalid();
      entries.set(guid, item);
      item.files[kind] = size;
      if (kind === 'pathname') {
        if (!size || size > 2048) invalid();
        const path = decoder.decode(await read(size)).replace(/\r?\n$/, '');
        if (!/^Assets\//.test(path) || /[\\:\p{Cc}\p{Cf}]/u.test(path) ||
            path.split('/').some(part => !part || /[. ]$/.test(part))) invalid();
        const key = path.normalize().toLowerCase();
        if (paths.has(key)) invalid();
        paths.add(key);
        item.path = path;
      } else if (kind === 'asset' || kind === 'asset.meta') {
        const capture = size <= Math.min(256 * 1024, textBudget);
        const length = capture ? size : Math.min(size, 4);
        const bytes = await read(length);
        await read(size - length, false);
        let text;
        if (capture) {
          textBudget -= size;
          try { text = decoder.decode(bytes); } catch { /* Non-UTF-8 payload. */ }
        }
        const skip = size > 256 * 1024 ? '1項目の上限（256 KiB）を超えています。' :
          !capture ? '本文の合計上限（8 MiB）を超えます。' :
          text === undefined || text.includes('\0') ? 'UTF-8テキストとして読めません。' : null;
        if (skip) text = undefined;
        if (kind === 'asset') {
          item.skip = skip;
          item.binary = (bytes[0] === 77 && bytes[1] === 90) ||
            (bytes[0] === 127 && bytes[1] === 69 && bytes[2] === 76 && bytes[3] === 70);
          item.source = text;
        } else {
          item.metaSkip = skip;
          item.folder = /^folderAsset:[ \t]*yes[ \t]*$/m.test(text ?? '');
          item.plugin = /^PluginImporter:/m.test(text ?? '');
        }
      } else {
        await read(size, false);
      }
      await read((512 - size % 512) % 512, false);
    }
    if (!entries.size || paths.size !== entries.size) invalid();
    signal.throwIfAborted();
    const assets = Array.from(entries.values(), review);
    const flagged = assets.filter(a => a.findings.length).length;
    const countRule = id => assets.filter(a => a.findings.some(f => f.id === id)).length;
    const scripts = countRule('CS');
    const coverage = {
      scripts, scriptsRead: scripts - countRule('NO_TEXT'),
      metadataSkipped: countRule('META') + countRule('NO_META_TEXT'),
      binaryCandidates: countRule('BINARY')
    };
    return {
      schema: 1, rules: 'review-2', sha256, flagged, coverage, assets,
      verdict: flagged ? '注意' : '未判定', complete: false,
      limitations: '簡易検査です。文字列はコメントにも一致します。実行経路・依存関係・バイナリ内部は未解析です。'
    };
  } finally {
    await reader.cancel().catch(() => {});
  }
}

if (typeof module !== 'undefined') module.exports = inventory;
