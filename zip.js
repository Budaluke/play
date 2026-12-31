// Reads and writes zip files, so a kit is one file that any computer can open.
// Written without compression, because recorded sound barely shrinks.

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const JAN_1_1980 = 0x21;               // The earliest date a zip can hold.
const UTF8 = 0x800;

// files: [{ name, bytes }]
export function makeZip(files) {
  const parts = [];
  const index = [];
  let at = 0;
  for (const { name, bytes } of files) {
    const title = new TextEncoder().encode(name);
    const crc = crc32(bytes);
    const common = (view, start) => {
      view.setUint16(start, 20, true);            // Version needed.
      view.setUint16(start + 2, UTF8, true);
      view.setUint16(start + 8, JAN_1_1980, true);
      view.setUint32(start + 10, crc, true);
      view.setUint32(start + 14, bytes.length, true);
      view.setUint32(start + 18, bytes.length, true);
      view.setUint16(start + 22, title.length, true);
    };
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    common(head, 4);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    common(entry, 6);
    entry.setUint32(42, at, true);
    parts.push(new Uint8Array(head.buffer), title, bytes);
    index.push(new Uint8Array(entry.buffer), title);
    at += 30 + title.length + bytes.length;
  }
  const size = index.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let to = 0;
  for (const part of [...parts, ...index, new Uint8Array(end.buffer)]) {
    out.set(part, to);
    to += part.length;
  }
  return out;
}

async function inflate(bytes, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) throw new Error('That file unpacks to far too much.');
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let to = 0;
  for (const chunk of chunks) {
    out.set(chunk, to);
    to += chunk.length;
  }
  return out;
}

// Returns a Map of name -> bytes. Also reads zips that a Mac or Windows made
// again after someone unpacked one. limit: the most it may unpack to.
export async function readZip(bytes, limit = 300e6) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('That is not a zip file.');
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  let left = limit;
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('That zip file is damaged.');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const [nameLength, extra, comment] = [28, 30, 32].map((o) => view.getUint16(at + o, true));
    const head = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const from = head + 30 + view.getUint16(head + 26, true) + view.getUint16(head + 28, true);
    const packed = bytes.subarray(from, from + size);
    if (!name.endsWith('/') && !name.startsWith('__MACOSX/')) {
      if (method !== 0 && method !== 8) throw new Error('That zip file is packed in a way this cannot read.');
      const whole = method === 8 ? await inflate(packed, left) : packed;
      left -= whole.length;
      if (left < 0) throw new Error('That file unpacks to far too much.');
      files.set(name, whole);
    }
    at += 46 + nameLength + extra + comment;
  }
  return files;
}
