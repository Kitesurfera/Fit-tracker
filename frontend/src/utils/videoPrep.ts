// Preparar vídeos de técnica pesados o largos antes de subirlos (solo web / PWA).
//
// - Hasta 2 minutos y que quepa en la nube (≈95 MB): se sube tal cual.
// - Pesa demasiado: se comprime en el propio móvil a 720p (unos 2,5 Mbps → un vídeo de 2 min ocupa ≈40 MB).
// - Dura más de 2 minutos (solo donde se permiten partes): se divide en partes iguales de 2 min como máximo,
//   que se guardan como varios vídeos del mismo ejercicio ("Parte 1 de 3"…).
//
// Cómo se comprime sin servidor: el vídeo se reproduce escondido y en silencio, cada fotograma se dibuja
// reducido en un <canvas> y MediaRecorder graba ese canvas. Funciona en Chrome, Safari (iPhone) y Firefox,
// pero tarda más o menos lo que dura el vídeo y el vídeo comprimido no lleva sonido (para corregir la técnica
// no hace falta). Si el navegador no puede, se sube el original cuando cabe o se explica qué hacer.

export type VideoInfo = { duration: number; width: number; height: number };
export type VideoStage = { stage: 'analyzing' | 'compressing' | 'uploading'; fraction: number; part: number; parts: number };
export type VideoPiece = { blob: Blob; name: string };
export type VideoPlan = { parts: number; compress: boolean; duration: number; piece: (index: number, onProgress: (f: number) => void) => Promise<VideoPiece>; close: () => void };
export type CancelToken = { cancelled: boolean; abort?: (() => void) | null };

const MB = 1024 * 1024;
const TARGET_BITRATE = 2_500_000;
const TARGET_SHORT_SIDE = 720;

// Límites (las pruebas automáticas pueden bajarlos con window.__videoLimits para no usar archivos enormes)
export function videoLimits() {
  const override = typeof window !== 'undefined' ? (window as any).__videoLimits || {} : {};
  return {
    maxPartSeconds: 120,      // cada vídeo dura como mucho 2 minutos
    maxParts: 5,              // como mucho 10 minutos en total
    safeUploadBytes: 95 * MB, // el plan gratuito de Cloudinary admite 100 MB por vídeo
    chunkBytes: 6 * MB,       // la subida por trozos exige trozos de al menos 5 MB (salvo el último)
    chunkThreshold: 20 * MB,  // a partir de aquí se sube por trozos (si se corta, solo se repite un trozo)
    ...override,
  };
}

export class CancelledError extends Error {
  constructor() { super('Subida cancelada.'); this.name = 'CancelledError'; }
}
const checkCancel = (token?: CancelToken) => { if (token?.cancelled) throw new CancelledError(); };

const formatMB = (bytes: number) => `${(bytes / MB).toFixed(bytes > 10 * MB ? 0 : 1)} MB`;
const formatDuration = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

// Duración y tamaño del vídeo. null = el navegador no sabe leerlo (p. ej. HEVC de iPhone en algunos ordenadores)
export function probeVideo(file: Blob): Promise<VideoInfo | null> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.setAttribute('playsinline', '');
    let done = false;
    const finish = (info: VideoInfo | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      try { v.load(); } catch {}
      resolve(info);
    };
    const info = () => ({ duration: v.duration, width: v.videoWidth, height: v.videoHeight });
    v.onloadedmetadata = () => {
      // Algunos vídeos (los WebM grabados en el navegador) no dicen su duración hasta que se busca el final
      if (!isFinite(v.duration)) {
        v.ontimeupdate = () => { if (isFinite(v.duration)) finish(info()); };
        v.currentTime = 1e7;
        return;
      }
      finish(info());
    };
    v.onerror = () => finish(null);
    const timer = setTimeout(() => finish(isFinite(v.duration) && v.duration > 0 ? info() : null), 15000);
    v.src = url;
  });
}

