import React, { useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Alert, Platform, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import {
  uploadVideoFile, uploadVideoNative, pickVideoFileWeb, isTouchDevice, videoPosterUrl, prepareVideoForPlayback,
  UploadedVideo, formatMB,
} from '../utils/cloudinaryVideo';
import {
  readTrimSource, needsTrim, buildClip, probeDuration, videoLimits, clock, seconds,
  CancelledError, CancelToken, TrimSource, ClipPlan,
} from '../utils/videoTrim';
import VideoTrimEditor from './VideoTrimEditor';

// Subir un vídeo de técnica: grabarlo en el momento o elegir uno ya grabado (puede durar varios minutos).
// Si dura más de 30 segundos (o pesa demasiado), se abre un editor para elegir el tramo que se envía.
// El tramo se sube tal cual, sin comprimirlo ni dividirlo: misma calidad que el original.
// El archivo va a la nube (Cloudinary) y luego se reproduce en una versión compatible con cualquier dispositivo.

interface VideoUploaderProps {
  currentVideo: string | null;
  onUploadSuccess: (url: string, meta?: UploadedVideo) => void;
  colors: any;
  readOnly?: boolean;
  onPlay?: () => void;
  onDelete?: () => void;      // si no se pasa, borrar = onUploadSuccess('')
  variant?: 'compact' | 'full';
}

type Job = { stage: 'reading' | 'uploading'; fraction: number };

export default function VideoUploader({ currentVideo, onUploadSuccess, colors, readOnly = false, onPlay, onDelete, variant = 'compact' }: VideoUploaderProps) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<{ file: File; source: TrimSource } | null>(null);
  const tokenRef = useRef<CancelToken | null>(null);
  const uploading = job !== null;
  const full = variant === 'full';

  // Ejecuta un paso (subir, recortar…) mostrando el progreso y los errores de la misma forma
  const run = async (work: (token: CancelToken) => Promise<void>) => {
    const token: CancelToken = { cancelled: false };
    tokenRef.current = token;
    try {
      await work(token);
    } catch (e: any) {
      if (e instanceof CancelledError || token.cancelled) { setNotice('Subida cancelada. Puedes volver a intentarlo cuando quieras.'); return; }
      const msg = e?.message || 'No se pudo subir el vídeo.';
      setError(msg);
      if (!full) Alert.alert('No se pudo subir el vídeo', msg);
    } finally {
      tokenRef.current = null;
      setJob(null);
    }
  };

  const upload = async (blob: Blob, name: string, token: CancelToken) => {
    setJob({ stage: 'uploading', fraction: 0 });
    const video = await uploadVideoFile(blob, name, f => setJob({ stage: 'uploading', fraction: f }), token);
    prepareVideoForPlayback(video.url);
    onUploadSuccess(video.url, video);
  };

  // Web: leer el índice del vídeo → elegir tramo si hace falta → subir
  const handleFileWeb = (file: File) => run(async (token) => {
    const L = videoLimits();
    setJob({ stage: 'reading', fraction: 0 });
    const source = await readTrimSource(file);
    if (source) {
      if (needsTrim(source, L)) { setEditing({ file, source }); return; }
      await upload(file, file.name, token);
      return;
    }
    // No es un MP4/MOV (los de la cámara del móvil): no se puede recortar en la app
    const duration = await probeDuration(file);
    if (duration && duration > L.maxClipSeconds + 0.5) {
      throw new Error(`El vídeo dura ${clock(duration)} y este formato no se puede recortar en la app. Recórtalo en la galería a ${L.maxClipSeconds} segundos como máximo y vuelve a subirlo.`);
    }
    if (file.size > L.maxUploadBytes) {
      throw new Error(`El vídeo pesa ${formatMB(file.size)} (máximo ${Math.round(L.maxUploadBytes / 1048576)} MB). Grábalo en 1080p o 720p y vuelve a intentarlo.`);
    }
    await upload(file, file.name, token);
  });

  const confirmTrim = (plan: ClipPlan) => {
    const current = editing;
    setEditing(null);
    if (!current) return;
    run(async (token) => {
      const { blob, name } = buildClip(current.source, plan, current.file, current.file.name);
      await upload(blob, name, token);
      setNotice(`Se ha subido el tramo del ${clock(plan.start)} al ${clock(plan.end)} (${seconds(plan.end - plan.start)}) con la calidad original.`);
    });
  };

  const pickAndUpload = async (camera: boolean) => {
    setError(''); setNotice('');
    if (Platform.OS === 'web') {
      const file = await pickVideoFileWeb(camera);
      if (file) await handleFileWeb(file);
      return;
    }
    await run(async () => {
      const L = videoLimits();
      const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') { Alert.alert('Permiso denegado', camera ? 'Hace falta acceso a la cámara.' : 'Hace falta acceso a tus vídeos.'); return; }
      // App nativa: el propio sistema enseña su editor para dejarlo en 30 s, y se sube sin recomprimir
      const options = {
        mediaTypes: ImagePicker.MediaTypeOptions.Videos, allowsEditing: true, quality: 1 as any,
        videoMaxDuration: L.maxClipSeconds, videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
      };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (asset.duration && asset.duration / 1000 > L.maxClipSeconds + 1) {
        throw new Error(`El vídeo dura ${clock(asset.duration / 1000)}. Recórtalo en la galería a ${L.maxClipSeconds} segundos como máximo y vuelve a subirlo.`);
      }
      if (asset.fileSize && asset.fileSize > L.maxUploadBytes) {
        throw new Error(`El vídeo pesa ${formatMB(asset.fileSize)} (máximo ${Math.round(L.maxUploadBytes / 1048576)} MB). Grábalo en 1080p o 720p.`);
      }
      setJob({ stage: 'uploading', fraction: 0 });
      const video = await uploadVideoNative(asset.uri);
      prepareVideoForPlayback(video.url);
      onUploadSuccess(video.url, video);
    });
  };

  const cancel = () => {
    const token = tokenRef.current;
    if (!token) return;
    token.cancelled = true;
    token.abort?.();
  };

  const remove = () => (onDelete ? onDelete() : onUploadSuccess(''));

  const editor = editing ? (
    <VideoTrimEditor file={editing.file} source={editing.source} colors={colors} onCancel={() => setEditing(null)} onConfirm={confirmTrim} />
  ) : null;

  // --- Solo ver ---
  if (readOnly) {
    if (!currentVideo) return null;
    return (
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver vídeo" onPress={onPlay} style={{ paddingVertical: 4, paddingHorizontal: 10, backgroundColor: '#10B98120', borderRadius: 8, flexDirection: 'row', alignItems: 'center' }}>
        <Ionicons name="play" size={14} color="#10B981" />
        <Text style={{ color: '#10B981', fontWeight: '800', fontSize: 10, marginLeft: 4 }}>VER VÍDEO</Text>
      </TouchableOpacity>
    );
  }

  // --- Leyendo / subiendo ---
  if (uploading && job) {
    const pct = Math.round(job.fraction * 100);
    const text = job.stage === 'reading' ? 'Abriendo el vídeo…' : pct < 100 ? `Subiendo… ${pct}%` : 'Procesando…';
    return full ? (
      <View style={{ gap: 8, width: '100%' }} accessibilityLabel={text}>
        <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{text}</Text>
        <View style={{ height: 10, borderRadius: 5, backgroundColor: colors.surfaceHighlight, overflow: 'hidden' }}>
          <View style={{ width: `${job.stage === 'reading' ? 5 : pct}%`, height: '100%', backgroundColor: colors.primary }} />
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>No cierres esta pantalla hasta que termine.</Text>
        {Platform.OS === 'web' && job.stage === 'uploading' && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancelar la subida" onPress={cancel} style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
            <Text style={{ color: colors.error || '#EF4444', fontWeight: '800' }}>Cancelar</Text>
          </TouchableOpacity>
        )}
      </View>
    ) : (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, backgroundColor: colors?.surfaceHighlight || '#EEE', borderRadius: 8 }} accessibilityLabel={text}>
        <ActivityIndicator size="small" color={colors?.primary || '#F59E0B'} />
        <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700' }}>{job.stage === 'reading' ? '…' : `${pct}%`}</Text>
      </View>
    );
  }

  // --- Ya hay vídeo ---
  if (currentVideo) {
    if (!full) {
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver vídeo" onPress={onPlay} style={{ padding: 8, backgroundColor: '#10B98120', borderRadius: 8 }}>
            <Ionicons name="play" size={20} color="#10B981" />
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Eliminar vídeo" onPress={remove} style={{ padding: 8, backgroundColor: '#EF444420', borderRadius: 8 }}>
            <Ionicons name="trash" size={20} color="#EF4444" />
          </TouchableOpacity>
          {editor}
        </View>
      );
    }
    const poster = videoPosterUrl(currentVideo);
    return (
      <View style={{ gap: 10, width: '100%' }}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver vídeo" onPress={onPlay} style={{ height: 160, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' }}>
          {!!poster && <Image source={{ uri: poster }} style={{ position: 'absolute', width: '100%', height: '100%' }} resizeMode="contain" />}
          <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center' }}>
            <Ionicons name="play" size={28} color="#FFF" />
          </View>
        </TouchableOpacity>
        <Text style={{ color: colors.success || '#10B981', fontWeight: '700', fontSize: 13 }}>✓ Vídeo guardado. Tu entrenador podrá verlo y corregirte.</Text>
        {!!notice && <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{notice}</Text>}
        {!!error && <Text style={{ color: colors.error || '#EF4444', fontSize: 13, fontWeight: '600' }}>{error}</Text>}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cambiar vídeo" onPress={() => pickAndUpload(false)} style={{ flex: 1, flexDirection: 'row', gap: 6, justifyContent: 'center', alignItems: 'center', padding: 12, borderRadius: 12, backgroundColor: colors.surfaceHighlight }}>
            <Ionicons name="swap-horizontal" size={18} color={colors.textPrimary} />
            <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Cambiar</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Eliminar vídeo" onPress={remove} style={{ flex: 1, flexDirection: 'row', gap: 6, justifyContent: 'center', alignItems: 'center', padding: 12, borderRadius: 12, backgroundColor: '#EF444418' }}>
            <Ionicons name="trash" size={18} color="#EF4444" />
            <Text style={{ color: '#EF4444', fontWeight: '700' }}>Eliminar</Text>
          </TouchableOpacity>
        </View>
        {editor}
      </View>
    );
  }

  // --- Sin vídeo ---
  if (!full) {
    return (
      <View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Subir vídeo" onPress={() => pickAndUpload(false)} style={{ padding: 8, backgroundColor: colors?.surfaceHighlight || '#EEE', borderRadius: 8 }}>
          <Ionicons name="videocam" size={20} color={colors?.textSecondary || '#888'} />
        </TouchableOpacity>
        {editor}
      </View>
    );
  }
  const canRecord = isTouchDevice();
  return (
    <View style={{ gap: 10, width: '100%' }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {canRecord && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Grabar vídeo" onPress={() => pickAndUpload(true)} style={{ flex: 1, flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', padding: 14, borderRadius: 12, backgroundColor: colors.primary }}>
            <Ionicons name="videocam" size={20} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '800' }}>Grabar</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Elegir vídeo" onPress={() => pickAndUpload(false)} style={{ flex: 1, flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', padding: 14, borderRadius: 12, backgroundColor: canRecord ? colors.surfaceHighlight : colors.primary }}>
          <Ionicons name="folder-open" size={20} color={canRecord ? colors.textPrimary : '#FFF'} />
          <Text style={{ color: canRecord ? colors.textPrimary : '#FFF', fontWeight: '800' }}>Elegir vídeo</Text>
        </TouchableOpacity>
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
        Puedes grabar varios minutos. Después eliges el tramo que quieres enviar (hasta {videoLimits().maxClipSeconds} segundos) y se sube tal cual, con su calidad original.
      </Text>
      {!!notice && <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '600' }}>{notice}</Text>}
      {!!error && <Text style={{ color: colors.error || '#EF4444', fontSize: 13, fontWeight: '600' }}>{error}</Text>}
      {editor}
    </View>
  );
}
