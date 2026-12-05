import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, PanResponder, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { TrimSource, ClipPlan, planClip, videoLimits, clock, seconds } from '../utils/videoTrim';
import { formatMB } from '../utils/cloudinaryVideo';

// Editor para elegir el tramo del vídeo que se sube (como mucho 30 segundos).
// - Se ve el vídeo y, debajo, una barra con todo el vídeo y el tramo elegido resaltado.
// - Arrastra el tramo para moverlo, o sus bordes para alargarlo o acortarlo. Tocar fuera lo lleva ahí.
// - «Empezar aquí» pone el inicio en el momento que se está viendo; los botones de duración fijan lo que dura.
// El tramo empieza siempre en un fotograma clave (así se corta sin perder calidad), por eso el inicio
// puede saltar un poco al soltarlo.

type Props = {
  file: File;
  source: TrimSource;
  colors: any;
  onCancel: () => void;
  onConfirm: (plan: ClipPlan) => void;
};

type Mode = 'start' | 'end' | 'move';
const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), Math.max(lo, hi));

export default function VideoTrimEditor({ file, source, colors, onCancel, onConfirm }: Props) {
  const limits = useMemo(() => videoLimits(), []);
  const dur = source.duration;
  const max = limits.maxClipSeconds;
  const [range, setRange] = useState(() => ({ start: 0, end: Math.min(dur, max) }));
  const plan = useMemo(() => planClip(source, range.start, range.end, limits), [source, range, limits]);
  const [now, setNow] = useState(0);
  const [previewing, setPreviewing] = useState(false);
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const videoRef = useRef<any>(null);
  const trackRef = useRef<any>(null);
  const geo = useRef({ left: 0, width: 1 });
  const planRef = useRef(plan); planRef.current = plan;
  const previewRef = useRef(false); previewRef.current = previewing;
  const drag = useRef<{ mode: Mode; x0: number; s0: number; e0: number } | null>(null);
  const lastSeek = useRef(0);

  const seek = (t: number, force = false) => {
    const v = videoRef.current;
    if (!v) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastSeek.current < 180) return;
    lastSeek.current = nowMs;
    try { v.currentTime = clamp(t, 0, dur - 0.05); } catch {}
    setNow(t);
  };

  // Punto de corte (fotograma clave) más cercano: al mover el tramo, encaja ahí sin cambiar lo que dura
  const snap = (t: number) => {
    const keys = source.keyframes;
    let lo = 0, hi = keys.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] < t) lo = mid + 1; else hi = mid; }
    const after = keys[lo], before = keys[Math.max(0, lo - 1)];
    return Math.abs(after - t) < Math.abs(t - before) ? after : before;
  };

  const measure = () => {
    const r = trackRef.current?.getBoundingClientRect?.();
    if (r && r.width) geo.current = { left: r.left, width: r.width };
  };

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (_e, g) => {
      measure();
      const { left, width } = geo.current;
      const x = g.x0 - left;
      const p = planRef.current;
      const sx = (p.start / dur) * width, ex = (p.end / dur) * width;
      const wide = ex - sx >= 50; // con un tramo muy estrecho, tocarlo siempre lo mueve
      let mode: Mode;
      if (wide && Math.abs(x - sx) <= 22) mode = 'start';
      else if (wide && Math.abs(x - ex) <= 22) mode = 'end';
      else if (x > sx - 6 && x < ex + 6) mode = 'move';
      else {
        // Tocar fuera del tramo lo lleva ahí (centrado en el dedo) y se puede seguir arrastrando
        const len = p.end - p.start;
        const s = snap(clamp((x / width) * dur - len / 2, 0, dur - len));
        setRange({ start: s, end: Math.min(dur, s + len) });
        drag.current = { mode: 'move', x0: g.x0, s0: s, e0: s + len };
        seek(s, true);
        return;
      }
      drag.current = { mode, x0: g.x0, s0: p.start, e0: p.end };
    },
    onPanResponderMove: (_e, g) => {
      const d = drag.current;
      if (!d) return;
      const dt = ((g.moveX - d.x0) / geo.current.width) * dur;
      if (d.mode === 'move') {
        const len = d.e0 - d.s0;
        const s = snap(clamp(d.s0 + dt, 0, dur - len));
        setRange({ start: s, end: Math.min(dur, s + len) });
        seek(s);
      } else if (d.mode === 'start') {
        const s = snap(clamp(d.s0 + dt, Math.max(0, d.e0 - max), d.e0 - 1));
        setRange({ start: s, end: d.e0 });
        seek(s);
      } else {
        const e = clamp(d.e0 + dt, d.s0 + 1, Math.min(dur, d.s0 + max));
        setRange({ start: d.s0, end: e });
        seek(e);
      }
    },
    onPanResponderRelease: () => settle(),
    onPanResponderTerminate: () => settle(),
  }), [dur, max]); // eslint-disable-line react-hooks/exhaustive-deps

  // Al soltar: el tramo se queda donde realmente empieza y acaba (fotograma clave, límites)
  const settle = () => {
    const d = drag.current;
    drag.current = null;
    setTimeout(() => {
      const p = planRef.current;
      setRange({ start: p.start, end: p.end });
      seek(d?.mode === 'end' ? Math.max(p.start, p.end - 0.2) : p.start, true);
    }, 0);
  };

  const setLength = (len: number) => {
    const s = plan.start;
    setRange({ start: s, end: Math.min(dur, s + len) });
  };
  const startHere = () => {
    const t = videoRef.current?.currentTime ?? now;
    const len = plan.end - plan.start;
    setRange({ start: t, end: Math.min(dur, t + len) });
    seek(t, true);
  };
  // Mover el tramo al fotograma clave anterior / siguiente (manteniendo lo que dura)
  const nudge = (dir: -1 | 1) => {
    const len = plan.end - plan.start;
    const keys = source.keyframes;
    let target = plan.start;
    if (dir > 0) target = keys.find(t => t > plan.start + 0.4) ?? plan.start;
    else for (let i = keys.length - 1; i >= 0; i--) { if (keys[i] < plan.start - 0.4) { target = keys[i]; break; } }
    if (dir > 0 && target + 0.5 > dur) return;
    setRange({ start: target, end: Math.min(dur, target + len) });
    seek(target, true);
  };

  const playClip = () => {
    const v = videoRef.current;
    if (!v) return;
    try { v.currentTime = plan.start; } catch {}
    setPreviewing(true);
    v.play?.().catch(() => setPreviewing(false));
  };
  const onTimeUpdate = (e: any) => {
    const t = e.currentTarget.currentTime || 0;
    setNow(t);
    if (previewRef.current && t >= planRef.current.end) { e.currentTarget.pause(); setPreviewing(false); }
  };

  const len = plan.end - plan.start;
  const tooHeavy = plan.bytes > limits.maxClipBytes;
  const jumpedBack = range.start - plan.start > 1.5;
  const pct = (t: number) => `${clamp((t / dur) * 100, 0, 100)}%`;
  const lengths = [10, 15, 20, 30].filter(l => l <= max && l < dur + 0.5);
  const chip = (active: boolean) => ({
    paddingVertical: 8, paddingHorizontal: 12, borderRadius: 18,
    backgroundColor: active ? colors.primary : colors.surfaceHighlight,
  });

  return (
    <Modal visible animationType="slide" onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancelar y no subir el vídeo" onPress={onCancel} style={{ padding: 6 }}>
              <Ionicons name="close" size={26} color={colors.textPrimary} />
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 20, fontWeight: '800' }}>Elige el tramo</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                Hasta {max} segundos. Se sube tal cual, con la calidad original.
              </Text>
            </View>
          </View>

          {React.createElement('video', {
            ref: videoRef,
            src: url,
            controls: true,
            playsInline: true,
            preload: 'metadata',
            'aria-label': 'Vídeo para elegir el tramo',
            onTimeUpdate,
            onPause: () => setPreviewing(false),
            style: { width: '100%', maxHeight: '42vh', borderRadius: 12, backgroundColor: '#000', display: 'block' },
          })}

          {/* Barra con todo el vídeo y el tramo elegido */}
          <View>
            <View
              ref={trackRef}
              {...pan.panHandlers}
              accessibilityLabel={`Línea de tiempo del vídeo. Tramo del ${clock(plan.start)} al ${clock(plan.end)}. Arrastra para moverlo.`}
              style={{ height: 56, borderRadius: 10, backgroundColor: colors.surfaceHighlight, overflow: 'hidden', cursor: 'pointer', touchAction: 'none', userSelect: 'none' } as any}
            >
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute', top: 0, bottom: 0, left: pct(plan.start), width: pct(len),
                  minWidth: 8, borderRadius: 10, borderWidth: 3, borderColor: colors.primary, backgroundColor: colors.primary + '33',
                } as any}
              >
                <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 10, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' }}>
                  <View style={{ width: 2, height: 18, backgroundColor: '#FFF', borderRadius: 1 }} />
                </View>
                <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 10, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' }}>
                  <View style={{ width: 2, height: 18, backgroundColor: '#FFF', borderRadius: 1 }} />
                </View>
              </View>
              <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, width: 2, left: pct(now), backgroundColor: colors.textPrimary } as any} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>0:00</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Arrastra el tramo o sus bordes</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{clock(dur)}</Text>
            </View>
          </View>

          <Text accessibilityLabel="Tramo elegido" style={{ color: colors.textPrimary, fontSize: 17, fontWeight: '800', textAlign: 'center' }}>
            Del {clock(plan.start)} al {clock(plan.end)} · {seconds(len)} · {formatMB(plan.bytes)}
          </Text>

          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover el tramo antes" onPress={() => nudge(-1)} style={chip(false)}>
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>◀ Antes</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Empezar el tramo en el momento que se ve en el vídeo" onPress={startHere} style={chip(false)}>
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Empezar aquí</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover el tramo después" onPress={() => nudge(1)} style={chip(false)}>
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Después ▶</Text>
            </TouchableOpacity>
          </View>

          {lengths.length > 1 && (
            <View style={{ gap: 6 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: 'center' }}>Duración del tramo</Text>
              <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center' }}>
                {lengths.map(l => (
                  <TouchableOpacity key={l} accessibilityRole="button" accessibilityLabel={`Tramo de ${l} segundos`} onPress={() => setLength(l)} style={chip(Math.abs(len - l) < 0.5)}>
                    <Text style={{ color: Math.abs(len - l) < 0.5 ? '#FFF' : colors.textPrimary, fontWeight: '800' }}>{l} s</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {plan.limitedBy === 'size' && !tooHeavy && (
            <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>
              Tu vídeo tiene mucha calidad: para que se pueda ver en cualquier móvil u ordenador, el tramo puede durar como mucho {seconds(len)} ({Math.round(limits.maxClipBytes / 1048576)} MB).
              Si quieres tramos de {max} segundos, graba en 1080p (Ajustes › Cámara › Grabar vídeo).
            </Text>
          )}
          {tooHeavy && (
            <Text style={{ color: colors.error, fontSize: 13, fontWeight: '600', lineHeight: 18 }}>
              Este vídeo pesa demasiado incluso en un tramo corto. Grábalo en 1080p o 720p y vuelve a intentarlo.
            </Text>
          )}
          {jumpedBack && (
            <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>
              El tramo empieza en el {clock(plan.start)}: es el punto más cercano desde el que este vídeo se puede cortar sin perder calidad.
            </Text>
          )}

          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver el tramo elegido" onPress={playClip} style={{ flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border }}>
            <Ionicons name="play" size={18} color={colors.textPrimary} />
            <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>Ver el tramo</Text>
          </TouchableOpacity>

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancelar" onPress={onCancel} style={{ flex: 1, padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: colors.surfaceHighlight }}>
              <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Subir este tramo"
              accessibilityState={{ disabled: tooHeavy }}
              disabled={tooHeavy}
              onPress={() => { videoRef.current?.pause?.(); onConfirm(plan); }}
              style={{ flex: 2, flexDirection: 'row', gap: 8, padding: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, opacity: tooHeavy ? 0.5 : 1 }}
            >
              <Ionicons name="cloud-upload" size={20} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800' }}>Subir este tramo</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
