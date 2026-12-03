// Avisa a la campana de Inicio de que hay que volver a contar las notificaciones sin leer
// (llega una notificación con la app abierta, se abre una, se marcan como leídas…).
type Listener = () => void;
const listeners = new Set<Listener>();
export const onNotificationsChanged = (fn: Listener) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const notificationsChanged = () => listeners.forEach(fn => { try { fn(); } catch {} });
