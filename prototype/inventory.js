'use strict';

async function inventory(file, progress = () => {}, cancel, analyze) {
  const MiB = 1024 ** 2;
  if (file.size > 128 * MiB) throw Error('入力上限は128 MiBです。');
  // Each entry holds confidence, execution condition, affected scope and analysis limit.
  const ruleInfo = {
    CS: ['高', 'Unityへの取り込み後にコンパイルされる', 'プロジェクト', '実際の動作は未確認'],
    EDITOR: ['高', 'Unityエディターの動作中', 'エディターと端末', '配置のみで判断'],
    HOOK: ['中', '取り込み、起動、再生などの時に自動で動く可能性', 'エディターと端末', '呼び出しの成立は未確認'],
    NETWORK: ['中', '該当する処理が呼ばれた時', '外部との通信', '通信先と送信内容は未確認'],
    PROCESS: ['中', '該当する処理が呼ばれた時', '端末', '起動する対象は未確認'],
    FILES: ['低', '該当する処理が呼ばれた時', '端末のファイル', '対象の場所は未確認'],
    ENV: ['中', '該当する処理が呼ばれた時', '端末の情報', '利用目的は未確認'],
    SETTINGS: ['低', '該当する処理が呼ばれた時', 'Unityまたは端末の設定', '変更する項目は未確認'],
    DYNAMIC: ['中', '該当する処理が呼ばれた時', '端末', '読み込まれる内容は未確認'],
    ENCODED: ['低', '該当する処理が呼ばれた時', '不明', '復号後の内容は未解析'],
    UNSAFE: ['中', '該当する処理が呼ばれた時', 'Unityのメモリ', '操作内容は未確認'],
    ESCAPED: ['中', '条件なし', '不明', 'ブラウザー版は変換後の名前を照合しない'],
    BINARY: ['高', 'Unityによる読み込み、または利用者が開いた時', '端末', '動作の全体は未確認'],
    FORMAT_CONFLICT: ['高', '別の処理から読み込まれた時', '端末', '動作は未確認'],
    MAGIC: ['中', '取り込み時または別の処理から読まれた時', '不明', '先頭部分のみで判断'],
    SHELL: ['高', '利用者または別の処理が開いた時', '端末', '内容は未解析'],
    DOUBLE_EXT: ['高', '利用者が開いた時', '端末', '名前のみで判断'],
    HIDDEN: ['高', '条件なし', 'プロジェクト', '名前のみで判断'],
    ORDER: ['低', 'Unityへの取り込み時', 'プロジェクト', '整理目的でも使われる'],
    TEXT_BINARY: ['中', '別の処理から読まれた時', '不明', 'UTF-8以外の文字コードの場合もある'],
    EVENT: ['中', 'シーンやUIの操作時', 'プロジェクト', '呼び出し先の動作は未確認'],
    SCRIPT_REF: ['中', '参照先が導入されている時', 'プロジェクト', '参照先はパッケージに含まれない'],
    BUILD: ['高', 'コンパイル時', 'プロジェクト', '設定の効果は環境に依存'],
    ANALYZER: ['高', 'コンパイル時', 'エディターと端末', '拡張の動作は未確認'],
    REFERENCE: ['高', 'コンパイル時', 'プロジェクト', '参照先は未確認'],
    UNRESOLVED: ['高', 'コンパイル時', 'プロジェクト', '参照先は未確認'],
    EDITOR_ASM: ['高', 'Unityエディターの動作中', 'エディターと端末', '設定のみで判断'],
    INVALID_CONFIG: ['中', 'コンパイル時', 'プロジェクト', '設定は未解析'],
    PLUGIN: ['高', 'Unityによる読み込み時', 'エディターと端末', '設定のみで判断'],
    GUID: ['高', 'Unityへの取り込み時', '既存の素材', '置き換わる対象は未確認'],
    META: ['高', 'Unityへの取り込み時', 'プロジェクト', '設定を確認できない'],
    NO_META_TEXT: ['高', 'Unityへの取り込み時', 'プロジェクト', '管理情報は未解析'],
    NO_TEXT: ['高', '条件なし', '不明', '本文は未解析'],
    MISSING: ['高', '条件なし', '不明', '本体がない'],
    UNSUPPORTED: ['高', '条件なし', '不明', '内容は未解析'],
    LEGACY: ['高', 'Unityへの取り込み時', 'プロジェクト', '旧形式の管理情報は未解析'],
    EXTRA: ['高', '条件なし', '不明', '形式と大きさだけを確認'],
    SYNTAX: ['中', '条件なし', '不明', '読み取れない構文を含む'],
    LIMIT: ['高', '条件なし', '不明', '上限を超えた所見は省略'],
    UNRESOLVED_CALL: ['低', '該当する処理が呼ばれた時', '不明', '外部の型は未解決'],
    CALL: ['中', '該当する処理が呼ばれた時', '所見に記載', '単一ファイル内の推定'],
    IL_CALL: ['中', '該当する処理が呼ばれた時', '所見に記載', '実行経路は未確認'],
    OPAQUE_NAMES: ['低', '条件なし', '不明', '難読化とは断定できない'],
    HOST: ['低', '該当する処理が呼ばれた時', '外部との通信', '文字列のみで判断'],
    IMPORT: ['中', '実行形式が読み込まれた時', '端末', '機械語は未解析'],
    PINVOKE: ['中', '該当する処理が呼ばれた時', '端末', '呼び出し先は未解析'],
    SECTION: ['中', '実行形式が読み込まれた時', '端末', '圧縮や保護でも現れる']
  };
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
        // Interpolated strings can contain calls, so they remain searchable.
        const code = text.replace(/(?:\$@|@\$)"(?:""|[^"])*"|\$"(?:\\.|[^"\\\n])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|@"(?:""|[^"])*"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
          token => /^(?:\$|@\$)/.test(token) ? token : token.replace(/[^\r\n]/g, ' '));
        const rules = [
          [/\b(?:InitializeOnLoad(?:Method)?|InitializeOnEnterPlayMode|RuntimeInitializeOnLoadMethod|DidReloadScripts|ExecuteAlways|ExecuteInEditMode)(?:Attribute)?\b|\b(?:AssetPostprocessor|AssetModificationProcessor|ScriptedImporter|OnValidate|IPreprocessBuild\w*|IPostprocessBuild\w*|IVRCSDK\w*Callback)\b/, 'HOOK', '読み込み時の処理に関連する記述があります。'],
          [/\b(?:UnityWebRequest|HttpClient|WebClient|WebSocket|ClientWebSocket|Socket|TcpClient|UdpClient|HttpWebRequest|WebRequest|WWW)\b/, 'NETWORK', '通信に関連する記述があります。'],
          [/\bProcess\s*\.\s*Start\b|\bProcessStartInfo\b/, 'PROCESS', '外部プログラムの起動に関連する記述があります。'],
          [/\b(?:File|Directory|FileInfo|DirectoryInfo|FileStream|StreamWriter|FileUtil)\b/, 'FILES', 'ファイル操作に関連する記述があります。'],
          [/\b(?:GetEnvironmentVariables?|GetFolderPath)\b/, 'ENV', '端末情報の取得に関連する記述があります。'],
          [/\b(?:EditorPrefs|Registry|RegistryKey|PlayerSettings)\b/, 'SETTINGS', '設定へのアクセスに関連する記述があります。'],
          [/\b(?:Assembly\s*\.\s*Load\w*|AppDomain|Activator|DllImport|Reflection|DynamicMethod|BinaryFormatter|CSharpCodeProvider)\b/, 'DYNAMIC', '実行時のコード読み込みや外部連携の可能性があります。'],
          [/\b(?:FromBase64String|CreateDecryptor)\b/, 'ENCODED', '復号後のデータは未解析です。'],
          [/\bunsafe\b/, 'UNSAFE', 'unsafeコードの記述があります。'],
          [/\\[uU][0-9a-fA-F]{4}/, 'ESCAPED', '名前の一部が文字コードで書かれています。']
        ];
        for (const [pattern,id,reason] of rules) {
          const index = code.search(pattern);
          if (index >= 0) note(id, reason, {
            line: 1 + (code.slice(0,index).match(/\r\n|[\n\r\u2028\u2029]/g)?.length ?? 0)
          });
        }
      }
    }
    const binary = /\.(dll|exe|com|scr|sys|ocx|cpl|so|dylib|bundle|winmd)$/.test(path) || item.binary;
    if (binary) {
      note('BINARY', '実行形式の候補です。動作の全体は確認できません。');
      if (item.native && dataType.test(path))
        note('FORMAT_CONFLICT', 'データ用の拡張子ですが、中身は' + item.native + 'の実行形式です。', {severity:'danger'});
    } else if (item.mismatch) note('MAGIC', '拡張子と中身の形式が一致しません。');
    const launchable = /\.(?:exe|com|scr|bat|cmd|ps1|psm1|vbs|vbe|wsf|wsh|hta|sh|command|lnk|scf|url|reg|msi|jar)$/;
    if (launchable.test(path)) {
      if (!binary) note('SHELL', '開くと端末で処理が動く形式のファイルです。');
      if (dataType.test(path.replace(launchable, ''))) note('DOUBLE_EXT', 'データに見える名前ですが、実行できる形式です。');
    }
    const folders = path.split('/').slice(0, -1);
    if (path.split('/').some(part => part.startsWith('.')) || folders.some(part => part.endsWith('~')))
      note('HIDDEN', 'Unityや端末の一覧で表示されない場所にあります。');
    if ((isScript || binary) && folders.some(part => /^[!~#]/.test(part)))
      note('ORDER', '一覧の先頭に並ぶ名前のフォルダーにコードがあります。');
    if (/\.(txt|md|json|xml|csv|ya?ml)$/.test(path) && hasBody && !binary && item.notText)
      note('TEXT_BINARY', 'テキスト用の拡張子ですが、文字として読めません。');
    if (/\.(prefab|unity|asset|controller|playable)$/.test(path) && text) {
      if (/^[ \t]*(?:- )?m_MethodName:[ \t]*\S/m.test(text)) note('EVENT', '操作時に呼び出す処理が設定されています。');
      const missing = new Set(Array.from(text.matchAll(/\bm_Script:[ \t]*\{[^}\r\n]*\bguid:[ \t]*([0-9a-f]{32})/gi), m => m[1].toLowerCase())
        .filter(id => !id.startsWith('0000000000000000') && !entries.has(id)));
      if (missing.size) note('SCRIPT_REF', 'パッケージに含まれないスクリプトへの参照が ' + missing.size + ' 件あります。');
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
      !Object.hasOwn(item.files, 'preview.png') && !findings.length && !item.legacy && !item.ignored;
    if (item.legacy) note('LEGACY', '古いUnityの形式です。管理情報の一部は未解析です。');
    if (item.ignored) note('EXTRA', 'Unityが使わない付随データがあります。内容は確認していません。');
    if (!checked && !findings.length) note('UNSUPPORTED', 'データ形式または管理情報に未確認の項目があります。');
    return {guid:item.guid, path:item.path, files:item.files, findings, checked};
  };
  const dataType = /\.(txt|md|json|xml|csv|ya?ml|pdf|png|jpe?g|gif|bmp|tga|tiff?|psd|exr|hdr|svg|wav|mp3|ogg|aiff?|flac|mp4|mov|webm|fbx|obj|blend|anim|controller|mat|prefab|asset|unity|shader|cginc|hlsl|ttf|otf)$/;
  // Only formats with a fixed signature are compared.
  const signatures = {png:['89504e470d0a1a0a'], jpg:['ffd8ff'], jpeg:['ffd8ff'], gif:['474946383761','474946383961'],
    bmp:['424d'], psd:['38425053'], exr:['762f3101'], wav:['52494646','52463634'], ogg:['4f676753'], flac:['664c6143','494433'],
    tif:['49492a00','4d4d002a'], tiff:['49492a00','4d4d002a'], webm:['1a45dfa3']};
  const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  function nativeFormat(bytes) {
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    if (bytes.length >= 64 && bytes[0] === 77 && bytes[1] === 90) {
      const offset = data.getUint32(60, true);
      if (offset >= 64 && offset + 24 <= bytes.length && data.getUint32(offset, true) === 0x4550 &&
          data.getUint16(offset + 6, true) > 0) return 'Windows';
    }
    if (bytes.length >= 52 && hex(bytes.subarray(0, 4)) === '7f454c46' && [1,2].includes(bytes[4]) &&
        [1,2].includes(bytes[5]) && bytes[6] === 1) return 'Linux・Android';
    if (bytes.length >= 28 && ['cefaedfe','cffaedfe'].includes(hex(bytes.subarray(0, 4))) &&
        data.getUint32(12, true) >= 1 && data.getUint32(12, true) <= 12) return 'macOS・iOS';
  }
  const started = Date.now();
  const signal = AbortSignal.any([...(cancel ? [cancel] : []), AbortSignal.timeout(60000)]);
  signal.throwIfAborted();
  // Hash and parse one immutable byte sequence, including for file-backed CLI blobs.
  const snapshot = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', snapshot);
  const sha256 = hex(new Uint8Array(digest));
  signal.throwIfAborted();
  let textBudget = 8 * MiB, peBudget = 24 * MiB;
  const entries = new Map();
  const paths = new Set();
  const assemblies = new Set();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  const invalid = () => { throw Error('破損または未対応のUnityPackage形式です。'); };
  let expanded = 0, consumed = 0, count = 0, zeros = 0, extended = false;
  const ignored = [];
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
      if (!h.some(Boolean)) { if (extended) invalid(); zeros++; continue; }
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
      // PAX records may carry ownership or times. Overrides of names or sizes could be read differently by Unity.
      if (h[156] === 120) {
        if (extended || !size || size > 65535 || !/^(?:[a-f0-9]{32}\/)?PaxHeaders?(?:\.\d+)?\//i.test(name)) invalid();
        const records = await read(size);
        for (let at = 0; at < size;) {
          const space = records.indexOf(32, at);
          const digits = space < 0 ? '' : decoder.decode(records.subarray(at, space));
          const end = at + Number(digits);
          const equals = records.indexOf(61, space);
          // Attribute values may be binary. Only the key decides whether the record is harmless.
          if (!/^[1-9]\d{0,4}$/.test(digits) || end > size || equals < 0 || equals >= end || records[end - 1] !== 10 ||
              !/^(?:[ug]id|[ug]name|[mac]time|SCHILY\.(?:dev|ino|nlink)|LIBARCHIVE\.creationtime|(?:SCHILY|LIBARCHIVE)\.xattr\.[\w.#-]+)$/.test(
                decoder.decode(records.subarray(space + 1, equals)))) invalid();
          at = end;
        }
        await read((512 - size % 512) % 512, false);
        extended = true;
        continue;
      }
      extended = false;
      if (h[156] === 53 && !size && /^([a-f0-9]{32}\/?)?$/i.test(name)) continue;
      if (![0, 48].includes(h[156])) invalid();
      // macOS sidecars and the store icon are not imported. Accept only their own formats and keep the result at caution.
      const sidecar = /^(?:\._\.|\._([a-f0-9]{32})|([a-f0-9]{32})\/\._(?:pathname|asset|asset\.meta|metaData|preview\.png))$/i.exec(name);
      if (sidecar || name === '.icon.png') {
        if (size < 8 || size > (sidecar ? 65536 : MiB)) invalid();
        const head = hex((await read(size)).subarray(0, 8));
        if (!head.startsWith(sidecar ? '00051607' : '89504e470d0a1a0a')) invalid();
        await read((512 - size % 512) % 512, false);
        ignored.push((sidecar?.[1] ?? sidecar?.[2])?.toLowerCase());
        continue;
      }
      const match = /^([a-f0-9]{32})\/(pathname|asset|asset\.meta|metaData|preview\.png)$/i.exec(name);
      if (!match) invalid();
      const [, guid, kind] = match.map(s => s.toLowerCase());
      const item = entries.get(guid) ?? {guid, files: {}};
      if (Object.hasOwn(item.files, kind)) invalid();
      entries.set(guid, item);
      item.files[kind] = size;
      if (kind === 'pathname') {
        if (!size || size > 2048) invalid();
        // Older exports add one line holding 00 or a hash after the path.
        const lines = /^([^\r\n]*)(?:\r?\n(00|[a-f0-9]{32})?)?$/.exec(decoder.decode(await read(size)));
        if (!lines) invalid();
        const path = lines[1];
        if (lines[2]) item.legacy = true;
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
          item.head = hex(bytes.subarray(0, 8));
          item.mz = item.head.startsWith('4d5a');
          item.native = nativeFormat(bytes);
          item.binary = item.mz || item.head.startsWith('7f454c46') || item.native !== undefined;
          item.notText = capture && text === undefined;
          item.source = text;
          if (analyze) item.bytes = image ?? (capture ? bytes : undefined);
        } else {
          item.meta = text;
          item.metaSkip = skip;
          item.folder = /^folderAsset:[ \t]*yes[ \t]*$/m.test(text ?? '');
          item.plugin = /^PluginImporter:/m.test(text ?? '');
        }
      } else {
        if (kind === 'metadata') item.legacy = true;
        await read(size, false);
      }
      await read((512 - size % 512) % 512, false);
    }
    if (!entries.size || paths.size !== entries.size) invalid();
    for (const guid of new Set(ignored)) {
      const item = guid ? entries.get(guid) : entries.values().next().value;
      if (!item) invalid();
      item.ignored = true;
    }
    signal.throwIfAborted();
    for (const item of entries.values()) {
      const magic = Object.hasOwn(item.files, 'asset') && item.files.asset ?
        signatures[/\.([a-z]+)$/i.exec(item.path)?.[1].toLowerCase()] : null;
      item.mismatch = !!magic && !magic.some(prefix => item.head.startsWith(prefix));
      if (/\.asmdef$/i.test(item.path)) {
        try {
          const name = JSON.parse(item.source).name;
          if (typeof name === 'string' && name) assemblies.add(name);
        } catch { /* reported in findingsFor */ }
      }
    }
    const assets = Array.from(entries.values(), findingsFor);
    // Spend the limited time on disguised files, programs and automatic code before ordinary scripts.
    const weight = {FORMAT_CONFLICT:64, BINARY:32, HOOK:16, PROCESS:8, DYNAMIC:8, NETWORK:8, ENCODED:4, ESCAPED:4, UNSAFE:4,
      SETTINGS:2, ENV:2, FILES:2, EDITOR:1};
    const score = asset => asset.findings.reduce((sum, f) => sum + (weight[f.id] ?? 0), 0);
    const ranked = assets.map(asset => [score(asset), asset]).sort((a, b) => b[0] - a[0]);
    let remaining = 128;
    for (const [, asset] of ranked) {
      const item = entries.get(asset.guid);
      const kind = item.binary || asset.findings.some(f => f.id === 'BINARY') ? 'pe' :
        asset.path.toLowerCase().endsWith('.cs') ? 'cs' : null;
      if (!kind) continue;
      asset.analysis = {status:'未解析', reason:'詳細解析はWindows版のみです。'};
      if (kind === 'pe' && !item.mz) {
        asset.analysis.reason = 'Windowsの実行形式（PE）以外は詳細解析の対象外です。';
        continue;
      }
      if (!analyze) continue;
      // Leave time to return the shared findings when detailed analysis is slow.
      if (Date.now() - started > 40000) {
        asset.analysis.reason = '詳細解析の時間上限に達しました。';
        continue;
      }
      if (!item.bytes || remaining-- <= 0) {
        asset.analysis.reason = item.bytes ? '詳細解析の件数上限（128件）に達しました。' : '容量の上限を超えたか、本体がありません。';
        continue;
      }
      try {
        signal.throwIfAborted();
        asset.analysis = await analyze(kind, item.bytes);
        for (const finding of asset.analysis.findings ?? []) asset.findings.push(finding);
        delete asset.analysis.findings;
      } catch {
        cancel?.throwIfAborted();
        asset.analysis = {status:'失敗', reason:'詳細解析を完了できませんでした。'};
      }
    }
    cancel?.throwIfAborted();
    // One count per asset even if both metadata and detailed analysis are missing.
    const missing = new Set(['NO_TEXT','NO_META_TEXT','META','MISSING','UNSUPPORTED','INVALID_CONFIG',
      'UNRESOLVED','UNRESOLVED_CALL','SYNTAX','TEXT_BINARY','SHELL','LIMIT','LEGACY','EXTRA','MAGIC']);
    for (const asset of assets) {
      asset.incomplete = !!(asset.analysis && asset.analysis.status !== '部分解析') ||
        asset.findings.some(f => missing.has(f.id));
    }
    const complete = assets.every(a => a.checked && !a.incomplete);
    const danger = assets.some(a => a.findings.some(f => f.severity === 'danger'));
    const flagged = assets.filter(a => a.findings.length).length;
    const countRule = (...ids) => assets.filter(a => a.findings.some(f => ids.includes(f.id))).length;
    const scripts = countRule('CS');
    const coverage = {
      scripts, scriptsRead: assets.filter(a => /\.cs$/i.test(a.path) && !a.findings.some(f => f.id === 'NO_TEXT')).length,
      metadataSkipped: countRule('META','NO_META_TEXT'),
      binaryCandidates: countRule('BINARY')
    };
    const used = new Set(assets.flatMap(a => a.findings.map(f => f.id)));
    const details = Object.fromEntries(Object.entries(ruleInfo).filter(([id]) => used.has(id))
      .map(([id, [confidence, condition, impact, limitation]]) => [id, {confidence, condition, impact, limitation}]));
    return {
      schema: 2, engine: 'portable-2' + (analyze ? '+windows-2' : ''), rules: 'rules-2', policy: 'data-1', database: null,
      sha256, flagged, coverage, ruleInfo: details, assets,
      inspection: {inputBytes:file.size, expandedBytes:expanded, tarEntries:count,
        incomplete:assets.filter(a => a.incomplete).length,
        detailed:assets.filter(a => a.analysis?.status === '部分解析').length,
        failed:assets.filter(a => a.analysis?.status === '失敗').length,
        skipped:assets.filter(a => a.analysis?.status === '未解析').length},
      verdict: danger ? '危険' : complete ? '問題未検出' : '注意', complete,
      limitations: '問題未検出は対応するテキストとフォルダーのみです。実際の動作や外部依存は保証できません。'
    };
  } catch (error) {
    if (cancel?.aborted) throw Error('検査を中止しました。最初から検査し直せます。');
    if (signal.aborted) throw Error('制限時間を超えました。');
    // Decoder and decompressor messages are not useful to the operator.
    if (!/[ぁ-ん]/.test(error.message)) invalid();
    throw error;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

if (typeof module !== 'undefined') module.exports = inventory;