function recorderMimes(): string[] {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined' || !(HTMLCanvasElement.prototype as any).captureStream) return [];
  // iPhone / Safari: MP4 (H.264), que codifica por hardware. Resto (Chrome, Firefox): WebM, su formato más probado.
  const mp4 = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'];
  const webm = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const apple = typeof navigator !== 'undefined' && /Apple/i.test(navigator.vendor || '');
  const options = apple ? [...mp4, ...webm] : [...webm, ...mp4];
  return options.filter(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } });
}
export const canCompressVideos = () => recorderMimes().length > 0;

const once = (el: HTMLElement, event: string, ms: number, timeoutMessage: string) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => { cleanup(); reject(new Error(timeoutMessage)); }, ms);
  const ok = () => { cleanup(); resolve(); };
  const ko = () => { cleanup(); reject(new Error('Este navegador no puede leer el vídeo para comprimirlo.')); };
  const cleanup = () => { clearTimeout(t); el.removeEventListener(event, ok); el.removeEventListener('error', ko); };
  el.addEventListener(event, ok);
  el.addEventListener('error', ko);
});
const waitFor = (cond: () => boolean, ms: number) => new Promise<boolean>(resolve => {
  const t0 = Date.now();
  const tick = () => { if (cond()) resolve(true); else if (Date.now() - t0 > ms) resolve(false); else setTimeout(tick, 50); };
  tick();
});
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const HIDDEN = 'position:fixed;left:0;bottom:0;width:4px;height:4px;opacity:0.01;pointer-events:none;z-index:-1';

// --- El <video> que se usa para comprimir ---
// Safari (iPhone) solo deja reproducir un vídeo sin un toque del usuario si está en silencio, y en modo ahorro
// de batería ni eso. Por eso, en el mismo toque de «Grabar» / «Elegir vídeo» se prepara y "desbloquea" el
// <video> llamando a play(): a partir de ahí Safari le deja reproducirse aunque el archivo llegue después.
let primedVideo: HTMLVideoElement | null = null;
const newHiddenVideo = () => {
  const v = document.createElement('video');
  v.muted = true;
  v.defaultMuted = true;
  v.setAttribute('muted', '');
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.preload = 'auto';
  v.style.cssText = HIDDEN;
  return v;
};
export function primeVideoElement() {
  if (typeof document === 'undefined' || !canCompressVideos()) return;
  try {
    if (!primedVideo) primedVideo = newHiddenVideo();
    if (!primedVideo.isConnected) document.body.appendChild(primedVideo);
    const r = primedVideo.play(); // sin archivo todavía: falla, pero deja el vídeo desbloqueado
    if (r && typeof r.catch === 'function') r.catch(() => {});
  } catch {}
}
const takeVideoElement = () => {
  const v = primedVideo || newHiddenVideo();
  primedVideo = null;
  if (!v.isConnected) document.body.appendChild(v);
  return v;
};

const playOrExplain = async (video: HTMLVideoElement) => {
  try { await video.play(); }
  catch (e: any) {
    if (e?.name === 'NotAllowedError') {
      throw new Error('El móvil no ha dejado preparar el vídeo (puede pasar con el modo ahorro de batería). Vuelve a tocar «Elegir vídeo» o «Grabar».');
    }
    throw new Error('Este navegador no puede reproducir el vídeo para comprimirlo.');
  }
};

// attempt 0: 720p con el formato preferido. attempt 1 (si salió demasiado pesado): 480p, menos bitrate y, si
// se puede, el otro formato (hay codificadores que no respetan la calidad pedida).
type Compressor = { record: (start: number, end: number, bitrate: number, onProgress: (f: number) => void, token?: CancelToken, attempt?: number) => Promise<Blob>; close: () => void };

