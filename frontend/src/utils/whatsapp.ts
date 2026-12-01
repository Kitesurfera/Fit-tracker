// Abrir WhatsApp con un mensaje ya escrito (y, si sabemos el teléfono, directamente en el chat de esa persona).
//
// IMPORTANTE en la versión web (iPhone/Android): el navegador solo deja abrir WhatsApp si se hace JUSTO al tocar un
// botón. Si antes se espera a algo (una pregunta, una petición al servidor…), lo bloquea sin avisar. Por eso el
// mensaje (y el teléfono) se preparan ANTES y esta función se llama directamente desde el toque, sin "await" antes.
import { Linking, Platform } from 'react-native';

const isMobileWeb = () =>
  Platform.OS === 'web' && typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

// Prefijos de país para elegir (no hay ninguno por defecto: lo elige cada persona)
export const COUNTRY_PREFIXES: { code: string; name: string; flag: string }[] = [
  { code: '34', name: 'España', flag: '🇪🇸' }, { code: '351', name: 'Portugal', flag: '🇵🇹' }, { code: '33', name: 'Francia', flag: '🇫🇷' },
  { code: '39', name: 'Italia', flag: '🇮🇹' }, { code: '49', name: 'Alemania', flag: '🇩🇪' }, { code: '44', name: 'Reino Unido', flag: '🇬🇧' },
  { code: '353', name: 'Irlanda', flag: '🇮🇪' }, { code: '31', name: 'Países Bajos', flag: '🇳🇱' }, { code: '32', name: 'Bélgica', flag: '🇧🇪' },
  { code: '41', name: 'Suiza', flag: '🇨🇭' }, { code: '376', name: 'Andorra', flag: '🇦🇩' }, { code: '212', name: 'Marruecos', flag: '🇲🇦' },
  { code: '1', name: 'EE. UU. / Canadá', flag: '🇺🇸' }, { code: '52', name: 'México', flag: '🇲🇽' }, { code: '54', name: 'Argentina', flag: '🇦🇷' },
  { code: '57', name: 'Colombia', flag: '🇨🇴' }, { code: '56', name: 'Chile', flag: '🇨🇱' }, { code: '51', name: 'Perú', flag: '🇵🇪' },
  { code: '58', name: 'Venezuela', flag: '🇻🇪' }, { code: '593', name: 'Ecuador', flag: '🇪🇨' }, { code: '598', name: 'Uruguay', flag: '🇺🇾' },
  { code: '55', name: 'Brasil', flag: '🇧🇷' },
];

// Separa '+34600112233' en { code: '34', number: '600112233' } (o sin prefijo si no lo tiene: teléfonos antiguos)
export function splitPhone(raw?: string | null): { code: string; number: string } {
  const s = String(raw || '').trim();
  const digits = s.replace(/\D/g, '');
  if (!s.startsWith('+') && !s.startsWith('00')) return { code: '', number: digits };
  const d = s.startsWith('00') ? digits.slice(2) : digits;
  const match = [...COUNTRY_PREFIXES].sort((a, b) => b.code.length - a.code.length).find(c => d.startsWith(c.code));
  if (match) return { code: match.code, number: d.slice(match.code.length) };
  // Prefijo que no está en la lista: se separan 3 cifras (al juntarlo de nuevo queda igual)
  return { code: d.slice(0, 3), number: d.slice(3) };
}

// Para WhatsApp: el número con su prefijo, solo cifras ('+34 600 11 22 33' -> '34600112233').
// No se inventa ningún prefijo: un teléfono sin prefijo se usa tal cual.
export function normalizePhone(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  let digits = s.replace(/\D/g, '');
  if (s.startsWith('00')) digits = digits.slice(2);
  return digits.length >= 6 && digits.length <= 15 ? digits : '';
}

// ¿Es un teléfono completo con prefijo? (lo que se pide al guardar)
export const isValidIntlPhone = (raw?: string | null) => {
  const s = String(raw || '').trim();
  const d = s.replace(/\D/g, '');
  return (s.startsWith('+') || s.startsWith('00')) && d.length >= 8 && d.length <= 15;
};

// Para mostrarlo: '+34600112233' -> '+34 600 112 233'
export function formatPhone(raw?: string | null): string {
  const { code, number } = splitPhone(raw);
  if (!number) return '';
  const grouped = number.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
  return code ? `+${code} ${grouped}` : grouped;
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
