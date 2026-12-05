// Recortar un tramo de un vídeo MP4 / MOV (los que graban los móviles) SIN volver a codificarlo.
//
// En lugar de comprimir, se lee el índice del vídeo (la caja «moov», que dice dónde está cada fotograma
// dentro del archivo) y se copian tal cual los fotogramas del tramo elegido. Así el recorte:
//   - tiene exactamente la misma calidad que el original (no se comprime ni se divide),
//   - se prepara en un momento aunque el vídeo dure muchos minutos (no hay que reproducirlo),
//   - no carga el vídeo entero en memoria (solo se leen el índice y los trozos del tramo).
// El tramo empieza siempre en un fotograma clave (los que se ven sin depender de los anteriores), así que
// el inicio puede quedar un poco antes de lo marcado. Los datos de ubicación del vídeo (GPS) no se copian.

const MB = 1024 * 1024;
const TWO32 = 4294967296;

// Límites (las pruebas automáticas pueden cambiarlos con window.__videoLimits)
export function videoLimits() {
  const override = typeof window !== 'undefined' ? (window as any).__videoLimits || {} : {};
  return {
    maxClipSeconds: 30,      // el tramo dura como mucho 30 segundos
    maxClipBytes: 40 * MB,   // Cloudinary (plan gratuito) solo prepara la versión que se ve en todos los dispositivos hasta 40 MB
    maxUploadBytes: 95 * MB, // y no admite archivos de más de 100 MB
    chunkBytes: 6 * MB,      // la subida por trozos exige trozos de al menos 5 MB (salvo el último)
    chunkThreshold: 20 * MB, // a partir de aquí se sube por trozos (si se corta, solo se repite un trozo)
    ...override,
  };
}
export type VideoLimits = ReturnType<typeof videoLimits>;

export class CancelledError extends Error {
  constructor() { super('Subida cancelada.'); this.name = 'CancelledError'; }
}
export type CancelToken = { cancelled: boolean; abort?: (() => void) | null };

type Track = {
  kind: 'video' | 'audio';
  timescale: number;
  tkhd: Uint8Array; mdhd: Uint8Array; hdlr: Uint8Array; // contenido de la caja (sin la cabecera)
  minfBoxes: Uint8Array[];                              // vmhd/smhd, hdlr, dinf: cajas completas que se copian
  stsd: Uint8Array;                                     // descripción del códec: caja completa, se copia tal cual
  n: number;
  offset: Float64Array; size: Uint32Array; dts: Float64Array; dur: Uint32Array;
  cto: Int32Array | null; sync: Uint8Array | null; sdi: Uint32Array;
  bytesBefore: Float64Array; // bytesBefore[i] = suma de los tamaños de las muestras 0..i-1
  maxCto: number;
  delay: number;      // segundos vacíos al principio (lista de edición)
  mediaStart: number; // instante interno de la pista que se ve en el segundo `delay`
};

export type TrimSource = {
  size: number;
  duration: number;            // segundos
  container: 'mov' | 'mp4';
  codec: string;               // p. ej. hvc1 (HEVC de iPhone) o avc1 (H.264)
  hasAudio: boolean;
  keyframes: number[];         // segundos en los que hay un fotograma clave
  ftyp: Uint8Array | null; mvhd: Uint8Array; movieTimescale: number;
  video: Track; audio: Track | null;
  keys: { t: number; i: number }[];
};

export type ClipPlan = {
  start: number; end: number;   // segundos del vídeo original
  bytes: number;                // tamaño aproximado del recorte
  limitedBy: 'time' | 'size' | null;
  v: [number, number];          // primera y última muestra de vídeo
  a: [number, number] | null;   // primera y última muestra de sonido
};

// ---------- Lectura de cajas ----------

type Box = { type: string; start: number; body: number; end: number };
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const str4 = (b: Uint8Array, p: number) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);

