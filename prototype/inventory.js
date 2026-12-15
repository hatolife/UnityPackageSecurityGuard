'use strict';

async function inventory(file, progress = () => {}, cancel, analyze) {
  const MiB = 1024 ** 2;
  if (file.size > 128 * MiB) throw Error('入力上限は128 MiBです。');
  const findingsFor = item => {
    const findings = [];
    const note = (id, reason, extra = {}) => findings.push({id, reason, ...extra});
    const path = item.path.toLowerCase();
    const text = item.source;
    const hasBody = Object.hasOwn(item.files, 'asset');
    const meta = item.meta ?? '';
    const guid = /^guid:[ \t]*([0-9a-f]{32})[ \t]*$/im.exec(meta)?.[1]?.toLowerCase();
    const isScript = path.endsWith('.cs');
    if (isScript) {
      note('CS', 'C# スクリプトがあります。動作を確認してください。');
      if (path.includes('/editor/')) note('EDITOR', 'Unityエディター向けの配置です。');
      if (text === undefined) note('NO_TEXT', 'C#本文は未解析です。' + (item.skip ?? '本体がありません。'));
      else {
        // Keep offsets and line breaks for the portable lexical pass.
        const code = text.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|@"(?:""|[^"])*"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
          token => token.replace(/[^\r\n]/g, ' '));
        const rules = [
          [/\b(?:InitializeOnLoad(?:Method)?(?:Attribute)?|AssetPostprocessor)\b/, 'HOOK', '読み込み時の処理に関連する記述があります。'],
          [/\b(?:UnityWebRequest|HttpClient|WebClient|Socket|HttpWebRequest)\b/, 'NETWORK', '通信に関連する記述があります。'],
          [/\bProcess\s*\.\s*Start\b/, 'PROCESS', '外部プログラムの起動に関連する記述があります。'],
          [/\b(?:File|Directory|FileStream)\b/, 'FILES', 'ファイル操作に関連する記述があります。'],
          [/\b(?:GetEnvironmentVariable|GetFolderPath)\b/, 'ENV', '端末情報の取得に関連する記述があります。'],
          [/\b(?:EditorPrefs|Registry|PlayerSettings)\b/, 'SETTINGS', '設定へのアクセスに関連する記述があります。'],
          [/\b(?:Assembly\s*\.\s*Load\w*|DllImport|Reflection|DynamicMethod)\b/, 'DYNAMIC', '実行時のコード読み込みや外部連携の可能性があります。'],
          [/\bFromBase64String\b/, 'ENCODED', '復号後のデータは未解析です。']
        ];
        for (const [pattern,id,reason] of rules) {
          const index = code.search(pattern);
          if (index >= 0) note(id, reason, {
            line: 1 + (code.slice(0,index).match(/\r\n|[\n\r\u2028\u2029]/g)?.length ?? 0)
          });
        }
      }
    }
    const binary = /\.(dll|exe|so|dylib|bundle|winmd)$/.test(path) || item.binary;
    if (binary) {
      note('BINARY', '実行形式の候補です。動作の全体は確認できません。');
      if (item.pe && /\.(png|jpg|jpeg|gif|txt|wav|mp3|fbx|mat|prefab)$/.test(path))
        note('FORMAT_CONFLICT', 'データ用の拡張子ですが、中身はWindowsの実行形式です。', {severity:'danger'});
    }
    if (/\.(asmdef|asmref|rsp)$/.test(path)) {
      note('BUILD', 'コンパイルに関わる設定が含まれます。');
      if (!text) note('NO_TEXT', '設定本文を確認できません。');
      else if (path.endsWith('.rsp')) {
        if (/(?:^|\s)[/-](?:a|analyzer):/im.test(text)) note('ANALYZER', 'コンパイラー拡張の指定があります。');
        if (/(?:^|\s)[/-](?:r|reference):/im.test(text)) note('REFERENCE', '外部参照が指定されています。');
        if (/(?:^|\s)[/-]unsafe/im.test(text)) note('UNSAFE', 'unsafeコードの設定があります。');
      } else {
        try {
          const config = JSON.parse(text);
          const references = path.endsWith('.asmref') ? [config.reference] :
            [...(config.references ?? []), ...(config.precompiledReferences ?? [])];
          if (config.allowUnsafeCode === true) note('UNSAFE', 'unsafeコードが許可されています。');
          if (config.includePlatforms?.includes('Editor')) note('EDITOR_ASM', 'エディターを対象とする設定です。');
          const unresolved = references.filter(ref => typeof ref !== 'string' ||
            !(ref.startsWith('GUID:') ? entries.has(ref.slice(5).toLowerCase()) : assemblies.has(ref)));
          if (unresolved.length) note('UNRESOLVED', 'パッケージ内で確認できない参照が ' + unresolved.length + ' 件あります。');
        } catch { note('INVALID_CONFIG', '設定の形式を確認できません。'); }
      }
    }
    if (item.metaSkip) note('NO_META_TEXT', '管理情報は未解析です。' + item.metaSkip);
    if (item.plugin) note('PLUGIN', 'Unityのプラグイン設定があります。');
    if (/\bRoslynAnalyzer\b/.test(meta)) note('ANALYZER', 'コンパイラー拡張のラベルがあります。');
    if (!item.files['asset.meta']) note('META', 'Unityの管理情報が空か、見つかりません。');
    if (guid && guid !== item.guid) note('GUID', '管理情報とパッケージの識別子が一致しません。');
    if (!hasBody && !item.folder) note('MISSING', '本体がなく、フォルダーか確認できません。');

    // A complete result is restricted to the explicitly supported data profile.
    const simpleMeta = guid === item.guid && /^fileFormatVersion: 2\r?$/m.test(meta) &&
      meta.split(/\r?\n/).every(line => /^(?:fileFormatVersion: 2|guid: [a-f0-9]{32}|folderAsset: yes|(?:DefaultImporter|TextScriptImporter):|  (?:externalObjects: \{\}|userData: *|assetBundleName: *|assetBundleVariant: *)|)$/i.test(line)) &&
      (meta.match(/^guid:/gm) ?? []).length === 1;
    const plain = !item.folder && /\.(txt|md)$/.test(path) && text !== undefined &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text);
    const checked = simpleMeta && (plain || (item.folder && !hasBody)) &&
      !Object.hasOwn(item.files, 'preview.png') && !findings.length;
    if (!checked && !findings.length) note('UNSUPPORTED', 'データ形式または管理情報に未確認の項目があります。');
    return {guid:item.guid, path:item.path, files:item.files, findings, checked};
  };
  const signal = AbortSignal.any([...(cancel ? [cancel] : []), AbortSignal.timeout(60000)]);
  signal.throwIfAborted();
  // Hash and parse one immutable byte sequence, including for file-backed CLI blobs.
  const snapshot = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', snapshot);
  const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  signal.throwIfAborted();
  let textBudget = 8 * MiB, peBudget = 24 * MiB;
  const entries = new Map();
  const paths = new Set();
  const assemblies = new Set();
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
  let cursor = 0;
  const input = new ReadableStream({
    pull(controller) {
      if (cursor >= snapshot.byteLength) return controller.close();
      const length = Math.min(65536, snapshot.byteLength - cursor);
      controller.enqueue(new Uint8Array(snapshot, cursor, length));
      cursor += length;
    }
  });
  const reader = input.pipeThrough(meter, {signal})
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
        if (!/^Assets\//.test(path) || /[<>"|?*\\:\p{Cc}\p{Cf}]/u.test(path) ||
            path.split('/').some(part => !part || /[. ]$/.test(part) ||
              /^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) invalid();
        const key = path.normalize().toLowerCase();
        if (paths.has(key)) invalid();
        paths.add(key);
        item.path = path;
      } else if (kind === 'asset' || kind === 'asset.meta') {
        const capture = size <= Math.min(256 * 1024, textBudget);
        const length = capture ? size : Math.min(size, 4096);
        const bytes = await read(length);
        let image;
        if (analyze && kind === 'asset' && bytes[0] === 77 && bytes[1] === 90 &&
            size <= Math.min(8 * MiB, peBudget)) {
          peBudget -= size;
          image = new Uint8Array(size);
          image.set(bytes);
          image.set(await read(size - length), length);
        } else await read(size - length, false);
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
          const data = new DataView(bytes.buffer);
          if (bytes.length >= 64 && bytes[0] === 77 && bytes[1] === 90) {
            const offset = data.getUint32(60, true);
            item.pe = offset >= 64 && offset + 24 <= bytes.length &&
              data.getUint32(offset, true) === 0x4550 && data.getUint16(offset+6, true) > 0;
          }
          if (analyze) item.bytes = image ?? (capture ? bytes : undefined);
        } else {
          item.meta = text;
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
    for (const item of entries.values()) {
      if (/\.asmdef$/i.test(item.path)) {
        try {
          const name = JSON.parse(item.source).name;
          if (typeof name === 'string' && name) assemblies.add(name);
        } catch { /* reported in findingsFor */ }
      }
    }
    const assets = Array.from(entries.values(), findingsFor);
    let remaining = 32;
    for (const asset of assets) {
      const item = entries.get(asset.guid);
      const kind = item.binary || asset.findings.some(f => f.id === 'BINARY') ? 'pe' :
        asset.path.toLowerCase().endsWith('.cs') ? 'cs' : null;
      if (!kind) continue;
      asset.analysis = {status:'未解析', reason:'詳細解析はWindows版のみです。'};
      if (!analyze) continue;
      if (!item.bytes || remaining-- <= 0) {
        asset.analysis.reason = '容量・件数上限、または本体なし。';
        continue;
      }
      try {
        signal.throwIfAborted();
        asset.analysis = await analyze(kind, item.bytes);
        for (const finding of asset.analysis.findings ?? []) asset.findings.push(finding);
        delete asset.analysis.findings;
      } catch {
        asset.analysis = {status:'失敗', reason:'詳細解析を完了できませんでした。'};
      }
    }
    signal.throwIfAborted();
    const complete = assets.every(a => a.checked);
    const danger = assets.some(a => a.findings.some(f => f.severity === 'danger'));
    const flagged = assets.filter(a => a.findings.length).length;
    const countRule = (...ids) => assets.filter(a => a.findings.some(f => ids.includes(f.id))).length;
    const scripts = countRule('CS');
    const coverage = {
      scripts, scriptsRead: assets.filter(a => /\.cs$/i.test(a.path) && !a.findings.some(f => f.id === 'NO_TEXT')).length,
      metadataSkipped: countRule('META','NO_META_TEXT'),
      binaryCandidates: countRule('BINARY')
    };
    return {
      schema: 2, rules: 'data-1', sha256, flagged, coverage, assets,
      inspection: {inputBytes:file.size, expandedBytes:expanded, tarEntries:count,
        detailed:assets.filter(a => a.analysis?.status === '部分解析').length,
        failed:assets.filter(a => a.analysis?.status === '失敗').length,
        skipped:assets.filter(a => a.analysis?.status === '未解析').length},
      verdict: danger ? '危険' : complete ? '問題未検出' : '注意', complete,
      limitations: '問題未検出は対応するテキストとフォルダーのみです。実際の動作や外部依存は保証できません。'
    };
  } finally {
    await reader.cancel().catch(() => {});
  }
}

if (typeof module !== 'undefined') module.exports = inventory;
