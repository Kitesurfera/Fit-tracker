// Detalle del formulario de bienestar de una deportista (se abre al tocar la notificación "X ha rellenado el
// bienestar" o una alerta): cada valor comparado con su media de los días anteriores, molestias, notas, sueño,
// ciclo, lesión y la evolución de los últimos 14 días. Botón para volver al inicio.
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from '../src/hooks/useTheme';
import { useAuth } from '../src/context/AuthContext';
import { api } from '../src/api';
import { friendlyDate } from '../src/utils/dates';
import { openWhatsApp } from '../src/utils/whatsapp';

// lowerIsBetter: para fatiga, estrés y dolor, más es peor; para el sueño, más es mejor
const METRICS = [
  { key: 'fatigue', label: 'Fatiga', icon: 'battery-half', lowerIsBetter: true },
  { key: 'stress', label: 'Estrés', icon: 'cloudy', lowerIsBetter: true },
  { key: 'soreness', label: 'Dolor muscular', icon: 'body', lowerIsBetter: true },
  { key: 'sleep_quality', label: 'Calidad del sueño', icon: 'moon', lowerIsBetter: false },
] as const;

const isBad = (key: string, v: number) => (key === 'sleep_quality' ? v <= 2 : v >= 4);
const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString('es-ES');
const dayDiff = (a: string, b: string) => Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000);