function children(b: Uint8Array, from: number, to: number): Box[] {
  const dv = view(b);
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to) {
    let size = dv.getUint32(p);
    let body = p + 8;
    const type = str4(b, p + 4);
    if (size === 1) {
      if (p + 16 > to) break;
      size = dv.getUint32(p + 8) * TWO32 + dv.getUint32(p + 12);
      body = p + 16;
    } else if (size === 0) size = to - p;
    if (size < body - p || p + size > to) break;
    out.push({ type, start: p, body, end: p + size });
    p += size;
  }
  return out;
}
const kids = (b: Uint8Array, box: Box) => children(b, box.body, box.end);
const find = (list: Box[], type: string) => list.find(x => x.type === type);

async function readBytes(file: Blob, start: number, length: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, start + length).arrayBuffer());
}

const pres = (t: Track, i: number) => t.delay + (t.dts[i] + (t.cto ? t.cto[i] : 0) - t.mediaStart) / t.timescale;
const dec = (t: Track, i: number) => t.delay + (t.dts[i] - t.mediaStart) / t.timescale;

// Primer índice con arr[i] >= x (arr ordenado de menor a mayor)
function lowerBound(arr: Float64Array, n: number, x: number) {
  let lo = 0, hi = n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

function parseTrack(m: Uint8Array, trak: Box, movieTimescale: number): Track | null {
  const tk = kids(m, trak);
  const tkhd = find(tk, 'tkhd'), mdia = find(tk, 'mdia');
  if (!tkhd || !mdia) return null;
  const md = kids(m, mdia);
  const mdhd = find(md, 'mdhd'), hdlr = find(md, 'hdlr'), minf = find(md, 'minf');
  if (!mdhd || !hdlr || !minf) return null;
  const handler = str4(m, hdlr.body + 8);
  const kind = handler === 'vide' ? 'video' : handler === 'soun' ? 'audio' : null;
  if (!kind) return null;
  const dv = view(m);
  const timescale = m[mdhd.body] === 1 ? dv.getUint32(mdhd.body + 20) : dv.getUint32(mdhd.body + 12);
  if (!timescale) return null;
  const mi = kids(m, minf);
  const stbl = find(mi, 'stbl');
  if (!stbl) return null;
  const st = kids(m, stbl);
  const stsd = find(st, 'stsd'), stts = find(st, 'stts'), stsz = find(st, 'stsz'), stsc = find(st, 'stsc');
  const stco = find(st, 'stco') || find(st, 'co64');
  if (!stsd || !stts || !stsz || !stsc || !stco) return null; // stz2 u otras variantes raras: no se recortan

  // Tamaños
  const fixed = dv.getUint32(stsz.body + 4);
  const n = dv.getUint32(stsz.body + 8);
  if (!n) return null;
  const size = new Uint32Array(n);
  for (let i = 0; i < n; i++) size[i] = fixed || dv.getUint32(stsz.body + 12 + 4 * i);

  // Tiempos de decodificación y duraciones
  const dts = new Float64Array(n), dur = new Uint32Array(n);
  {
    const count = dv.getUint32(stts.body + 4);
    let i = 0, t = 0, delta = 0;
    for (let e = 0; e < count && i < n; e++) {
      const c = dv.getUint32(stts.body + 8 + 8 * e);
      delta = dv.getUint32(stts.body + 12 + 8 * e);
      for (let k = 0; k < c && i < n; k++, i++) { dts[i] = t; dur[i] = delta; t += delta; }
    }
    for (; i < n; i++) { dts[i] = t; dur[i] = delta; t += delta; }
  }

  // Desfase entre decodificar y mostrar (vídeos con fotogramas B)
  let cto: Int32Array | null = null, maxCto = 0;
  const ctts = find(st, 'ctts');
  if (ctts) {
    cto = new Int32Array(n);
    const count = dv.getUint32(ctts.body + 4);
    let i = 0;
    for (let e = 0; e < count && i < n; e++) {
      const c = dv.getUint32(ctts.body + 8 + 8 * e);
      const off = dv.getInt32(ctts.body + 12 + 8 * e);
      for (let k = 0; k < c && i < n; k++, i++) cto[i] = off;
    }
    for (let i2 = 0; i2 < n; i2++) maxCto = Math.max(maxCto, Math.abs(cto[i2]));
  }

  // Fotogramas clave (si no hay lista, todos lo son)
  let sync: Uint8Array | null = null;
  const stss = find(st, 'stss');
  if (stss) {
    sync = new Uint8Array(n);
    const count = dv.getUint32(stss.body + 4);
    for (let e = 0; e < count; e++) {
      const num = dv.getUint32(stss.body + 8 + 4 * e);
      if (num >= 1 && num <= n) sync[num - 1] = 1;
    }
  }

  // Dónde está cada muestra dentro del archivo
  const chunkCount = dv.getUint32(stco.body + 4);
  const chunkOffset = (c: number) => stco.type === 'co64'
    ? dv.getUint32(stco.body + 8 + 8 * c) * TWO32 + dv.getUint32(stco.body + 12 + 8 * c)
    : dv.getUint32(stco.body + 8 + 4 * c);
  const offset = new Float64Array(n), sdi = new Uint32Array(n);
  const stscCount = dv.getUint32(stsc.body + 4);
  let s = 0;
  for (let e = 0; e < stscCount && s < n; e++) {
    const first = dv.getUint32(stsc.body + 8 + 12 * e);
    const perChunk = dv.getUint32(stsc.body + 12 + 12 * e);
    const desc = dv.getUint32(stsc.body + 16 + 12 * e);
    const next = e + 1 < stscCount ? dv.getUint32(stsc.body + 8 + 12 * (e + 1)) : chunkCount + 1;
    for (let c = first; c < next && c <= chunkCount && s < n; c++) {
      let off = chunkOffset(c - 1);
      for (let k = 0; k < perChunk && s < n; k++, s++) { offset[s] = off; sdi[s] = desc; off += size[s]; }
    }
  }
  if (s < n) return null; // índice incompleto

  const bytesBefore = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) bytesBefore[i + 1] = bytesBefore[i] + size[i];

  // Lista de edición: hueco inicial y primer instante que se ve
  let delay = 0, mediaStart = 0;
  const edts = find(tk, 'edts');
  const elst = edts ? find(kids(m, edts), 'elst') : undefined;
  if (elst) {
    const v1 = m[elst.body] === 1;
    const count = dv.getUint32(elst.body + 4);
    const step = v1 ? 20 : 12;
    for (let e = 0; e < count; e++) {
      const p = elst.body + 8 + step * e;
      const seg = v1 ? dv.getUint32(p) * TWO32 + dv.getUint32(p + 4) : dv.getUint32(p);
      const mt = v1 ? dv.getInt32(p + 8) * TWO32 + dv.getUint32(p + 12) : dv.getInt32(p + 4);
      if (mt === -1) { delay += seg / movieTimescale; continue; }
      mediaStart = mt;
      break;
    }
  }

  return {
    kind, timescale,
    tkhd: m.slice(tkhd.body, tkhd.end), mdhd: m.slice(mdhd.body, mdhd.end), hdlr: m.slice(hdlr.body, hdlr.end),
    minfBoxes: mi.filter(b => b.type !== 'stbl').map(b => m.slice(b.start, b.end)),
    stsd: m.slice(stsd.start, stsd.end),
    n, offset, size, dts, dur, cto, sync, sdi, bytesBefore, maxCto, delay, mediaStart,
  };
}

