import React, { useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Alert, Platform, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import {
  uploadVideoFile, uploadVideoNative, pickVideoFileWeb, isTouchDevice, videoPosterUrl, prepareVideoForPlayback,
  MAX_VIDEO_MB, UploadedVideo, formatMB,
} from '../utils/cloudinaryVideo';
import { planVideo, primeVideoElement, videoLimits, CancelledError, CancelToken, VideoStage } from '../utils/videoPrep';

// Subir un vídeo de técnica: grabarlo en el momento o elegir uno ya grabado, con barra de progreso.
// Vídeos de hasta 2 minutos. Si pesa demasiado se comprime en el móvil antes de subirlo y, donde se permite
// (allowParts), uno más largo se divide en partes de 2 minutos que se guardan juntas para el mismo ejercicio.
// El archivo va a la nube (Cloudinary) y luego se reproduce en una versión compatible con cualquier dispositivo.

export type UploadedVideoGroup = UploadedVideo & { groupId?: string; parts?: UploadedVideo[] };

interface VideoUploaderProps {
  currentVideo: string | null;
  onUploadSuccess: (url: string, meta?: UploadedVideoGroup) => void;
  colors: any;
  readOnly?: boolean;
  onPlay?: () => void;
  onDelete?: () => void;      // si no se pasa, borrar = onUploadSuccess('')
  variant?: 'compact' | 'full';
  allowParts?: boolean;       // si dura más de 2 min, dividirlo en partes (si no, se sube entero)
}

const newGroupId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const stageText = (j: VideoStage) => {
  const pct = Math.round(j.fraction * 100);
  const part = j.parts > 1 ? `Parte ${j.part} de ${j.parts} · ` : '';
  if (j.stage === 'analyzing') return 'Preparando el vídeo…';
  if (j.stage === 'compressing') return `${part}Comprimiendo… ${pct}%`;
  return pct < 100 ? `${part}Subiendo… ${pct}%` : `${part}Procesando…`;
};

export default function VideoUploader({ currentVideo, onUploadSuccess, colors, readOnly = false, onPlay, onDelete, variant = 'compact', allowParts = false }: VideoUploaderProps) {
  const [job, setJob] = useState<VideoStage | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const tokenRef = useRef<CancelToken | null>(null);
  const uploading = job !== null;
  const full = variant === 'full';

  const finish = (videos: UploadedVideo[], groupId?: string) => {
    videos.forEach(v => prepareVideoForPlayback(v.url));
    onUploadSuccess(videos[0].url, videos.length > 1 ? { ...videos[0], groupId, parts: videos } : videos[0]);
  };

  // Web: analizar → (comprimir / dividir) → subir cada parte. Las partes se preparan y suben de una en una.
  const uploadWeb = async (file: File, token: CancelToken) => {
    setJob({ stage: 'analyzing', fraction: 0, part: 1, parts: 1 });
    const plan = await planVideo(file, { allowParts, token });
    const uploaded: UploadedVideo[] = [];
    let wholeInstead = false;
    try {
      for (let i = 0; i < plan.parts; i++) {
        const base = { part: i + 1, parts: plan.parts };
        if (plan.compress) setJob({ stage: 'compressing', fraction: 0, ...base });
        let piece;
        try {
          piece = await plan.piece(i, f => setJob({ stage: 'compressing', fraction: f, ...base }));
        } catch (e: any) {
          // Si este móvil no consigue comprimirlo pero el original cabe en la nube, se sube entero
          if (e instanceof CancelledError || i > 0 || file.size > videoLimits().safeUploadBytes) {
            throw e instanceof CancelledError || e?.message?.startsWith('El móvil no ha dejado') ? e
              : new Error(`${e?.message || 'No se pudo comprimir el vídeo.'} Si vuelve a fallar, recórtalo en la galería (2 minutos como máximo) o grábalo en 720p.`);
          }
          wholeInstead = true;
          break;
        }
        setJob({ stage: 'uploading', fraction: 0, ...base });
        uploaded.push(await uploadVideoFile(piece.blob, piece.name, f => setJob({ stage: 'uploading', fraction: f, ...base }), token));
      }
    } finally {
      plan.close();
    }
    if (wholeInstead) {
      setJob({ stage: 'uploading', fraction: 0, part: 1, parts: 1 });
      uploaded.push(await uploadVideoFile(file, file.name, f => setJob({ stage: 'uploading', fraction: f, part: 1, parts: 1 }), token));
      setNotice('Este móvil no ha podido dividir el vídeo, así que se ha subido entero.');
    } else if (plan.compress) {
      setNotice(plan.parts > 1
        ? `Era un vídeo largo: se ha dividido en ${plan.parts} partes de 2 minutos como máximo.`
        : `Era muy pesado (${formatMB(file.size)}): se ha comprimido antes de subirlo.`);
    }
    finish(uploaded, uploaded.length > 1 ? newGroupId() : undefined);
  };

  const pickAndUpload = async (camera: boolean) => {
    setError(''); setNotice('');
    const token: CancelToken = { cancelled: false };
    try {
      if (Platform.OS === 'web') {
        primeVideoElement(); // en el mismo toque: Safari (iPhone) solo deja reproducir vídeos tras un toque
        const file = await pickVideoFileWeb(camera);
        if (!file) return;
        tokenRef.current = token;
        await uploadWeb(file, token);
      } else {
        const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (perm.status !== 'granted') { Alert.alert('Permiso denegado', camera ? 'Hace falta acceso a la cámara.' : 'Hace falta acceso a tus vídeos.'); return; }
        // iPhone: el propio sistema lo exporta a 720p (mucho más ligero); máximo 2 minutos al grabar
        const options = {
          mediaTypes: ImagePicker.MediaTypeOptions.Videos, allowsEditing: false, quality: 0.7 as any, videoMaxDuration: 120,
          videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
        };
        const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
        if (result.canceled || !result.assets?.length) return;
        const asset = result.assets[0];
        if (asset.fileSize && asset.fileSize > MAX_VIDEO_MB * 1024 * 1024) {
          throw new Error(`El vídeo pesa ${formatMB(asset.fileSize)} y el máximo es ${MAX_VIDEO_MB} MB. Recórtalo o grábalo en 720p.`);
        }
        setJob({ stage: 'uploading', fraction: 0, part: 1, parts: 1 });
        finish([await uploadVideoNative(asset.uri)]);
      }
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

  const cancel = () => {
    const token = tokenRef.current;
    if (!token) return;
    token.cancelled = true;
    token.abort?.();
  };

  const remove = () => (onDelete ? onDelete() : onUploadSuccess(''));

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

  // --- Preparando / comprimiendo / subiendo ---
  if (uploading && job) {
    const pct = Math.round(job.fraction * 100);
    const text = stageText(job);
    const compressing = job.stage === 'compressing';
    return full ? (
      <View style={{ gap: 8, width: '100%' }} accessibilityLabel={text}>
        <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{text}</Text>
        <View style={{ height: 10, borderRadius: 5, backgroundColor: colors.surfaceHighlight, overflow: 'hidden' }}>
          <View style={{ width: `${job.stage === 'analyzing' ? 5 : pct}%`, height: '100%', backgroundColor: compressing ? '#8B5CF6' : colors.primary }} />
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
          {compressing
            ? 'Es un vídeo pesado: lo estamos reduciendo para que suba rápido. Tarda más o menos lo que dura el vídeo. No bloquees la pantalla ni cambies de app.'
            : 'No cierres esta pantalla hasta que termine.'}
        </Text>
        {Platform.OS === 'web' && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancelar la subida" onPress={cancel} style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
            <Text style={{ color: colors.error || '#EF4444', fontWeight: '800' }}>Cancelar</Text>
          </TouchableOpacity>
        )}
      </View>
    ) : (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, backgroundColor: colors?.surfaceHighlight || '#EEE', borderRadius: 8 }} accessibilityLabel={text}>
        <ActivityIndicator size="small" color={colors?.primary || '#F59E0B'} />
        <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700' }}>{compressing ? `Comprimiendo ${pct}%` : job.stage === 'analyzing' ? '…' : `${pct}%`}</Text>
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
      </View>
    );
  }

  // --- Sin vídeo ---
  if (!full) {
    return (
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Subir vídeo" onPress={() => pickAndUpload(false)} style={{ padding: 8, backgroundColor: colors?.surfaceHighlight || '#EEE', borderRadius: 8 }}>
        <Ionicons name="videocam" size={20} color={colors?.textSecondary || '#888'} />
      </TouchableOpacity>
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
        {allowParts
          ? 'Vídeos de hasta 2 minutos. Si pesa mucho, la app lo comprime; si dura más, lo divide en partes de 2 minutos. Se verá bien en cualquier móvil u ordenador.'
          : 'Vídeos de hasta 2 minutos. Si pesa mucho, la app lo comprime antes de subirlo. Se verá bien en cualquier móvil u ordenador.'}
      </Text>
      {!!notice && <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '600' }}>{notice}</Text>}
      {!!error && <Text style={{ color: colors.error || '#EF4444', fontSize: 13, fontWeight: '600' }}>{error}</Text>}
    </View>
  );
}
