// Resumen de una sesión (se abre al tocar una notificación: "X ha terminado…", "Nueva sesión", "Nota del entrenador"…).
// Hecha: el formulario final (esfuerzo, tiempo, sueño, molestias, observaciones), cada ejercicio con las series
// o rondas saltadas y lo que anotó (pesos, repeticiones, notas), y los vídeos con su apartado de correcciones.
// Sin hacer: la sesión programada (ejercicios, objetivos y notas) con el botón «Empezar» para la deportista.
// Con ?focus=videos baja directamente a los vídeos (notificación de vídeo nuevo o de corrección).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from '../src/hooks/useTheme';
import { useAuth } from '../src/context/AuthContext';
import { api } from '../src/api';
import TechniqueVideoCard from '../src/components/TechniqueVideoCard';
import { SLUG_TRANSLATIONS } from '../src/utils/bodyParts';
import { strengthTarget, hiitTarget } from '../src/utils/exerciseFormat';
import { friendlyDate, localDateStr } from '../src/utils/dates';

const mmss = (sec?: number) => {
  if (!sec) return '–';
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min${s ? ` ${s} s` : ''}`;
};
const rpeColor = (r: number) => (r >= 8 ? '#EF4444' : r >= 5 ? '#F59E0B' : '#10B981');

export default function WorkoutSummaryScreen() {
  const { colors } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const { id, focus } = useLocalSearchParams<{ id: string; focus?: string }>();
  const scrollRef = useRef<ScrollView>(null);
  const videosY = useRef<number | null>(null);
  const scrolledToVideos = useRef(false);
  const [workout, setWorkout] = useState<any>(null);
  const [videos, setVideos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    setError('');
    try {
      const [w, v] = await Promise.all([api.getWorkout(String(id)), api.getTechniqueVideos({ workout_id: String(id) }).catch(() => [])]);
      setWorkout(w);
      setVideos(Array.isArray(v) ? v : []);
    } catch (e: any) {
      setError(e?.message === 'NETWORK_ERROR' ? 'Sin conexión. Desliza hacia abajo para reintentar.' : (e?.message || 'No se pudo cargar la sesión.'));
    } finally {
      setLoading(false);
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // Vuelve al Inicio que ya estaba abierto (si se llegó desde la notificación con la app cerrada, lo abre)
  const goHome = () => {
    try { (router as any).dismissTo ? (router as any).dismissTo('/home') : router.replace('/home'); } catch { router.replace('/home'); }
  };
  const cd = workout?.completion_data || {};
  const obs = String(workout?.observations || '');
  const skipped = obs.includes('[NO COMPLETADA]');
  const reason = obs.replace('[NO COMPLETADA] Motivo:', '').replace('[NO COMPLETADA]', '').trim();
  const isHiit = (workout?.exercises || [])[0]?.is_hiit_block === true || Array.isArray(cd.hiit_results);
  const rpe = Number(cd.rpe) || 0;
  const firstName = (workout?.athlete_name || '').split(' ')[0] || 'La deportista';
  const isTrainer = user?.role === 'trainer';
  const coachNoteLabel = isTrainer ? 'Tu nota' : 'Nota de tu entrenador';
  const isPlanned = !!workout && !workout.completed && !skipped;
  const canStart = isPlanned && !isTrainer && String(workout?.date || '') <= localDateStr();

  // Notificación de vídeo: en cuanto se conoce la posición de la sección de vídeos, baja hasta ella (una sola vez)
  const scrollToVideos = () => {
    if (focus !== 'videos' || scrolledToVideos.current || videosY.current === null) return;
    scrolledToVideos.current = true;
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, (videosY.current || 0) - 8), animated: true }), 150);
  };
  const startSession = () => router.push((workout?.is_test_battery ? `/test-mode?workoutId=${workout.id}` : `/training-mode?workoutId=${workout.id}`) as any);

  const card = (children: React.ReactNode, extra: any = {}) => (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, extra]}>{children}</View>
  );
  const row = (icon: any, label: string, value: React.ReactNode, color?: string) => (
    <View style={styles.row}>
      <Ionicons name={icon} size={18} color={color || colors.textSecondary} />
      <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>{label}</Text>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>{typeof value === 'string' ? <Text style={[styles.rowValue, { color: color || colors.textPrimary }]}>{value}</Text> : value}</View>
    </View>
  );

  const renderStrength = () => (cd.exercise_results || []).map((r: any, i: number) => {
    const planned = (workout.exercises || [])[r.exercise_index ?? i] || {};
    const total = Number(r.total_sets) || Number(planned.sets) || 0;
    const done = Number(r.completed_sets) || 0;
    const skippedSets = Number(r.skipped_sets) || 0;
    const loggedW = String(r.logged_weight || '').trim(), loggedR = String(r.logged_reps || '').trim();
    return (
      <View key={i} accessibilityLabel={`Ejercicio ${r.name}`} style={[styles.exercise, { borderColor: colors.border }]}>
        <View style={styles.exHead}>
          <Text style={[styles.exName, { color: colors.textPrimary }]}>{i + 1}. {r.name}</Text>
          {r.recorded_video_url ? <Ionicons name="videocam" size={18} color={colors.primary} /> : null}
        </View>
        {!!strengthTarget(planned) && <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Programado: {strengthTarget(planned)}</Text>}
        <View style={styles.badges}>
          <View style={[styles.badge, { backgroundColor: '#D1FAE5' }]}><Text style={[styles.badgeText, { color: '#047857' }]}>{done}/{total || done} series hechas</Text></View>
          {skippedSets > 0 && <View style={[styles.badge, { backgroundColor: '#FEE2E2' }]}><Text style={[styles.badgeText, { color: '#B91C1C' }]}>{skippedSets} saltada{skippedSets > 1 ? 's' : ''}</Text></View>}
        </View>
        {Array.isArray(r.set_details) && r.set_details.length > 0 && (
          <View style={styles.sets}>
            {r.set_details.map((sd: any) => (
              <View key={sd.set} style={[styles.setDot, { backgroundColor: sd.status === 'completed' ? '#10B981' : sd.status === 'skipped' ? '#EF4444' : colors.border }]}>
                <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '900' }}>{sd.status === 'completed' ? '✓' : sd.status === 'skipped' ? '✕' : sd.set}</Text>
              </View>
            ))}
          </View>
        )}
        <Text style={{ color: loggedW || loggedR ? colors.textPrimary : colors.textSecondary, fontSize: 13, marginTop: 6 }}>
          {loggedW || loggedR ? `Anotó: ${[loggedW && `${loggedW} kg`, loggedR && `${loggedR} reps`].filter(Boolean).join(' × ')}` : 'No anotó peso ni repeticiones'}
        </Text>
        {!!String(r.athlete_note || '').trim() && <Text style={[styles.note, { color: colors.textPrimary, backgroundColor: colors.surfaceHighlight }]}>📝 «{r.athlete_note}»</Text>}
        {!!String(r.coach_note || '').trim() && <Text style={[styles.note, { color: colors.primary, backgroundColor: colors.primary + '12' }]}>{coachNoteLabel}: {r.coach_note}</Text>}
      </View>
    );
  });

  const renderHiit = () => (cd.hiit_results || workout.exercises || []).map((b: any, bi: number) => (
    <View key={bi} style={[styles.exercise, { borderColor: colors.border }]}>
      <Text style={[styles.exName, { color: colors.textPrimary }]}>{b.name || `Bloque ${bi + 1}`}</Text>
      <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{b.sets ? `${b.sets} rondas` : ''}</Text>
      {(b.hiit_exercises || []).map((he: any, ei: number) => {
        const skippedRounds = Number(he.skipped_rounds) || 0;
        return (
          <View key={ei} accessibilityLabel={`Ejercicio ${he.name}`} style={[styles.hiitEx, { borderTopColor: colors.border }]}>
            <View style={styles.exHead}>
              <Text style={{ color: colors.textPrimary, fontWeight: '800', flex: 1 }}>{he.name} <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>{hiitTarget(he)}</Text></Text>
              {he.recorded_video_url ? <Ionicons name="videocam" size={16} color={colors.primary} /> : null}
            </View>
            <Text style={{ color: skippedRounds ? '#B91C1C' : '#047857', fontSize: 13, fontWeight: '700', marginTop: 2 }}>
              {skippedRounds ? `${skippedRounds} ronda${skippedRounds > 1 ? 's' : ''} saltada${skippedRounds > 1 ? 's' : ''}` : 'Todas las rondas hechas'}
            </Text>
            {!!String(he.athlete_note || '').trim() && <Text style={[styles.note, { color: colors.textPrimary, backgroundColor: colors.surfaceHighlight }]}>📝 «{he.athlete_note}»</Text>}
            {!!String(he.coach_note || '').trim() && <Text style={[styles.note, { color: colors.primary, backgroundColor: colors.primary + '12' }]}>{coachNoteLabel}: {he.coach_note}</Text>}
          </View>
        );
      })}
    </View>
  ));

  // Vídeos de técnica con su apartado de correcciones (también en una sesión aún sin terminar)
  const renderVideos = () => (
    <>
      <View onLayout={e => { videosY.current = e.nativeEvent.layout.y; scrollToVideos(); }}>
        <Text style={[styles.section, { color: colors.textSecondary }]}>VÍDEOS DE TÉCNICA ({videos.length})</Text>
      </View>
      {videos.length === 0
        ? card(<Text style={{ color: colors.textSecondary }}>{isTrainer ? 'No ha subido vídeos en esta sesión.' : 'No subiste vídeos en esta sesión.'}</Text>)
        : videos.map(v => (
          <View key={v.id} style={{ marginBottom: 12 }}>
            <TechniqueVideoCard video={v} colors={colors} currentUser={user ? { id: user.id, role: user.role } : null}
              onChange={nv => setVideos(prev => (nv ? prev.map(x => (x.id === nv.id ? nv : x)) : prev.filter(x => x.id !== v.id)))} />
          </View>
        ))}
    </>
  );

  const plannedNote = (n: any) => String(n?.exercise_notes || n?.notes || n?.observations || '').trim();
  const renderPlanned = () => {
    const exercises = workout.exercises || [];
    const hiit = exercises[0]?.is_hiit_block === true;
    const generalNote = String(workout.notes || '').trim();
    return (
      <>
        {card(
          <View style={{ gap: 4 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: '900', fontSize: 15 }}>
              {isTrainer ? `${firstName} aún no ha hecho esta sesión.` : canStart ? 'Tienes esta sesión pendiente.' : `Programada para ${friendlyDate(workout.date).toLowerCase()}.`}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              {exercises.length} {hiit ? (exercises.length === 1 ? 'bloque' : 'bloques') : (exercises.length === 1 ? 'ejercicio' : 'ejercicios')}
              {isTrainer ? ' · Cuando la termine verás aquí su resumen.' : ''}
            </Text>
          </View>, { borderColor: colors.primary + '55' })}
        {!!generalNote && (
          <>
            <Text style={[styles.section, { color: colors.textSecondary }]}>{isTrainer ? 'TUS NOTAS PARA LA SESIÓN' : 'NOTAS DE TU ENTRENADOR'}</Text>
            {card(<Text style={{ color: colors.textPrimary, fontSize: 14, lineHeight: 20 }}>{generalNote}</Text>)}
          </>
        )}
        <Text style={[styles.section, { color: colors.textSecondary }]}>{hiit ? 'BLOQUES' : 'EJERCICIOS'}</Text>
        {card(
          <View style={{ gap: 10 }}>
            {exercises.length === 0 && <Text style={{ color: colors.textSecondary }}>Esta sesión no tiene ejercicios.</Text>}
            {hiit ? exercises.map((b: any, bi: number) => (
              <View key={bi} style={[styles.exercise, { borderColor: colors.border }]}>
                <Text style={[styles.exName, { color: colors.textPrimary }]}>{b.name || `Bloque ${bi + 1}`}</Text>
                {!!b.sets && <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{b.sets} rondas</Text>}
                {(b.hiit_exercises || []).map((he: any, ei: number) => (
                  <View key={ei} accessibilityLabel={`Ejercicio ${he.name}`} style={[styles.hiitEx, { borderTopColor: colors.border }]}>
                    <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>{he.name} <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>{hiitTarget(he)}</Text></Text>
                    {!!plannedNote(he) && <Text style={[styles.note, { color: colors.textSecondary, backgroundColor: colors.surfaceHighlight }]}>Nota: {plannedNote(he)}</Text>}
                  </View>
                ))}
              </View>
            )) : exercises.map((ex: any, i: number) => (
              <View key={i} accessibilityLabel={`Ejercicio ${ex.name}`} style={[styles.exercise, { borderColor: colors.border }]}>
                <Text style={[styles.exName, { color: colors.textPrimary }]}>{i + 1}. {ex.name}</Text>
                {!!strengthTarget(ex) && <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 2 }}>{strengthTarget(ex)}</Text>}
                {!!plannedNote(ex) && <Text style={[styles.note, { color: colors.textSecondary, backgroundColor: colors.surfaceHighlight }]}>Nota: {plannedNote(ex)}</Text>}
              </View>
            ))}
          </View>
        )}
        {(videos.length > 0 || focus === 'videos') && renderVideos()}
        {canStart && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Empezar la sesión" onPress={startSession} style={[styles.primaryBtn, { backgroundColor: '#10B981', marginTop: 18 }]}>
            <Ionicons name="play" size={18} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 16 }}>Empezar</Text>
          </TouchableOpacity>
        )}
        {isTrainer && (
          <TouchableOpacity accessibilityRole="button" onPress={() => router.push(`/edit-workout?workoutId=${workout.id}` as any)}
            style={[styles.secondaryBtn, { borderColor: colors.primary }]}>
            <Ionicons name="create-outline" size={18} color={colors.primary} />
            <Text style={{ color: colors.primary, fontWeight: '800' }}>Editar la sesión</Text>
          </TouchableOpacity>
        )}
      </>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'left', 'right']}>
      <View style={[styles.topBar, { borderBottomColor: colors.border, backgroundColor: colors.surface }]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver al inicio" onPress={goHome} style={[styles.homeBtn, { backgroundColor: colors.surfaceHighlight }]}>
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
          <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>Inicio</Text>
        </TouchableOpacity>
        <Text style={[styles.topTitle, { color: colors.textPrimary }]} numberOfLines={1}>{isPlanned ? 'Sesión programada' : 'Resumen de la sesión'}</Text>
      </View>

      {loading ? <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 60 }} /> : (
        <ScrollView ref={scrollRef} contentContainerStyle={styles.body} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
          {!!error && <Text style={{ color: colors.error, fontWeight: '700', marginBottom: 12 }}>{error}</Text>}
          {workout && (
            <>
              {isTrainer && <Text style={[styles.athlete, { color: colors.textSecondary }]}>{workout.athlete_name}</Text>}
              <Text style={[styles.title, { color: colors.textPrimary }]}>{workout.title}</Text>
              <Text style={{ color: colors.textSecondary, marginBottom: 14 }}>{friendlyDate(workout.date)}</Text>

              {skipped ? card(
                <View style={{ gap: 6 }}>
                  <Text style={{ color: '#B91C1C', fontWeight: '900', fontSize: 16 }}>⏭️ {isTrainer ? 'No la ha hecho' : 'No la hiciste'}</Text>
                  <Text style={{ color: colors.textPrimary, fontSize: 15 }}>{reason ? `Motivo: ${reason}` : 'No ha indicado el motivo.'}</Text>
                </View>, { borderColor: '#FCA5A5' })
              : isPlanned ? renderPlanned()
              : (
                <>
                  <Text style={[styles.section, { color: colors.textSecondary }]}>FORMULARIO FINAL</Text>
                  {card(
                    <View>
                      {row('speedometer', 'Esfuerzo (RPE)', rpe ? (
                        <View style={[styles.rpe, { backgroundColor: rpeColor(rpe) }]}><Text style={styles.rpeText}>{rpe}/10</Text></View>
                      ) : 'Sin indicar')}
                      {row('time', 'Tiempo', mmss(cd.duration_seconds))}
                      {row('moon', 'Calidad del sueño', cd.sleep_quality ? `${'★'.repeat(Number(cd.sleep_quality))}${'☆'.repeat(Math.max(0, 5 - Number(cd.sleep_quality)))}` : 'Sin indicar', cd.sleep_quality ? '#F59E0B' : undefined)}
                      {!!cd.sleep_hours && row('bed', 'Horas de sueño', `${cd.sleep_hours} h`)}
                      {row('body', 'Molestias', (cd.sore_joints || []).length ? (cd.sore_joints || []).map((j: string) => SLUG_TRANSLATIONS[j] || j).join(', ') : 'Ninguna', (cd.sore_joints || []).length ? '#EF4444' : undefined)}
                      {cd.fatigue_mode_used && row('battery-half', 'Modo supervivencia', `Sí${cd.fatigue_mode_start_ex ? ` (desde ${cd.fatigue_mode_start_ex})` : ''}`, '#F59E0B')}
                      {!!obs.trim() && (
                        <Text style={[styles.note, { color: colors.textPrimary, backgroundColor: colors.surfaceHighlight, marginTop: 10 }]}>💬 «{obs.trim()}»</Text>
                      )}
                    </View>
                  )}

                  <Text style={[styles.section, { color: colors.textSecondary }]}>{isHiit ? 'BLOQUES Y RONDAS' : 'EJERCICIOS'}</Text>
                  {card(<View style={{ gap: 10 }}>{isHiit ? renderHiit() : renderStrength()}</View>)}

                  {renderVideos()}

                  {user?.role === 'trainer' && (
                    <TouchableOpacity accessibilityRole="button" onPress={() => router.push(`/training-mode?workoutId=${workout.id}` as any)}
                      style={[styles.secondaryBtn, { borderColor: colors.primary }]}>
                      <Ionicons name="create-outline" size={18} color={colors.primary} />
                      <Text style={{ color: colors.primary, fontWeight: '800' }}>Dejar notas en cada ejercicio</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver al inicio (abajo)" onPress={goHome} style={[styles.primaryBtn, { backgroundColor: colors.primary }]}>
                <Ionicons name="home" size={18} color="#FFF" />
                <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 16 }}>Volver al inicio</Text>
              </TouchableOpacity>
            </>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1 },
  homeBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12 },
  topTitle: { fontSize: 17, fontWeight: '900', flex: 1 },
  body: { padding: 16, paddingBottom: 40, width: '100%', maxWidth: 760, alignSelf: 'center' },
  athlete: { fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1 },
  title: { fontSize: 24, fontWeight: '900', marginTop: 2 },
  section: { fontSize: 11, fontWeight: '800', letterSpacing: 1.2, marginTop: 18, marginBottom: 8 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
  rowLabel: { fontSize: 14, fontWeight: '600' },
  rowValue: { fontSize: 14, fontWeight: '800', textAlign: 'right' },
  rpe: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 3 },
  rpeText: { color: '#FFF', fontWeight: '900', fontSize: 14 },
  exercise: { borderWidth: 1, borderRadius: 12, padding: 12 },
  exHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  exName: { fontSize: 15, fontWeight: '900', flex: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '800' },
  sets: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  setDot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 13, lineHeight: 18, borderRadius: 10, padding: 8, marginTop: 6 },
  hiitEx: { borderTopWidth: 1, paddingTop: 8, marginTop: 8 },
  secondaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingVertical: 13, marginTop: 18 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 15, marginTop: 14 },
});
