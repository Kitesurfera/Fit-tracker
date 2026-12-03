import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { 
  View, Text, StyleSheet, FlatList, TouchableOpacity, 
  ActivityIndicator, RefreshControl, Modal, TextInput, Alert, KeyboardAvoidingView, Platform, ScrollView, Linking, Switch, useWindowDimensions, Image
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter, useFocusEffect, Link } from 'expo-router'; 
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/hooks/useTheme';
import { strengthTarget, hiitTarget, hiitBlockSummary } from '../../src/utils/exerciseFormat';
import { api } from '../../src/api';
import WellnessModal from '../../src/components/WellnessModal';
import { syncManager } from '../../src/offline';
import { useTrainer } from '../../src/context/TrainerContext';
import { localDateStr, friendlyDate } from '../../src/utils/dates';
import { openWhatsApp, isValidIntlPhone } from '../../src/utils/whatsapp';
import SummaryChannelsPicker from '../../src/components/SummaryChannelsPicker';
import PhoneInput from '../../src/components/PhoneInput';
import NotificationBell from '../../src/components/NotificationBell';

const DAILY_TIPS = [
  "El descanso es tan importante como tu serie más pesada.",
  "La constancia siempre le gana a la intensidad de un solo día.",
  "No busques la perfección hoy, busca moverte un poco más que ayer.",
  "El mejor entrenamiento no es el más duro, es el que realmente llegas a terminar.",
  "Escucha a tu cuerpo: si hoy toca aflojar, se afloja sin culpa.",
  "Tu salud es una carrera de fondo, no un sprint.",
  "Cada día que decides entrenar, ya estás ganando en calidad de vida.",
  "El progreso real se esconde en dominar lo básico y repetirlo.",
  "Construye un cuerpo para vivir mejor, moverte libre y sin dolores.",
  "Tu mayor logro es convertir el ejercicio en un hábito, no en una obligación."
];

const SPORT_ICONS = [
  { id: 'kite', icon: 'kitesurfing', lib: 'MaterialCommunityIcons' },
  { id: 'football', icon: 'football', lib: 'Ionicons' },
  { id: 'volleyball', icon: 'volleyball', lib: 'MaterialCommunityIcons' },
  { id: 'tennis', icon: 'tennisball', lib: 'Ionicons' },
  { id: 'gym', icon: 'barbell', lib: 'Ionicons' },
  { id: 'surf', icon: 'surfing', lib: 'MaterialCommunityIcons' },
  { id: 'bike', icon: 'bicycle', lib: 'Ionicons' },
];