// Lee el índice del vídeo. null = no es un MP4/MOV que se pueda recortar así (p. ej. WebM o vídeo fragmentado).
export async function readTrimSource(file: Blob): Promise<TrimSource | null> {
  try {
    let p = 0;
    let ftyp: Uint8Array | null = null, moov: Uint8Array | null = null;
    for (let guard = 0; p + 8 <= file.size && guard < 5000; guard++) {
      const h = await readBytes(file, p, 16);
      const dv = view(h);
      let size = dv.getUint32(0);
      const type = str4(h, 4);
      if (!/^[\x20-\x7e]{4}$/.test(type)) return null; // no es un MP4/MOV
      if (size === 1) size = dv.getUint32(8) * TWO32 + dv.getUint32(12);
      else if (size === 0) size = file.size - p;
      if (size < 8 || p + size > file.size) break; // archivo cortado
      if (type === 'ftyp' && size <= 4096) ftyp = await readBytes(file, p, size);
      if (type === 'moov') {
        if (size > 200 * MB) return null;
        moov = await readBytes(file, p, size);
        break;
      }
      p += size;
    }
    if (!moov) return null;
    return parseMoov(moov, ftyp, file.size);
  } catch {
    return null;
  }
}

function parseMoov(m: Uint8Array, ftyp: Uint8Array | null, fileSize: number): TrimSource | null {
  const top = children(m, 0, m.length)[0];
  if (!top || top.type !== 'moov') return null;
  const mk = kids(m, top);
  const mvhdBox = find(mk, 'mvhd');
  if (!mvhdBox || find(mk, 'mvex')) return null; // vídeo fragmentado: no tiene un índice único
  const mvhd = m.slice(mvhdBox.body, mvhdBox.end);
  const movieTimescale = mvhd[0] === 1 ? view(mvhd).getUint32(20) : view(mvhd).getUint32(12);
  if (!movieTimescale) return null;
  const tracks = mk.filter(b => b.type === 'trak').map(b => parseTrack(m, b, movieTimescale)).filter(Boolean) as Track[];
  const video = tracks.find(t => t.kind === 'video');
  if (!video) return null;
  const audio = tracks.find(t => t.kind === 'audio') || null;

  const keys: { t: number; i: number }[] = [];
  let duration = 0;
  for (let i = 0; i < video.n; i++) {
    const t = pres(video, i);
    duration = Math.max(duration, t + video.dur[i] / video.timescale);
    if (!video.sync || video.sync[i]) keys.push({ t, i });
  }
  if (!keys.length) return null;
  keys.sort((x, y) => x.t - y.t);
  const brand = ftyp && ftyp.length >= 12 ? str4(ftyp, 8) : 'qt  ';
  return {
    size: fileSize, duration,
    container: brand === 'qt  ' ? 'mov' : 'mp4',
    codec: str4(video.stsd, 20),
    hasAudio: !!audio,
    keyframes: keys.map(k => k.t),
    ftyp, mvhd, movieTimescale, video, audio, keys,
  };
}