export default function WellnessDetailScreen() {
  const { colors } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const { athlete_id, date } = useLocalSearchParams<{ athlete_id: string; date?: string }>();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!athlete_id) return;
    setError('');
    try {
      setData(await api.getWellnessDetail(String(athlete_id), date ? String(date) : undefined));
    } catch (e: any) {
      setError(e?.message === 'NETWORK_ERROR' ? 'Sin conexión. Desliza hacia abajo para reintentar.' : (e?.message || 'No se pudo cargar el bienestar.'));
    } finally {
      setLoading(false);
    }
  }, [athlete_id, date]);
  useEffect(() => { load(); }, [load]);

  const goHome = () => { try { (router as any).dismissTo('/home'); } catch { router.replace('/home'); } };
  const athlete = data?.athlete || {};
  const entry = data?.entry;
  const previous = (data?.history || []).filter((h: any) => h.date !== entry?.date).slice(0, 7);
  const avg = (key: string) => {
    const vals = previous.map((h: any) => Number(h[key])).filter((v: number) => !isNaN(v) && v > 0);
    return vals.length ? vals.reduce((a: number, b: number) => a + b, 0) / vals.length : null;
  };
  const firstName = (athlete.name || '').split(' ')[0] || 'la deportista';
  const discomforts = Object.entries(entry?.discomforts || {}) as [string, string][];
  const alerts = entry ? METRICS.filter(m => isBad(m.key, Number(entry[m.key]))).length + (discomforts.length ? 1 : 0) : 0;
  const isFemale = ['female', 'mujer', 'femenino'].includes(String(athlete.gender || '').toLowerCase());
  const cycleDay = isFemale && athlete.last_period_date && entry
    ? (((dayDiff(String(athlete.last_period_date).slice(0, 10), entry.date) % (Number(athlete.cycle_length) || 28)) + (Number(athlete.cycle_length) || 28)) % (Number(athlete.cycle_length) || 28)) + 1
    : null;
  const trend = [...(data?.history || [])].reverse();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'left', 'right']}>
      <View style={[styles.topBar, { borderBottomColor: colors.border, backgroundColor: colors.surface }]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver al inicio" onPress={goHome} style={[styles.homeBtn, { backgroundColor: colors.surfaceHighlight }]}>
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
          <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>Inicio</Text>
        </TouchableOpacity>
        <Text style={[styles.topTitle, { color: colors.textPrimary }]} numberOfLines={1}>Bienestar</Text>
      </View>

      {loading ? <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 60 }} /> : (
        <ScrollView contentContainerStyle={styles.body} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
          {!!error && <Text style={{ color: colors.error, fontWeight: '700', marginBottom: 12 }}>{error}</Text>}
          {data && (
            <>
              <Text style={[styles.athlete, { color: colors.textSecondary }]}>{athlete.name}</Text>
              <Text style={[styles.title, { color: colors.textPrimary }]}>{entry ? `Bienestar de ${friendlyDate(entry.date).toLowerCase()}` : 'Sin registros de bienestar'}</Text>

              {athlete.is_injured && (
                <View style={[styles.banner, { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' }]}>
                  <Ionicons name="medkit" size={20} color="#B91C1C" />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: '#B91C1C', fontWeight: '900' }}>Ha marcado una lesión</Text>
                    {!!athlete.injury_notes && <Text style={{ color: '#7F1D1D', marginTop: 2 }}>{athlete.injury_notes}</Text>}
                  </View>
                </View>
              )}
              {entry && alerts > 0 && (
                <View style={[styles.banner, { backgroundColor: '#FEF3C7', borderColor: '#FCD34D' }]}>
                  <Ionicons name="warning" size={20} color="#B45309" />
                  <Text style={{ color: '#92400E', fontWeight: '800', flex: 1 }}>Hay {alerts} {alerts === 1 ? 'valor que vigilar' : 'valores que vigilar'} (marcados en rojo).</Text>
                </View>
              )}

              {entry && (
                <>
                  <View style={styles.grid}>
                    {METRICS.map(m => {
                      const v = Number(entry[m.key]) || 0;
                      const a = avg(m.key);
                      const bad = isBad(m.key, v);
                      const diff = a === null ? 0 : v - a;
                      const worse = m.lowerIsBetter ? diff > 0.4 : diff < -0.4;
                      const better = m.lowerIsBetter ? diff < -0.4 : diff > 0.4;
                      return (
                        <View key={m.key} accessibilityLabel={`${m.label} ${v} de 5`} style={[styles.metric, { backgroundColor: colors.surface, borderColor: bad ? '#FCA5A5' : colors.border }]}>
                          <View style={styles.metricHead}>
                            <Ionicons name={m.icon as any} size={16} color={bad ? '#EF4444' : colors.textSecondary} />
                            <Text style={{ color: colors.textSecondary, fontWeight: '800', fontSize: 12, flex: 1 }}>{m.label.toUpperCase()}</Text>
                          </View>
                          <Text style={[styles.metricValue, { color: bad ? '#EF4444' : colors.textPrimary }]}>{v}<Text style={{ fontSize: 15, color: colors.textSecondary }}>/5</Text></Text>
                          <View style={styles.dots}>{[1, 2, 3, 4, 5].map(i => (
                            <View key={i} style={[styles.dotBar, { backgroundColor: i <= v ? (bad ? '#EF4444' : colors.primary) : colors.surfaceHighlight }]} />
                          ))}</View>
                          <Text style={{ fontSize: 12, marginTop: 6, color: worse ? '#EF4444' : better ? '#10B981' : colors.textSecondary, fontWeight: '700' }}>
                            {a === null ? 'Sin días anteriores' : worse ? `▲ peor que su media (${fmt(a)})` : better ? `▼ mejor que su media (${fmt(a)})` : `≈ como su media (${fmt(a)})`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>

                  <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <View style={styles.row}><Ionicons name="bed" size={18} color={colors.textSecondary} /><Text style={[styles.rowLabel, { color: colors.textSecondary }]}>Horas de sueño</Text><Text style={[styles.rowValue, { color: colors.textPrimary }]}>{entry.sleep_hours ? `${entry.sleep_hours} h` : 'Sin indicar'}</Text></View>
                    {cycleDay !== null && (
                      <View style={styles.row}><Ionicons name="water" size={18} color="#E11D48" /><Text style={[styles.rowLabel, { color: colors.textSecondary }]}>Ciclo menstrual</Text><Text style={[styles.rowValue, { color: colors.textPrimary }]}>Día {cycleDay}{athlete.is_bleeding ? ' · con la regla' : ''}</Text></View>
                    )}
                    <Text style={[styles.subTitle, { color: colors.textSecondary }]}>MOLESTIAS</Text>
                    {discomforts.length === 0 ? <Text style={{ color: colors.textSecondary }}>No ha marcado molestias.</Text> : (
                      <View style={styles.chips}>
                        {discomforts.map(([zone, level]) => (
                          <View key={zone} accessibilityLabel={`Molestia en ${zone}: ${level}`} style={[styles.chip, { backgroundColor: level === 'fuerte' ? '#FEE2E2' : '#FEF3C7' }]}>
                            <Text style={{ color: level === 'fuerte' ? '#B91C1C' : '#92400E', fontWeight: '800' }}>{zone} · {level}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                    {!!String(entry.notes || '').trim() && (
                      <>
                        <Text style={[styles.subTitle, { color: colors.textSecondary }]}>SUS NOTAS</Text>
                        <Text style={[styles.note, { color: colors.textPrimary, backgroundColor: colors.surfaceHighlight }]}>«{entry.notes}»</Text>
                      </>
                    )}
                  </View>

                  {trend.length > 1 && (
                    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                      <Text style={[styles.subTitle, { color: colors.textSecondary, marginTop: 0 }]}>ÚLTIMOS {trend.length} REGISTROS</Text>
                      <View style={styles.chart} accessibilityLabel="Evolución de fatiga y dolor">
                        {trend.map((h: any) => (
                          <View key={h.date} style={styles.chartCol}>
                            <View style={styles.bars}>
                              <View style={[styles.bar, { height: (Number(h.fatigue) || 0) * 14, backgroundColor: '#3B82F6', opacity: h.date === entry.date ? 1 : 0.55 }]} />
                              <View style={[styles.bar, { height: (Number(h.soreness) || 0) * 14, backgroundColor: '#F59E0B', opacity: h.date === entry.date ? 1 : 0.55 }]} />
                            </View>
                            <Text style={{ fontSize: 9, color: h.date === entry.date ? colors.textPrimary : colors.textSecondary, fontWeight: h.date === entry.date ? '900' : '600' }}>{h.date.slice(8, 10)}/{h.date.slice(5, 7)}</Text>
                          </View>
                        ))}
                      </View>
                      <View style={styles.legend}>
                        <View style={[styles.legendDot, { backgroundColor: '#3B82F6' }]} /><Text style={{ color: colors.textSecondary, fontSize: 12 }}>Fatiga</Text>
                        <View style={[styles.legendDot, { backgroundColor: '#F59E0B', marginLeft: 12 }]} /><Text style={{ color: colors.textSecondary, fontSize: 12 }}>Dolor muscular</Text>
                      </View>
                    </View>
                  )}
                </>
              )}

              {user?.role === 'trainer' && (
                <TouchableOpacity accessibilityRole="button" onPress={() => router.push({ pathname: '/athlete-detail', params: { id: athlete.id, name: athlete.name } } as any)}
                  style={[styles.secondaryBtn, { borderColor: colors.primary }]}>
                  <Ionicons name="person-circle-outline" size={18} color={colors.primary} />
                  <Text style={{ color: colors.primary, fontWeight: '800' }}>Ver el perfil de {firstName}</Text>
                </TouchableOpacity>
              )}
              {user?.role === 'trainer' && !!athlete.phone && (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Escribir a ${firstName} por WhatsApp`}
                  onPress={() => openWhatsApp(`¡Hola ${firstName}! He visto tu formulario de bienestar. ¿Cómo estás?`, athlete.phone)}
                  style={[styles.secondaryBtn, { borderColor: '#25D366' }]}>
                  <Ionicons name="logo-whatsapp" size={18} color="#128C7E" />
                  <Text style={{ color: '#128C7E', fontWeight: '800' }}>Escribirle por WhatsApp</Text>
                </TouchableOpacity>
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
  title: { fontSize: 22, fontWeight: '900', marginTop: 2, marginBottom: 12 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  metric: { flexGrow: 1, flexBasis: '45%', borderWidth: 1, borderRadius: 16, padding: 12 },
  metricHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metricValue: { fontSize: 30, fontWeight: '900', marginTop: 4 },
  dots: { flexDirection: 'row', gap: 4, marginTop: 4 },
  dotBar: { flex: 1, height: 6, borderRadius: 3 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  rowLabel: { fontSize: 14, fontWeight: '600', flex: 1 },
  rowValue: { fontSize: 14, fontWeight: '800' },
  subTitle: { fontSize: 11, fontWeight: '800', letterSpacing: 1, marginTop: 12, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  note: { fontSize: 14, lineHeight: 20, borderRadius: 10, padding: 10 },
  chart: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 96, gap: 2 },
  chartCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 1, height: 72 },
  bar: { width: 6, borderRadius: 3, minHeight: 2 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  secondaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingVertical: 13, marginTop: 14 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 15, marginTop: 14 },
});
