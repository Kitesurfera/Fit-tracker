import React, { useState, useEffect, useCallback } from 'react';
import { 
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  Platform, Alert, ScrollView, ActivityIndicator, KeyboardAvoidingView, Switch, Share, Modal, Image
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useTheme } from '../../src/hooks/useTheme';
import { useAuth } from '../../src/context/AuthContext';
import PushSettings from '../../src/components/PushSettings';
import ProblemReportModal from '../../src/components/ProblemReportModal';
import ReportsInbox from '../../src/components/ReportsInbox';
import TutorialOverlay from '../../src/components/TutorialOverlay';
import { api } from '../../src/api';
import { syncManager } from '../../src/offline';
import { localDateStr } from '../../src/utils/dates';
import { goBack } from '../../src/utils/navigation';
import { unlockWebAudio, playWebBeep, playCountdownDemo, setSoundInSilentMode, SILENT_MODE_KEY } from '../../src/utils/webAudio';
import { isValidIntlPhone } from '../../src/utils/whatsapp';
import PhoneInput from '../../src/components/PhoneInput';
import SummaryChannelsPicker from '../../src/components/SummaryChannelsPicker';

const SPORT_ICON_MAP: Record<string, {icon: any, lib: string}> = {
  'kite': { icon: 'kitesurfing', lib: 'MaterialCommunity' },
  'football': { icon: 'football', lib: 'Ionicons' },
  'volleyball': { icon: 'volleyball', lib: 'MaterialCommunity' },
  'tennis': { icon: 'tennisball', lib: 'Ionicons' },
  'gym': { icon: 'barbell', lib: 'Ionicons' },
  'surf': { icon: 'surfing', lib: 'MaterialCommunity' },
  'bike': { icon: 'bicycle', lib: 'Ionicons' },
};