// ---------- Elegir el tramo ----------

function rangeFor(src: TrimSource, k: number, start: number, end: number) {
  const v = src.video;
  const ctoMax = v.maxCto / v.timescale;
  let last = k;
  for (let i = k; i < v.n; i++) {
    if (dec(v, i) >= end + ctoMax) break;
    if (pres(v, i) < end - 1e-6) last = i;
  }
  let samples = last - k + 1;
  let bytes = v.bytesBefore[last + 1] - v.bytesBefore[k];
  let a: [number, number] | null = null;
  const au = src.audio;
  if (au) {
    const m0 = au.mediaStart + (start - au.delay) * au.timescale;
    const m1 = au.mediaStart + (end - au.delay) * au.timescale;
    let first = lowerBound(au.dts, au.n, m0);
    if (first > 0 && au.dts[first - 1] + au.dur[first - 1] > m0) first--;
    const lastA = lowerBound(au.dts, au.n, m1) - 1;
    if (first <= lastA) {
      a = [first, lastA];
      samples += lastA - first + 1;
      bytes += au.bytesBefore[lastA + 1] - au.bytesBefore[first];
    }
  }
  const header = 4096 + (src.ftyp?.length || 0) + v.stsd.length + (au?.stsd.length || 0) + 24 * samples;
  return { v: [k, last] as [number, number], a, bytes: bytes + header };
}

