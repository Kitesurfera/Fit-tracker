// Bandeja de notificaciones (la campana de Inicio): todos los avisos de los últimos 60 días, aunque el móvil
// no tuviera las notificaciones activadas. Al tocar uno se abre su detalle (resumen de la sesión, bienestar…).
// Cada aviso se puede borrar con su papelera, o todos a la vez con «Borrar todas».
import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, FlatList, RefreshControl, ActivityIndicator, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from '../src/hooks/useTheme';
import { api } from '../src/api';
import { notificationsChanged } from '../src/utils/notificationsBus';

const EVENT_STYLE: Record<string, { icon: any; color: string }> = {
  workout_completed: { icon: 'checkmark-circle', color: '#10B981' },
  workout_skipped: { icon: 'play-skip-forward', color: '#EF4444' },
  wellness_alert: { icon: 'warning', color: '#F59E0B' },
  wellness_submitted: { icon: 'pulse', color: '#3B82F6' },
  video_uploaded: { icon: 'videocam', color: '#2563EB' },
  test_recorded: { icon: 'speedometer', color: '#8B5CF6' },
  problem_reported: { icon: 'bug', color: '#EF4444' },
  workout_assigned: { icon: 'barbell', color: '#2563EB' },
  workout_changed: { icon: 'calendar', color: '#8B5CF6' },
  coach_feedback: { icon: 'chatbubble-ellipses', color: '#0EA5E9' },
  report_updates: { icon: 'construct', color: '#10B981' },
};

const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
function whenLabel(iso: string) {
  const d = new Date(iso); const now = new Date();
  const min = Math.round((now.getTime() - d.getTime()) / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const hh = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= startToday) return `hoy ${hh}`;
  if (d.getTime() >= startToday - 86400000) return `ayer ${hh}`;
  return `${DAYS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1} ${hh}`;
}

export default function NotificationsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const [items, setItems] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await api.getNotifications();
      setItems(r.items || []); setUnread(r.unread || 0);
    } catch (e: any) {
      setError(e?.message === 'NETWORK_ERROR' ? 'Sin conexión. Desliza hacia abajo para reintentar.' : 'No se pudieron cargar las notificaciones.');
    } finally {
      setLoading(false);
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const openItem = (n: any) => {
    if (!n.read) {
      setItems(prev => prev.map(x => (x.id === n.id ? { ...x, read: true } : x)));
      setUnread(u => Math.max(0, u - 1));
      api.markNotificationsRead([n.id]).then(notificationsChanged).catch(() => {});
    }
    router.push(n.url as any);
  };
  const readAll = async () => {
    setItems(prev => prev.map(x => ({ ...x, read: true }))); setUnread(0);
    try { await api.markNotificationsRead(); } catch {}
    notificationsChanged();
  };
  const removeItem = (n: any) => {
    setItems(prev => prev.filter(x => x.id !== n.id));
    if (!n.read) setUnread(u => Math.max(0, u - 1));
    api.deleteNotification(n.id).catch(() => {}).finally(notificationsChanged);
  };
  const removeAll = () => Alert.alert('Borrar notificaciones', '¿Borrar todas tus notificaciones? No se puede deshacer.', [
    { text: 'Cancelar', style: 'cancel' },
    {
      text: 'Borrar todas', style: 'destructive', onPress: async () => {
        const before = items;
        setItems([]); setUnread(0);
        try { await api.deleteAllNotifications(); }
        catch { setItems(before); setError('No se pudieron borrar. Comprueba la conexión y vuelve a intentarlo.'); }
        notificationsChanged();
      },
    },
  ]);
  const goHome = () => { try { (router as any).dismissTo('/home'); } catch { router.replace('/home'); } };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'left', 'right']}>
      <View style={[styles.topBar, { borderBottomColor: colors.border, backgroundColor: colors.surface }]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver al inicio" onPress={goHome} style={[styles.homeBtn, { backgroundColor: colors.surfaceHighlight }]}>
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
          <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>Inicio</Text>
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>Notificaciones</Text>
        {unread > 0 && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Marcar todas como leídas" onPress={readAll}>
            <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 13 }}>Marcar leídas</Text>
          </TouchableOpacity>
        )}
        {items.length > 0 && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Borrar todas las notificaciones" onPress={removeAll}
            style={[styles.clearAll, { backgroundColor: '#EF444415' }]}>
            <Ionicons name="trash-outline" size={16} color="#EF4444" />
            <Text style={{ color: '#EF4444', fontWeight: '800', fontSize: 13 }}>Borrar todas</Text>
          </TouchableOpacity>
        )}
      </View>
      {loading ? <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 60 }} /> : (
        <FlatList
          data={items}
          keyExtractor={n => n.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}
          ListHeaderComponent={error ? <Text style={{ color: colors.error, fontWeight: '700', marginBottom: 10 }}>{error}</Text> : null}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="notifications-off-outline" size={48} color={colors.textSecondary} />
              <Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 10 }}>No tienes notificaciones.</Text>
            </View>
          }
          renderItem={({ item: n }) => {
            const st = EVENT_STYLE[n.event] || { icon: 'notifications', color: colors.primary };
            return (
              <View style={[styles.item, { backgroundColor: n.read ? colors.surface : colors.primary + '0F', borderColor: n.read ? colors.border : colors.primary + '55' }]}>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${n.read ? '' : 'Sin leer: '}${n.title}`} onPress={() => openItem(n)} style={styles.itemMain}>
                  <View style={[styles.icon, { backgroundColor: st.color + '18' }]}><Ionicons name={st.icon} size={20} color={st.color} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: n.read ? '700' : '900', fontSize: 14 }}>{n.title}</Text>
                    {!!n.body && <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 2, lineHeight: 18 }} numberOfLines={3}>{n.body}</Text>}
                    <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 4 }}>{whenLabel(n.created_at)}</Text>
                  </View>
                  {!n.read && <View style={[styles.dot, { backgroundColor: colors.primary }]} />}
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Borrar notificación: ${n.title}`} onPress={() => removeItem(n)} hitSlop={8} style={styles.trash}>
                  <Ionicons name="trash-outline" size={19} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1 },
  homeBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12 },
  title: { fontSize: 17, fontWeight: '900', flex: 1 },
  list: { padding: 14, gap: 10, width: '100%', maxWidth: 760, alignSelf: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 14, paddingVertical: 12, paddingLeft: 12, paddingRight: 4 },
  itemMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  trash: { padding: 10, borderRadius: 10 },
  clearAll: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 7, paddingHorizontal: 10, borderRadius: 10 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  empty: { alignItems: 'center', paddingVertical: 60 },
});
