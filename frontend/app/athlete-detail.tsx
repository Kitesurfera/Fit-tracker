import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  ActivityIndicator, ScrollView, Alert, Platform, Modal, TextInput, Linking, useWindowDimensions, Image
} from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../src/hooks/useTheme';
import { api } from '../src/api';
import { useAuth } from '../src/context/AuthContext';
import { useTrainer } from '../src/context/TrainerContext'; 
import GeminiChatModal from '../src/components/GeminiChatModal'; 
import WellnessModal from '../src/components/WellnessModal'; 
import CsvImportSheet from '../src/components/CsvImportSheet';
import TechniqueVideoCard from '../src/components/TechniqueVideoCard';
import TechniqueVideoPlayer from '../src/components/TechniqueVideoPlayer';
import { strengthTarget, hiitTarget, hiitBlockSummary } from '../src/utils/exerciseFormat';
import { openWhatsApp } from '../src/utils/whatsapp';

const WEEKDAYS = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];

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

// Utilidad robusta para limpiar URLs de avatar (Soporta Cloudinary y URLs web)
const getValidAvatarUrl = (url: any) => {
  if (url && typeof url === 'string' && url.trim() !== '' && url !== 'null' && url !== 'undefined') {
    return url;
  }
  return null;
};

const FeedbackInputRow = React.memo(({ initialNote, onSave, colors, isDesktop }: any) => {
  const [note, setNote] = useState(initialNote || '');
  const isSaved = note === initialNote && !!initialNote;

  return (
    <View style={styles.feedbackRow}>
      <TextInput 
        style={[styles.feedbackInput, { backgroundColor: colors.background, color: colors.textPrimary, borderColor: colors.border }, isDesktop && { fontSize: 15 }]} 
        placeholder="Añadir feedback..." 
        placeholderTextColor={colors.textSecondary} 
        value={note} 
        onChangeText={setNote} 
      />
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={isSaved ? "Guardado" : "Enviar"} 
        style={[styles.sendBtn, { backgroundColor: isSaved ? (colors.success || '#10B981') : colors.primary }]} 
        onPress={() => onSave(note)}
      >
        <Ionicons name={isSaved ? "checkmark-done" : "send"} size={16} color="#FFF" />
      </TouchableOpacity>
    </View>
  );
});