// Ajusta lo que se pide a un tramo que se puede recortar: empieza en un fotograma clave,
// dura como mucho maxClipSeconds y no pesa más de maxClipBytes.
export function planClip(src: TrimSource, wantStart: number, wantEnd: number, limits: VideoLimits = videoLimits()): ClipPlan {
  const keys = src.keys;
  let lo = 0, hi = keys.length - 1, kk = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (keys[mid].t <= wantStart + 1e-3) { kk = mid; lo = mid + 1; } else hi = mid - 1; }
  const key = keys[kk];
  const start = Math.max(0, key.t);
  let limitedBy: ClipPlan['limitedBy'] = null;
  let end = Math.min(wantEnd, src.duration);
  if (end > start + limits.maxClipSeconds) { end = start + limits.maxClipSeconds; limitedBy = 'time'; }
  if (end < start + 0.5) end = Math.min(src.duration, start + 0.5);
  let r = rangeFor(src, key.i, start, end);
  if (r.bytes > limits.maxClipBytes) {
    // El tramo pesa demasiado: se acorta hasta que quepa
    let ok = start + 0.2, bad = end;
    for (let it = 0; it < 30 && bad - ok > 0.01; it++) {
      const mid = (ok + bad) / 2;
      if (rangeFor(src, key.i, start, mid).bytes <= limits.maxClipBytes) ok = mid; else bad = mid;
    }
    end = ok;
    r = rangeFor(src, key.i, start, end);
    limitedBy = 'size';
  }
  return { start, end, bytes: r.bytes, limitedBy, v: r.v, a: r.a };
}

// ---------- Escribir el recorte ----------

class Writer {
  buf = new Uint8Array(4096);
  dv = new DataView(this.buf.buffer);
  len = 0;
  private grow(n: number) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
    this.dv = new DataView(next.buffer);
  }
  u8(v: number) { this.grow(1); this.dv.setUint8(this.len, v); this.len += 1; return this; }
  u16(v: number) { this.grow(2); this.dv.setUint16(this.len, v); this.len += 2; return this; }
  u32(v: number) { this.grow(4); this.dv.setUint32(this.len, v >>> 0); this.len += 4; return this; }
  i32(v: number) { this.grow(4); this.dv.setInt32(this.len, v); this.len += 4; return this; }
  u64(v: number) { this.u32(Math.floor(v / TWO32)); return this.u32(v % TWO32); }
  str(s: string) { for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i)); return this; }
  bytes(b: Uint8Array) { this.grow(b.length); this.buf.set(b, this.len); this.len += b.length; return this; }
  box(type: string, fill: () => void) {
    const start = this.len;
    this.u32(0).str(type);
    fill();
    this.dv.setUint32(start, this.len - start);
    return this;
  }
  full(type: string, version: number, flags: number, fill: () => void) {
    return this.box(type, () => { this.u32(((version & 0xff) << 24) | (flags & 0xffffff)); fill(); });
  }
  done() { return this.buf.slice(0, this.len); }
}

// Cambia la duración guardada en mvhd / tkhd / mdhd (versión 0: 32 bits, versión 1: 64 bits)
function withDuration(body: Uint8Array, at0: number, at1: number, value: number) {
  const out = body.slice();
  const dv = view(out);
  const v = Math.max(0, Math.round(value));
  if (out[0] === 1) { dv.setUint32(at1, Math.floor(v / TWO32)); dv.setUint32(at1 + 4, v % TWO32); }
  else dv.setUint32(at0, Math.min(v, 0xffffffff));
  return out;
}

type Placed = { chunks: number[]; counts: number[]; sdis: number[] };
type Edit = { seg: number; mediaTime: number };

