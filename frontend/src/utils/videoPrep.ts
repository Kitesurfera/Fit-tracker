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
export type VideoPlan = { parts: number; compress: boolean; duration: number; piece: (index: number, onProgress: (f: number) => void) => Promise<VideoPiece> };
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

function recorderMime(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined' || !(HTMLCanvasElement.prototype as any).captureStream) return null;
  const options = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4'];
  return options.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || null;
}
export const canCompressVideos = () => recorderMime() !== null;

const once = (el: HTMLElement, event: string, ms = 20000) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => { cleanup(); reject(new Error('El vídeo no responde.')); }, ms);
  const ok = () => { cleanup(); resolve(); };
  const ko = () => { cleanup(); reject(new Error('El navegador no puede leer este vídeo.')); };
  const cleanup = () => { clearTimeout(t); el.removeEventListener(event, ok); el.removeEventListener('error', ko); };
  el.addEventListener(event, ok);
  el.addEventListener('error', ko);
});
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

// Graba [start, end) del vídeo reducido a 720p con el bitrate indicado
async function recordSegment(file: Blob, info: VideoInfo, start: number, end: number, bitrate: number,
  onProgress: (f: number) => void, token?: CancelToken): Promise<Blob> {
  const mime = recorderMime()!;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.setAttribute('playsinline', '');
  video.preload = 'auto';
  // Safari necesita que el vídeo esté en la página para reproducirlo; lo dejamos invisible
  video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1';
  document.body.appendChild(video);
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  const onVisibility = () => {
    // Si se bloquea la pantalla o se cambia de app, se pausa todo para no grabar fotogramas congelados
    if (!recorder || recorder.state === 'inactive') return;
    if (document.hidden) { video.pause(); if (recorder.state === 'recording') recorder.pause(); }
    else { if (recorder.state === 'paused') recorder.resume(); video.play().catch(() => {}); }
  };
  try {
    video.src = url;
    await once(video, 'loadeddata');
    checkCancel(token);
    const w = info.width || video.videoWidth, h = info.height || video.videoHeight;
    const scale = Math.min(1, TARGET_SHORT_SIDE / Math.max(1, Math.min(w, h)));
    const canvas = document.createElement('canvas');
    canvas.width = even(w * scale);
    canvas.height = even(h * scale);
    const ctx = canvas.getContext('2d')!;
    if (start > 0.05) { video.currentTime = start; await once(video, 'seeked'); }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stream = (canvas as any).captureStream(30) as MediaStream;
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
    recorder = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    document.addEventListener('visibilitychange', onVisibility);

    return await new Promise<Blob>((resolve, reject) => {
      let finished = false;
      let lastTime = -1, lastChange = Date.now();
      const stop = (error?: Error) => {
        if (finished) return;
        finished = true;
        clearInterval(watchdog);
        video.pause();
        rec.onstop = () => (error ? reject(error) : resolve(new Blob(chunks, { type: mime.split(';')[0] })));
        try { rec.stop(); } catch { error ? reject(error) : resolve(new Blob(chunks, { type: mime.split(';')[0] })); }
      };
      const useFrameCallback = typeof (video as any).requestVideoFrameCallback === 'function';
      const draw = () => {
        if (finished) return;
        if (token?.cancelled) { stop(new CancelledError()); return; }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        onProgress(Math.min(1, Math.max(0, (video.currentTime - start) / (end - start))));
        if (video.currentTime >= end - 0.03) { stop(); return; }
        if (useFrameCallback) (video as any).requestVideoFrameCallback(draw);
        else requestAnimationFrame(draw);
      };
      // Vigilante: termina al acabar el tramo aunque no lleguen más fotogramas, y avisa si el vídeo se atasca
      const watchdog = setInterval(() => {
        if (finished) return;
        if (token?.cancelled) { stop(new CancelledError()); return; }
        if (video.ended || video.currentTime >= end - 0.03) { stop(); return; }
        // Pausado a propósito (pantalla bloqueada) no cuenta como atasco
        if (video.currentTime !== lastTime || document.hidden || video.paused) { lastTime = video.currentTime; lastChange = Date.now(); }
        else if (Date.now() - lastChange > 20000) stop(new Error('El vídeo se ha atascado al comprimirlo. Prueba otra vez o con otro vídeo.'));
      }, 250);
      video.addEventListener('ended', () => stop(), { once: true });
      rec.start(1000);
      video.play().then(() => {
        if (useFrameCallback) (video as any).requestVideoFrameCallback(draw);
        else requestAnimationFrame(draw);
      }).catch(() => stop(new Error('El navegador no deja reproducir el vídeo para comprimirlo.')));
    });
  } finally {
    document.removeEventListener('visibilitychange', onVisibility);
    stream?.getTracks().forEach(t => t.stop());
    video.removeAttribute('src');
    try { video.load(); } catch {}
    video.remove();
    URL.revokeObjectURL(url);
  }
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
  const asIs: VideoPlan = { parts: 1, compress: false, duration, piece: async () => ({ blob: file, name }) };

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
  return {
    parts, compress: true, duration,
    piece: async (i, onProgress) => {
      checkCancel(opts.token);
      const blob = await recordSegment(file, info!, i * segment, i === parts - 1 ? duration : (i + 1) * segment, bitrate, onProgress, opts.token);
      if (!blob.size) throw new Error('No se pudo comprimir el vídeo. Prueba otra vez o con otro vídeo.');
      if (blob.size > L.safeUploadBytes) throw new Error(`Incluso comprimido, el vídeo pesa ${formatMB(blob.size)}. Recórtalo y vuelve a intentarlo.`);
      return { blob, name: `${baseName(name)}${parts > 1 ? `_parte${i + 1}` : '_720p'}.${extFor(blob)}` };
    },
  };
}
