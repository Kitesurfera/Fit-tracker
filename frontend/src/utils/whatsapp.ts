// Abrir WhatsApp con un mensaje ya escrito (y, si sabemos el teléfono, directamente en el chat de esa persona).
//
// IMPORTANTE en la versión web (iPhone/Android): el navegador solo deja abrir WhatsApp si se hace JUSTO al tocar un
// botón. Si antes se espera a algo (una pregunta, una petición al servidor…), lo bloquea sin avisar. Por eso el
// mensaje (y el teléfono) se preparan ANTES y esta función se llama directamente desde el toque, sin "await" antes.
import { Linking, Platform } from 'react-native';

const isMobileWeb = () =>
  Platform.OS === 'web' && typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

// WhatsApp necesita el número completo con el prefijo del país y sin «+»: '600 11 22 33' -> '34600112233'
// (mismas reglas que el servidor; los números españoles de 9 cifras sin prefijo reciben el 34)
export function normalizePhone(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  let digits = s.replace(/\D/g, '');
  if (s.startsWith('00')) digits = digits.slice(2);
  else if (!s.startsWith('+') && digits.length === 9 && '6789'.includes(digits[0])) digits = '34' + digits;
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

// Para mostrarlo: '34600112233' -> '+34 600 11 22 33'
export function formatPhone(raw?: string | null): string {
  const d = normalizePhone(raw);
  if (!d) return String(raw || '');
  if (d.startsWith('34') && d.length === 11) return `+34 ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7, 9)} ${d.slice(9)}`;
  return `+${d}`;
}

export function whatsAppUrl(message: string, phone?: string | null) {
  const digits = normalizePhone(phone);
  const text = message ? encodeURIComponent(message) : '';
  // En el ordenador no suele estar la app instalada: wa.me abre WhatsApp Web o la app de escritorio
  if (Platform.OS === 'web' && !isMobileWeb()) {
    return `https://wa.me/${digits}${text ? `?text=${text}` : ''}`;
  }
  const params = [digits ? `phone=${digits}` : '', text ? `text=${text}` : ''].filter(Boolean).join('&');
  return `whatsapp://send${params ? `?${params}` : ''}`;
}

export function openWhatsApp(message: string, phone?: string | null) {
  const url = whatsAppUrl(message, phone);
  Linking.openURL(url).catch(() => {});
  return url;
}