function writeTrak(w: Writer, t: Track, from: number, to: number, placed: Placed, base: number, co64: boolean, edits: Edit[]) {
  const segTotal = edits.reduce((acc, e) => acc + e.seg, 0);
  const mediaDur = t.dts[to] + t.dur[to] - t.dts[from];
  w.box('trak', () => {
    w.box('tkhd', () => w.bytes(withDuration(t.tkhd, 20, 28, segTotal)));
    w.box('edts', () => w.full('elst', 0, 0, () => {
      w.u32(edits.length);
      edits.forEach(e => { w.u32(e.seg); w.i32(e.mediaTime); w.u32(0x00010000); });
    }));
    w.box('mdia', () => {
      w.box('mdhd', () => w.bytes(withDuration(t.mdhd, 16, 24, mediaDur)));
      w.box('hdlr', () => w.bytes(t.hdlr));
      w.box('minf', () => {
        t.minfBoxes.forEach(b => w.bytes(b));
        if (!t.minfBoxes.some(b => str4(b, 4) === 'dinf')) {
          w.box('dinf', () => w.full('dref', 0, 0, () => { w.u32(1); w.full('url ', 0, 1, () => {}); }));
        }
        w.box('stbl', () => {
          w.bytes(t.stsd);
          // stts: duraciones (agrupadas)
          const runs: [number, number][] = [];
          for (let i = from; i <= to; i++) {
            const last = runs[runs.length - 1];
            if (last && last[1] === t.dur[i]) last[0]++; else runs.push([1, t.dur[i]]);
          }
          w.full('stts', 0, 0, () => { w.u32(runs.length); runs.forEach(([c, d]) => { w.u32(c); w.u32(d); }); });
          if (t.cto) {
            const cto = t.cto;
            const offs: [number, number][] = [];
            let negative = false;
            for (let i = from; i <= to; i++) {
              if (cto[i] < 0) negative = true;
              const last = offs[offs.length - 1];
              if (last && last[1] === cto[i]) last[0]++; else offs.push([1, cto[i]]);
            }
            w.full('ctts', negative ? 1 : 0, 0, () => { w.u32(offs.length); offs.forEach(([c, o]) => { w.u32(c); w.i32(o); }); });
          }
          if (t.sync) {
            const sync = t.sync;
            const nums: number[] = [];
            for (let i = from; i <= to; i++) if (sync[i]) nums.push(i - from + 1);
            w.full('stss', 0, 0, () => { w.u32(nums.length); nums.forEach(x => w.u32(x)); });
          }
          w.full('stsz', 0, 0, () => { w.u32(0); w.u32(to - from + 1); for (let i = from; i <= to; i++) w.u32(t.size[i]); });
          const stsc: [number, number, number][] = [];
          placed.counts.forEach((c, idx) => {
            const last = stsc[stsc.length - 1];
            if (!last || last[1] !== c || last[2] !== placed.sdis[idx]) stsc.push([idx + 1, c, placed.sdis[idx]]);
          });
          w.full('stsc', 0, 0, () => { w.u32(stsc.length); stsc.forEach(([f, c, d]) => { w.u32(f); w.u32(c); w.u32(d); }); });
          if (co64) w.full('co64', 0, 0, () => { w.u32(placed.chunks.length); placed.chunks.forEach(o => w.u64(base + o)); });
          else w.full('stco', 0, 0, () => { w.u32(placed.chunks.length); placed.chunks.forEach(o => w.u32(base + o)); });
        });
      });
    });
  });
}

const baseName = (name: string) => (name || 'video').replace(/\.[A-Za-z0-9]+$/, '').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'video';

