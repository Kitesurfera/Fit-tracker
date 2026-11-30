// Abrir WhatsApp con un mensaje ya escrito.
//
// IMPORTANTE en la versión web (iPhone/Android): el navegador solo deja abrir WhatsApp si se hace JUSTO al tocar un
// botón. Si antes se espera a algo (una pregunta, una petición al servidor…), lo bloquea sin avisar. Por eso el
// mensaje se prepara ANTES y esta función se llama directamente desde el toque, sin "await" antes.
import { Linking, Platform } from 'react-native';

const isMobileWeb = () =>
  Platform.OS === 'web' && typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

export function whatsAppUrl(message: string, phone?: string) {
  const text = encodeURIComponent(message);
  const digits = (phone || '').replace(/\D/g, '');
  // En el ordenador no suele estar la app instalada: wa.me abre WhatsApp Web o la app de escritorio
  if (Platform.OS === 'web' && !isMobileWeb()) return digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
  return digits ? `whatsapp://send?phone=${digits}&text=${text}` : `whatsapp://send?text=${text}`;
}

export function openWhatsApp(message: string, phone?: string) {
  const url = whatsAppUrl(message, phone);
  Linking.openURL(url).catch(() => {});
  return url;
}
