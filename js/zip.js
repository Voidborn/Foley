// Small ZIP reader and writer. Files are stored without compression.
const T = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = u => { let c = ~0; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
export function zip(files) { // [{name, data: ArrayBuffer | Uint8Array}] -> Blob
  const parts = [], dir = []; let off = 0; const d = new Date(), enc = new TextEncoder();
  const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
  for (const f of files) {
    const u = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data), nm = enc.encode(f.name), c = crc(u);
    const head = (sig, extra) => { const b = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0; const w2 = v => { b.setUint16(o, v, true); o += 2; }, w4 = v => { b.setUint32(o, v, true); o += 4; };
      w4(sig); if (extra) w2(20); w2(20); w2(0x800); w2(0); w2(time); w2(date); w4(c); w4(u.length); w4(u.length); w2(nm.length); w2(0); if (extra) { w2(0); w2(0); w2(0); w4(0); w4(off); } return b.buffer; };
    dir.push(head(0x02014b50, true), nm); parts.push(head(0x04034b50), nm, u); off += 30 + nm.length + u.length;
  }
  const size = dir.reduce((s, x) => s + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, e.buffer], { type: 'application/zip' });
}
export async function unzip(blob) { // -> Map(name -> ArrayBuffer)
  const b = await blob.arrayBuffer(), v = new DataView(b), out = new Map(); let e = b.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This is not a ZIP file.');
  let o = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i--;) {
    const m = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true), full = v.getUint32(o + 24, true), nl = v.getUint16(o + 28, true), at = v.getUint32(o + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(b, o + 46, nl)), s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    let d = b.slice(s, s + size);
    if (m === 8) d = await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    if (d.byteLength !== full) throw new Error('The ZIP file is damaged.');
    out.set(name, d); o += 46 + nl + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return out;
}