// Monta el archivo del tramo: índice nuevo + los mismos bytes del original (trozos del archivo, sin copiarlos a memoria)
export function buildClip(src: TrimSource, plan: ClipPlan, file: Blob, fileName: string): { blob: Blob; name: string } {
  const v = src.video, au = plan.a ? src.audio : null;
  const pv: Placed = { chunks: [], counts: [], sdis: [] };
  const pa: Placed = { chunks: [], counts: [], sdis: [] };
  const slices: [number, number][] = [];
  let pos = 0;
  let prev: Placed | null = null;
  const place = (t: Track, p: Placed, i: number) => {
    if (prev !== p || p.sdis[p.sdis.length - 1] !== t.sdi[i]) { p.chunks.push(pos); p.counts.push(0); p.sdis.push(t.sdi[i]); }
    p.counts[p.counts.length - 1]++;
    const s = t.offset[i], e = s + t.size[i];
    const last = slices[slices.length - 1];
    if (last && last[1] === s) last[1] = e; else slices.push([s, e]);
    pos += t.size[i];
    prev = p;
  };
  // Se respeta el orden del archivo original (vídeo y sonido intercalados)
  let iv = plan.v[0], ia = plan.a ? plan.a[0] : 0;
  const endV = plan.v[1], endA = plan.a ? plan.a[1] : -1;
  while (iv <= endV || (au && ia <= endA)) {
    if (!au || ia > endA || (iv <= endV && v.offset[iv] <= au.offset[ia])) place(v, pv, iv++);
    else place(au, pa, ia++);
  }

  const T = src.movieTimescale;
  const seg = Math.max(1, Math.round((plan.end - plan.start) * T));
  const k = plan.v[0];
  const videoEdits: Edit[] = [{ seg, mediaTime: v.cto ? v.cto[k] : 0 }];
  let audioEdits: Edit[] = [];
  if (au && plan.a) {
    const m0 = au.mediaStart + (plan.start - au.delay) * au.timescale;
    const first = plan.a[0], last = plan.a[1];
    const mt = Math.round(m0 - au.dts[first]);
    const available = Math.round(((au.dts[last] + au.dur[last]) - m0) / au.timescale * T);
    if (mt >= 0) audioEdits = [{ seg: Math.max(1, Math.min(seg, available)), mediaTime: mt }];
    else {
      const gap = Math.round(-mt / au.timescale * T);
      audioEdits = [{ seg: gap, mediaTime: -1 }, { seg: Math.max(1, Math.min(seg - gap, available - gap)), mediaTime: 0 }];
    }
  }

  const ftyp = src.ftyp || (() => { const w = new Writer(); w.box('ftyp', () => { w.str('qt  ').u32(0).str('qt  '); }); return w.done(); })();
  const buildMoov = (base: number, co64: boolean) => {
    const w = new Writer();
    w.box('moov', () => {
      w.box('mvhd', () => w.bytes(withDuration(src.mvhd, 16, 24, seg)));
      writeTrak(w, v, plan.v[0], plan.v[1], pv, base, co64, videoEdits);
      if (au && plan.a) writeTrak(w, au, plan.a[0], plan.a[1], pa, base, co64, audioEdits);
    });
    return w.done();
  };
  const probe = buildMoov(0, false);
  const co64 = ftyp.length + probe.length + 8 + pos > 0xffffffff;
  const base = ftyp.length + (co64 ? buildMoov(0, true).length : probe.length) + 8;
  const moov = buildMoov(base, co64);
  if (8 + pos > 0xffffffff) throw new Error('El tramo es demasiado grande.');
  const mdatHeader = new Writer().u32(8 + pos).str('mdat').done();
  const ext = src.container;
  const blob = new Blob([ftyp, moov, mdatHeader, ...slices.map(([s, e]) => file.slice(s, e))] as BlobPart[], {
    type: ext === 'mov' ? 'video/quicktime' : 'video/mp4',
  });
  return { blob, name: `${baseName(fileName)}_recorte.${ext}` };
}

// ¿Hace falta elegir un tramo? (dura más de lo permitido o pesa demasiado para verse en todos los dispositivos)
export function needsTrim(src: TrimSource, limits: VideoLimits = videoLimits()) {
  return src.duration > limits.maxClipSeconds + 0.5 || src.size > limits.maxClipBytes;
}

// Duración de un vídeo que no es MP4/MOV (p. ej. WebM), preguntando al navegador. null = no se sabe.
export function probeDuration(file: Blob, timeoutMs = 10000): Promise<number | null> {
  return new Promise(resolve => {
    if (typeof document === 'undefined') { resolve(null); return; }
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.setAttribute('playsinline', '');
    let done = false;
    const finish = (d: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      try { v.load(); } catch {}
      resolve(d && isFinite(d) && d > 0 ? d : null);
    };
    v.onloadedmetadata = () => {
      // Los WebM grabados en el navegador no dicen su duración hasta que se busca el final
      if (!isFinite(v.duration)) { v.ontimeupdate = () => { if (isFinite(v.duration)) finish(v.duration); }; v.currentTime = 1e7; return; }
      finish(v.duration);
    };
    v.onerror = () => finish(null);
    const timer = setTimeout(() => finish(isFinite(v.duration) ? v.duration : null), timeoutMs);
    v.src = url;
  });
}

// 0:07 · 1:25 (redondeando al segundo)
export const clock = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
// «30 s» · «14,7 s»
export const seconds = (s: number) => `${s >= 9.95 ? Math.round(s) : s.toFixed(1).replace('.', ',')} s`;
