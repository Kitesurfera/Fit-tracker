// "¿Cómo quieres recibir los resúmenes de tus deportistas?": notificación en la app y/o WhatsApp.
// Se pueden elegir las dos. Con WhatsApp hace falta el teléfono (con su prefijo); sin WhatsApp no es obligatorio.
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PhoneInput from './PhoneInput';

type Props = {
  app: boolean; whatsapp: boolean; phone: string; colors: any;
  onChange: (v: { app: boolean; whatsapp: boolean; phone: string }) => void;
};

export default function SummaryChannelsPicker({ app, whatsapp, phone, colors, onChange }: Props) {
  const option = (key: 'app' | 'whatsapp', active: boolean, icon: any, color: string, title: string, hint: string) => (
    <TouchableOpacity
      accessibilityRole="checkbox" accessibilityState={{ checked: active }} aria-checked={active} accessibilityLabel={title}
      onPress={() => onChange({ app, whatsapp, phone, [key]: !active })}
      style={[styles.option, { borderColor: active ? color : colors.border, backgroundColor: active ? color + '12' : colors.surface }]}>
      <View style={[styles.icon, { backgroundColor: color + '18' }]}><Ionicons name={icon} size={20} color={color} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 15 }}>{title}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2, lineHeight: 16 }}>{hint}</Text>
      </View>
      <Ionicons name={active ? 'checkbox' : 'square-outline'} size={24} color={active ? color : colors.textSecondary} />
    </TouchableOpacity>
  );
  return (
    <View style={{ gap: 10 }}>
      {option('app', app, 'notifications', '#2563EB', 'Notificación en la app',
        'Te llega un aviso al móvil; al tocarlo ves el resumen completo: ejercicios, pesos, vídeos y el esfuerzo.')}
      {option('whatsapp', whatsapp, 'logo-whatsapp', '#128C7E', 'WhatsApp',
        'Al terminar, tu deportista puede enviarte el resumen a tu chat de WhatsApp.')}
      {whatsapp && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '800', letterSpacing: 0.5 }}>TU TELÉFONO DE WHATSAPP</Text>
          <PhoneInput value={phone} onChange={v => onChange({ app, whatsapp, phone: v })} colors={colors} label="Tu teléfono (WhatsApp)" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderRadius: 14, padding: 12 },
  icon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