export default function SettingsScreen() {
  const { colors, themeMode, updateTheme } = useTheme();
  const { user, logout, updateUser } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams();

  const isAthlete = user?.role === 'athlete';

  // Informes de problemas: formulario y lista (se abre sola si se llega desde una notificación)
  const [showReportForm, setShowReportForm] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showReportsInbox, setShowReportsInbox] = useState(params.reports === '1');
  const [reportsSummary, setReportsSummary] = useState({ total: 0, open: 0, replied: 0 });
  const summarizeReports = useCallback((list: any[]) => {
    setReportsSummary({ total: list.length, open: list.filter(r => r.status !== 'resolved').length, replied: list.filter(r => r.reply || r.status === 'resolved').length });
  }, []);
  useEffect(() => {
    if (!user?.id) return;
    api.getProblemReports().then(summarizeReports).catch(() => {});
  }, [user?.id, summarizeReports]);
  useEffect(() => { if (params.reports === '1') setShowReportsInbox(true); }, [params.reports]);

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  // El perfil puede llegar después de abrir la pantalla: rellenamos nombre, teléfono y foto cuando lleguen o cambien
  useEffect(() => { setName(user?.name || ''); }, [user?.name]);
  useEffect(() => { setPhone(user?.phone || ''); }, [user?.phone]);
  const [savingProfile, setSavingProfile] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url || null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [pendingAvatarData, setPendingAvatarData] = useState<{uri: string, width: number, height: number} | null>(null);
  const [avatarZoom, setAvatarZoom] = useState(1);
  
  const [selectedTheme, setSelectedTheme] = useState<string>(themeMode || 'system');
  
  const [emailEnabled, setEmailEnabled] = useState(user?.email_notifications !== false);
  useEffect(() => { setAvatarUrl(user?.avatar_url || null); }, [user?.avatar_url]);
  useEffect(() => { setEmailEnabled(user?.email_notifications !== false); }, [user?.email_notifications]);
  const [loadingEmail, setLoadingEmail] = useState(false);

  const [measurements, setMeasurements] = useState({
    weight: '', shoulders: '', chest: '', arm: '', thigh: ''
  });
  const [savingMeasures, setSavingMeasures] = useState(false);
  const [timerSoundsEnabled, setTimerSoundsEnabled] = useState(true);
  const [silentModeSounds, setSilentModeSounds] = useState(false);

  const [pills, setPills] = useState<any[]>([]);
  const [athletes, setAthletes] = useState<any[]>([]);
  const [showPillBuilder, setShowPillBuilder] = useState(false);
  const [editingPillId, setEditingPillId] = useState<string | null>(null);
  const [pillName, setPillName] = useState('');
  const [pillType, setPillType] = useState<'traditional' | 'hiit'>('traditional');
  const [pillExs, setPillExs] = useState<any[]>([{ _key: '1', name: '', sets: '', reps: '', duration: '', video_url: '', is_unilateral: false }]);
  const [pillBlocks, setPillBlocks] = useState<any[]>([{ _key: 'b1', name: 'Bloque 1', sets: '1', exercises: [{ _key: 'e1', name: '', sets: '', duration_reps: '', duration: '', video_url: '', is_unilateral: false }] }]);
  const [pillAssignedAthletes, setPillAssignedAthletes] = useState<string[]>([]);
  const [savingPill, setSavingPill] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem('timer_sounds_enabled').then(val => {
      if (val === 'false') setTimerSoundsEnabled(false);
    });
    AsyncStorage.getItem(SILENT_MODE_KEY).then(val => {
      setSilentModeSounds(val === 'true');
      setSoundInSilentMode(val === 'true');
    });
    
    AsyncStorage.getItem('theme_preference').then(val => {
      if (val) setSelectedTheme(val);
      else setSelectedTheme(themeMode || 'system');
    });

    if (!isAthlete) {
      loadPills();
      api.getAthletes().then(res => setAthletes(Array.isArray(res) ? res : [])).catch(console.log);
    }
  }, [isAthlete]);

  const loadPills = () => {
    api.getPills().then(res => setPills(Array.isArray(res) ? res : [])).catch(console.log);
  };

  const handleThemeChange = async (mode: string) => {
    setSelectedTheme(mode);
    // Aplica el tema al momento en toda la app (y lo guarda para la próxima vez)
    await updateTheme(mode);
  };

  const handlePickAvatar = async () => {
    try {
      let result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false, 
        quality: 1, 
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        setPendingAvatarData({ uri: asset.uri, width: asset.width, height: asset.height });
        setAvatarZoom(1);
        setShowAvatarModal(true);
      }
    } catch (error) {
      if (Platform.OS === 'web') window.alert("Error al seleccionar la imagen.");
      else Alert.alert("Error", "No se pudo seleccionar la imagen.");
    }
  };

  const handleConfirmAvatar = async () => {
    if (!pendingAvatarData) return;
    setShowAvatarModal(false);
    setUploadingAvatar(true);

    try {
      const { width, height, uri } = pendingAvatarData;
      const minDimension = Math.min(width, height);
      const cropSize = minDimension / avatarZoom; 
      
      const originX = (width - cropSize) / 2;
      const originY = (height - cropSize) / 2;

      const manipulated = await ImageManipulator.manipulateAsync(
        uri,
        [
          { crop: { originX, originY, width: cropSize, height: cropSize } },
          { resize: { width: 300, height: 300 } }
        ],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );

      const base64Image = `data:image/jpeg;base64,${manipulated.base64}`;
      let finalUrl = '';

      const CLOUD_NAME = 'slsdfq8t'; 
      const UPLOAD_PRESET = 'fittracker_preset'; 

      const data = new FormData();
      data.append('file', base64Image);
      data.append('upload_preset', UPLOAD_PRESET);
      data.append('cloud_name', CLOUD_NAME);

      try {
        const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`, {
          method: 'POST',
          body: data,
        });

        const cloudRes = await res.json();
        
        if (cloudRes.secure_url) {
          finalUrl = cloudRes.secure_url;
        } else {
          throw new Error(cloudRes.error?.message || "No se pudo subir a Cloudinary");
        }
      } catch (uploadErr) {
        console.log("Error Cloudinary:", uploadErr);
        if (Platform.OS === 'web') window.alert("Error al subir imagen a la nube.");
        else Alert.alert("Error", "No se pudo subir la imagen a la nube.");
        setUploadingAvatar(false);
        setPendingAvatarData(null);
        return; 
      }

      setAvatarUrl(finalUrl);

      if (api.updateProfile) await api.updateProfile({ avatar_url: finalUrl });
      if (updateUser) updateUser({ ...user, avatar_url: finalUrl });
      await AsyncStorage.setItem('cached_avatar', finalUrl);

      if (Platform.OS === 'web') window.alert("Foto de perfil actualizada.");
      else Alert.alert("¡Éxito!", "Foto de perfil actualizada correctamente.");
    } catch (error) {
      if (Platform.OS === 'web') window.alert("Error al procesar la imagen.");
      else Alert.alert("Error", "No se pudo procesar la foto de perfil.");
    } finally {
      setUploadingAvatar(false);
      setPendingAvatarData(null);
    }
  };

  const toggleTimerSounds = async (value: boolean) => {
    setTimerSoundsEnabled(value);
    await AsyncStorage.setItem('timer_sounds_enabled', value ? 'true' : 'false');
    // Al activarlos suena un pitido de prueba (y el toque deja el audio del navegador desbloqueado)
    if (value && Platform.OS === 'web') { unlockWebAudio(); playWebBeep('long'); }
  };

  const toggleSilentModeSounds = async (value: boolean) => {
    setSilentModeSounds(value);
    setSoundInSilentMode(value);
    await AsyncStorage.setItem(SILENT_MODE_KEY, value ? 'true' : 'false');
    if (Platform.OS === 'web') { unlockWebAudio(); playWebBeep('short'); }
  };

  const toggleEmail = async (value: boolean) => {
    if (loadingEmail) return;
    setLoadingEmail(true);
    setEmailEnabled(value);
    
    try {
      if (api.updateProfile) {
        await api.updateProfile({ email_notifications: value });
      }
      if (updateUser) {
        updateUser({ ...user, email_notifications: value });
      }
    } catch (e) {
      setEmailEnabled(!value);
      if (Platform.OS === 'web') window.alert("Error guardando preferencias.");
      else Alert.alert("Error", "No se pudo actualizar la preferencia de correos.");
    } finally {
      setLoadingEmail(false);
    }
  };
  
  // --- Resúmenes de las deportistas (entrenador): notificación en la app y/o WhatsApp ---
  const savedWa = user?.summary_whatsapp === undefined ? true : !!user?.summary_whatsapp;   // quien nunca eligió seguía con WhatsApp
  const [chApp, setChApp] = useState(true);
  const [savedApp, setSavedApp] = useState(true);
  const [chWa, setChWa] = useState(savedWa);
  const [chPhone, setChPhone] = useState(user?.phone || '');
  const [savingChannels, setSavingChannels] = useState(false);
  const [channelsSavedAt, setChannelsSavedAt] = useState(0);
  useEffect(() => { setChWa(savedWa); setChPhone(user?.phone || ''); }, [savedWa, user?.phone]);
  useEffect(() => {
    if (isAthlete || !user?.id) return;
    api.getPushConfig().then(cfg => { const v = cfg.prefs?.workout_completed !== false; setChApp(v); setSavedApp(v); }).catch(() => {});
  }, [isAthlete, user?.id]);
  const channelsDirty = chApp !== savedApp || chWa !== savedWa || (chWa && (chPhone || '') !== (user?.phone || ''));
  const saveChannels = async () => {
    if (!chApp && !chWa) { Alert.alert('Elige al menos una', 'Elige notificación en la app, WhatsApp o las dos.'); return; }
    if (chWa && !isValidIntlPhone(chPhone)) { Alert.alert('Falta tu teléfono', 'Para WhatsApp, elige el prefijo del país y escribe tu teléfono.'); return; }
    setSavingChannels(true);
    try {
      await api.updateProfile(chWa ? { phone: chPhone, summary_whatsapp: true } : { summary_whatsapp: false });
      await api.savePushPrefs({ workout_completed: chApp, workout_skipped: chApp });
      updateUser(chWa ? { phone: chPhone, summary_whatsapp: true } : { summary_whatsapp: false });
      setSavedApp(chApp); setChannelsSavedAt(Date.now());
      Alert.alert('¡Listo!', 'Guardado cómo quieres recibir los resúmenes.');
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'No se pudo guardar.');
    } finally {
      setSavingChannels(false);
    }
  };

  // (el teléfono del entrenador va en "Resúmenes de tus deportistas"; aquí solo el de la deportista)
  const phoneChanged = isAthlete && (phone || '') !== (user?.phone || '');
  const handleSaveProfile = async () => {
    if (!name.trim()) { Alert.alert('Falta tu nombre', 'Escribe tu nombre para guardar el perfil.'); return; }
    if (phoneChanged && phone && !isValidIntlPhone(phone)) {
      Alert.alert('Teléfono incompleto', 'Elige el prefijo del país y escribe el número.');
      return;
    }
    setSavingProfile(true);
    try {
      await api.updateProfile(phoneChanged ? { name: name.trim(), phone } : { name: name.trim() });
      updateUser(phoneChanged ? { name: name.trim(), phone } : { name: name.trim() });
      Alert.alert('¡Listo!', 'Perfil actualizado.');
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'No se pudo guardar el perfil.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveMeasurements = async () => {
    const hasData = Object.values(measurements).some(val => val.trim() !== '');
    if (!hasData) return;
    setSavingMeasures(true);
    try {
      const today = localDateStr();
      const measuresToSave = [
        { key: 'weight', name: 'peso', val: measurements.weight, unit: 'kg' },
        { key: 'shoulders', name: 'hombros', val: measurements.shoulders, unit: 'cm' },
        { key: 'chest', name: 'pecho', val: measurements.chest, unit: 'cm' },
        { key: 'arm', name: 'brazo', val: measurements.arm, unit: 'cm' },
        { key: 'thigh', name: 'muslo', val: measurements.thigh, unit: 'cm' }
      ];
      for (const m of measuresToSave) {
        if (m.val.trim() !== '' && api.createTest) {
          await api.createTest({ athlete_id: user?.id, test_type: 'medicion', test_name: m.key, value: parseFloat(m.val.replace(',','.')), unit: m.unit, date: today });
        }
      }
      setMeasurements({ weight: '', shoulders: '', chest: '', arm: '', thigh: '' });
      if (Platform.OS === 'web') window.alert("Mediciones guardadas.");
    } finally {
      setSavingMeasures(false);
    }
  };

  const handleShareApp = async () => {
    try {
      await Share.share({
        message: '¡Entrena conmigo en Fit Tracker! Entra aquí con el email y la contraseña que te he dado: https://fit-tracker-azure-iota.vercel.app/',
        url: 'https://fit-tracker-azure-iota.vercel.app/', 
        title: 'Fit Tracker App'
      });
    } catch (error: any) {}
  };

  const handleLogout = async () => {
    const pending = await syncManager.getPendingCount();
    const message = pending > 0
      ? `Tienes ${pending} ${pending === 1 ? 'cambio' : 'cambios'} sin subir al servidor. Si cierras sesión ahora se perderán. Conéctate a internet y espera a que se suban antes de salir.\n\n¿Cerrar sesión igualmente?`
      : '¿Seguro que quieres salir?';
    Alert.alert('Cerrar sesión', message, [{ text: 'Cancelar', style: 'cancel' }, { text: 'Salir', style: 'destructive', onPress: async () => { await logout(); router.replace('/'); } }]);
  };

  const openNewPillBuilder = () => {
    setEditingPillId(null);
    setPillName('');
    setPillType('traditional');
    setPillExs([{ _key: Math.random().toString(), name: '', sets: '', reps: '', duration: '', video_url: '', is_unilateral: false }]);
    setPillBlocks([{ _key: Math.random().toString(), name: 'Bloque 1', sets: '1', exercises: [{ _key: Math.random().toString(), name: '', sets: '', duration_reps: '', duration: '', video_url: '', is_unilateral: false }] }]);
    setPillAssignedAthletes([]);
    setShowPillBuilder(true);
  };

  const openEditPillBuilder = (pill: any) => {
    setEditingPillId(pill.id);
    setPillName(pill.name);
    setPillType(pill.is_hiit ? 'hiit' : 'traditional');
    setPillAssignedAthletes(pill.assigned_athletes || []);
    
    if (pill.is_hiit) {
      const blocks = (pill.exercises || []).map((b: any) => ({
        _key: Math.random().toString(),
        name: b.name || '',
        sets: b.sets || '1',
        exercises: (b.hiit_exercises || b.exercises || []).map((e: any) => ({
          _key: Math.random().toString(),
          name: e.name || '',
          sets: String(e.sets || '1'),
          duration_reps: e.duration_reps || '',
          duration: e.duration || '',
          video_url: e.video_url || '',
          is_unilateral: !!e.is_unilateral
        }))
      }));
      setPillBlocks(blocks.length > 0 ? blocks : [{ _key: Math.random().toString(), name: 'Bloque 1', sets: '1', exercises: [{ _key: Math.random().toString(), name: '', sets: '', duration_reps: '', duration: '', video_url: '', is_unilateral: false }] }]);
    } else {
      const exs = (pill.exercises || []).map((e: any) => ({
        _key: Math.random().toString(),
        name: e.name || '',
        sets: e.sets || '',
        reps: e.reps || '',
        duration: e.duration || '',
        video_url: e.video_url || '',
        is_unilateral: !!e.is_unilateral
      }));
      setPillExs(exs.length > 0 ? exs : [{ _key: Math.random().toString(), name: '', sets: '', reps: '', duration: '', video_url: '', is_unilateral: false }]);
    }
    
    setShowPillBuilder(true);
  };

  const handleSavePill = async () => {
    if (!pillName.trim()) { 
      if (Platform.OS === 'web') window.alert("Ponle un nombre a la píldora.");
      else Alert.alert("Aviso", "Ponle un nombre a la píldora."); 
      return; 
    }
    
    let exercisesToSave = [];
    
    if (pillType === 'traditional') {
      exercisesToSave = pillExs.filter(e => e.name.trim()).map(e => ({
        name: e.name, 
        sets: e.sets, 
        reps: e.reps, 
        duration: e.duration, 
        weight: '',
        rest: '', 
        rest_exercise: '', 
        video_url: e.video_url, 
        exercise_notes: '', 
        is_unilateral: !!e.is_unilateral
      }));
    } else {
      exercisesToSave = pillBlocks.filter(b => b.exercises.some((e:any) => e.name.trim())).map(block => ({
        is_hiit_block: true, 
        name: block.name, 
        sets: block.sets, 
        rest_exercise: '0', 
        rest_block: '0', 
        rest_between_blocks: '60',
        hiit_exercises: block.exercises.filter((e:any) => e.name.trim()).map((e:any) => ({
          name: e.name, 
          sets: String(e.sets || '1'),
          duration_reps: e.duration_reps, 
          duration: e.duration, 
          exercise_notes: '', 
          video_url: e.video_url, 
          is_unilateral: !!e.is_unilateral
        }))
      }));
    }

    if (exercisesToSave.length === 0) { 
      if (Platform.OS === 'web') window.alert("Añade al menos un ejercicio.");
      else Alert.alert("Aviso", "Añade al menos un ejercicio."); 
      return; 
    }

    setSavingPill(true);
    try {
      const payload = { 
        name: pillName.trim(), 
        is_hiit: pillType === 'hiit', 
        exercises: exercisesToSave,
        assigned_athletes: pillAssignedAthletes
      };
      
      if (editingPillId) {
        await api.updatePill(editingPillId, payload);
      } else {
        await api.createPill(payload);
      }
      
      setShowPillBuilder(false);
      loadPills();
    } catch (e: any) { 
      if (Platform.OS === 'web') window.alert(e.message || "Error al guardar");
      else Alert.alert("Error", e.message); 
    } finally { 
      setSavingPill(false); 
    }
  };

  const handleDeletePill = async (id: string) => {
    try { await api.deletePill(id); loadPills(); } 
    catch (e) { 
      if (Platform.OS === 'web') window.alert("Error al borrar la píldora.");
      else Alert.alert("Error", "No se pudo borrar la píldora."); 
    }
  };

  const renderInputBox = (label: string, iconName: any, value: string, onChange: (t: string) => void, placeholder: string) => (
    <View style={styles.measureCol}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 6 }}>
        <Ionicons name={iconName} size={16} color={colors.primary} />
        <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>{label}</Text>
      </View>
      <TextInput style={[styles.measureInput, { color: colors.textPrimary, backgroundColor: colors.background, borderColor: colors.border }]} keyboardType="numeric" value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.textSecondary} />
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1 }}>
        
        {/* HEADER */}
        <View style={styles.header}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver" onPress={() => goBack(router)} style={styles.backBtn}><Ionicons name="arrow-back" size={26} color={colors.textPrimary} /></TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Ajustes</Text>
          <View style={{ width: 40 }} />
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          
          <View style={styles.profileHeader}>
            <TouchableOpacity 
              onPress={handlePickAvatar} 
              style={[styles.avatarCircle, { backgroundColor: colors.primary }]}
              activeOpacity={0.8}
            >
              {uploadingAvatar ? (
                <ActivityIndicator color="#FFF" size="small" />
              ) : avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
              ) : (
                <Text style={styles.avatarText}>{name.charAt(0).toUpperCase() || 'U'}</Text>
              )}
              <View style={[styles.cameraBadge, { backgroundColor: colors.background }]}>
                <Ionicons name="camera" size={12} color={colors.textPrimary} />
              </View>
            </TouchableOpacity>
            
            <View style={styles.profileTextWrapper}>
              <Text style={[styles.profileName, { color: colors.textPrimary }]}>{name || 'Usuario'}</Text>
              <Text style={[styles.roleText, { color: colors.textSecondary }]}>{isAthlete ? 'DEPORTISTA' : 'ENTRENADOR'}</Text>
            </View>
          </View>

          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            <View style={styles.inputRow}>
              <Ionicons name="person-outline" size={20} color={colors.textSecondary} style={{ marginRight: 10 }} />
              <TextInput style={[styles.input, { color: colors.textPrimary }]} value={name} onChangeText={setName} placeholder="Tu nombre completo" placeholderTextColor={colors.textSecondary} />
            </View>
            {isAthlete && (
              <View style={{ marginTop: 12 }}>
                <PhoneInput value={phone} onChange={setPhone} colors={colors} label="Tu teléfono (WhatsApp)" compact />
              </View>
            )}
            {(name.trim() !== user?.name || phoneChanged) && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Guardar perfil" style={[styles.saveProfileBtn, { backgroundColor: colors.primary }]} onPress={handleSaveProfile} disabled={savingProfile}>
                {savingProfile ? <ActivityIndicator color="#FFF" size="small" /> : <Text style={styles.saveProfileBtnText}>Guardar</Text>}
              </TouchableOpacity>
            )}
          </View>

          <Text style={[styles.sectionTitle, { marginTop: 25 }]}>APARIENCIA</Text>
          <View style={[styles.card, { backgroundColor: colors.surface, paddingVertical: 12 }]}>
            <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'space-between' }}>
              {[
                { id: 'light', label: 'Claro', icon: 'sunny' },
                { id: 'dark', label: 'Oscuro', icon: 'moon' },
                { id: 'system', label: 'Auto', icon: 'phone-portrait' }
              ].map((m) => {
                const isSelected = selectedTheme === m.id;
                return (
                  <TouchableOpacity 
                    key={m.id} 
                    style={[styles.themeBtn, isSelected && { backgroundColor: colors.primary + '20', borderWidth: 1, borderColor: colors.primary }]} 
                    onPress={() => handleThemeChange(m.id)}
                  >
                    <Ionicons name={m.icon as any} size={24} color={isSelected ? colors.primary : colors.textSecondary} />
                    <Text style={[styles.themeBtnText, { color: isSelected ? colors.primary : colors.textSecondary }]}>{m.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
          
          {!isAthlete && (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 25 }]}>RESÚMENES DE TUS DEPORTISTAS</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 12, lineHeight: 18 }}>Cuando una deportista termina (o salta) una sesión, ¿cómo quieres enterarte? Puedes elegir las dos.</Text>
                <SummaryChannelsPicker app={chApp} whatsapp={chWa} phone={chPhone} colors={colors}
                  onChange={v => { setChApp(v.app); setChWa(v.whatsapp); setChPhone(v.phone); }} />
                {chApp && (
                  <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 10, lineHeight: 17 }}>
                    Para que la notificación te llegue al móvil, activa también «Avisos en este dispositivo» aquí debajo.
                  </Text>
                )}
                {channelsDirty && (
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Guardar resúmenes" onPress={saveChannels} disabled={savingChannels}
                    style={[styles.saveProfileBtn, { backgroundColor: colors.primary }]}>
                    {savingChannels ? <ActivityIndicator color="#FFF" size="small" /> : <Text style={styles.saveProfileBtnText}>Guardar</Text>}
                  </TouchableOpacity>
                )}
              </View>
            </>
          )}

          {(user?.role === 'athlete' || user?.role === 'trainer') && <PushSettings key={`push-${channelsSavedAt}`} role={user.role} colors={colors} />}

          <Text style={[styles.sectionTitle, { marginTop: 25 }]}>NOTIFICACIONES Y AUDIO</Text>
          <View style={[styles.cardList, { backgroundColor: colors.surface }]}>
            <View style={styles.settingRowAction}>
              <View style={styles.settingIconText}>
                <View style={[styles.iconBox, { backgroundColor: '#3B82F615' }]}>
                  <Ionicons name="mail" size={20} color="#3B82F6" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingText, { color: colors.textPrimary }]}>Avisos por Correo</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                    Recibe notificaciones importantes por email
                  </Text>
                </View>
              </View>
              <Switch 
                accessibilityLabel="Avisos por correo"
                value={emailEnabled} 
                onValueChange={toggleEmail} 
                trackColor={{ false: colors.border, true: colors.primary }} 
                thumbColor="#FFF" 
              />
            </View>

            {isAthlete && (
              <>
                <View style={[styles.divider, { backgroundColor: colors.border }]} />
                <View style={styles.settingRowAction}>
                  <View style={styles.settingIconText}>
                    <View style={[styles.iconBox, { backgroundColor: '#10B98115' }]}><Ionicons name="volume-high" size={20} color="#10B981" /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.settingText, { color: colors.textPrimary }]}>Pitidos de Entreno</Text>
                      <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>Cortos en 3, 2, 1 · largo al empezar y al terminar el ejercicio</Text>
                    </View>
                  </View>
                  <Switch accessibilityLabel="Pitidos de entreno" value={timerSoundsEnabled} onValueChange={toggleTimerSounds} trackColor={{ false: colors.border, true: colors.primary }} thumbColor="#FFF" />
                </View>
                {Platform.OS === 'web' && timerSoundsEnabled && (
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Probar pitidos" onPress={playCountdownDemo}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', marginLeft: 52, marginBottom: 12, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: colors.primary + '15' }}>
                    <Ionicons name="play" size={14} color={colors.primary} />
                    <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 13 }}>Probar pitidos (3, 2, 1… ¡ya!)</Text>
                  </TouchableOpacity>
                )}
                {Platform.OS === 'web' && timerSoundsEnabled && (
                  <>
                    <View style={[styles.divider, { backgroundColor: colors.border }]} />
                    <View style={styles.settingRowAction}>
                      <View style={styles.settingIconText}>
                        <View style={[styles.iconBox, { backgroundColor: '#10B98115' }]}><Ionicons name="notifications-off" size={20} color="#10B981" /></View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.settingText, { color: colors.textPrimary }]}>Sonar con el iPhone en silencio</Text>
                          <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                            {silentModeSounds
                              ? 'Activado: suenan aunque el iPhone esté en silencio, pero tu música se pausa.'
                              : 'Desactivado (recomendado): suenan por encima de tu música sin pararla. Con el interruptor de silencio puesto, no suenan.'}
                          </Text>
                        </View>
                      </View>
                      <Switch accessibilityLabel="Sonar en modo silencio" value={silentModeSounds} onValueChange={toggleSilentModeSounds} trackColor={{ false: colors.border, true: colors.primary }} thumbColor="#FFF" />
                    </View>
                  </>
                )}
              </>
            )}
          </View>

          {/* GESTOR DE PÍLDORAS (SOLO ENTRENADOR) */}
          {!isAthlete && (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 25 }]}>GESTOR DE PÍLDORAS (PREHAB/CALENTAMIENTO)</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                {pills.length === 0 ? (
                  <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 15 }}>No tienes píldoras guardadas. Crea bloques base para inyectar en las sesiones.</Text>
                ) : (
                  <View style={{ gap: 10, marginBottom: 15 }}>
                    {pills.map(p => {
                      const assignedCount = p.assigned_athletes?.length || 0;
                      return (
                        <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 14 }}>{p.name}</Text>
                            <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 2 }}>
                              {p.is_hiit ? 'Formato Circuito' : 'Formato Fuerza'} • {p.exercises?.length || 0} bloques
                              {assignedCount > 0 ? ` • ${assignedCount} atleta(s) asignados` : ''}
                            </Text>
                          </View>
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Editar" onPress={() => openEditPillBuilder(p)} style={{ padding: 6, backgroundColor: 'rgba(59, 130, 246, 0.1)', borderRadius: 6 }}>
                              <Ionicons name="pencil" size={16} color="#3B82F6" />
                            </TouchableOpacity>
                            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Eliminar" onPress={() => handleDeletePill(p.id)} style={{ padding: 6, backgroundColor: 'rgba(239, 68, 68, 0.1)', borderRadius: 6 }}>
                              <Ionicons name="trash" size={16} color="#EF4444" />
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}
                
                <TouchableOpacity style={[styles.saveBtn, { backgroundColor: colors.primary, flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 12 }]} onPress={openNewPillBuilder}>
                  <Ionicons name="add" size={18} color="#FFF" />
                  <Text style={[styles.saveBtnText, { color: '#FFF', fontSize: 13 }]}>Crear Nueva Píldora</Text>
                </TouchableOpacity>
              </View>
            </>
          )}

          {isAthlete ? (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 25 }]}>ACTUALIZAR MEDICIONES</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <View style={styles.measureRow}>
                  {renderInputBox("Peso (kg)", "scale", measurements.weight, (t) => setMeasurements({...measurements, weight: t}), "Ej: 75")}
                  {renderInputBox("Hombros (cm)", "resize", measurements.shoulders, (t) => setMeasurements({...measurements, shoulders: t}), "Ej: 110")}
                </View>
                <View style={styles.measureRow}>
                  {renderInputBox("Pecho (cm)", "shirt", measurements.chest, (t) => setMeasurements({...measurements, chest: t}), "Ej: 98")}
                  {renderInputBox("Brazo (cm)", "fitness", measurements.arm, (t) => setMeasurements({...measurements, arm: t}), "Ej: 35")}
                </View>
                <TouchableOpacity style={[styles.saveBtn, { backgroundColor: colors.primary, marginTop: 10 }]} onPress={handleSaveMeasurements} disabled={savingMeasures}>
                  {savingMeasures ? <ActivityIndicator color="#FFF" /> : <Text style={[styles.saveBtnText, { color: '#FFF' }]}>Guardar Mediciones</Text>}
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 25 }]}>COMPARTIR APP</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <Text style={{ color: colors.textSecondary, marginBottom: 15, fontSize: 14, lineHeight: 22 }}>
                  Comparte este enlace con tus deportistas para que se registren fácilmente en tu equipo.
                </Text>
                <TouchableOpacity style={[styles.saveBtn, { backgroundColor: colors.primary, flexDirection: 'row', justifyContent: 'center', gap: 10 }]} onPress={handleShareApp}>
                  <Ionicons name="share-social" size={20} color="#FFF" />
                  <Text style={[styles.saveBtnText, { color: '#FFF' }]}>Compartir Enlace</Text>
                </TouchableOpacity>
              </View>

              <Text style={[styles.sectionTitle, { marginTop: 25 }]}>LIBRERÍA DE ICONOS DEPORTIVOS</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <Text style={{ color: colors.textSecondary, marginBottom: 15, fontSize: 13 }}>
                  Estos iconos aparecen en el calendario cuando un atleta registra una sesión técnica o competición.
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 15 }}>
                  {Object.entries(SPORT_ICON_MAP).map(([key, value]) => (
                    <View key={key} style={{ alignItems: 'center', width: '20%' }}>
                      <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: colors.border }}>
                         {value.lib === 'Ionicons' ? (
                           <Ionicons name={value.icon as any} size={20} color={colors.textPrimary} />
                         ) : (
                           <MaterialCommunityIcons name={value.icon as any} size={20} color={colors.textPrimary} />
                         )}
                      </View>
                      <Text style={{ fontSize: 9, color: colors.textSecondary, marginTop: 4, textTransform: 'uppercase' }}>{key}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </>
          )}

          <Text style={[styles.sectionTitle, { marginTop: 25 }]}>AYUDA</Text>
          <View style={[styles.cardList, { backgroundColor: colors.surface }]}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver el tutorial de bienvenida" style={styles.settingRowAction} onPress={() => setShowTutorial(true)}>
              <View style={styles.settingIconText}>
                <View style={[styles.iconBox, { backgroundColor: '#8B5CF615' }]}><Ionicons name="school" size={20} color="#8B5CF6" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingText, { color: colors.textPrimary }]}>Ver el tutorial de bienvenida</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>Lo más importante de la app en unos pasos</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Informar de un problema" style={styles.settingRowAction} onPress={() => setShowReportForm(true)}>
              <View style={styles.settingIconText}>
                <View style={[styles.iconBox, { backgroundColor: '#EF444415' }]}><Ionicons name="bug" size={20} color="#EF4444" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingText, { color: colors.textPrimary }]}>Informar de un problema</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>Algo no funciona o tienes una idea para mejorar la app</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
            {(!isAthlete || reportsSummary.total > 0) && (
              <>
                <View style={[styles.divider, { backgroundColor: colors.border }]} />
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={isAthlete ? 'Mis informes' : 'Problemas reportados'} style={styles.settingRowAction} onPress={() => setShowReportsInbox(true)}>
                  <View style={styles.settingIconText}>
                    <View style={[styles.iconBox, { backgroundColor: '#3B82F615' }]}><Ionicons name={isAthlete ? 'document-text' : 'file-tray-full'} size={20} color="#3B82F6" /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.settingText, { color: colors.textPrimary }]}>{isAthlete ? 'Mis informes' : 'Problemas reportados'}</Text>
                      <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                        {isAthlete
                          ? `${reportsSummary.total} enviado${reportsSummary.total === 1 ? '' : 's'}${reportsSummary.replied ? ` · ${reportsSummary.replied} con respuesta` : ''}`
                          : 'Los que envían tus deportistas y los tuyos'}
                      </Text>
                    </View>
                  </View>
                  {!isAthlete && reportsSummary.open > 0 && (
                    <View style={{ backgroundColor: '#EF4444', borderRadius: 11, minWidth: 22, height: 22, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', marginRight: 6 }}>
                      <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 12 }}>{reportsSummary.open}</Text>
                    </View>
                  )}
                  <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
              </>
            )}
          </View>

          <Text style={[styles.sectionTitle, { marginTop: 25 }]}>ZONA DE PELIGRO</Text>
          <View style={[styles.cardList, { backgroundColor: colors.surface, marginBottom: 40 }]}>
            <TouchableOpacity style={styles.settingRowAction} onPress={handleLogout}>
              <View style={[styles.iconBox, { backgroundColor: '#EF444415' }]}><Ionicons name="log-out" size={20} color="#EF4444" /></View>
              <Text style={[styles.settingText, { color: '#EF4444', marginLeft: 16, flex: 1 }]}>Cerrar Sesión</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {(user?.role === 'athlete' || user?.role === 'trainer') && (
        <>
          <ProblemReportModal visible={showReportForm} onClose={() => setShowReportForm(false)} colors={colors} role={user.role}
            onSent={() => api.getProblemReports().then(summarizeReports).catch(() => {})}
            onOpenReports={() => { setShowReportForm(false); setShowReportsInbox(true); }} />
          <TutorialOverlay isVisible={showTutorial} onClose={() => setShowTutorial(false)} role={user.role} gender={user.gender} name={user.name} />
          <ReportsInbox visible={showReportsInbox} onClose={() => { setShowReportsInbox(false); if (params.reports) router.setParams({ reports: undefined } as any); }}
            colors={colors} role={user.role} userId={user.id} onChanged={summarizeReports} />
        </>
      )}

      {/* --- MODAL DE AJUSTE Y ZOOM DE AVATAR CIRCULAR --- */}
      <Modal visible={showAvatarModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.surface, alignItems: 'center' }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary, marginBottom: 8 }]}>Ajustar Foto de Perfil</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: 'center', marginBottom: 20 }}>
              Usa el zoom para encajar tu rostro en el círculo de previsualización.
            </Text>

            <View style={[styles.avatarPreviewCircle, { borderColor: colors.primary }]}>
              {pendingAvatarData && (
                <Image 
                  source={{ uri: pendingAvatarData.uri }} 
                  style={[styles.avatarPreviewImage, { transform: [{ scale: avatarZoom }] }]} 
                  resizeMode="cover"
                />
              )}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, marginBottom: 25 }}>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Quitar" 
                style={[styles.zoomBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
                onPress={() => setAvatarZoom(prev => Math.max(1, prev - 0.2))}
              >
                <Ionicons name="remove" size={20} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 14, minWidth: 50, textAlign: 'center' }}>
                {Math.round(avatarZoom * 100)}%
              </Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Añadir" 
                style={[styles.zoomBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
                onPress={() => setAvatarZoom(prev => Math.min(3, prev + 0.2))}
              >
                <Ionicons name="add" size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', gap: 12, width: '100%' }}>
              <TouchableOpacity 
                style={[styles.modalBtn, { backgroundColor: colors.surfaceHighlight, borderWidth: 1, borderColor: colors.border }]} 
                onPress={() => { setShowAvatarModal(false); setPendingAvatarData(null); }}
              >
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={[styles.modalBtn, { backgroundColor: colors.primary }]} 
                onPress={handleConfirmAvatar}
              >
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Confirmar y Guardar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* --- MODAL CREADOR / EDITOR DE PÍLDORAS CON ASIGNACIÓN DE DEPORTISTAS --- */}
      <Modal visible={showPillBuilder} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.modalContent, { backgroundColor: colors.surface, height: '90%' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
              <Text style={{ fontSize: 20, fontWeight: '900', color: colors.textPrimary }}>
                {editingPillId ? 'Editar Píldora' : 'Constructor de Píldoras'}
              </Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setShowPillBuilder(false)}><Ionicons name="close" size={24} color={colors.textSecondary} /></TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 30 }}>
              <TextInput style={[styles.pillInput, { color: colors.textPrimary, borderColor: colors.border }]} value={pillName} onChangeText={setPillName} placeholder="Nombre (ej: Activación Hombros / Protocolo Reset)" placeholderTextColor={colors.textSecondary} />
              
              <View style={[styles.typeSelector, { backgroundColor: colors.background, borderColor: colors.border, marginBottom: 15 }]}>
                <TouchableOpacity style={[styles.typeBtn, pillType === 'traditional' && { backgroundColor: colors.primary }]} onPress={() => setPillType('traditional')}><Text style={{ color: pillType === 'traditional' ? '#FFF' : colors.textSecondary, fontWeight: '700' }}>Fuerza</Text></TouchableOpacity>
                <TouchableOpacity style={[styles.typeBtn, pillType === 'hiit' && { backgroundColor: colors.error || '#EF4444' }]} onPress={() => setPillType('hiit')}><Text style={{ color: pillType === 'hiit' ? '#FFF' : colors.textSecondary, fontWeight: '700' }}>Circuito</Text></TouchableOpacity>
              </View>

              {athletes.length > 0 && (
                <View style={{ marginBottom: 20 }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '800', marginBottom: 8, letterSpacing: 0.5 }}>
                    ASIGNAR COMO PÍLDORA SOS DE FATIGA PARA:
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {athletes.map(a => {
                      const isSelected = pillAssignedAthletes.includes(a.id);
                      return (
                        <TouchableOpacity
                          key={a.id}
                          style={{ 
                            paddingHorizontal: 14, 
                            paddingVertical: 8, 
                            borderRadius: 20, 
                            borderWidth: 1.5, 
                            borderColor: isSelected ? colors.primary : colors.border, 
                            backgroundColor: isSelected ? colors.primary + '18' : colors.surfaceHighlight,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6
                          }}
                          onPress={() => {
                            if (isSelected) {
                              setPillAssignedAthletes(prev => prev.filter(id => id !== a.id));
                            } else {
                              setPillAssignedAthletes(prev => [...prev, a.id]);
                            }
                          }}
                        >
                          <Ionicons name={isSelected ? "checkmark-circle" : "person-outline"} size={16} color={isSelected ? colors.primary : colors.textSecondary} />
                          <Text style={{ color: isSelected ? colors.primary : colors.textPrimary, fontSize: 13, fontWeight: '800' }}>{a.name}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              {pillType === 'traditional' ? (
                <View style={{ gap: 10 }}>
                  {pillExs.map((ex, i) => (
                    <View key={ex._key} style={[styles.pillExCard, { borderColor: colors.border }]}>
                      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                        <TextInput style={[styles.pillExInput, { flex: 1, color: colors.textPrimary, borderColor: colors.border }]} value={ex.name} onChangeText={v => { const n = [...pillExs]; n[i].name = v; setPillExs(n); }} placeholder="Nombre del ejercicio" placeholderTextColor={colors.textSecondary} />
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Eliminar" onPress={() => setPillExs(pillExs.filter((_, idx) => idx !== i))}><Ionicons name="trash-outline" size={20} color={colors.error || '#EF4444'} /></TouchableOpacity>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
                        <TextInput style={[styles.pillExInput, { flex: 1, color: colors.textPrimary, borderColor: colors.border }]} value={ex.sets} onChangeText={v => { const n = [...pillExs]; n[i].sets = v; setPillExs(n); }} placeholder="Series" placeholderTextColor={colors.textSecondary} />
                        <TextInput style={[styles.pillExInput, { flex: 1, color: colors.textPrimary, borderColor: colors.border }]} value={ex.reps} onChangeText={v => { const n = [...pillExs]; n[i].reps = v; setPillExs(n); }} placeholder="Reps" placeholderTextColor={colors.textSecondary} />
                        <TextInput style={[styles.pillExInput, { flex: 1, color: colors.textPrimary, borderColor: colors.border }]} value={ex.duration} onChangeText={v => { const n = [...pillExs]; n[i].duration = v; setPillExs(n); }} placeholder="Tiempo" placeholderTextColor={colors.textSecondary} />
                      </View>
                      <TextInput style={[styles.pillExInput, { color: colors.textPrimary, borderColor: colors.border, marginTop: 8 }]} value={ex.video_url} onChangeText={v => { const n = [...pillExs]; n[i].video_url = v; setPillExs(n); }} placeholder="URL YouTube (opcional)" placeholderTextColor={colors.textSecondary} />
                      <TouchableOpacity onPress={() => { const n = [...pillExs]; n[i].is_unilateral = !n[i].is_unilateral; setPillExs(n); }} style={{flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8}}>
                        <Ionicons name={ex.is_unilateral ? "checkbox" : "square-outline"} size={18} color={ex.is_unilateral ? colors.primary : colors.textSecondary} />
                        <Text style={{color: ex.is_unilateral ? colors.primary : colors.textSecondary, fontSize: 12, fontWeight: '700'}}>Unilateral</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                  <TouchableOpacity onPress={() => setPillExs([...pillExs, { _key: Math.random().toString(), name: '', sets: '', reps: '', duration: '', video_url: '', is_unilateral: false }])} style={[styles.addExBtnBig, { borderColor: colors.primary }]}><Text style={{ color: colors.primary, fontWeight: '700' }}>+ Añadir Ejercicio</Text></TouchableOpacity>
                </View>
              ) : (
                <View style={{ gap: 15 }}>
                  {pillBlocks.map((block, bIdx) => (
                    <View key={block._key} style={[styles.pillExCard, { borderColor: colors.border }]}>
                      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', marginBottom: 10 }}>
                        <TextInput style={[styles.pillExInput, { flex: 1, color: colors.textPrimary, borderColor: colors.border, fontWeight: '700' }]} value={block.name} onChangeText={v => { const n = [...pillBlocks]; n[bIdx].name = v; setPillBlocks(n); }} placeholder="Nombre del bloque" placeholderTextColor={colors.textSecondary} />
                        <TextInput style={[styles.pillExInput, { width: 70, color: colors.textPrimary, borderColor: colors.border }]} value={block.sets} onChangeText={v => { const n = [...pillBlocks]; n[bIdx].sets = v; setPillBlocks(n); }} placeholder="Vueltas" placeholderTextColor={colors.textSecondary} keyboardType="numeric" />
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Eliminar" onPress={() => setPillBlocks(pillBlocks.filter((_, idx) => idx !== bIdx))}><Ionicons name="trash-outline" size={20} color={colors.error || '#EF4444'} /></TouchableOpacity>
                      </View>
                      
                      {block.exercises.map((ex: any, eIdx: number) => (
                        <View key={ex._key} style={{ paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: colors.primary, marginBottom: 10 }}>
                          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                            <TextInput style={[styles.pillExInput, { flex: 1, color: colors.textPrimary, borderColor: colors.border }]} value={ex.name} onChangeText={v => { const n = [...pillBlocks]; n[bIdx].exercises[eIdx].name = v; setPillBlocks(n); }} placeholder="Ejercicio" placeholderTextColor={colors.textSecondary} />
                            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Quitar" onPress={() => { const n = [...pillBlocks]; n[bIdx].exercises.splice(eIdx, 1); setPillBlocks(n); }}><Ionicons name="close-circle" size={18} color={colors.textSecondary} /></TouchableOpacity>
                          </View>
                          <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                            <TextInput style={[styles.pillExInput, { flex: 0.8, color: colors.textPrimary, borderColor: colors.border }]} value={ex.sets} onChangeText={v => { const n = [...pillBlocks]; n[bIdx].exercises[eIdx].sets = v; setPillBlocks(n); }} placeholder="Series" placeholderTextColor={colors.textSecondary} keyboardType="numeric" />
                            <TextInput style={[styles.pillExInput, { flex: 1.1, color: colors.textPrimary, borderColor: colors.border }]} value={ex.duration_reps} onChangeText={v => { const n = [...pillBlocks]; n[bIdx].exercises[eIdx].duration_reps = v; setPillBlocks(n); }} placeholder="Reps" placeholderTextColor={colors.textSecondary} />
                            <TextInput style={[styles.pillExInput, { flex: 1.1, color: colors.textPrimary, borderColor: colors.border }]} value={ex.duration} onChangeText={v => { const n = [...pillBlocks]; n[bIdx].exercises[eIdx].duration = v; setPillBlocks(n); }} placeholder="Tiempo" placeholderTextColor={colors.textSecondary} />
                          </View>
                          <TextInput style={[styles.pillExInput, { color: colors.textPrimary, borderColor: colors.border, marginTop: 6 }]} value={ex.video_url} onChangeText={v => { const n = [...pillBlocks]; n[bIdx].exercises[eIdx].video_url = v; setPillBlocks(n); }} placeholder="URL YouTube (opcional)" placeholderTextColor={colors.textSecondary} />
                          <TouchableOpacity onPress={() => { const n = [...pillBlocks]; n[bIdx].exercises[eIdx].is_unilateral = !n[bIdx].exercises[eIdx].is_unilateral; setPillBlocks(n); }} style={{flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6}}>
                            <Ionicons name={ex.is_unilateral ? "checkbox" : "square-outline"} size={16} color={ex.is_unilateral ? colors.primary : colors.textSecondary} />
                            <Text style={{color: ex.is_unilateral ? colors.primary : colors.textSecondary, fontSize: 11, fontWeight: '700'}}>Unilateral</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                      <TouchableOpacity onPress={() => { const n = [...pillBlocks]; n[bIdx].exercises.push({ _key: Math.random().toString(), name: '', sets: '', duration_reps: '', duration: '', video_url: '', is_unilateral: false }); setPillBlocks(n); }} style={{ paddingVertical: 8 }}><Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>+ Añadir ejercicio al bloque</Text></TouchableOpacity>
                    </View>
                  ))}
                  <TouchableOpacity onPress={() => setPillBlocks([...pillBlocks, { _key: Math.random().toString(), name: `Bloque ${pillBlocks.length + 1}`, sets: '1', exercises: [{ _key: Math.random().toString(), name: '', sets: '', duration_reps: '', duration: '', video_url: '', is_unilateral: false }] }])} style={[styles.addExBtnBig, { borderColor: colors.error || '#EF4444', borderStyle: 'dashed' }]}><Text style={{ color: colors.error || '#EF4444', fontWeight: '700' }}>+ Añadir Bloque</Text></TouchableOpacity>
                </View>
              )}

            </ScrollView>

            <TouchableOpacity style={[styles.saveBtnBig, { backgroundColor: colors.primary, marginTop: 10 }]} onPress={handleSavePill} disabled={savingPill}>
              {savingPill ? <ActivityIndicator color="#FFF" /> : <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 16 }}>{editingPillId ? 'GUARDAR CAMBIOS' : 'GUARDAR PÍLDORA'}</Text>}
            </TouchableOpacity>
          </KeyboardAvoidingView>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 10, paddingBottom: 15 },
  backBtn: { width: 40, height: 40, justifyContent: 'center' },
  headerTitle: { fontSize: 22, fontWeight: '900' },
  content: { paddingHorizontal: 20, paddingTop: 10 },
  profileHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 25, paddingHorizontal: 10 },
  avatarCircle: { width: 70, height: 70, borderRadius: 35, justifyContent: 'center', alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 4 },
  avatarImage: { width: '100%', height: '100%', borderRadius: 35 },
  cameraBadge: { position: 'absolute', bottom: 0, right: -4, width: 24, height: 24, borderRadius: 12, justifyContent: 'center', alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.2, shadowRadius: 3, elevation: 3 },
  avatarText: { fontSize: 28, fontWeight: '900', color: '#FFF' },
  profileTextWrapper: { marginLeft: 20, flex: 1 },
  profileName: { fontSize: 22, fontWeight: '800', marginBottom: 4 },
  roleText: { fontSize: 11, fontWeight: '900', letterSpacing: 1.5 },
  sectionTitle: { fontSize: 11, fontWeight: '800', color: '#888', marginBottom: 12, letterSpacing: 1.5, marginLeft: 12 },
  card: { borderRadius: 20, padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  cardList: { borderRadius: 20, overflow: 'hidden', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  divider: { height: 1, marginLeft: 65, opacity: 0.3 },
  inputRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 },
  input: { flex: 1, fontSize: 16, fontWeight: '600', paddingVertical: 12 },
  saveProfileBtn: { marginTop: 15, paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  saveProfileBtnText: { color: '#FFF', fontWeight: '800', fontSize: 14 },
  inputLabel: { fontSize: 12, fontWeight: '800' },
  measureInput: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15, fontWeight: '600', marginBottom: 15 },
  saveBtn: { paddingVertical: 16, borderRadius: 14, alignItems: 'center' },
  saveBtnText: { fontWeight: '800', fontSize: 15 },
  measureRow: { flexDirection: 'row', gap: 15 },
  measureCol: { flex: 1 },
  settingRowAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16 },
  settingIconText: { flexDirection: 'row', alignItems: 'center', gap: 16, flex: 1 },
  iconBox: { width: 38, height: 38, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  settingText: { fontSize: 15, fontWeight: '700' },
  themeBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 14 },
  themeBtnText: { fontSize: 11, fontWeight: '800', marginTop: 6, textTransform: 'uppercase' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  modalContent: { padding: 25, borderTopLeftRadius: 30, borderTopRightRadius: 30 },
  avatarPreviewCircle: { width: 220, height: 220, borderRadius: 110, overflow: 'hidden', borderWidth: 4, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center', marginBottom: 20 },
  avatarPreviewImage: { width: '100%', height: '100%' }, 
  zoomBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  modalBtn: { flex: 1, padding: 14, borderRadius: 12, alignItems: 'center' },
  pillInput: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 16, marginBottom: 15 },
  typeSelector: { flexDirection: 'row', borderRadius: 12, padding: 4, borderWidth: 1 }, 
  typeBtn: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 8 }, 
  pillExCard: { padding: 12, borderRadius: 12, borderWidth: 1, marginBottom: 10 },
  pillExInput: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 13 },
  addExBtnBig: { padding: 14, borderRadius: 12, borderWidth: 1, alignItems: 'center', marginTop: 5 },
  saveBtnBig: { paddingVertical: 16, borderRadius: 15, alignItems: 'center' },
  modalTitle: { fontSize: 18, fontWeight: '800' }
});
