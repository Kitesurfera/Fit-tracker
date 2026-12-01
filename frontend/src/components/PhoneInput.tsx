// Teléfono con prefijo de país. No hay prefijo por defecto: se elige de la lista (o se escribe otro).
// value / onChange usan el formato internacional: '+34600112233' ('' si está vacío).
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, ScrollView, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COUNTRY_PREFIXES, splitPhone } from '../utils/whatsapp';

type Props = { value: string; onChange: (v: string) => void; colors: any; label?: string; compact?: boolean };

export default function PhoneInput({ value, onChange, colors, label = 'Teléfono', compact }: Props) {
  const initial = splitPhone(value);
  const [code, setCode] = useState(initial.code);
  const [number, setNumber] = useState(initial.number);
  const [picker, setPicker] = useState(false);
  const [custom, setCustom] = useState('');

  // Si el valor cambia desde fuera (p. ej. llega el perfil), se vuelve a separar. Lo que acabamos de enviar
  // nosotros no cuenta: así no se pierde el prefijo elegido antes de escribir el número.
  const lastEmitted = useRef<string | null>(null);
  const numberRef = useRef<any>(null);
  // Al elegir el prefijo, la lista se cierra al momento y el cursor pasa al número
  const choose = (c: string) => { setCode(c); emit(c, number); setPicker(false); setTimeout(() => numberRef.current?.focus?.(), 50); };
  useEffect(() => {
    if ((value || '') === lastEmitted.current) return;
    const sp = splitPhone(value); setCode(sp.code); setNumber(sp.number);
  }, [value]);

  const emit = (c: string, n: string) => {
    const digits = n.replace(/\D/g, '');
    const out = !digits ? '' : c ? `+${c}${digits}` : digits;
    lastEmitted.current = out;
    onChange(out);
  };
  const country = COUNTRY_PREFIXES.find(c => c.code === code);

  return (
    <View>
      <View style={styles.row}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={code ? `Prefijo +${code}` : 'Elegir prefijo'} onPress={() => setPicker(true)}
          style={[styles.prefix, { borderColor: code ? colors.border : colors.primary, backgroundColor: colors.surfaceHighlight }, compact && { paddingVertical: 10 }]}>
          <Text style={{ color: code ? colors.textPrimary : colors.primary, fontWeight: '800', fontSize: 15 }}>{code ? `${country?.flag || ''} +${code}` : 'Prefijo'}</Text>
          <Ionicons name="chevron-down" size={16} color={code ? colors.textSecondary : colors.primary} />
        </TouchableOpacity>
        <TextInput
          ref={numberRef}
          accessibilityLabel={label}
          value={number}
          onChangeText={t => { setNumber(t); emit(code, t); }}
          placeholder="Número"
          placeholderTextColor={colors.textSecondary}
          keyboardType="phone-pad"
          autoComplete="tel-national"
          textContentType="telephoneNumber"
          style={[styles.number, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surfaceHighlight }, compact && { paddingVertical: 10 }]}
        />
      </View>

      <Modal visible={picker} transparent animationType="none" onRequestClose={() => setPicker(false)}>
        <View style={styles.overlay}>
          <View style={[styles.sheet, { backgroundColor: colors.surface }]}>
            <View style={styles.sheetHead}>
              <Text style={{ fontSize: 17, fontWeight: '900', color: colors.textPrimary }}>Prefijo del país</Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setPicker(false)}><Ionicons name="close" size={24} color={colors.textSecondary} /></TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 380 }}>
              {COUNTRY_PREFIXES.map(c => (
                <TouchableOpacity key={c.code + c.name} accessibilityRole="button" accessibilityLabel={`${c.name} +${c.code}`}
                  onPress={() => choose(c.code)}
                  style={[styles.option, { borderBottomColor: colors.border, backgroundColor: c.code === code ? colors.primary + '14' : 'transparent' }]}>
                  <Text style={{ fontSize: 20 }}>{c.flag}</Text>
                  <Text style={{ flex: 1, color: colors.textPrimary, fontSize: 15 }}>{c.name}</Text>
                  <Text style={{ color: colors.textSecondary, fontWeight: '800' }}>+{c.code}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={[styles.customRow, { borderTopColor: colors.border }]}>
              <Text style={{ color: colors.textSecondary, fontWeight: '700' }}>Otro: +</Text>
              <TextInput accessibilityLabel="Otro prefijo" value={custom} onChangeText={t => setCustom(t.replace(/\D/g, '').slice(0, 4))} placeholder="000" placeholderTextColor={colors.textSecondary}
                keyboardType="number-pad" style={[styles.customInput, { color: colors.textPrimary, borderColor: colors.border }]} />
              <TouchableOpacity accessibilityRole="button" disabled={!custom} onPress={() => choose(custom)}
                style={[styles.customBtn, { backgroundColor: colors.primary, opacity: custom ? 1 : 0.4 }]}>
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Usar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  prefix: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 14 },
  number: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 14, fontSize: 16 },
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.6)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  sheet: { width: '100%', maxWidth: 380, borderRadius: 20, paddingBottom: 8, overflow: 'hidden' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: 1 },
  customInput: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
  customBtn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
});