// Abre el vídeo una sola vez (sirve para todas sus partes)
async function openCompressor(file: Blob, info: VideoInfo, token?: CancelToken): Promise<Compressor> {
  const mimes = recorderMimes();
  const family = (m: string) => m.split(';')[0];
  const mimeFor = (attempt: number) => (attempt > 0 && mimes.find(m => family(m) !== family(mimes[0]))) || mimes[0];
  const url = URL.createObjectURL(file);
  const video = takeVideoElement();
  const canvas = document.createElement('canvas');
  canvas.style.cssText = HIDDEN;
  const close = () => {
    try { video.pause(); } catch {}
    video.removeAttribute('src');
    try { video.load(); } catch {}
    video.remove();
    canvas.remove();
    URL.revokeObjectURL(url);
  };
  try {
    video.src = url;
    if (video.readyState < 1) await once(video, 'loadedmetadata', 30000, 'El vídeo tarda demasiado en abrirse. Prueba otra vez.');
    checkCancel(token);
    // Safari no carga los fotogramas hasta que el vídeo se reproduce: se arranca un instante (en silencio
    // y escondido) y se para. Así ya se puede saltar al principio de cada parte.
    await playOrExplain(video);
    await waitFor(() => video.readyState >= 2 || token?.cancelled === true, 15000);
    video.pause();
    checkCancel(token);
    document.body.appendChild(canvas); // Safari genera los fotogramas del canvas con más fiabilidad si está en la página
  } catch (e) {
    close();
    throw e;
  }
  const ctx = canvas.getContext('2d')!;
  const srcW = info.width || video.videoWidth, srcH = info.height || video.videoHeight;

  // Graba [start, end) del vídeo reducido (720p, o 480p en el segundo intento) con el bitrate indicado
  const record = async (start: number, end: number, bitrate: number, onProgress: (f: number) => void, tok?: CancelToken, attempt = 0): Promise<Blob> => {
    checkCancel(tok);
    const mime = mimeFor(attempt);
    const scale = Math.min(1, (attempt > 0 ? 480 : TARGET_SHORT_SIDE) / Math.max(1, Math.min(srcW, srcH)));
    canvas.width = even(srcW * scale);
    canvas.height = even(srcH * scale);
    video.pause();
    if (Math.abs(video.currentTime - start) > 0.05) {
      video.currentTime = start;
      await once(video, 'seeked', 30000, 'El vídeo se ha atascado al buscar el principio de la parte. Prueba otra vez.');
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const stream = (canvas as any).captureStream(30) as MediaStream;
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
    const chunks: Blob[] = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    const onVisibility = () => {
      // Si se bloquea la pantalla o se cambia de app, se pausa todo para no grabar fotogramas congelados
      if (rec.state === 'inactive') return;
      if (document.hidden) { video.pause(); if (rec.state === 'recording') rec.pause(); }
      else { if (rec.state === 'paused') rec.resume(); video.play().catch(() => {}); }
    };
    document.addEventListener('visibilitychange', onVisibility);
    try {
      return await new Promise<Blob>((resolve, reject) => {
        let finished = false;
        let lastTime = -1, lastChange = Date.now();
        const result = () => new Blob(chunks, { type: mime.split(';')[0] });
        const stop = (error?: Error) => {
          if (finished) return;
          finished = true;
          clearInterval(watchdog);
          video.removeEventListener('ended', onEnded);
          video.pause();
          rec.onstop = () => (error ? reject(error) : resolve(result()));
          try { rec.stop(); } catch { error ? reject(error) : resolve(result()); }
        };
        const onEnded = () => stop();
        const useFrameCallback = typeof (video as any).requestVideoFrameCallback === 'function';
        const next = () => (useFrameCallback ? (video as any).requestVideoFrameCallback(draw) : requestAnimationFrame(draw));
        const draw = () => {
          if (finished) return;
          if (tok?.cancelled) { stop(new CancelledError()); return; }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          onProgress(Math.min(1, Math.max(0, (video.currentTime - start) / (end - start))));
          if (video.currentTime >= end - 0.03) { stop(); return; }
          next();
        };
        // Vigilante: termina al acabar el tramo aunque no lleguen más fotogramas, y avisa si el vídeo se atasca
        const watchdog = setInterval(() => {
          if (finished) return;
          if (tok?.cancelled) { stop(new CancelledError()); return; }
          if (video.ended || video.currentTime >= end - 0.03) { stop(); return; }
          // Pausado a propósito (pantalla bloqueada) no cuenta como atasco
          if (video.currentTime !== lastTime || document.hidden || video.paused) { lastTime = video.currentTime; lastChange = Date.now(); }
          else if (Date.now() - lastChange > 20000) stop(new Error('El vídeo se ha atascado al comprimirlo. Prueba otra vez o con otro vídeo.'));
        }, 250);
        video.addEventListener('ended', onEnded);
        rec.start(1000);
        playOrExplain(video).then(next).catch(e => stop(e));
      });
    } finally {
      document.removeEventListener('visibilitychange', onVisibility);
      stream.getTracks().forEach(t => t.stop());
    }
  };
  return { record, close };
}

const baseName = (name: string) => (name || 'video').replace(/\.[A-Za-z0-9]+$/, '').slice(0, 60) || 'video';
const extFor = (blob: Blob) => (/mp4/.test(blob.type) ? 'mp4' : 'webm');

// Decide qué hacer con el vídeo: subirlo tal cual, comprimirlo o dividirlo. Las partes se generan de una en
// una (plan.piece(i)) para no tener varios vídeos pesados a la vez en la memoria del móvil.
export async function planVideo(file: File | Blob, opts: { allowParts?: boolean; token?: CancelToken } = {}): Promise<VideoPlan> {
  const L = videoLimits();
  const name = (file as File).name || 'video.mp4';
  const info = await probeVideo(file);
  checkCancel(opts.token);
  const duration = info?.duration && isFinite(info.duration) ? info.duration : 0;
  const tooLong = duration > L.maxPartSeconds + 2; // 2 s de margen: "2 minutos" grabados a mano suelen ser 2:01
  const tooHeavy = file.size > L.safeUploadBytes;
  const asIs: VideoPlan = { parts: 1, compress: false, duration, piece: async () => ({ blob: file, name }), close: () => {} };

  if (!tooHeavy && (!tooLong || !opts.allowParts)) return asIs;
  const canCompress = !!info && info.width > 0 && canCompressVideos();
  if (!canCompress) {
    if (!tooHeavy) return asIs; // largo pero ligero: mejor subirlo entero que no subirlo
    throw new Error(`El vídeo pesa ${formatMB(file.size)} (máximo ${formatMB(L.safeUploadBytes)}) y este navegador no puede comprimirlo. `
      + 'Recórtalo en la galería del móvil o grábalo en 720p y vuelve a intentarlo.');
  }
  const parts = opts.allowParts && tooLong ? Math.ceil(duration / L.maxPartSeconds) : 1;
  if (parts > L.maxParts) {
    throw new Error(`El vídeo dura ${formatDuration(duration)} y el máximo es ${formatDuration(L.maxParts * L.maxPartSeconds)} `
      + `(se divide en partes de ${formatDuration(L.maxPartSeconds)}). Recórtalo en la galería y vuelve a intentarlo.`);
  }
  const segment = duration / parts;
  // Bitrate que garantiza que cada parte quepa en la nube (con un 15 % de margen)
  const bitrate = Math.max(300_000, Math.min(TARGET_BITRATE, Math.floor((L.safeUploadBytes * 8 * 0.85) / Math.max(1, segment))));
  let compressor: Compressor | null = null;
  return {
    parts, compress: true, duration,
    piece: async (i, onProgress) => {
      checkCancel(opts.token);
      if (!compressor) compressor = await openCompressor(file, info!, opts.token);
      const from = i * segment, to = i === parts - 1 ? duration : (i + 1) * segment;
      let blob = await compressor.record(from, to, bitrate, onProgress, opts.token);
      if (blob.size > L.safeUploadBytes) {
        // Algunos móviles no respetan la calidad pedida: segundo intento, más ligero
        const lower = Math.max(200_000, Math.floor(bitrate * (L.safeUploadBytes / blob.size) * 0.7));
        onProgress(0);
        blob = await compressor.record(from, to, lower, onProgress, opts.token, 1);
      }
      if (!blob.size) throw new Error('No se pudo comprimir el vídeo. Prueba otra vez o con otro vídeo.');
      if (blob.size > L.safeUploadBytes) throw new Error(`Incluso comprimido, el vídeo pesa ${formatMB(blob.size)}. Recórtalo y vuelve a intentarlo.`);
      return { blob, name: `${baseName(name)}${parts > 1 ? `_parte${i + 1}` : '_comprimido'}.${extFor(blob)}` };
    },
    close: () => { compressor?.close(); compressor = null; },
  };
}
