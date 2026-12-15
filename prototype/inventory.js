'use strict';

async function inventory(file, progress = () => {}, signal) {
  const MiB = 1024 ** 2;
  if (file.size > 128 * MiB) throw Error('入力上限は128 MiBです。');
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
      } else {
        await read(size, false);
      }
      await read((512 - size % 512) % 512, false);
    }
    if (!entries.size || paths.size !== entries.size) invalid();
    return {verdict: '未判定', assets: Array.from(entries.values())};
  } finally {
    await reader.cancel().catch(() => {});
  }
}

if (typeof module !== 'undefined') module.exports = inventory;
