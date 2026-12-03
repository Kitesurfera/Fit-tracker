// Campana de Inicio con el número de notificaciones sin leer; abre la bandeja.
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { api } from '../api';
import { onNotificationsChanged } from '../utils/notificationsBus';

export default function NotificationBell({ colors, style }: { colors: any; style?: any }) {
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => { api.getUnreadNotifications().then(r => setUnread(r.unread || 0)).catch(() => {}); }, []);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  useEffect(() => {
    const off = onNotificationsChanged(refresh);
    const t = setInterval(refresh, 120000);
    return () => { off(); clearInterval(t); };
  }, [refresh]);
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={unread ? `Notificaciones: ${unread} sin leer` : 'Notificaciones'}
      onPress={() => router.push('/notifications' as any)} style={[styles.btn, { backgroundColor: colors.surfaceHighlight }, style]}>
      <Ionicons name={unread ? 'notifications' : 'notifications-outline'} size={22} color={colors.primary} />
      {unread > 0 && (
        <View style={styles.badge}><Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text></View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#FFF' },
  badgeText: { color: '#FFF', fontWeight: '900', fontSize: 11 },
});