export default function AthleteDetailScreen() {
  const { colors } = useTheme();
  const { user } = useAuth();
  
  const trainerContext = useTrainer();
  const selectedAthlete = trainerContext?.selectedAthlete;
  
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; name: string }>();
  
  const { width } = useWindowDimensions();
  const isDesktop = width >= 860;
  
  const [athlete, setAthlete] = useState<any>(null);
  const [workouts, setWorkouts] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'workouts'>('dashboard');
  const [loading, setLoading] = useState(true);

  const [expandedWorkouts, setExpandedWorkouts] = useState<Record<string, boolean>>({});
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({}); 
  
  const [isNextWorkoutExpanded, setIsNextWorkoutExpanded] = useState(false);
  
  const [showHistory, setShowHistory] = useState(false);
  const [showFuture, setShowFuture] = useState(false); 
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [workoutToDuplicate, setWorkoutToDuplicate] = useState<any>(null);
  const [duplicateDate, setDuplicateDate] = useState(getLocalDateStr(new Date()));
  const [expandedVideo, setExpandedVideo] = useState<string | null>(null);
  // Vídeos de técnica de la atleta (con sus correcciones) y el que se está revisando
  const [techVideos, setTechVideos] = useState<any[]>([]);
  const [reviewVideoId, setReviewVideoId] = useState<string | null>(null);

  // Estado para forzar recarga de imágenes (Cache Buster)
  const [refreshStamp, setRefreshStamp] = useState(Date.now());

  const [isChatVisible, setChatVisible] = useState(false);
  const [showWellnessModal, setShowWellnessModal] = useState(false);
  const [showImport, setShowImport] = useState(false);
  
  const [allPills, setAllPills] = useState<any[]>([]);

  const todayStr = useMemo(() => getLocalDateStr(new Date()), []);

  useEffect(() => { 
    api.getPills().then(res => setAllPills(Array.isArray(res) ? res : [])).catch(console.log);
  }, []);

  // Recargar al volver a esta pantalla (por ejemplo, después de crear o importar una sesión)
  useFocusEffect(useCallback(() => { loadData(); }, [params.id]));

  const loadData = async () => {
    try {
      const [ath, wk, sum, hist] = await Promise.all([
        api.getAthlete(params.id!),
        api.getWorkouts({ athlete_id: params.id! }),
        api.getSummary(params.id!),
        api.getWellnessHistory(params.id!)
      ]);
      setAthlete(ath);
      // La atleta abierta pasa a ser la seleccionada (calendario, tests y rendimiento mostrarán la misma)
      if (ath?.id) trainerContext?.setSelectedAthlete?.(ath);
      setWorkouts(Array.isArray(wk) ? wk : []);
      setSummary(sum);
      setHistory(Array.isArray(hist) ? hist : []);
      
      setRefreshStamp(Date.now());
      api.getTechniqueVideos({ athlete_id: params.id! }).then((v: any) => setTechVideos(Array.isArray(v) ? v : [])).catch(() => {});
    } catch (e) { 
      console.log("Error cargando detalle:", e); 
    } finally { 
      setLoading(false); 
    }
  };

  const toggleWorkout = useCallback((id: string) => {
    setExpandedWorkouts(prev => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const toggleBlock = useCallback((key: string) => {
    setExpandedBlocks(prev => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const executeDeleteWorkout = async (id: string) => {
    try { await api.deleteWorkout(id); loadData(); } 
    catch (e) { Alert.alert("Error", "No se pudo eliminar la sesión."); }
  };

  const handleDeleteWorkout = (id: string, title: string) => {
    if (Platform.OS === 'web') {
      const isConfirmed = window.confirm(`¿Seguro que quieres eliminar "${title}"?`);
      if (isConfirmed) executeDeleteWorkout(id);
    } else {
      Alert.alert("Eliminar Sesión", `¿Seguro que quieres borrar "${title}"?`, [
        { text: "Cancelar", style: "cancel" }, { text: "ELIMINAR", style: "destructive", onPress: () => executeDeleteWorkout(id) }
      ]);
    }
  };

  const handleDuplicateWorkout = async () => {
    if (!workoutToDuplicate || !duplicateDate) return;
    setShowDuplicateModal(false); setLoading(true);
    try {
      const isHiit = workoutToDuplicate.exercises && workoutToDuplicate.exercises.length > 0 && workoutToDuplicate.exercises[0].is_hiit_block === true;
      let cleanExercises = [];

      if (isHiit) {
          cleanExercises = workoutToDuplicate.exercises.map((block: any) => ({
              is_hiit_block: true,
              name: block.name,
              sets: block.sets,
              rest_exercise: block.rest_exercise,
              rest_block: block.rest_block,
              rest_between_blocks: block.rest_between_blocks,
              hiit_exercises: (block.hiit_exercises || []).map((ex: any) => ({
                  name: ex.name,
                  duration_reps: ex.duration_reps,
                  video_url: ex.video_url,
                  exercise_notes: ex.exercise_notes
              }))
          }));
      } else {
          cleanExercises = (workoutToDuplicate.exercises || []).map((ex: any) => ({
            name: ex.name, sets: ex.sets, reps: ex.reps, weight: ex.weight, rest: ex.rest, rest_exercise: ex.rest_exercise, video_url: ex.video_url, exercise_notes: ex.exercise_notes, image_path: ex.image_path
          }));
      }

      const payload = { title: workoutToDuplicate.title, date: duplicateDate, notes: workoutToDuplicate.notes || '', athlete_id: params.id!, microciclo_id: workoutToDuplicate.microciclo_id || null, exercises: cleanExercises, is_test_battery: workoutToDuplicate.is_test_battery || false };
      await api.createWorkout(payload);
      Alert.alert("Éxito", `Sesión duplicada para el ${duplicateDate.split('-').reverse().join('/')}`);
      loadData();
    } catch (e) {
      Alert.alert("Error", "No se pudo duplicar la sesión.");
      setLoading(false);
    }
  };

  const saveCoachNote = useCallback(async (workout: any, exerciseIndex: number, noteText: string) => {
    try {
      const payload = {
        ...workout,
        completion_data: {
          ...workout.completion_data,
          exercise_results: workout.completion_data.exercise_results.map((ex: any, i: number) => i === exerciseIndex ? { ...ex, coach_note: noteText } : ex)
        }
      };
      await api.updateWorkout(workout.id, payload);
      setWorkouts(prev => prev.map(w => w.id === workout.id ? payload : w));
    } catch (e) { console.log("Error guardando la nota del coach:", e); }
  }, []);

  const saveHiitCoachNote = useCallback(async (workout: any, blockIndex: number, exIndex: number, noteText: string) => {
    try {
      const updatedHiitResults = (workout.completion_data?.hiit_results || []).map((block: any, bIdx: number) => {
        if (bIdx !== blockIndex) return block;
        return {
          ...block,
          hiit_exercises: (block.hiit_exercises || []).map((ex: any, eIdx: number) => {
            if (eIdx !== exIndex) return ex;
            return { ...ex, coach_note: noteText };
          })
        };
      });
      const payload = { 
          ...workout, 
          completion_data: { ...workout.completion_data, hiit_results: updatedHiitResults } 
      };
      await api.updateWorkout(workout.id, payload);
      setWorkouts(prev => prev.map(w => w.id === workout.id ? payload : w));
    } catch (e) { console.log("Error guardando nota HIIT:", e); }
  }, []);

  const getLevelColor = (val: number, inverse = false) => {
    if (!val) return colors.border + '50'; 
    if (!inverse) { if (val <= 2) return colors.success || '#10B981'; if (val === 3) return '#F59E0B'; return colors.error || '#EF4444'; } 
    else { if (val >= 4) return colors.success || '#10B981'; if (val === 3) return '#F59E0B'; return colors.error || '#EF4444'; }
  };

  const isTrainer = user?.role === 'trainer';
  const isFemale = ['female', 'mujer', 'femenino'].includes(athlete?.gender?.toLowerCase() || '');

  const getActualDayOneStr = useCallback(() => {
    try {
      if (!history || history.length === 0) return '';
      const menstrualLogs = history
        .filter(w => w && w.date && (w.cycle_phase === 'menstrual' || w.cycle_phase?.startsWith('menstruacion')))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      
      if (menstrualLogs.length === 0) return '';

      let actualDayOneStr = extractDateString(menstrualLogs[0].date) || '';
      for (let i = 0; i < menstrualLogs.length - 1; i++) {
        const d1 = extractDateString(menstrualLogs[i].date);
        const d2 = extractDateString(menstrualLogs[i+1].date);
        if (!d1 || !d2) continue;

        const date1 = new Date(d1);
        const date2 = new Date(d2);
        
        const diffDays = (date1.getTime() - date2.getTime()) / (1000 * 3600 * 24);
        if (diffDays <= 2) actualDayOneStr = d2;
        else break; 
      }
      return actualDayOneStr;
    } catch (e) {
      return '';
    }
  }, [history]);

  const cycleData = useMemo(() => {
    try {
      if (!isFemale || !athlete) return null;
      let actualDayOneStr = extractDateString(athlete?.last_period_date);
      if (!actualDayOneStr) {
          if (!history || history.length === 0) return null;
          actualDayOneStr = getActualDayOneStr();
      }
      if (!actualDayOneStr) return null;

      const parts = actualDayOneStr.split('-');
      const startY = Number(parts[0]);
      const startM = Number(parts[1]);
      const startD = Number(parts[2]);
      if (isNaN(startY) || isNaN(startM) || isNaN(startD)) return null;

      const actualDayOne = new Date(startY, startM - 1, startD);
      const cycleLength = Number(athlete?.cycle_length) || 28;
      const periodLength = Number(athlete?.period_length) || 5;

      return { actualDayOne, cycleLength, periodLength };
    } catch (e) {
      return null;
    }
  }, [history, athlete, isFemale, getActualDayOneStr]);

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

  const fatigueChartData = useMemo(() => {
    const days = 7;
    const data = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = getLocalDateStr(d);
      const record = history.find(w => w.date === dateStr);
      data.push({
        dateStr,
        dayNum: d.getDate(),
        weekday: WEEKDAYS[d.getDay()],
        fatigue: record?.fatigue || 0
      });
    }
    return data;
  }, [history]);

  const activeWindow = useMemo(() => {
    const now = new Date();
    const day = now.getDay(); 
    
    let start = new Date(now);
    let end = new Date(now);

    if (day === 6) { 
      end.setDate(now.getDate() + 8);
    } else if (day === 0) { 
      end.setDate(now.getDate() + 7);
    } else { 
      start.setDate(now.getDate() - (day - 1));
      end.setDate(now.getDate() + (7 - day));
    }
    
    return { startStr: getLocalDateStr(start), endStr: getLocalDateStr(end) };
  }, [todayStr]);

  const { activeWeekWorkouts, historyWorkouts, futureWorkouts } = useMemo(() => {
    const active: any[] = [];
    const hist: any[] = [];
    const future: any[] = [];

    workouts.forEach(w => {
      if (w.date < activeWindow.startStr) hist.push(w);
      else if (w.date > activeWindow.endStr) future.push(w);
      else active.push(w);
    });

    return {
      activeWeekWorkouts: active.sort((a,b) => String(a.date).localeCompare(String(b.date))),
      historyWorkouts: hist.sort((a,b) => String(b.date).localeCompare(String(a.date))),
      futureWorkouts: future.sort((a,b) => String(a.date).localeCompare(String(b.date)))
    };
  }, [workouts, activeWindow]);

  const nextWorkout = useMemo(() => {
    const pendingToday = workouts.find(w => w.date === todayStr && !w.completed);
    if (pendingToday) return pendingToday;

    const future = workouts
      .filter(w => w.date > todayStr && !w.completed)
      .sort((a,b) => String(a.date).localeCompare(String(b.date)));
    
    return future.length > 0 ? future[0] : null;
  }, [workouts, todayStr]);

  const handleTrainerWhatsApp = () => {
    let msg = `¡Hola ${params.name}! He estado revisando tu progreso. `;
    const discomfortsObj = summary?.latest_wellness?.discomforts || {};
    const discomfortParts = Object.keys(discomfortsObj);
    
    if (discomfortParts.length > 0) {
      msg += `He visto que has registrado molestias musculares/articulares en: ${discomfortParts.join(', ')}. ¿Cómo sigues de eso? `;
    }
    
    if (phaseInfo) {
      msg += `También he tenido en cuenta que estás en ${phaseInfo.name} para adaptar la carga. `;
    }
    
    openWhatsApp(msg, athlete?.phone);   // su chat (con el prefijo del país si faltaba)
  };

  const baseAvatar = getValidAvatarUrl(athlete?.avatar_url) || getValidAvatarUrl(selectedAthlete?.avatar_url);
  const displayAvatar = baseAvatar ? `${baseAvatar}${baseAvatar.includes('?') ? '&' : '?'}cb=${refreshStamp}` : null;

  const renderDashboard = () => {
    const discomfortsObj = summary?.latest_wellness?.discomforts || {};
    const discomfortsEntries = Object.entries(discomfortsObj);
    const needsRecovery = (summary?.latest_wellness?.fatigue >= 4 || summary?.latest_wellness?.soreness >= 4);

    const assignedPill = allPills.find(p => p.assigned_athletes && p.assigned_athletes.includes(params.id));

    return (
      <View style={[styles.tabContainer, isDesktop && { paddingBottom: 40 }]}>
        
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 25, marginTop: 10 }}>
          {displayAvatar ? (
            <Image 
              source={{ uri: displayAvatar }} 
              style={{ width: 80, height: 80, borderRadius: 40, borderWidth: 2, borderColor: colors.primary }} 
              resizeMode="cover" 
            />
          ) : (
            <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: colors.primary + '20', justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: colors.primary }}>
              <Text style={{ color: colors.primary, fontSize: 32, fontWeight: '900' }}>{params.name?.charAt(0).toUpperCase()}</Text>
            </View>
          )}
          <View style={{ marginLeft: 20, flex: 1 }}>
            <Text style={{ fontSize: 28, fontWeight: '900', color: colors.textPrimary }}>{params.name}</Text>
            <Text style={{ fontSize: 13, color: colors.textSecondary, fontWeight: '800', marginTop: 4, textTransform: 'uppercase', letterSpacing: 1 }}>
              {athlete?.sport || 'Deportista General'}
            </Text>
          </View>
        </View>

        {!!summary?.is_injured && (
          <View style={[styles.alert, { backgroundColor: (colors.error || '#EF4444') + '10', borderColor: colors.error || '#EF4444' }]}>
            <Ionicons name="warning" size={22} color={colors.error || '#EF4444'} />
            <View style={{flex:1, marginLeft: 12}}>
              <Text style={{color: colors.error || '#EF4444', fontWeight: '900', fontSize: isDesktop ? 14 : 12}}>ESTADO: LESIONADA / BAJA</Text>
              <Text style={{color: colors.textPrimary, fontSize: isDesktop ? 15 : 13, marginTop: 2}}>{summary.injury_notes}</Text>
            </View>
          </View>
        )}

        {needsRecovery && (
          <View style={[styles.alert, { backgroundColor: (colors.error || '#EF4444') + '15', borderColor: colors.error || '#EF4444', marginTop: 0 }]}>
            <Ionicons name="medical" size={22} color={colors.error || '#EF4444'} />
            <View style={{flex:1, marginLeft: 12}}>
              <Text style={{color: colors.error || '#EF4444', fontWeight: '900'}}>ALERTA: Recuperación necesaria</Text>
              
              {assignedPill ? (
                <>
                  <Text style={{color: colors.textPrimary, fontSize: 13, marginVertical: 5}}>
                    {params.name} ha registrado fatiga o dolor altos. Tiene asignada la píldora: <Text style={{fontWeight: '800'}}>{assignedPill.name}</Text>.
                  </Text>
                  <TouchableOpacity 
                    style={{ backgroundColor: colors.error || '#EF4444', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, alignSelf: 'flex-start', marginTop: 4 }}
                    onPress={() => {
                      const pillDataStr = encodeURIComponent(JSON.stringify(assignedPill));
                      router.push(`/add-workout?athlete_id=${params.id}&name=${encodeURIComponent(params.name || '')}&pill_data=${pillDataStr}`);
                    }}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>INYECTAR PÍLDORA EN ADD WORKOUT</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={{color: colors.textPrimary, fontSize: 13, marginVertical: 5}}>
                    El deportista ha reportado niveles altos de fatiga. Asigna una píldora para este atleta desde Ajustes para programarla en 1 clic.
                  </Text>
                  <TouchableOpacity 
                    style={{ backgroundColor: colors.primary, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, alignSelf: 'flex-start', marginTop: 4 }}
                    onPress={() => router.push('/settings')}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>IR A AJUSTES DE PÍLDORAS</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </View>
        )}

        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 25, marginTop: 5 }}>
          <TouchableOpacity 
            style={[styles.actionBtn, { backgroundColor: colors.surfaceHighlight, flex: 1, padding: 15, marginBottom: 0 }]} 
            onPress={() => router.push(`/(tabs)/calendar?athlete_id=${params.id}`)}
          >
            <Ionicons name="calendar-outline" size={22} color={colors.primary} />
            <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 14 : 12 }}>Ver Calendario</Text>
          </TouchableOpacity>
        
          <TouchableOpacity 
            style={[styles.actionBtn, { backgroundColor: colors.surfaceHighlight, flex: 1, padding: 15, marginBottom: 0 }]} 
            onPress={() => router.push(`/(tabs)/analytics?athlete_id=${params.id}`)}
          >
            <Ionicons name="trending-up-outline" size={22} color={colors.primary} />
            <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 14 : 12 }}>Ver Analíticas</Text>
          </TouchableOpacity>

          <TouchableOpacity 
            style={[styles.actionBtn, { backgroundColor: colors.surfaceHighlight, flex: 1, padding: 15, marginBottom: 0 }]} 
            onPress={() => router.push(`/(tabs)/tests?athlete_id=${params.id}`)}
          >
            <Ionicons name="fitness-outline" size={22} color={colors.primary} />
            <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 14 : 12 }}>Ver Tests</Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.sectionTitle, isDesktop && { fontSize: 13 }]}>PRÓXIMO ENTRENAMIENTO</Text>
        {nextWorkout ? (
          <TouchableOpacity 
            style={[styles.nextWorkoutCard, { backgroundColor: colors.surface, flexDirection: 'column', alignItems: 'stretch' }, nextWorkout.is_test_battery && { borderLeftWidth: 4, borderLeftColor: '#F59E0B' }]}
            onPress={() => setIsNextWorkoutExpanded(!isNextWorkoutExpanded)}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={[styles.nextWorkoutIcon, { backgroundColor: nextWorkout.is_test_battery ? '#F59E0B20' : colors.primary + '20' }]}>
                <Ionicons name={nextWorkout.is_test_battery ? "trophy" : "calendar-outline"} size={24} color={nextWorkout.is_test_battery ? '#F59E0B' : colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: nextWorkout.is_test_battery ? '#F59E0B' : colors.primary, fontSize: isDesktop ? 14 : 12, fontWeight: '800', marginBottom: 2 }}>
                  {nextWorkout.date === todayStr ? 'HOY' : nextWorkout.date.split('-').reverse().join('/')} {nextWorkout.is_test_battery ? '• BATERÍA DE TESTS' : ''}
                </Text>
                <Text style={{ color: colors.textPrimary, fontSize: isDesktop ? 20 : 16, fontWeight: '800' }}>
                  {nextWorkout.title}
                </Text>
              </View>
              <Ionicons name={isNextWorkoutExpanded ? "chevron-up" : "chevron-down"} size={20} color={colors.textSecondary} />
            </View>

            {isNextWorkoutExpanded && (
              <View style={{ marginTop: 15, paddingTop: 15, borderTopWidth: 1, borderTopColor: colors.border }}>
                {nextWorkout.is_test_battery ? (
                  <View style={{ gap: 8 }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 5, fontWeight: '700' }}>Mediciones programadas:</Text>
                    {nextWorkout.exercises?.map((ex: any, idx: number) => (
                      <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 }}>
                        <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '600' }}>• {ex.name}</Text>
                        <Text style={{ color: '#F59E0B', fontSize: 12, fontWeight: '800' }}>Unid: {ex.unit || 'kg'}</Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  nextWorkout.exercises?.map((ex: any, idx: number) => {
                    const isHiitBlock = ex.is_hiit_block || ex.hiit_exercises !== undefined;

                    if (isHiitBlock) {
                      return (
                        <View key={idx} style={{ marginBottom: 12 }}>
                          <Text style={{ color: colors.error || '#EF4444', fontSize: isDesktop ? 15 : 13, fontWeight: '800', marginBottom: 6 }}>
                            <Ionicons name="flame" size={12} /> {ex.name}{hiitBlockSummary(ex) ? ` (${hiitBlockSummary(ex)})` : ''}
                          </Text>
                          {ex.hiit_exercises?.map((hEx: any, hIdx: number) => (
                            <View key={hIdx} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 10, marginBottom: 4 }}>
                              <Text style={{ color: colors.textPrimary, fontSize: isDesktop ? 14 : 12, flex: 1, fontWeight: '500' }}>• {hEx.name}</Text>
                              <Text style={{ color: colors.primary, fontSize: isDesktop ? 14 : 12, fontWeight: '800' }}>{hiitTarget(hEx)}</Text>
                            </View>
                          ))}
                        </View>
                      );
                    } else {
                      return (
                        <View key={idx} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                          <Text style={{ color: colors.textPrimary, fontSize: isDesktop ? 15 : 13, fontWeight: '700', flex: 1 }}>
                            <Ionicons name="barbell-outline" size={14} color={colors.textSecondary} /> {ex.name}
                          </Text>
                          <View style={{ alignItems: 'flex-end', marginLeft: 10 }}>
                            {!!strengthTarget(ex) && <Text style={{ color: colors.primary, fontWeight: '800', fontSize: isDesktop ? 14 : 12 }}>{strengthTarget(ex)}</Text>}
                            {ex.weight ? <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 11, fontWeight: '600' }}>{ex.weight} kg</Text> : null}
                          </View>
                        </View>
                      );
                    }
                  })
                )}

                <TouchableOpacity 
                  style={{ backgroundColor: colors.surfaceHighlight, paddingVertical: 12, borderRadius: 10, marginTop: 10, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 }}
                  onPress={() => {
                    if (nextWorkout.is_test_battery) {
                      router.push(`/test-mode?workoutId=${nextWorkout.id || nextWorkout._id}`);
                    } else {
                      router.push(isTrainer ? `/edit-workout?workoutId=${nextWorkout.id}` : `/training-mode?workoutId=${nextWorkout.id}`);
                    }
                  }}
                >
                  <Ionicons name={isTrainer && !nextWorkout.is_test_battery ? "pencil" : "play"} size={16} color={nextWorkout.is_test_battery ? '#F59E0B' : colors.textPrimary} />
                  <Text style={{ color: nextWorkout.is_test_battery ? '#F59E0B' : colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 15 : 13 }}>
                    {nextWorkout.is_test_battery ? 'Ver / Realizar Tests' : (isTrainer ? 'Editar Sesión Completa' : 'Ir a Entrenar')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </TouchableOpacity>
        ) : (
          <View style={[styles.nextWorkoutCard, { backgroundColor: colors.surface, flexDirection: 'column', alignItems: 'flex-start', padding: 20 }]}>
            <Text style={{ color: colors.textSecondary, marginBottom: 15, fontStyle: 'italic', fontSize: isDesktop ? 15 : 13 }}>No hay sesiones pendientes próximamente.</Text>
            <TouchableOpacity 
              style={{ backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 6 }}
              onPress={() => router.push(`/add-workout?athlete_id=${params.id}&name=${encodeURIComponent(params.name)}`)}
            >
              <Ionicons name="add" size={18} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: isDesktop ? 15 : 13 }}>Programar Sesión</Text>
            </TouchableOpacity>
          </View>
        )}

        {isTrainer && techVideos.length > 0 && (() => {
          const pending = techVideos.filter(v => !(v.comments || []).some((c: any) => c.author_role === 'trainer')).length;
          return (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver vídeos de técnica"
              onPress={() => router.push('/analytics?tab=feedback')}
              style={[styles.nextWorkoutCard, { backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', gap: 12, borderLeftWidth: 4, borderLeftColor: pending ? (colors.warning || '#F59E0B') : colors.primary }]}>
              <Ionicons name="videocam" size={26} color={pending ? (colors.warning || '#F59E0B') : colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 16 : 14 }}>Vídeos de técnica</Text>
                <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 12, marginTop: 2 }}>
                  {techVideos.length} {techVideos.length === 1 ? 'vídeo' : 'vídeos'}{pending ? ` · ${pending} sin corregir` : ' · todos corregidos'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          );
        })()}

        {(isFemale && phaseInfo) && (
          <View style={{ marginBottom: 25 }}>
            <Text style={styles.sectionTitle}>BIOLOGÍA Y RENDIMIENTO (DÍA {phaseInfo.day})</Text>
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

        <TouchableOpacity 
          style={[styles.actionBtn, { backgroundColor: colors.primary, marginBottom: 25, marginTop: 5 }]} 
          onPress={() => router.push(`/periodization?athlete_id=${params.id}&name=${encodeURIComponent(params.name)}`)}
        >
          <Ionicons name="calendar" size={20} color="#FFF" />
          <Text style={[styles.actionBtnText, isDesktop && { fontSize: 16 }]}>PLANIFICACIÓN (MACRO/MICRO)</Text>
        </TouchableOpacity>

        <Text style={[styles.sectionTitle, isDesktop && { fontSize: 13 }]}>EVOLUCIÓN DE FATIGA (ÚLTIMOS 7 DÍAS)</Text>
        <View style={[styles.chartCard, { backgroundColor: colors.surface, marginBottom: 25 }]}>
          <View style={styles.barsContainer}>
            {fatigueChartData.map((day, idx) => (
              <View key={idx} style={[styles.barWrapper, { justifyContent: 'flex-end', height: '100%' }]}>
                <Text style={[styles.barValue, { color: getLevelColor(day.fatigue) }, isDesktop && { fontSize: 11 }]}>
                  {day.fatigue > 0 ? day.fatigue : '-'}
                </Text>
                <View style={[
                  styles.bar, 
                  { 
                    height: day.fatigue > 0 ? `${(day.fatigue / 5) * 100}%` : '5%', 
                    backgroundColor: getLevelColor(day.fatigue) 
                  }
                ]} />
                <Text style={[styles.barDate, isDesktop && { fontSize: 11 }]}>{day.weekday}</Text>
                <Text style={[styles.barDate, {marginTop: 2, fontSize: isDesktop ? 13 : 11, color: colors.textPrimary, fontWeight: '800'}]}>{day.dayNum}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
          <Text style={[styles.sectionTitle, { marginBottom: 0 }, isDesktop && { fontSize: 13 }]}>ÚLTIMO REGISTRO DE BIENESTAR</Text>
          <TouchableOpacity 
            style={{ backgroundColor: colors.primary + '20', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 }}
            onPress={() => setShowWellnessModal(true)}
          >
            <Text style={{ color: colors.primary, fontSize: isDesktop ? 13 : 11, fontWeight: '800' }}>+ AÑADIR</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.mainCard, { backgroundColor: colors.surface }]}>
          <View style={styles.wellnessRow}>
            <View style={styles.wellBox}><Text style={[styles.wellVal, { color: getLevelColor(summary?.latest_wellness?.fatigue) }, isDesktop && { fontSize: 32 }]}>{summary?.latest_wellness?.fatigue || '-'}</Text><Text style={[styles.wellLabel, isDesktop && { fontSize: 11 }]}>FATIGA</Text></View>
            <View style={styles.wellBox}><Text style={[styles.wellVal, { color: getLevelColor(summary?.latest_wellness?.soreness) }, isDesktop && { fontSize: 32 }]}>{summary?.latest_wellness?.soreness || '-'}</Text><Text style={[styles.wellLabel, isDesktop && { fontSize: 11 }]}>DOLOR</Text></View>
            <View style={styles.wellBox}><Text style={[styles.wellVal, { color: getLevelColor(summary?.latest_wellness?.sleep_quality, true) }, isDesktop && { fontSize: 32 }]}>{summary?.latest_wellness?.sleep_quality || '-'}</Text><Text style={[styles.wellLabel, isDesktop && { fontSize: 11 }]}>SUEÑO</Text></View>
            <View style={styles.wellBox}><Text style={[styles.wellVal, { color: colors.textPrimary }, isDesktop && { fontSize: 32 }]}>{summary?.latest_wellness?.sleep_hours || '-'}</Text><Text style={[styles.wellLabel, isDesktop && { fontSize: 11 }]}>HORAS</Text></View>
          </View>
          
          {!!summary?.latest_wellness?.notes && (
            <View style={[styles.noteBox, { backgroundColor: colors.surfaceHighlight }]}><Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.primary} /><Text style={[styles.noteText, { color: colors.textPrimary }, isDesktop && { fontSize: 15 }]}>"{summary.latest_wellness.notes}"</Text></View>
          )}

          {discomfortsEntries.length > 0 && (
            <View style={{ marginTop: 15, paddingTop: 15, borderTopWidth: 1, borderTopColor: colors.border }}>
              <Text style={{ fontSize: isDesktop ? 12 : 10, fontWeight: '800', color: colors.textSecondary, marginBottom: 10 }}>ZONAS CON MOLESTIAS HOY:</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {discomfortsEntries.map(([part, level]) => (
                  <View 
                    key={part} 
                    style={{ 
                      backgroundColor: level === 'leve' ? '#F59E0B20' : '#EF444420', 
                      paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, 
                      borderWidth: 1, borderColor: level === 'leve' ? '#F59E0B' : '#EF4444' 
                    }}
                  >
                     <Text style={{ color: level === 'leve' ? '#F59E0B' : '#EF4444', fontSize: isDesktop ? 13 : 11, fontWeight: '800', textTransform: 'uppercase' }}>
                       {part} {level === 'fuerte' ? '⚠️' : ''}
                     </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </View>
      </View>
    );
  };

  const renderWorkoutItem = (wk: any) => {
    const isExpanded = !!expandedWorkouts[wk.id];
    const isTest = wk.is_test_battery;
    
    let isWorkoutHiit = false;
    let itemsToRender = [];
    let hasVideos = false; 

    if (isTest) {
      // ✅ CORRECCIÓN CLAVE: Si la batería está completada, lee de completion_data.exercise_results
      itemsToRender = (wk.completed && wk.completion_data?.exercise_results) ? wk.completion_data.exercise_results : (wk.exercises || []);
    } else if (wk.exercises && wk.exercises.length > 0 && wk.exercises[0].is_hiit_block) {
      isWorkoutHiit = true;
      itemsToRender = (wk.completed && wk.completion_data?.hiit_results) ? wk.completion_data.hiit_results : wk.exercises;
    } else {
      itemsToRender = (wk.completed && wk.completion_data?.exercise_results) ? wk.completion_data.exercise_results : (wk.exercises || []);
    }

    if (techVideos.some(v => v.workout_id === wk.id)) hasVideos = true;
    if (wk.completed && wk.completion_data) {
        wk.completion_data.exercise_results?.forEach((ex: any) => {
            if (ex.recorded_video_url) hasVideos = true;
        });
        wk.completion_data.hiit_results?.forEach((block: any) => {
            block.hiit_exercises?.forEach((ex: any) => {
                if (ex.recorded_video_url) hasVideos = true;
            });
        });
    }

    return (
      <View key={wk.id || wk._id} style={[styles.sessionCardExpanded, { backgroundColor: colors.surface, opacity: wk.completed ? 0.85 : 1 }, isTest && { borderLeftWidth: 4, borderLeftColor: '#F59E0B' }]}>
        <TouchableOpacity 
          style={{ flexDirection: 'row', alignItems: 'center' }} 
          onPress={() => toggleWorkout(wk.id || wk._id)}
          activeOpacity={0.7}
        >
          <View style={[styles.avatarCircle, { backgroundColor: isTest ? '#F59E0B20' : (wk.completed ? (colors.success || '#10B981') + '20' : colors.primary + '20') }]}>
            <Ionicons name={isTest ? "trophy" : (wk.completed ? "checkmark-done" : "calendar-outline")} size={22} color={isTest ? '#F59E0B' : (wk.completed ? (colors.success || '#10B981') : colors.primary)} />
          </View>
          
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {isTest && <View style={{ backgroundColor: '#F59E0B20', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}><Text style={{ color: '#F59E0B', fontSize: 10, fontWeight: '900' }}>TEST</Text></View>}
              <Text style={[styles.cardTitle, { color: colors.textPrimary, textDecorationLine: wk.completed && !isTest ? 'line-through' : 'none' }, isDesktop && { fontSize: 18 }]}>{wk.title}</Text>
            </View>
            <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 14 : 12 }}>{wk.date.split('-').reverse().join('/')}</Text>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginRight: 10 }}>
            {isTrainer && (
              <>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Duplicar" onPress={() => { setWorkoutToDuplicate(wk); setShowDuplicateModal(true); }} style={styles.iconHitbox}>
                  <Ionicons name="copy-outline" size={20} color={colors.primary} />
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Eliminar" onPress={() => handleDeleteWorkout(wk.id || wk._id, wk.title)} style={styles.iconHitbox}>
                  <Ionicons name="trash-outline" size={20} color={colors.error || '#EF4444'} />
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={isTrainer && !isTest ? (wk.completed ? "Ver" : "Editar") : "Siguiente"} onPress={() => {
              if (isTest) {
                router.push(`/test-mode?workoutId=${wk.id || wk._id}`);
              } else {
                router.push(isTrainer && !wk.completed ? `/edit-workout?workoutId=${wk.id || wk._id}` : `/training-mode?workoutId=${wk.id || wk._id}`);
              }
            }} style={styles.iconHitbox}>
              <Ionicons name={isTrainer && !isTest ? (wk.completed ? "eye" : "pencil") : "chevron-forward"} size={20} color={colors.border} />
            </TouchableOpacity>
          </View>

          <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={20} color={colors.textSecondary} />
        </TouchableOpacity>

        {isExpanded && (
          <View style={[styles.completionDetails, { backgroundColor: colors.background, borderColor: colors.border }]}>
            
            {(isTrainer && hasVideos) && (
              <View style={{ backgroundColor: colors.primary + '15', padding: 12, borderRadius: 10, marginBottom: 15, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.primary }}>
                  <Ionicons name="videocam" size={22} color={colors.primary} />
                  <Text style={{ color: colors.primary, fontWeight: '800', marginLeft: 10, flex: 1, fontSize: isDesktop ? 14 : 12 }}>
                      El atleta ha subido vídeos de técnica en esta sesión.
                  </Text>
              </View>
            )}

            {wk.observations?.includes('[NO COMPLETADA]') && (
              <View style={{ backgroundColor: '#EF444420', padding: 12, borderRadius: 10, marginBottom: 15, borderWidth: 1, borderColor: '#EF4444' }}>
                  <Text style={{ color: '#EF4444', fontWeight: '800', fontSize: isDesktop ? 13 : 11, marginBottom: 4 }}>MOTIVO DE CANCELACIÓN:</Text>
                  <Text style={{ color: colors.textPrimary, fontSize: isDesktop ? 15 : 13, fontStyle: 'italic' }}>"{wk.observations.replace('[NO COMPLETADA] Motivo: ', '')}"</Text>
              </View>
            )}

            {(wk.completed && !!wk.completion_data && !isTest) && (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 15 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 14 : 12, letterSpacing: 0.5 }}>
                  ESFUERZO (RPE): <Text style={{ color: colors.success || '#10B981', fontSize: isDesktop ? 16 : 14 }}>{wk.completion_data.rpe || '-'}/10</Text>
                </Text>
              </View>
            )}

            {isTest ? (
              <View style={{ gap: 10 }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: colors.textSecondary, marginBottom: 5 }}>RESULTADOS DE LOS TESTS:</Text>
                {itemsToRender.map((testItem: any, tIdx: number) => {
                  
                  // ✅ CORRECCIÓN CLAVE: Leemos los datos directamente de la estructura moderna que guarda TestModeScreen
                  // Mantenemos fallback al mapa antiguo por si hay datos viejos
                  const legacyResultData = wk.completion_data?.results?.[testItem.test_key] || wk.completion_data?.results?.[tIdx] || {};
                  
                  const leftVal = testItem.result_left ?? legacyResultData.left ?? '';
                  const rightVal = testItem.result_right ?? legacyResultData.right ?? '';
                  const mainVal = testItem.logged_weight ?? legacyResultData.value ?? legacyResultData.score ?? '';

                  return (
                    <View key={tIdx} style={[styles.exerciseCard, { borderColor: colors.border, backgroundColor: colors.surfaceHighlight }]}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <Text style={{ fontSize: 15, fontWeight: '800', color: colors.textPrimary }}>🏆 {testItem.name}</Text>
                        <View style={{ backgroundColor: '#F59E0B20', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
                          <Text style={{ color: '#F59E0B', fontWeight: '900', fontSize: 12 }}>Unid: {testItem.unit || 'kg'}</Text>
                        </View>
                      </View>
                      {testItem.is_bilateral ? (
                        <View style={{ flexDirection: 'row', gap: 15, marginTop: 4 }}>
                          <Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: '600' }}>Izquierdo: <Text style={{ fontWeight: '800', color: colors.primary }}>{leftVal !== '' ? leftVal : '-'}</Text></Text>
                          <Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: '600' }}>Derecho: <Text style={{ fontWeight: '800', color: colors.primary }}>{rightVal !== '' ? rightVal : '-'}</Text></Text>
                        </View>
                      ) : (
                        <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '600', marginTop: 4 }}>
                          Resultado: <Text style={{ fontWeight: '900', color: colors.primary }}>{mainVal !== '' ? mainVal : '-'}</Text>
                        </Text>
                      )}
                    </View>
                  );
                })}
                <TouchableOpacity 
                  style={{ backgroundColor: '#F59E0B', padding: 12, borderRadius: 10, alignItems: 'center', marginTop: 10 }}
                  onPress={() => router.push(`/test-mode?workoutId=${wk.id || wk._id}`)}
                >
                  <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>VER O MODIFICAR TESTS</Text>
                </TouchableOpacity>
              </View>
            ) : (
              itemsToRender?.map((blockOrEx: any, idx: number) => {
                const isHiitBlock = blockOrEx.is_hiit_block || blockOrEx.hiit_exercises !== undefined;
                
                if (isHiitBlock) {
                  const blockKey = `${wk.id || wk._id}-block-${idx}`;
                  const isBlockExpanded = !!expandedBlocks[blockKey];

                  return (
                    <View key={idx} style={[styles.exerciseCard, { borderColor: colors.border, backgroundColor: colors.surfaceHighlight }]}>
                      <TouchableOpacity 
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: isBlockExpanded ? 10 : 0, borderBottomWidth: isBlockExpanded ? 1 : 0, borderBottomColor: colors.border }}
                        onPress={() => toggleBlock(blockKey)}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="flame" size={18} color={colors.error || '#EF4444'} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: colors.textPrimary, fontSize: isDesktop ? 18 : 15, fontWeight: '800' }}>{blockOrEx.name}</Text>
                          {!!hiitBlockSummary(blockOrEx) && <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 11, fontWeight: '600', marginTop: 2 }}>{hiitBlockSummary(blockOrEx)}</Text>}
                        </View>
                        <Ionicons name={isBlockExpanded ? "chevron-up" : "chevron-down"} size={20} color={colors.textSecondary} />
                      </TouchableOpacity>
                      
                      {isBlockExpanded && (
                        <View style={{ marginTop: 12 }}>
                          {blockOrEx.hiit_exercises?.map((ex: any, eIdx: number) => {
                            return (
                              <View key={eIdx} style={{ marginBottom: 15, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: colors.primary + '50' }}>
                                  <Text style={{ color: colors.textPrimary, fontSize: isDesktop ? 15 : 13, fontWeight: '700' }}>{ex.name}{hiitTarget(ex) ? <Text style={{ color: colors.primary, fontWeight: '800' }}> ({hiitTarget(ex)})</Text> : null}</Text>
                                  
                                  {renderVideoReviewButton(wk, `${idx}-${eIdx}`, ex.recorded_video_url)}
                                  
                                  {(!wk.completed && !!ex.video_url) && (
                                      <TouchableOpacity onPress={() => Linking.openURL(ex.video_url)} style={{flexDirection:'row', alignItems:'center', marginTop:5}}>
                                          <Ionicons name="logo-youtube" size={16} color={colors.error || '#EF4444'} />
                                          <Text style={{color: colors.error || '#EF4444', fontSize: isDesktop ? 14 : 12, marginLeft: 5, fontWeight: '700'}}>Ver técnica</Text>
                                      </TouchableOpacity>
                                  )}

                                  {(isTrainer && wk.completed && !wk.observations?.includes('[NO COMPLETADA]')) && (
                                      <FeedbackInputRow 
                                        initialNote={ex.coach_note} 
                                        onSave={(note: string) => saveHiitCoachNote(wk, idx, eIdx, note)} 
                                        colors={colors} 
                                        isDesktop={isDesktop}
                                      />
                                  )}
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                } else {
                  return (
                    <View key={idx} style={[styles.exerciseCard, { borderColor: colors.border, backgroundColor: colors.surfaceHighlight }]}>
                      <View style={styles.exerciseHeader}>
                        <Text style={[styles.exerciseName, { color: colors.textPrimary, flex: 1 }, isDesktop && { fontSize: 16 }]}><Ionicons name="barbell-outline" size={14} color={colors.textSecondary} /> {blockOrEx.name}</Text>
                        {!wk.completed && (
                          <View style={{alignItems: 'flex-end'}}>
                            {strengthTarget(blockOrEx) ? <Text style={{color: colors.primary, fontWeight: '700', fontSize: isDesktop ? 14 : 12}}>{strengthTarget(blockOrEx)}</Text> : null}
                            {blockOrEx.weight ? <Text style={{color: colors.textSecondary, fontSize: isDesktop ? 13 : 11}}>{blockOrEx.weight} kg</Text> : null}
                          </View>
                        )}
                      </View>
                      
                      {renderVideoReviewButton(wk, String(idx), blockOrEx.recorded_video_url)}
                      
                      {(!wk.completed && !!blockOrEx.video_url) && (
                        <TouchableOpacity onPress={() => Linking.openURL(blockOrEx.video_url)} style={{flexDirection:'row', alignItems:'center', marginTop:5}}>
                          <Ionicons name="logo-youtube" size={16} color={colors.error || '#EF4444'} />
                          <Text style={{color: colors.error || '#EF4444', fontSize: isDesktop ? 14 : 12, marginLeft: 5, fontWeight: '700'}}>Ver técnica en vídeo</Text>
                        </TouchableOpacity>
                      )}
                      
                      {(isTrainer && wk.completed && !wk.observations?.includes('[NO COMPLETADA]')) && (
                        <FeedbackInputRow 
                          initialNote={blockOrEx.coach_note} 
                          onSave={(note: string) => saveCoachNote(wk, idx, note)} 
                          colors={colors} 
                          isDesktop={isDesktop}
                        />
                      )}
                    </View>
                  );
                }
              })
            )}
          </View>
        )}
      </View>
    );
  };

  const findTechVideo = (wk: any, key: string, url?: string) =>
    (url && techVideos.find(v => v.url === url)) || techVideos.find(v => v.workout_id === wk.id && v.exercise_key === key) || null;

  const renderVideoReviewButton = (wk: any, key: string, url?: string) => {
    const video = findTechVideo(wk, key, url);
    if (!video && !url) return null;
    const count = video?.comments?.length || 0;
    return (
      <TouchableOpacity
        accessibilityRole="button" accessibilityLabel={isTrainer ? 'Ver vídeo y corregir' : 'Ver vídeo'}
        onPress={() => (video ? setReviewVideoId(video.id) : setExpandedVideo(url!))}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: colors.primary + '15', borderWidth: 1, borderColor: colors.primary + '40' }}
      >
        <Ionicons name="videocam" size={16} color={colors.primary} />
        <Text style={{ color: colors.primary, fontWeight: '800', fontSize: isDesktop ? 14 : 12 }}>{isTrainer ? 'Ver vídeo y corregir' : 'Ver vídeo'}</Text>
        <View style={{ backgroundColor: count ? colors.primary : (colors.warning || '#F59E0B'), borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 }}>
          <Text style={{ color: '#FFF', fontSize: 10, fontWeight: '900' }}>{count ? `${count} ${count === 1 ? 'corrección' : 'correcciones'}` : 'SIN CORREGIR'}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const renderWorkouts = () => {
    return (
      <View style={[styles.tabContainer, isDesktop && { paddingBottom: 40 }]}>
        
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
          <Text style={[styles.sectionTitle, { marginBottom: 0, color: colors.primary }, isDesktop && { fontSize: 13 }]}>SEMANA ACTUAL</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Importar sesiones desde CSV" style={{ borderWidth: 1, borderColor: colors.primary, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, flexDirection: 'row', alignItems: 'center', gap: 4 }} onPress={() => setShowImport(true)}>
              <Ionicons name="document-text-outline" size={15} color={colors.primary} />
              <Text style={{ color: colors.primary, fontSize: isDesktop ? 13 : 11, fontWeight: '800' }}>CSV</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Nueva sesión" style={{ backgroundColor: colors.primary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, flexDirection: 'row', alignItems: 'center', gap: 4 }} onPress={() => router.push(`/add-workout?athlete_id=${params.id}&name=${encodeURIComponent(params.name)}`)}>
              <Ionicons name="add" size={16} color="#FFF" />
              <Text style={{ color: '#FFF', fontSize: isDesktop ? 13 : 11, fontWeight: '800' }}>NUEVA</Text>
            </TouchableOpacity>
          </View>
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: isDesktop ? 13 : 11, marginBottom: 15, marginTop: -10 }}>Del {activeWindow.startStr.split('-').reverse().join('/')} al {activeWindow.endStr.split('-').reverse().join('/')}</Text>
        
        {activeWeekWorkouts.length > 0 ? activeWeekWorkouts.map(renderWorkoutItem) : <Text style={{ color: colors.textSecondary, marginBottom: 20, fontStyle: 'italic', fontSize: isDesktop ? 15 : 13 }}>No hay sesiones en esta ventana.</Text>}

        {futureWorkouts.length > 0 && (
          <>
            <TouchableOpacity style={styles.toggleSectionBtn} onPress={() => setShowFuture(!showFuture)} activeOpacity={0.7}>
              <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 14 : 12 }}>PROGRAMACIÓN FUTURA ({futureWorkouts.length})</Text>
              <Ionicons name={showFuture ? "chevron-up" : "chevron-down"} size={18} color={colors.textPrimary} />
            </TouchableOpacity>
            {showFuture && futureWorkouts.map(renderWorkoutItem)}
          </>
        )}

        <TouchableOpacity style={[styles.toggleSectionBtn, { backgroundColor: colors.surfaceHighlight, marginTop: 20 }]} onPress={() => setShowHistory(!showHistory)} activeOpacity={0.7}>
          <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: isDesktop ? 16 : 14 }}>HISTORIAL DE SESIONES ({historyWorkouts.length})</Text>
          <Ionicons name={showHistory ? "chevron-up" : "chevron-down"} size={20} color={colors.textPrimary} />
        </TouchableOpacity>

        {showHistory && (historyWorkouts.length > 0 ? historyWorkouts.map(renderWorkoutItem) : <Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 10, fontSize: isDesktop ? 15 : 13 }}>No hay historial previo.</Text>)}
      </View>
    );
  };

  const activeContent = () => { if (activeTab === 'dashboard') return renderDashboard(); if (activeTab === 'workouts') return renderWorkouts(); };

  if (loading) return <SafeAreaView style={{flex:1, justifyContent:'center', alignItems:'center', backgroundColor: colors.background}}><ActivityIndicator size="large" color={colors.primary}/></SafeAreaView>;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver" onPress={() => router.replace('/(tabs)/home')}>
          <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        
      <View style={styles.headerCenter}>
          {displayAvatar ? (
            <Image 
              source={{ uri: displayAvatar }} 
              style={styles.headerAvatar} 
              resizeMode="cover" 
            />
          ) : (
            <View style={[styles.headerAvatar, { backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' }]}>
              <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 14 }}>
                {params.name?.charAt(0).toUpperCase() || 'A'}
              </Text>
            </View>
          )}
          <Text style={[styles.headerTitle, { color: colors.textPrimary }, isDesktop && { fontSize: 26 }]}>
            {params.name}
          </Text>
        </View>

        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Actualizar" onPress={loadData}>
          <Ionicons name="sync" size={24} color={colors.primary} />
        </TouchableOpacity>
      </View>
      
      {isDesktop ? (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={{ flex: 10, borderRightWidth: 1, borderRightColor: colors.border }}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 180 }}>
              {renderDashboard()}
            </ScrollView>
          </View>
          
          <View style={{ flex: 13 }}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 180 }}>
              {renderWorkouts()}
            </ScrollView>
          </View>
        </View>
      ) : (
        <>
          <View style={styles.tabsRow}>
            {[{ id: 'dashboard', label: 'RESUMEN' }, { id: 'workouts', label: 'SESIONES' }].map(tab => (
              <TouchableOpacity key={tab.id} style={[styles.tab, activeTab === tab.id && { borderBottomColor: colors.primary, borderBottomWidth: 3 }]} onPress={() => setActiveTab(tab.id as any)}>
                <Text style={[styles.tabText, { color: activeTab === tab.id ? colors.primary : colors.textSecondary }]}>{tab.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 180 }}>{activeContent()}</ScrollView>
        </>
      )}

      {!!athlete?.phone && (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Enviar por WhatsApp" 
          style={styles.whatsappFab} 
          onPress={handleTrainerWhatsApp}
        >
          <Ionicons name="logo-whatsapp" size={30} color="#FFF" />
        </TouchableOpacity>
      )}

      {isTrainer && (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Asistente IA" 
          style={[styles.geminiFab, { backgroundColor: colors.primary }]} 
          onPress={() => setChatVisible(true)}
        >
          <Ionicons name="chatbubbles" size={28} color="#FFF" />
        </TouchableOpacity>
      )}

      <Modal visible={showDuplicateModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.surface }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Duplicar Sesión</Text>
            <TextInput style={[styles.input, { color: colors.textPrimary, borderColor: colors.border }]} value={duplicateDate} onChangeText={setDuplicateDate} placeholder="YYYY-MM-DD" />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: colors.surfaceHighlight }]} onPress={() => setShowDuplicateModal(false)}><Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Cancelar</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: colors.primary }]} onPress={handleDuplicateWorkout}><Text style={{ color: '#FFF', fontWeight: '700' }}>Duplicar</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!expandedVideo} transparent animationType="fade">
        <View style={styles.fullscreenVideoOverlay}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cerrar" style={styles.closeModalBtn} onPress={() => setExpandedVideo(null)}><Ionicons name="close-circle" size={40} color="#FFF" /></TouchableOpacity>
          {!!expandedVideo && <View style={{ width: '100%', paddingHorizontal: 12 }}><TechniqueVideoPlayer url={expandedVideo} autoPlay colors={colors} maxHeight={700} /></View>}
        </View>
      </Modal>

      <Modal visible={!!reviewVideoId} transparent animationType="slide" onRequestClose={() => setReviewVideoId(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '94%', width: '100%', maxWidth: 760, alignSelf: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: '900', fontSize: 18 }}>Revisar técnica</Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setReviewVideoId(null)}><Ionicons name="close" size={26} color={colors.textPrimary} /></TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 0, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
              {(() => {
                const video = techVideos.find(v => v.id === reviewVideoId);
                if (!video) return null;
                return (
                  <TechniqueVideoCard
                    video={video} colors={colors} currentUser={user as any} startPlaying
                    onChange={(updated) => {
                      if (!updated) { setReviewVideoId(null); setTechVideos(prev => prev.filter(v => v.id !== video.id)); loadData(); }
                      else setTechVideos(prev => prev.map(v => (v.id === updated.id ? updated : v)));
                    }}
                  />
                );
              })()}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <GeminiChatModal 
        isVisible={isChatVisible} 
        onClose={() => setChatVisible(false)} 
        athleteContext={summary?.latest_wellness} 
        athleteId={params.id}
        athleteName={athlete?.name || params.name}
        onSaved={() => loadData()}
      />

      <CsvImportSheet
        visible={showImport} onClose={() => setShowImport(false)}
        athleteId={params.id!} athleteName={athlete?.name || params.name} mode="multi"
        onCreated={() => loadData()}
      />

      <WellnessModal
        isVisible={showWellnessModal}
        onClose={() => {
          setShowWellnessModal(false);
          loadData();
        }}
        athleteId={params.id}
      />

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 }, 
  header: { flexDirection: 'row', justifyContent: 'space-between', padding: 20, alignItems: 'center' }, 
  headerCenter: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, justifyContent: 'center' },
  headerAvatar: { width: 36, height: 36, borderRadius: 18, overflow: 'hidden' }, 
  headerTitle: { fontSize: 22, fontWeight: '900' }, 
  tabsRow: { flexDirection: 'row', justifyContent: 'space-around', borderBottomWidth: 1, borderBottomColor: 'rgba(0,0,0,0.05)' }, 
  tab: { paddingVertical: 15, flex: 1, alignItems: 'center' }, 
  tabText: { fontSize: 10, fontWeight: '800', letterSpacing: 1 }, 
  tabContainer: { padding: 20, paddingBottom: 100 }, 
  alert: { flexDirection: 'row', padding: 18, borderRadius: 20, marginBottom: 25, borderLeftWidth: 6 }, 
  sectionTitle: { fontSize: 11, fontWeight: '800', color: '#888', marginBottom: 15, letterSpacing: 1.5 }, 
  mainCard: { padding: 20, borderRadius: 25, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 }, 
  wellnessRow: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 15 }, 
  wellBox: { alignItems: 'center' }, 
  wellVal: { fontSize: 26, fontWeight: '900' }, 
  wellLabel: { fontSize: 9, fontWeight: '800', color: '#888', marginTop: 4 }, 
  noteBox: { flexDirection: 'row', padding: 15, borderRadius: 15, gap: 10, marginTop: 10 }, 
  noteText: { fontSize: 13, fontStyle: 'italic', flex: 1, lineHeight: 18 }, 
  actionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 18, borderRadius: 20, gap: 12 }, 
  actionBtnText: { color: '#FFF', fontWeight: '800', fontSize: 14, letterSpacing: 0.5 }, 
  sessionCardExpanded: { padding: 18, borderRadius: 20, marginBottom: 15, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 1 }, 
  iconHitbox: { padding: 8 }, 
  completionDetails: { marginTop: 15, padding: 15, borderRadius: 12, borderWidth: 1 }, 
  avatarCircle: { width: 46, height: 46, borderRadius: 15, justifyContent: 'center', alignItems: 'center', marginRight: 15 }, 
  cardTitle: { fontSize: 15, fontWeight: '800' }, 
  barsContainer: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'flex-end', height: '100%' }, 
  barWrapper: { alignItems: 'center', flex: 1, height: '100%' }, 
  bar: { width: 16, borderRadius: 8, minHeight: 5 }, 
  barDate: { fontSize: 9, color: '#999', marginTop: 8, fontWeight: '700' }, 
  barValue: { fontSize: 9, fontWeight: '800', marginBottom: 4 }, 
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 }, 
  modalContent: { padding: 24, borderRadius: 20, width: '90%', maxWidth: 400 }, 
  modalTitle: { fontSize: 18, fontWeight: '900', marginBottom: 10 }, 
  modalBtn: { flex: 1, padding: 14, borderRadius: 12, alignItems: 'center' }, 
  input: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15 }, 
  miniVideoContainer: { width: 120, height: 80, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000', position: 'relative' }, 
  miniVideo: { width: '100%', height: '100%' }, 
  expandBtn: { position: 'absolute', right: 5, bottom: 5, backgroundColor: 'rgba(0,0,0,0.6)', padding: 6, borderRadius: 8 }, 
  fullscreenVideoOverlay: { flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' }, 
  closeModalBtn: { position: 'absolute', top: 50, right: 20, zIndex: 10 }, 
  fullVideo: { width: '100%', height: '80%' }, 
  exerciseCard: { padding: 14, borderRadius: 12, borderWidth: 1, marginBottom: 10 }, 
  exerciseHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }, 
  exerciseName: { fontSize: 14, fontWeight: '800' }, 
  feedbackRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }, 
  feedbackInput: { flex: 1, paddingHorizontal: 15, paddingVertical: 10, borderRadius: 10, borderWidth: 1, fontSize: 13 }, 
  sendBtn: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center' }, 
  chartCard: { padding: 20, borderRadius: 25, height: 160, justifyContent: 'flex-end', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  whatsappFab: { position: 'absolute', bottom: 30, right: 20, width: 60, height: 60, borderRadius: 30, backgroundColor: '#25D366', justifyContent: 'center', alignItems: 'center', elevation: 5, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 6, zIndex: 100 },
  geminiFab: { position: 'absolute', bottom: 100, right: 20, width: 60, height: 60, borderRadius: 30, justifyContent: 'center', alignItems: 'center', elevation: 5, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 6, zIndex: 100 },
  toggleSectionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 15, borderRadius: 12, marginBottom: 15 },
  nextWorkoutCard: { padding: 16, borderRadius: 20, marginBottom: 25, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 1 },
  nextWorkoutIcon: { width: 48, height: 48, borderRadius: 16, justifyContent: 'center', alignItems: 'center', marginRight: 15 },
  insightCard: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  insightHeader: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10 },
  insightTitle: { fontSize: 14, fontWeight: '900', letterSpacing: 0.5 },
  insightContent: { padding: 15, gap: 8 },
  insightText: { fontSize: 13, lineHeight: 18 },
});