const getLocalDateStr = (date: Date) => {
  if (!(date instanceof Date) || isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const extractDateString = (dateVal: any) => {
  if (!dateVal) return null;
  if (typeof dateVal === 'string') return dateVal.split('T')[0]; 
  if (dateVal instanceof Date && !isNaN(dateVal.getTime())) return getLocalDateStr(dateVal);
  return null;
};

// Utilidad para limpiar URLs de avatar
const getValidAvatarUrl = (url: any) => {
  if (url && typeof url === 'string' && url.trim() !== '' && url !== 'null') {
    return url;
  }
  return null;
};

type ReadinessStatus = 'RED' | 'YELLOW' | 'GREEN' | 'GRAY';

export default function HomeScreen() {
  const { user, loading: authLoading, updateUser } = useAuth();
  // Contacto del entrenador de la deportista (para abrir su chat de WhatsApp directamente)
  const [trainerContact, setTrainerContact] = useState<{ name: string; phone: string } | null>(null);
  // Entrenador que aún no ha elegido cómo recibir los resúmenes (app y/o WhatsApp): se lo preguntamos aquí mismo
  const [coachCh, setCoachCh] = useState({ app: false, whatsapp: false, phone: '' });
  const [savingCoachCh, setSavingCoachCh] = useState(false);
  const saveCoachChannels = async () => {
    if (!coachCh.app && !coachCh.whatsapp) { Alert.alert('Elige al menos una', 'Notificación en la app, WhatsApp o las dos.'); return; }
    if (coachCh.whatsapp && !isValidIntlPhone(coachCh.phone)) { Alert.alert('Falta tu teléfono', 'Para WhatsApp, elige el prefijo del país y escribe tu teléfono.'); return; }
    setSavingCoachCh(true);
    try {
      await api.updateProfile(coachCh.whatsapp ? { phone: coachCh.phone, summary_whatsapp: true } : { summary_whatsapp: false });
      await api.savePushPrefs({ workout_completed: coachCh.app, workout_skipped: coachCh.app });
      updateUser(coachCh.whatsapp ? { phone: coachCh.phone, summary_whatsapp: true } : { summary_whatsapp: false });
      if (coachCh.app) Alert.alert('¡Listo!', 'Para que la notificación te llegue al móvil, activa «Avisos en este dispositivo» en Ajustes → Notificaciones en el móvil.');
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'No se pudo guardar.');
    } finally {
      setSavingCoachCh(false);
    }
  };
  const { colors } = useTheme();
  const router = useRouter();
  const { setSelectedAthlete } = useTrainer();
  
  const { width } = useWindowDimensions();
  const isDesktop = width >= 860;

  const [athletes, setAthletes] = useState<any[]>([]);
  const [workouts, setWorkouts] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [wellnessHistory, setWellnessHistory] = useState<any[]>([]); 
  const [activeMicro, setActiveMicro] = useState<any>(null);
  
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [showWellness, setShowWellness] = useState(false);
  const [tip] = useState(DAILY_TIPS[Math.floor(Math.random() * DAILY_TIPS.length)]);

  const [showAthleteModal, setShowAthleteModal] = useState(false);
  const [editingAthleteId, setEditingAthleteId] = useState<string | null>(null);
  const [athleteForm, setAthleteForm] = useState({ name: '', email: '', password: '', gender: 'Femenino', sport: '', phone: '', has_extra_sport: false, sport_icon: 'kite' });

  const [feedbackSignature, setFeedbackSignature] = useState('');
  const [hasUnreadFeedback, setHasUnreadFeedback] = useState(false);

  const [viewMicroInfo, setViewMicroInfo] = useState<any>(null);
  const [expandedWorkoutId, setExpandedWorkoutId] = useState<string | null>(null);
  const [expandedPreviewId, setExpandedPreviewId] = useState<string | null>(null);
  const [expandedExerciseId, setExpandedExerciseId] = useState<string | null>(null);
  
  const [showHistory, setShowHistory] = useState(false);
  const [showSkipModal, setShowSkipModal] = useState(false);
  const [skipWorkoutId, setSkipWorkoutId] = useState<string | null>(null);
  const [skipReason, setSkipReason] = useState('');

  const isTrainer = user?.role === 'trainer';
  const firstName = user?.name?.split(' ')[0] || 'Atleta';
  const todayStr = localDateStr();
  const todayLabel = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

  const isFemale = ['female', 'mujer', 'femenino'].includes(user?.gender?.toLowerCase() || '');

  const SLUG_TRANSLATIONS: Record<string, string> = {
    'chest-left': 'Pecho Izquierdo', 'chest-right': 'Pecho Derecho',
    'upper-back-left': 'Espalda Alta Izq.', 'upper-back-right': 'Espalda Alta Der.',
    'lower-back-left': 'Lumbar Izquierdo', 'lower-back-right': 'Lumbar Derecho',
    'quadriceps-left': 'Cuádriceps Izq.', 'quadriceps-right': 'Cuádriceps Der.',
    'hamstring-left': 'Isquio Izquierdo', 'hamstring-right': 'Isquio Derecho',
    'gluteal-left': 'Glúteo Izquierdo', 'gluteal-right': 'Glúteo Derecho',
    'shoulders-left': 'Hombro Izquierdo', 'shoulders-right': 'Hombro Derecho',
    'biceps-left': 'Bíceps Izquierdo', 'biceps-right': 'Bíceps Derecho',
    'triceps-left': 'Tríceps Izquierdo', 'triceps-right': 'Tríceps Derecho',
    'forearm-left': 'Antebrazo Izquierdo', 'forearm-right': 'Antebrazo Derecho',
    'calves-left': 'Gemelo Izquierdo', 'calves-right': 'Gemelo Derecho',
    'knees-left': 'Rodilla Izquierda', 'knees-right': 'Rodilla Derecha',
    'ankles-left': 'Tobillo Izquierdo', 'ankles-right': 'Tobillo Derecho',
    'feet-left': 'Pie Izquierdo', 'feet-right': 'Pie Derecho',
    'abs': 'Abdomen Central', 'neck': 'Cuello / Trapecio'
  };

  const getActualDayOneStr = useCallback(() => {
    try {
      if (!wellnessHistory || !Array.isArray(wellnessHistory) || wellnessHistory.length === 0) return '';
      const menstrualLogs = wellnessHistory
        .filter(w => w && w.date && (w.cycle_phase === 'menstrual' || w.cycle_phase?.startsWith('menstruacion')))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      
      if (menstrualLogs.length === 0) return '';

      let actualDayOneStr = extractDateString(menstrualLogs[0].date) || '';
      for (let i = 0; i < menstrualLogs.length - 1; i++) {
        const d1 = extractDateString(menstrualLogs[i].date);
        const d2 = extractDateString(menstrualLogs[i+1].date);
        if (!d1 || !d2) continue;

        const p1 = d1.split('-');
        const p2 = d2.split('-');
        const date1 = new Date(Number(p1[0]), Number(p1[1]) - 1, Number(p1[2]));
        const date2 = new Date(Number(p2[0]), Number(p2[1]) - 1, Number(p2[2]));
        
        const diffDays = (date1.getTime() - date2.getTime()) / (1000 * 3600 * 24);
        if (diffDays <= 2) actualDayOneStr = d2;
        else break; 
      }
      return actualDayOneStr;
    } catch (e) {
      return '';
    }
  }, [wellnessHistory]);

  const cycleData = useMemo(() => {
    try {
      if (!isFemale) return null;
      let actualDayOneStr = extractDateString((user as any)?.last_period_date);
      if (!actualDayOneStr) {
          if (!wellnessHistory || wellnessHistory.length === 0) return null;
          actualDayOneStr = getActualDayOneStr();
      }
      if (!actualDayOneStr) return null;
      const parts = actualDayOneStr.split('-');
      const startY = Number(parts[0]);
      const startM = Number(parts[1]);
      const startD = Number(parts[2]);
      if (isNaN(startY) || isNaN(startM) || isNaN(startD)) return null;
      const actualDayOne = new Date(startY, startM - 1, startD);
      const cycleLength = Number((user as any)?.cycle_length) || 28;
      const periodLength = Number((user as any)?.period_length) || 5;
      return { actualDayOne, cycleLength, periodLength };
    } catch (e) {
      return null;
    }
  }, [wellnessHistory, user, isFemale, getActualDayOneStr]);

  const getPhaseForDate = useCallback((targetDateStr: string) => {
    try {
      if (!cycleData || !cycleData.actualDayOne || isNaN(cycleData.actualDayOne.getTime())) return null;
      if (!targetDateStr) return null;
      const parts = targetDateStr.split('-');
      const tY = Number(parts[0]);
      const tM = Number(parts[1]);
      const tD = Number(parts[2]);
      if (isNaN(tY) || isNaN(tM) || isNaN(tD)) return null;
      const targetTime = new Date(tY, tM - 1, tD).getTime();
      const startTime = cycleData.actualDayOne.getTime();
      const diffDays = Math.floor((targetTime - startTime) / (1000 * 3600 * 24));
      if (diffDays < 0) return null;
      const currentCycleDay = (diffDays % cycleData.cycleLength) + 1;
      if (currentCycleDay <= cycleData.periodLength) {
        return { day: currentCycleDay, name: 'Fase Menstrual', color: '#EF4444', icon: 'water', training: 'Baja carga. Prioriza técnica y recuperación.', risk: 'Fatiga general alta. Escucha a tu cuerpo.', nutrition: 'Aumenta el hierro y alimentos antiinflamatorios.' };
      } else if (currentCycleDay <= Math.floor(cycleData.cycleLength / 2) - 2) {
        return { day: currentCycleDay, name: 'Fase Folicular', color: '#10B981', icon: 'leaf', training: 'Alta energía. Ideal para entrenos de fuerza.', risk: 'Bajo riesgo. ¡Aprovecha el pico de energía!', nutrition: 'Mayor sensibilidad a la insulina. Cargas de carbohidratos eficientes.' };
      } else if (currentCycleDay <= Math.floor(cycleData.cycleLength / 2) + 2) {
        return { day: currentCycleDay, name: 'Fase Ovulatoria', color: '#F59E0B', icon: 'sunny', training: 'Pico de fuerza máxima. Cuidado con el exceso de confianza.', risk: 'ALTO RIESGO: Mayor laxitud de ligamentos (rodillas/hombros). Controla los aterrizajes.', nutrition: 'Mantén hidratación alta y proteína para recuperación.' };
      } else {
        return { day: currentCycleDay, name: 'Fase Lútea', color: '#8B5CF6', icon: 'moon', training: 'Posible bajón de energía. Reduce intensidad si notas pesadez.', risk: 'Aumenta la temperatura basal y fatiga central.', nutrition: 'El cuerpo quema más grasas. Antojos normales; prioriza grasas saludables.' };
      }
    } catch (e) {
      return null;
    }
  }, [cycleData]);

  const phaseInfo = useMemo(() => getPhaseForDate(todayStr), [getPhaseForDate, todayStr]);

  const calculateReadiness = (wellness: any): { readinessColor: ReadinessStatus, readinessLabel: string, fatigue: number, soreness: number, sleep: number } => {
    if (!wellness || !wellness.date || wellness.date !== todayStr) {
      return { readinessColor: 'GRAY', readinessLabel: 'Sin datos hoy', fatigue: 0, soreness: 0, sleep: 0 };
    }
    const fatigue = wellness.fatigue || 0;
    const soreness = wellness.soreness || 0;
    const sleep = wellness.sleep_quality || 5;

    if (fatigue >= 4 || soreness >= 4 || sleep <= 2) return { readinessColor: 'RED', readinessLabel: 'Modificar Sesión', fatigue, soreness, sleep };
    if (fatigue === 3 || soreness === 3 || sleep === 3) return { readinessColor: 'YELLOW', readinessLabel: 'Precaución', fatigue, soreness, sleep };
    return { readinessColor: 'GREEN', readinessLabel: 'Óptimo', fatigue, soreness, sleep };
  };

  const getReadinessColorHex = (status: ReadinessStatus) => {
    switch (status) {
      case 'RED': return colors.error || '#EF4444';
      case 'YELLOW': return '#F59E0B';
      case 'GREEN': return '#10B981';
      case 'GRAY': default: return colors.textSecondary + '40';
    }
  };

  const loadData = async (isSilent = false) => {
    if (!isSilent) setRefreshing(true);
    try {
      if (isTrainer) {
        const [data, todayData] = await Promise.all([api.getAthletes(), api.getWorkouts({ date: todayStr }).catch(() => [])]);
        const todayWorkouts = Array.isArray(todayData) ? todayData : [];
        const athletesWithReadiness = await Promise.all(
          data.map(async (athlete: any) => {
            const todays = todayWorkouts.filter((w: any) => w.athlete_id === athlete.id);
            try {
              const summ = await api.getSummary(athlete.id);
              const readiness = calculateReadiness(summ.latest_wellness);
              return { ...athlete, ...readiness, todayWorkouts: todays };
            } catch (e) {
              return { ...athlete, readinessColor: 'GRAY', readinessLabel: 'Sin datos', fatigue: 0, soreness: 0, sleep: 0, todayWorkouts: todays };
            }
          })
        );
        // Primero quien necesita atención (fatiga alta o precaución); el resto mantiene su orden
        const priority: Record<string, number> = { RED: 0, YELLOW: 1 };
        const sorted = athletesWithReadiness
          .map((a: any, i: number) => ({ a, i }))
          .sort((x: any, y: any) => ((priority[x.a.readinessColor] ?? 2) - (priority[y.a.readinessColor] ?? 2)) || (x.i - y.i))
          .map((x: any) => x.a);
        setAthletes(sorted);
        syncManager.cacheData(`home_trainer_${user.id}`, sorted);
      } else {
        const [wData, sData, treeData, wellnessData] = await Promise.all([
          api.getWorkouts(),
          api.getSummary(),
          api.getPeriodizationTree(user.id),
          api.getWellnessHistory(user.id).catch(() => [])
        ]);
        const safeWorkouts = Array.isArray(wData) ? [...wData] : [];
        const sortedWorkouts = safeWorkouts.sort((a: any, b: any) => {
          const timeA = a.date ? new Date(a.date).getTime() : 0;
          const timeB = b.date ? new Date(b.date).getTime() : 0;
          return timeB - timeA;
        });
        setWorkouts(sortedWorkouts);
        setSummary(sData);
        setWellnessHistory(Array.isArray(wellnessData) ? wellnessData : []);
        api.getMyTrainer().then(t => setTrainerContact({ name: t.name, phone: t.whatsapp ? t.phone : '' })).catch(() => {});
        
        let foundMicro = null;
        const todayWorkout = sortedWorkouts.find((w: any) => w.date === todayStr);
        let targetMicroId = todayWorkout?.microciclo_id || todayWorkout?.microcycle_id;
        
        if (treeData?.macros && Array.isArray(treeData.macros)) {
          if (targetMicroId) {
            for (const macro of treeData.macros) {
              const micros = macro.microciclos || macro.microcycles || [];
              const micro = micros.find((m: any) => String(m.id || m._id) === String(targetMicroId));
              if (micro) {
                foundMicro = { ...micro, macroNombre: macro.nombre || macro.name || 'Macro', nombre: micro.nombre || micro.name || 'Micro', tipo: micro.tipo || micro.type || 'BASE', color: micro.color || colors.primary };
                break;
              }
            }
          }
          if (!foundMicro) {
            for (const macro of treeData.macros) {
              const micros = macro.microciclos || macro.microcycles || [];
              const micro = micros.find((m: any) => {
                const start = m.fecha_inicio || m.start_date;
                const end = m.fecha_fin || m.end_date;
                return start && end && todayStr >= start && todayStr <= end;
              });
              if (micro) {
                foundMicro = { ...micro, macroNombre: macro.nombre || macro.name || 'Macro', nombre: micro.nombre || micro.name || 'Micro', tipo: micro.tipo || micro.type || 'BASE', color: micro.color || colors.primary };
                break;
              }
            }
          }
        }
        setActiveMicro(foundMicro);
        return sData;
      }
    } catch (e) { 
      console.log(e); 
    } finally { 
      if (loading) setLoading(false); 
      setRefreshing(false); 
      setUpdating(false); 
    }
  };

  // Pinta al instante lo último guardado en el dispositivo mientras llegan los datos del servidor
  const showCachedData = async () => {
    try {
      if (isTrainer) {
        const cached = await syncManager.getCachedData(`home_trainer_${user.id}`);
        if (Array.isArray(cached) && cached.length > 0) { setAthletes(prev => prev.length ? prev : cached); setLoading(false); }
      } else {
        const [cachedWorkouts, cachedSummary] = await Promise.all([syncManager.getCachedData('workouts_all'), syncManager.getCachedData('summary_all')]);
        if (Array.isArray(cachedWorkouts)) { setWorkouts(prev => prev.length ? prev : cachedWorkouts); setLoading(false); }
        if (cachedSummary) setSummary((prev: any) => prev || cachedSummary);
      }
    } catch (e) {}
  };

  useFocusEffect(
    useCallback(() => { 
      if (authLoading || (!user && !isTrainer)) return; 
      const init = async () => { 
        await showCachedData();
        try { await syncManager.syncPendingActions(); } catch (e) {} 
        
        if (isTrainer) { 
          await loadData(true); 
          return; 
        } 
        
        const sData = await loadData(true); 
        
        if (sData?.latest_wellness?.date !== todayStr) {
          const promptedKey = `wellness_prompted_${user.id}_${todayStr}`;
          const alreadyPrompted = await AsyncStorage.getItem(promptedKey);
          if (!alreadyPrompted) {
            setShowWellness(true);
            await AsyncStorage.setItem(promptedKey, 'true');
          }
        } 
      }; 
      init(); 
    }, [isTrainer, user, authLoading, todayStr])
  );

  useEffect(() => {
    const checkFeedbackStatus = async () => {
      if (!user || isTrainer) return;
      const archivedStr = await AsyncStorage.getItem(`archived_feedbacks_${user.id}`);
      const archived = archivedStr ? JSON.parse(archivedStr) : [];
      let sig = '';
      
      workouts.forEach(w => {
        if (w.completed && w.completion_data) {
          w.completion_data.exercise_results?.forEach((ex: any) => { 
             const fbId = `${w.id}-${ex.name}`;
             if (ex.coach_note && !archived.includes(fbId)) sig += `${fbId}-${ex.coach_note}|`; 
          });
          w.completion_data.hiit_results?.forEach((block: any) => { 
             block.hiit_exercises?.forEach((ex: any) => { 
                const fbId = `${w.id}-${ex.name}`;
                if (ex.coach_note && !archived.includes(fbId)) sig += `${fbId}-${ex.coach_note}|`; 
             }); 
          });
        }
      });
      // Correcciones del entrenador en los vídeos de técnica
      try {
        const videos = await api.getTechniqueVideos();
        (Array.isArray(videos) ? videos : []).forEach((v: any) => (v.comments || []).forEach((c: any) => {
          if (c.author_role === 'trainer') sig += `vc-${c.id}|`;
        }));
      } catch {}
      setFeedbackSignature(sig);
      
      if (sig) {
        const savedSig = await AsyncStorage.getItem(`feedback_read_${user.id}`);
        const sigParts = sig.split('|').filter(Boolean);
        const savedParts = savedSig ? savedSig.split('|').filter(Boolean) : [];
        const hasNew = sigParts.some(p => !savedParts.includes(p));
        setHasUnreadFeedback(hasNew);
      } else { 
        setHasUnreadFeedback(false); 
      }
    };
    checkFeedbackStatus();
  }, [workouts, isTrainer, user]);

  const handleManualUpdate = () => { setUpdating(true); loadData(); };

  const openNewAthlete = () => { 
    setEditingAthleteId(null); 
    setAthleteForm({ name: '', email: '', password: '', gender: 'Femenino', sport: '', phone: '', has_extra_sport: false, sport_icon: 'kite' }); 
    setShowAthleteModal(true); 
  };
  
  const openEditAthlete = (athlete: any) => { 
    setEditingAthleteId(athlete.id); 
    setAthleteForm({ 
      name: athlete.name, email: athlete.email, password: '', gender: athlete.gender || 'Femenino', sport: athlete.sport || '', phone: athlete.phone || '',
      has_extra_sport: athlete.has_extra_sport || false,
      sport_icon: athlete.sport_icon || 'kite'
    }); 
    setShowAthleteModal(true); 
  };

  const showMessage = (title: string, message: string) => { if (Platform.OS === 'web') window.alert(`${title}\n\n${message}`); else Alert.alert(title, message); };

  const handleSaveAthlete = async () => {
    // Teléfono: con su prefijo (si está vacío no pasa nada); sin prefijo WhatsApp no sabría a qué país llamar
    const p = (athleteForm.phone || '').trim();
    if (p && !isValidIntlPhone(p) && p !== (athletes.find((x: any) => x.id === editingAthleteId)?.phone || '')) { Alert.alert('Teléfono incompleto', 'Elige el prefijo del país y escribe el número.'); return; }
    if (!athleteForm.name || !athleteForm.email || (!editingAthleteId && !athleteForm.password)) { showMessage("Campos incompletos", "Rellena todos los datos obligatorios."); return; }
    if (athleteForm.password && athleteForm.password.length < 8) { showMessage("Contraseña demasiado corta", "La contraseña debe tener al menos 8 caracteres."); return; }
    try { 
      if (editingAthleteId) { 
        if (api.updateAthlete) await api.updateAthlete(editingAthleteId, athleteForm); 
      } else { 
        if (api.createAthlete) await api.createAthlete(athleteForm); 
      } 
      setShowAthleteModal(false); 
      loadData(); 
    } catch (e: any) { 
      showMessage("Error", e?.message && !['NETWORK_ERROR', 'SERVER_ERROR'].includes(e.message) ? e.message : "No se pudo guardar la información.");
    }
  };

  const executeDelete = async (id: string) => { try { if (api.deleteAthlete) { await api.deleteAthlete(id); loadData(); } } catch (e) { Alert.alert("Error", "No se pudo eliminar."); } };
  const handleDeleteAthlete = (id: string, name: string) => { if (Platform.OS === 'web') { if (window.confirm(`¿Eliminar a ${name}?`)) executeDelete(id); } else { Alert.alert("Eliminar", `¿Seguro que quieres borrar a ${name}?`, [ { text: "Cancelar", style: "cancel" }, { text: "ELIMINAR", style: "destructive", onPress: () => executeDelete(id) } ]); } };
  
  const handleFeedbackClick = async () => { 
    if (user) await AsyncStorage.setItem(`feedback_read_${user.id}`, feedbackSignature); 
    setHasUnreadFeedback(false); 
    router.push(`/analytics?tab=feedback`); 
  };
  
  const handleSkipSubmit = async () => { if (!skipReason.trim()) return Alert.alert("Aviso", "Indica un motivo."); setUpdating(true); try { const workout = workouts.find(w => w.id === skipWorkoutId); if(workout) { await api.updateWorkout(skipWorkoutId!, { ...workout, completed: true, observations: `[NO COMPLETADA] Motivo: ${skipReason}` }); } setShowSkipModal(false); setSkipReason(''); loadData(); } catch(e) {} finally { setUpdating(false); } };

  const handleShareStatus = () => {
    const latestWellness = summary?.latest_wellness || {};
    const todayWorkout = workouts.find(w => w.date === todayStr);

    const fatigue = latestWellness.fatigue || '?';
    const sleep = latestWellness.sleep_quality || '?';
    const soreness = latestWellness.soreness || '?';
    const trained = todayWorkout ? (todayWorkout.completed ? '✅ Completada' : '❌ Pendiente') : 'Libre / Descanso';
    const workoutName = todayWorkout ? ` (${todayWorkout.title})` : '';
    const activeMicroText = activeMicro ? `${activeMicro.nombre} [${activeMicro.tipo}]` : 'Planificación Libre';
    const phaseText = phaseInfo ? phaseInfo.name : 'Sin registro';

    const discomfortsObj = latestWellness.discomforts || {};
    const discomfortsEntries = Object.entries(discomfortsObj);
    let discomfortsText = '';
    if (discomfortsEntries.length > 0) {
      discomfortsText = '\n\n  🤕 *Molestias Diarias:*\n' + discomfortsEntries.map(([k, v]) => `     - ${k}: ${String(v).toUpperCase()}`).join('\n');
    }

    let trainingDetails = '';
    if (todayWorkout?.completed && todayWorkout.completion_data) {
       const cd = todayWorkout.completion_data;

       if (cd.duration_seconds) {
         const m = Math.floor(cd.duration_seconds / 60);
         const s = cd.duration_seconds % 60;
         trainingDetails += `\n   - ⏱ Tiempo: ${m}m ${s}s`;
       }
       if (cd.rpe) trainingDetails += `\n   - 📊 RPE: ${cd.rpe}/10`;

       let totalSkipped = 0;
       if (cd.exercise_results) cd.exercise_results.forEach((ex: any) => totalSkipped += (ex.skipped_sets || 0));
       if (cd.hiit_results) cd.hiit_results.forEach((b: any) => b.hiit_exercises?.forEach((ex:any) => totalSkipped += (ex.skipped_rounds || 0)));
       if (totalSkipped > 0) trainingDetails += `\n   - ⏭ Saltos: ${totalSkipped} series/rondas omitidas`;

       if (todayWorkout.observations) trainingDetails += `\n   - 📝 Obs: "${todayWorkout.observations}"`;
    }

    const sessionSoreJoints = todayWorkout?.completion_data?.sore_joints || [];
    let sessionDiscomfortsText = sessionSoreJoints.length > 0
      ? `\n\n  ⚠️ *Sobrecarga Post-Sesión:*\n     - Zonas: ${sessionSoreJoints.map((j: string) => SLUG_TRANSLATIONS[j] || j).join(', ')}`
      : (todayWorkout?.completed ? `\n\n  ✅ *Sin molestias tras el entreno.*` : '');

    const message = `🏋️‍♀️ *Status Diario de ${firstName}*\n📅 ${todayLabel}\n\n🔋 *Estado Wellness:*\n   - Fatiga: ${fatigue}/5\n   - Sueño: ${sleep}/5\n   - Agujetas: ${soreness}/5\n` +
                    (isFemale ? `   - Fase ciclo: ${phaseText}\n` : '') +
                    discomfortsText +
                    `\n🏋️‍♀️ *Entrenamiento:*\n   - Fase: ${activeMicroText}\n   - Hoy: ${trained}${workoutName}` +
                    trainingDetails +
                    sessionDiscomfortsText;

    openWhatsApp(message, trainerContact?.phone);   // directamente desde el toque (en la web, si se espera antes, el móvil lo bloquea)
  };

  const todayOverview = useMemo(() => {
    const todays = athletes.flatMap((a: any) => a.todayWorkouts || []);
    return {
      sessions: todays.length,
      done: todays.filter((w: any) => w.completed).length,
      alerts: athletes.filter((a: any) => a.readinessColor === 'RED').length,
    };
  }, [athletes]);

  const handleCloseMicroInfo = () => { setViewMicroInfo(null); setExpandedWorkoutId(null); };
  const microWorkouts = useMemo(() => { if (!viewMicroInfo) return []; return workouts.filter(w => String(w.microciclo_id || w.microcycle_id) === String(viewMicroInfo.id || viewMicroInfo._id)).sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))); }, [workouts, viewMicroInfo]);

  const renderWorkoutCard = (item: any) => {
    let hasSessionFeedback = false;
    if (item.completed && item.completion_data) {
      item.completion_data.exercise_results?.forEach((ex: any) => { if (ex.coach_note) hasSessionFeedback = true; });
      item.completion_data.hiit_results?.forEach((block: any) => { block.hiit_exercises?.forEach((ex: any) => { if (ex.coach_note) hasSessionFeedback = true; }); });
    }
    const isSkipped = item.observations?.includes('[NO COMPLETADA]');
    const isExpanded = expandedPreviewId === item.id;
    const isToday = item.date === todayStr;
    const isOverdue = !item.completed && !!item.date && item.date < todayStr;
    const openSession = () => router.push(item.is_test_battery ? `/test-mode?workoutId=${item.id}` : `/training-mode?workoutId=${item.id}`);
    const toggleExpand = () => { setExpandedPreviewId(isExpanded ? null : item.id); setExpandedExerciseId(null); };

    return (
      <View key={item.id} style={[styles.sessionCardWrapper, { backgroundColor: colors.surface, opacity: item.completed && !isExpanded ? 0.7 : 1, borderColor: isExpanded || (isToday && !item.completed) ? colors.primary : 'transparent', borderWidth: isExpanded || (isToday && !item.completed) ? 1 : 0 }, isDesktop && { marginHorizontal: 0, marginBottom: 15 }]}>
        <View style={styles.sessionCardRow}>
          <TouchableOpacity style={{flexDirection: 'row', alignItems: 'center', flex: 1}} onPress={toggleExpand} activeOpacity={0.7}>
            <View style={[styles.avatarCircle, { backgroundColor: item.completed ? (colors.success || '#10B981') + '15' : (item.is_test_battery ? '#F59E0B15' : colors.primary + '15') }]}>
              <Ionicons name={item.completed ? "checkmark-done" : (item.is_test_battery ? "trophy" : "calendar-outline")} size={20} color={item.completed ? (colors.success || '#10B981') : (item.is_test_battery ? "#F59E0B" : colors.primary)} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary, textDecorationLine: item.completed ? 'line-through' : 'none' }, isDesktop && { fontSize: 18 }]}>{String(item.title || 'Sesión')}</Text>
              <Text style={{ color: isToday && !item.completed ? colors.primary : (isOverdue ? (colors.warning || '#F59E0B') : colors.textSecondary), fontSize: isDesktop ? 13 : 12, fontWeight: isToday || isOverdue ? '700' : '400', marginTop: 2 }}>
                {friendlyDate(item.date)}{isOverdue ? ' · atrasada' : ''}
              </Text>
              {hasSessionFeedback && <View style={{ backgroundColor: colors.warning || '#F59E0B', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, marginTop: 4, alignSelf: 'flex-start' }}><Text style={{ color: '#FFF', fontSize: 9, fontWeight: '900' }}>FEEDBACK COACH</Text></View>}
              {isSkipped && <Text style={{color: colors.error || '#EF4444', fontSize: 10, fontWeight: '800', marginTop: 4}}>SESIÓN SALTADA</Text>}
            </View>
          </TouchableOpacity>

          {!item.completed && !isTrainer && (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              {isToday && (
                <TouchableOpacity
                  style={[styles.startBtn, { backgroundColor: item.is_test_battery ? '#F59E0B' : colors.primary }]}
                  onPress={openSession}
                  accessibilityRole="button"
                  accessibilityLabel={`Empezar ${item.title || 'sesión'}`}
                >
                  <Ionicons name={item.is_test_battery ? 'trophy' : 'play'} size={16} color="#FFF" />
                  <Text style={styles.startBtnText}>Empezar</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={{ padding: 10, marginRight: 5 }} onPress={() => { setSkipWorkoutId(item.id); setShowSkipModal(true); }} accessibilityRole="button" accessibilityLabel="Saltar sesión">
                <Ionicons name="close-circle-outline" size={26} color={colors.error || '#EF4444'} />
              </TouchableOpacity>
            </View>
          )}
        </View>

        {isExpanded && (
          <View style={{ marginTop: 15, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 15 }}>
            <Text style={{fontSize: 10, fontWeight: '800', color: colors.textSecondary, marginBottom: 10, letterSpacing: 1}}>DETALLES DEL ENTRENAMIENTO</Text>
            {item.exercises && item.exercises.length > 0 ? (
              item.exercises.map((ex: any, idx: number) => {
                const blockKey = `${item.id}-${idx}`;
                const isBlockExpanded = expandedExerciseId === blockKey;
                return (
                  <View key={idx} style={[styles.microWorkoutCard, { borderColor: colors.border, marginBottom: 8 }]}>
                    <TouchableOpacity style={[styles.microWorkoutHeader, { backgroundColor: colors.surfaceHighlight }]} onPress={() => setExpandedExerciseId(isBlockExpanded ? null : blockKey)}>
                      <Ionicons name={ex.is_hiit_block ? "flash" : (item.is_test_battery ? "trophy-outline" : "barbell-outline")} size={16} color={item.is_test_battery ? "#F59E0B" : colors.primary} />
                      <View style={{ flex: 1, marginLeft: 10 }}>
                        <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: isDesktop ? 14 : 13 }}>{ex.name}</Text>
                        {!ex.is_hiit_block && !item.is_test_battery && !!strengthTarget(ex) && <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 12 : 11 }}>{strengthTarget(ex)}{ex.weight ? ` · ${ex.weight}${/^[\d.,]+$/.test(String(ex.weight)) ? ' kg' : ''}` : ''}</Text>}
                        {ex.is_hiit_block && !!hiitBlockSummary(ex) && <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 12 : 11 }}>{hiitBlockSummary(ex)}</Text>}
                        {item.is_test_battery && <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 12 : 11 }}>Unidad: {ex.unit} {ex.is_bilateral ? '• Bilateral' : ''}</Text>}
                      </View>
                      <Ionicons name={isBlockExpanded ? "chevron-up" : "chevron-down"} size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                    {isBlockExpanded && (
                      <View style={[styles.microWorkoutExercises, { borderTopColor: colors.border, backgroundColor: colors.surface }]}>
                        {ex.is_hiit_block ? (ex.hiit_exercises?.map((he: any, j: number) => (<Text key={j} style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 12, marginBottom: 4 }}>• {he.name}{hiitTarget(he) ? <Text style={{fontWeight: '700', color: colors.textPrimary}}> ({hiitTarget(he)})</Text> : null}</Text>))) : item.is_test_battery ? (<Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 12 }}>Evaluación de test físico personalizado.</Text>) : (<View><Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 12 }}>Objetivo: <Text style={{fontWeight: '700', color: colors.textPrimary}}>{strengthTarget(ex) || '—'}{ex.weight ? ` con ${ex.weight}${/^[\d.,]+$/.test(String(ex.weight)) ? ' kg' : ''}` : ''}</Text></Text>{ex.rest && <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 12, marginTop: 2 }}>Descanso: {ex.rest}</Text>}{ex.exercise_notes && <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 12, marginTop: 4, fontStyle: 'italic' }}>Nota: {ex.exercise_notes}</Text>}</View>)}
                      </View>
                    )}
                  </View>
                );
              })
            ) : (<Text style={{color: colors.textSecondary, fontStyle: 'italic', fontSize: 12}}>No hay bloques definidos.</Text>)}
            
            <TouchableOpacity 
              style={{
                backgroundColor: item.completed 
                  ? colors.surfaceHighlight 
                  : (item.is_test_battery ? '#F59E0B' : colors.primary), 
                flexDirection: 'row', 
                justifyContent: 'center', 
                alignItems: 'center', 
                padding: 16, 
                borderRadius: 14, 
                marginTop: 10, 
                gap: 8
              }} 
              onPress={openSession} 
              activeOpacity={0.8}
            >
              <Ionicons 
                name={item.completed ? "stats-chart" : (item.is_test_battery ? "trophy" : "play")} 
                size={20} 
                color={item.completed ? colors.textPrimary : "#FFF"} 
              />
              <Text style={{color: item.completed ? colors.textPrimary : '#FFF', fontWeight: '800', fontSize: isDesktop ? 15 : 14}}>
                {item.completed 
                  ? "VER RESUMEN Y FEEDBACK" 
                  : (item.is_test_battery ? "REALIZAR BATERÍA DE TESTS" : "INICIAR ENTRENAMIENTO")}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  const renderAthleteDashboard = () => {
    const userAvatar = getValidAvatarUrl(user?.avatar_url);

    return (
      <View style={isDesktop ? { padding: 20, paddingRight: 30 } : styles.container}>
        <View style={styles.headerRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
            {userAvatar ? (
              <>
                <Image source={{ uri: userAvatar }} style={styles.dashboardAvatar} resizeMode="cover" />
              </>
            ) : (
              <View style={[styles.dashboardAvatar, { backgroundColor: colors.primary + '15', justifyContent: 'center', alignItems: 'center' }]}>
                <Text style={{color: colors.primary, fontWeight: '900', fontSize: 20}}>{firstName.charAt(0).toUpperCase()}</Text>
              </View>
            )}
            <View style={{ marginLeft: 15 }}>
              <Text style={[styles.dateLabel, { color: colors.textSecondary }, isDesktop && { fontSize: 13 }]}>{todayLabel}</Text>
              <Text style={[styles.welcomeText, { color: colors.textPrimary }, isDesktop && { fontSize: 32 }]}>Hola, {firstName} 💪</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <NotificationBell colors={colors} />
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Actualizar" onPress={handleManualUpdate} disabled={updating} style={styles.refreshBtn}>
              {updating ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="sync" size={24} color={colors.primary} />}
            </TouchableOpacity>
          </View>
        </View>
        
        <View style={[styles.tipCard, { backgroundColor: colors.surfaceHighlight }]}>
          <Ionicons name="bulb-outline" size={16} color={colors.primary} />
          <Text style={[styles.tipText, { color: colors.textPrimary }, isDesktop && { fontSize: 15 }]}>{tip}</Text>
        </View>
        
        {isFemale && phaseInfo && (
          <View style={{ marginBottom: 25 }}>
            <Text style={[styles.sectionTitle, isDesktop && { fontSize: 13 }]}>BIOLOGÍA Y RENDIMIENTO (DÍA {phaseInfo.day})</Text>
            <View style={[styles.insightCard, { borderColor: phaseInfo.color, backgroundColor: colors.surface }]}>
              <View style={[styles.insightHeader, { backgroundColor: phaseInfo.color + '15' }]}>
                <Ionicons name={phaseInfo.icon as any} size={20} color={phaseInfo.color} />
                <Text style={[styles.insightTitle, { color: phaseInfo.color }]}>{phaseInfo.name}</Text>
              </View>
              <View style={styles.insightContent}>
                <Text style={[styles.insightText, { color: colors.textSecondary }]}><Text style={{fontWeight: '800', color: colors.textPrimary}}>Entrenamiento:</Text> {phaseInfo.training}</Text>
                <Text style={[styles.insightText, { color: colors.textSecondary }]}><Text style={{fontWeight: '800', color: colors.textPrimary}}>Prevención:</Text> {phaseInfo.risk}</Text>
                <Text style={[styles.insightText, { color: colors.textSecondary }]}><Text style={{fontWeight: '800', color: colors.textPrimary}}>Nutrición:</Text> {phaseInfo.nutrition}</Text>
              </View>
            </View>
          </View>
        )}

        <TouchableOpacity disabled={!activeMicro} onPress={() => setViewMicroInfo(activeMicro)} style={[styles.phaseCard, { backgroundColor: activeMicro?.color || colors.primary }]}>
          <View style={styles.phaseInfo}>
            <Text style={[styles.phaseLabel, isDesktop && { fontSize: 12 }]}>PLANIFICACIÓN ACTUAL</Text>
            <Text style={[styles.phaseName, isDesktop && { fontSize: 24 }]}>{activeMicro ? activeMicro.nombre : 'Periodización libre'}</Text>
            <Text style={[styles.macroRef, isDesktop && { fontSize: 14 }]}>{activeMicro ? `Macro: ${activeMicro.macroNombre}` : 'Entrena con cabeza'}</Text>
          </View>
          <View style={styles.phaseBadge}><Text style={styles.phaseBadgeText}>{activeMicro?.tipo || 'BASE'}</Text></View>
          {!!activeMicro && <Ionicons name="chevron-forward" size={20} color="#FFF" style={{ marginLeft: 10, opacity: 0.8 }} />}
        </TouchableOpacity>
        
        <View style={styles.metricsGrid}>
          <View style={[styles.metricCard, { backgroundColor: colors.surface }]}>
            <Ionicons name="flash-outline" size={isDesktop ? 26 : 22} color={colors.success || '#10B981'} />
            <Text style={[styles.metricValue, { color: colors.textPrimary }, isDesktop && { fontSize: 26 }]}>{summary?.latest_wellness?.fatigue || '-'}</Text>
            <Text style={[styles.metricLabel, { color: colors.textSecondary }, isDesktop && { fontSize: 11 }]}>NIVEL FATIGA</Text>
          </View>
          <View style={[styles.metricCard, { backgroundColor: colors.surface }]}>
            <Ionicons name="ribbon-outline" size={isDesktop ? 26 : 22} color={colors.primary} />
            <Text style={[styles.metricValue, { color: colors.textPrimary }, isDesktop && { fontSize: 26 }]}>{summary?.completion_rate || '0'}%</Text>
            <Text style={[styles.metricLabel, { color: colors.textSecondary }, isDesktop && { fontSize: 11 }]}>ADHERENCIA</Text>
          </View>
        </View>
        
        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 25 }}>
          <TouchableOpacity style={[styles.fullBtn, { backgroundColor: colors.surface, flex: 1, marginBottom: 0 }]} onPress={() => setShowWellness(true)}>
            <Ionicons name="fitness-outline" size={20} color={colors.success || '#10B981'} />
            <Text style={[styles.actionText, { color: colors.textPrimary, fontSize: isDesktop ? 15 : 13 }]}>Anotar Fatiga</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.fullBtn, { backgroundColor: '#25D366', flex: 1, marginBottom: 0 }]} onPress={handleShareStatus}>
            <Ionicons name="logo-whatsapp" size={20} color="#FFF" />
            <Text style={[styles.actionText, { color: '#FFF', fontSize: isDesktop ? 15 : 13 }]}>Enviar Status</Text>
          </TouchableOpacity>
        </View>
        
        {hasUnreadFeedback && (
          <TouchableOpacity style={[styles.feedbackAlertCard, { backgroundColor: colors.warning || '#F59E0B' }]} onPress={handleFeedbackClick}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Ionicons name="chatbubbles" size={28} color="#FFF" />
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#FFF', fontWeight: '900', fontSize: isDesktop ? 18 : 16 }}>¡TIENES FEEDBACK NUEVO!</Text>
                <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: isDesktop ? 15 : 13, marginTop: 2 }}>El coach ha comentado tu técnica.</Text>
              </View>
              <Ionicons name="chevron-forward" size={24} color="#FFF" />
            </View>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderAthleteWorkouts = (pendingWorkouts: any[], completedWorkouts: any[]) => (
    <View style={isDesktop ? { padding: 20, paddingLeft: 30 } : {}}>
      <Text style={[styles.sectionTitle, isDesktop ? { fontSize: 13 } : { paddingHorizontal: 20 }]}>SESIONES PROGRAMADAS</Text>
      
      {pendingWorkouts.length === 0 ? (
        <Text style={{ textAlign: 'center', color: colors.textSecondary, marginBottom: 20, fontStyle: 'italic', fontSize: isDesktop ? 15 : 13 }}>No tienes sesiones pendientes.</Text>
      ) : (
        <View style={!isDesktop ? { paddingHorizontal: 0 } : {}}>
          {pendingWorkouts.map(renderWorkoutCard)}
        </View>
      )}

      {completedWorkouts.length > 0 && (
        <View style={isDesktop ? { marginTop: 20 } : { marginHorizontal: 20, marginTop: 15 }}>
          <TouchableOpacity style={[styles.historyToggleBtn, { backgroundColor: colors.surfaceHighlight }]} onPress={() => setShowHistory(!showHistory)}>
            <Ionicons name="time-outline" size={22} color={colors.textPrimary} />
            <Text style={[styles.historyToggleText, { color: colors.textPrimary }, isDesktop && { fontSize: 14 }]}>HISTORIAL DE SESIONES ({completedWorkouts.length})</Text>
            <Ionicons name={showHistory ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textSecondary} />
          </TouchableOpacity>
          {showHistory && (
            <View style={{ marginTop: 10 }}>
              {completedWorkouts.map(renderWorkoutCard)}
            </View>
          )}
        </View>
      )}
    </View>
  );

  const renderAthleteView = () => {
    // Hoy y próximas primero (la más cercana arriba); después las atrasadas (la más reciente arriba)
    const pendingWorkouts = workouts.filter(w => !w.completed).sort((a, b) => {
      const da = String(a.date || ''), db = String(b.date || '');
      const aPast = da < todayStr, bPast = db < todayStr;
      if (aPast !== bPast) return aPast ? 1 : -1;
      return aPast ? db.localeCompare(da) : da.localeCompare(db);
    });
    const completedWorkouts = workouts.filter(w => w.completed).sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')));
    
    if (loading && workouts.length === 0) return (<View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}><ActivityIndicator size="large" color={colors.primary} /></View>);

    if (isDesktop) {
      return (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={{ flex: 10, borderRightWidth: 1, borderRightColor: colors.border }}>
            <ScrollView showsVerticalScrollIndicator={false}>{renderAthleteDashboard()}</ScrollView>
          </View>
          <View style={{ flex: 13 }}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
              {renderAthleteWorkouts(pendingWorkouts, completedWorkouts)}
            </ScrollView>
          </View>
        </View>
      );
    }

    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadData} tintColor={colors.primary} />}>
        {renderAthleteDashboard()}
        {renderAthleteWorkouts(pendingWorkouts, completedWorkouts)}
      </ScrollView>
    );
  };

  const renderTodayStatus = (todays?: any[]) => {
    if (!todays) return null;
    if (todays.length === 0) {
      return <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Sin sesión hoy</Text>;
    }
    const first = todays[0];
    const skipped = first.observations?.includes('[NO COMPLETADA]');
    const status = skipped
      ? { label: 'Saltada', color: colors.error || '#EF4444', icon: 'close-circle' as const }
      : first.completed
        ? { label: 'Hecha', color: colors.success || '#10B981', icon: 'checkmark-circle' as const }
        : { label: 'Pendiente', color: colors.warning || '#F59E0B', icon: 'time' as const };
    return (
      <>
        <Ionicons name={status.icon} size={16} color={status.color} />
        <Text style={{ color: colors.textPrimary, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
          <Text style={{ color: status.color, fontWeight: '700' }}>{status.label} hoy</Text> · {first.title || 'Sesión'}{todays.length > 1 ? ` (+${todays.length - 1})` : ''}
        </Text>
      </>
    );
  };

  const renderTrainerView = () => {
    const numColumns = isDesktop ? 2 : 1;

    return (
      <FlatList
        key={isDesktop ? 'desktop' : 'mobile'}
        numColumns={numColumns}
        style={{ flex: 1 }} 
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 }} 
        data={athletes} 
        keyExtractor={(item) => item.id} 
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadData} tintColor={colors.primary} />}
        ListHeaderComponent={
          <View style={styles.container}>
            <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>{todayLabel}</Text>
            <View style={styles.headerRow}>
              <View>
                <Text style={[styles.welcomeText, { color: colors.textPrimary }, isDesktop && { fontSize: 32 }]}>Panel Coach</Text>
                <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 15 : 13 }}>Gestionando a {athletes.length} atletas</Text>
                {todayOverview.sessions + todayOverview.alerts > 0 && (
                  <Text style={{ color: colors.textPrimary, fontSize: isDesktop ? 14 : 13, fontWeight: '700', marginTop: 6 }}>
                    Hoy: {todayOverview.done}/{todayOverview.sessions} sesiones hechas
                    {todayOverview.alerts > 0 ? <Text style={{ color: colors.error || '#EF4444' }}>{` · ${todayOverview.alerts} ${todayOverview.alerts === 1 ? 'alerta' : 'alertas'} de fatiga`}</Text> : null}
                  </Text>
                )}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <NotificationBell colors={colors} />
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Añadir deportista" style={[styles.actionBtn, { backgroundColor: colors.primary }]} onPress={openNewAthlete}>
                  <Ionicons name="person-add" size={20} color="#FFF" />
                </TouchableOpacity>
              </View>
            </View>
            {user?.summary_whatsapp === undefined && (
              <View accessibilityLabel="Cómo recibir los resúmenes" style={{ backgroundColor: colors.surface, borderColor: colors.primary + '55', borderWidth: 1, borderRadius: 16, padding: 14, marginTop: 14, gap: 10 }}>
                <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '900' }}>¿Cómo quieres recibir los resúmenes de tus deportistas?</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>Cuando terminen una sesión. Puedes elegir las dos y cambiarlo en Ajustes.</Text>
                <SummaryChannelsPicker app={coachCh.app} whatsapp={coachCh.whatsapp} phone={coachCh.phone} colors={colors} onChange={setCoachCh} />
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Guardar cómo recibir los resúmenes" onPress={saveCoachChannels} disabled={savingCoachCh}
                  style={{ backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 12, alignItems: 'center', opacity: coachCh.app || coachCh.whatsapp ? 1 : 0.5 }}>
                  {savingCoachCh ? <ActivityIndicator color="#FFF" size="small" /> : <Text style={{ color: '#FFF', fontWeight: '900' }}>Guardar</Text>}
                </TouchableOpacity>
              </View>
            )}
          </View>
        }
        renderItem={({ item }) => {
          const colorHex = getReadinessColorHex(item.readinessColor);
          const avatarUrl = getValidAvatarUrl(item.avatar_url);

          return (
            <View style={[
              styles.athleteCard, 
              { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 },
              isDesktop && { flex: 1, marginHorizontal: 10, marginBottom: 20 }
            ]}>
              <Link href={`/athlete-detail?id=${item.id}&name=${encodeURIComponent(item.name)}`} asChild>
                <TouchableOpacity 
                style={styles.athleteInfoArea}
                onPress={() => {
                   setSelectedAthlete(item);
                   router.push(`/athlete-detail?id=${item.id}&name=${encodeURIComponent(item.name)}`);
                }}
                >

                {avatarUrl ? (
                  <Image 
                    key={avatarUrl} 
                    source={{ uri: avatarUrl }} 
                    style={styles.avatar} 
                    resizeMode="cover" 
                  />
                ) : (
                  <View style={[styles.avatar, { backgroundColor: colors.primary + '15' }]}>
                    <Text style={{color: colors.primary, fontWeight: '800', fontSize: isDesktop ? 18 : 16}}>
                      {String(item.name || 'A').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                )}
                
                <View style={{flex: 1}}>
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }, isDesktop && { fontSize: 18 }]}>
                    {item.name}
                  </Text>
                  
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                    <MaterialCommunityIcons name={item.sport_icon || "run"} size={14} color={colors.textSecondary} />
                    <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 11 }}>
                      {item.sport || 'General'}
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: colorHex }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colorHex }} />
                  <Text style={{ fontSize: 10, fontWeight: '800', color: colorHex, textTransform: 'uppercase' }}>
                    {item.readinessLabel}
                  </Text>
                </View>
              </TouchableOpacity>
              </Link>

              {(item.readinessColor === 'RED' || item.readinessColor === 'YELLOW') && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colorHex + '15' }}>
                  <Ionicons name="warning-outline" size={14} color={colorHex} />
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colorHex }}>
                    Fatiga: {item.fatigue}/5 - Agujetas: {item.soreness}/5
                  </Text>
                </View>
              )}

              <View style={styles.athleteActionsArea}>
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 8 }}>
                  {renderTodayStatus(item.todayWorkouts)}
                </View>
                {!!item.phone && (
                  <TouchableOpacity onPress={() => openWhatsApp('', item.phone)} style={styles.iconHitbox} accessibilityLabel={`WhatsApp a ${item.name}`}>
                    <Ionicons name="logo-whatsapp" size={20} color="#25D366" />
                  </TouchableOpacity>
                )}
                <TouchableOpacity onPress={() => openEditAthlete(item)} style={styles.iconHitbox} accessibilityLabel={`Editar a ${item.name}`}>
                  <Ionicons name="pencil-outline" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleDeleteAthlete(item.id, item.name)} style={styles.iconHitbox} accessibilityLabel={`Eliminar a ${item.name}`}>
                  <Ionicons name="trash-outline" size={20} color={colors.error || '#EF4444'} />
                </TouchableOpacity>
              </View>
            </View>
          );
        }}
      />
    );
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
      {isTrainer ? renderTrainerView() : renderAthleteView()}
      
      <WellnessModal isVisible={showWellness} onClose={() => { setShowWellness(false); loadData(true); }} />
      
      <Modal visible={showSkipModal} transparent animationType="fade">
        <View style={styles.modalOverlayCenter}>
          <View style={[styles.modalContentInfo, { backgroundColor: colors.surface }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary, marginBottom: 10 }]}>Saltar Sesión</Text>
            <Text style={{ color: colors.textSecondary, marginBottom: 20, textAlign: 'center' }}>¿Por qué no has podido completar el entrenamiento hoy?</Text>
            <TextInput style={[styles.input, { color: colors.textPrimary, borderColor: colors.border, width: '100%', minHeight: 80, textAlignVertical: 'top' }]} placeholder="Motivo..." placeholderTextColor={colors.textSecondary} value={skipReason} onChangeText={setSkipReason} multiline />
            <View style={{ flexDirection: 'row', gap: 10, width: '100%', marginTop: 20 }}>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: colors.surfaceHighlight }]} onPress={() => { setShowSkipModal(false); setSkipReason(''); }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: colors.error || '#EF4444' }]} onPress={handleSkipSubmit}>
                <Text style={{ color: '#FFF', fontWeight: '700' }}>Confirmar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      
      <Modal visible={showAthleteModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.modalContent, { backgroundColor: colors.surface }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>{editingAthleteId ? 'Editar Deportista' : 'Añadir Deportista'}</Text>
            
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 20 }}>
              <TextInput style={[styles.input, { color: colors.textPrimary, borderColor: colors.border }]} placeholder="Nombre Completo" placeholderTextColor="#888" value={athleteForm.name} onChangeText={t => setAthleteForm({...athleteForm, name: t})} />
              <TextInput style={[styles.input, { color: colors.textPrimary, borderColor: colors.border }]} placeholder="Email" placeholderTextColor="#888" autoCapitalize="none" keyboardType="email-address" value={athleteForm.email} onChangeText={t => setAthleteForm({...athleteForm, email: t})} />
              <TextInput style={[styles.input, { color: colors.textPrimary, borderColor: colors.border }]} placeholder={editingAthleteId ? "Nueva Contraseña" : "Contraseña"} placeholderTextColor="#888" secureTextEntry value={athleteForm.password} onChangeText={t => setAthleteForm({...athleteForm, password: t})} />
              <TextInput style={[styles.input, { color: colors.textPrimary, borderColor: colors.border }]} placeholder="Deporte" placeholderTextColor="#888" value={athleteForm.sport} onChangeText={t => setAthleteForm({...athleteForm, sport: t})} />
              <PhoneInput value={athleteForm.phone} onChange={v => setAthleteForm({ ...athleteForm, phone: v })} colors={colors} label="Teléfono de la deportista" />
              
              <View style={styles.genderRow}>
                {['Masculino', 'Femenino'].map(g => (
                  <TouchableOpacity key={g} style={[styles.genderBtn, { borderColor: colors.border }, athleteForm.gender === g && { backgroundColor: colors.primary, borderColor: colors.primary }]} onPress={() => setAthleteForm({...athleteForm, gender: g})}>
                    <Text style={{ color: athleteForm.gender === g ? '#FFF' : colors.textPrimary, fontWeight: '700' }}>{g}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={[styles.sportToggleCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: 15 }}>Deporte / Competición</Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 4 }}>Permite al atleta registrar sus sesiones en el calendario.</Text>
                  </View>
                  <Switch 
                    accessibilityLabel="Deporte / Competición"
                    value={athleteForm.has_extra_sport} 
                    onValueChange={(val) => setAthleteForm({...athleteForm, has_extra_sport: val})} 
                    trackColor={{ false: colors.border, true: colors.primary }} 
                    thumbColor="#FFF"
                  />
                </View>

                {athleteForm.has_extra_sport && (
                  <View style={{ marginTop: 20, paddingTop: 15, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textSecondary, marginBottom: 12 }}>ELIGE EL ICONO PARA EL CALENDARIO:</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      {SPORT_ICONS.map((item) => (
                        <TouchableOpacity
                          key={item.id}
                          onPress={() => setAthleteForm({...athleteForm, sport_icon: item.id})}
                          style={[
                            styles.iconCircle,
                            { borderColor: colors.border, marginRight: 12 },
                            athleteForm.sport_icon === item.id && { backgroundColor: colors.primary, borderColor: colors.primary }
                          ]}
                        >
                          {item.lib === 'Ionicons' ? (
                            <Ionicons name={item.icon as any} size={24} color={athleteForm.sport_icon === item.id ? '#FFF' : colors.textPrimary} />
                          ) : (
                            <MaterialCommunityIcons name={item.icon as any} size={24} color={athleteForm.sport_icon === item.id ? '#FFF' : colors.textPrimary} />
                          )}
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}
              </View>
            </ScrollView>

            <TouchableOpacity style={[styles.submitBtn, { backgroundColor: colors.primary }]} onPress={handleSaveAthlete}><Text style={{ color: '#FFF', fontWeight: '800' }}>{editingAthleteId ? 'ACTUALIZAR' : 'GUARDAR'}</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setShowAthleteModal(false)} style={{ marginTop: 20, alignItems: 'center' }}><Text style={{ color: colors.textSecondary }}>Cerrar</Text></TouchableOpacity>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <Modal visible={!!viewMicroInfo} transparent animationType="fade">
        <TouchableOpacity style={styles.modalOverlayCenter} onPress={handleCloseMicroInfo}>
          <TouchableOpacity activeOpacity={1} style={[styles.modalContentInfo, { backgroundColor: colors.surface }]}>
            {!!viewMicroInfo && (
              <View style={{ alignItems: 'center', width: '100%', flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <View style={[styles.phaseIconBadge, { backgroundColor: (viewMicroInfo.color || colors.primary) + '15' }]}><Ionicons name="flag" size={24} color={viewMicroInfo.color || colors.primary} /></View>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cerrar" onPress={handleCloseMicroInfo}><Ionicons name="close" size={24} color={colors.textSecondary} /></TouchableOpacity>
                </View>
                <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>MACROCICLO:</Text>
                <Text style={[styles.infoTitleMacro, { color: colors.textPrimary }]}>{viewMicroInfo.macroNombre}</Text>
                <View style={[styles.divider, { backgroundColor: colors.border }]} />
                <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>FASE ACTUAL:</Text>
                <Text style={[styles.infoTitleMicro, { color: colors.textPrimary }]}>{viewMicroInfo.nombre}</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 15 }}>
                  <View style={[styles.microTypeBadgeBig, { backgroundColor: (viewMicroInfo.color || colors.primary) }]}><Text style={{ color: '#FFF', fontSize: 12, fontWeight: '900' }}>{viewMicroInfo.tipo}</Text></View>
                </View>
                <View style={{ width: '100%', marginTop: 25, flexShrink: 1 }}>
                  <Text style={[styles.infoLabel, { color: colors.textSecondary, marginBottom: 10, textAlign: 'left' }]}>SESIONES ({microWorkouts.length})</Text>
                  <ScrollView style={{ width: '100%' }}>
                    {microWorkouts.map(wk => (
                      <View key={wk.id} style={[styles.microWorkoutCard, { borderColor: colors.border }]}>
                        <TouchableOpacity style={[styles.microWorkoutHeader, { backgroundColor: colors.surfaceHighlight }]} onPress={() => setExpandedWorkoutId(expandedWorkoutId === wk.id ? null : wk.id)}>
                          <Ionicons name={wk.is_test_battery ? "trophy" : "barbell-outline"} size={18} color={wk.is_test_battery ? "#F59E0B" : (viewMicroInfo.color || colors.primary)} />
                          <View style={{ flex: 1, marginLeft: 10 }}>
                            <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: 14 }}>{wk.title}</Text>
                            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{wk.date} {wk.is_test_battery ? '• Batería de Tests' : ''}</Text>
                          </View>
                          <Ionicons name={expandedWorkoutId === wk.id ? "chevron-up" : "chevron-down"} size={20} color={colors.textSecondary} />
                        </TouchableOpacity>
                        {expandedWorkoutId === wk.id && (
                          <View style={[styles.microWorkoutExercises, { borderTopColor: colors.border }]}>
                            {wk.exercises && wk.exercises.length > 0 ? (wk.exercises.map((ex: any, i: number) => { 
                              if (ex.is_hiit_block) { 
                                return (<View key={i} style={{ marginBottom: 8 }}><Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: 12 }}>⚡ {ex.name}</Text>{ex.hiit_exercises?.map((he: any, j: number) => (<Text key={j} style={{ color: colors.textSecondary, fontSize: 12, marginLeft: 15 }}>• {he.name}{hiitTarget(he) ? ` (${hiitTarget(he)})` : ''}</Text>))}</View>); 
                              } else { 
                                return (<Text key={i} style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 4 }}>• {ex.name} <Text style={{fontWeight: '600', color: viewMicroInfo.color || colors.primary}}>{strengthTarget(ex) || ex.unit || ''}</Text></Text>); 
                              } 
                            })) : (<Text style={{ color: colors.textSecondary, fontSize: 12 }}>Sin ejercicios.</Text>)}
                          </View>
                        )}
                      </View>
                    ))}
                  </ScrollView>
                </View>
              </View>
            )}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20 }, headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 15 }, dateLabel: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase' }, welcomeText: { fontSize: 26, fontWeight: '900', marginTop: 2 }, dashboardAvatar: { width: 54, height: 54, borderRadius: 27, overflow: 'hidden' }, refreshBtn: { padding: 8, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.02)' }, actionBtn: { width: 44, height: 44, borderRadius: 15, justifyContent: 'center', alignItems: 'center' }, athleteCard: { flexDirection: 'column', borderRadius: 20, marginHorizontal: 20, marginBottom: 12, overflow: 'hidden' }, athleteInfoArea: { flexDirection: 'row', alignItems: 'center', padding: 18 }, athleteActionsArea: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', padding: 10, borderTopWidth: 1, borderTopColor: 'rgba(0,0,0,0.05)' }, iconHitbox: { padding: 8 }, avatar: { width: 44, height: 44, borderRadius: 14, justifyContent: 'center', alignItems: 'center', marginRight: 15, overflow: 'hidden' }, cardTitle: { fontSize: 16, fontWeight: '700' }, tipCard: { flexDirection: 'row', padding: 14, borderRadius: 16, marginBottom: 20, alignItems: 'center', gap: 10 }, tipText: { fontSize: 13, fontWeight: '600', flex: 1, fontStyle: 'italic' }, phaseCard: { flexDirection: 'row', padding: 20, borderRadius: 24, marginBottom: 25, alignItems: 'center' }, phaseInfo: { flex: 1 }, phaseLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 10, fontWeight: '800', letterSpacing: 1 }, phaseName: { color: '#FFF', fontSize: 20, fontWeight: '900', marginTop: 2 }, macroRef: { color: 'rgba(255,255,255,0.8)', fontSize: 12, marginTop: 4 }, phaseBadge: { backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 }, phaseBadgeText: { color: '#FFF', fontSize: 10, fontWeight: '800' }, metricsGrid: { flexDirection: 'row', gap: 15, marginBottom: 20 }, metricCard: { flex: 1, padding: 18, borderRadius: 22, alignItems: 'center' }, metricValue: { fontSize: 22, fontWeight: '900', marginTop: 5 }, metricLabel: { fontSize: 9, fontWeight: '700', marginTop: 2 }, fullBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 18, borderRadius: 20, marginBottom: 30, gap: 10 }, actionText: { fontWeight: '800', fontSize: 15 }, sectionTitle: { fontSize: 11, fontWeight: '800', color: '#888', marginBottom: 15, letterSpacing: 1.5, textTransform: 'uppercase' }, 
  sessionCardWrapper: { padding: 12, paddingLeft: 18, borderRadius: 22, marginHorizontal: 20, marginBottom: 12 },
  sessionCardRow: { flexDirection: 'row', alignItems: 'center' },
  startBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, marginRight: 4 },
  startBtnText: { color: '#FFF', fontWeight: '800', fontSize: 14 },
  avatarCircle: { width: 46, height: 46, borderRadius: 15, justifyContent: 'center', alignItems: 'center', marginRight: 15 }, modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }, modalContent: { borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 25, paddingBottom: 40, maxHeight: '90%' }, modalTitle: { fontSize: 22, fontWeight: '900', textAlign: 'center', marginBottom: 20 }, input: { borderWidth: 1, padding: 16, borderRadius: 15, fontSize: 16 }, genderRow: { flexDirection: 'row', gap: 10, marginBottom: 15 }, genderBtn: { flex: 1, padding: 14, borderRadius: 12, alignItems: 'center', borderWidth: 1 }, submitBtn: { padding: 18, borderRadius: 18, alignItems: 'center', elevation: 2, marginTop: 10 }, feedbackAlertCard: { padding: 18, borderRadius: 20, marginBottom: 25, elevation: 3 }, modalOverlayCenter: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' }, modalContentInfo: { width: '90%', maxHeight: '85%', margin: 20, padding: 25, borderRadius: 30, alignItems: 'center', elevation: 5 }, phaseIconBadge: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' }, infoLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1, marginTop: 10, textAlign: 'center' }, infoTitleMacro: { fontSize: 18, fontWeight: '900', marginTop: 4, textAlign: 'center' }, divider: { height: 1, width: '80%', marginVertical: 15, opacity: 0.5 }, infoTitleMicro: { fontSize: 20, fontWeight: '900', marginTop: 4, textAlign: 'center' }, microTypeBadgeBig: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10 }, microWorkoutCard: { borderWidth: 1, borderRadius: 14, marginBottom: 10, overflow: 'hidden' }, microWorkoutHeader: { flexDirection: 'row', alignItems: 'center', padding: 14 }, microWorkoutExercises: { padding: 14, borderTopWidth: 1 }, historyToggleBtn: { flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: 16, marginBottom: 5 }, historyToggleText: { flex: 1, fontSize: 12, fontWeight: '800', marginLeft: 10, letterSpacing: 1 },
  modalBtn: { flex: 1, padding: 16, borderRadius: 12, alignItems: 'center' },
  insightCard: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  insightHeader: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10 },
  insightTitle: { fontSize: 14, fontWeight: '900', letterSpacing: 0.5 },
  insightContent: { padding: 15, gap: 8 },
  insightText: { fontSize: 13, lineHeight: 18 },
  sportToggleCard: { padding: 18, borderRadius: 16, borderWidth: 1, marginTop: 5 },
  iconCircle: { width: 50, height: 50, borderRadius: 25, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
});
