import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { router } from 'expo-router';
import { syncManager } from './offline';
import { getStandardizedTestName, isLowerBetter } from './utils/tests';

import { BACKEND_URL } from './config';

const getAuthHeaders = async () => {
  try {
    const token = await AsyncStorage.getItem('auth_token');
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    };
  } catch (e) {
    return { 'Content-Type': 'application/json' };
  }
};

// Error con el código HTTP, para poder decidir si merece la pena reintentar
const httpError = (message: string, status?: number) => Object.assign(new Error(message), { status });

// --- WRAPPER ULTRA ROBUSTO ---
const authFetch = async (url: string, options?: RequestInit) => {
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw new Error('NETWORK_ERROR');
  }
  
  if (res.status === 401) {
    await AsyncStorage.removeItem('auth_token');
    await AsyncStorage.removeItem('user_data');
    if (Platform.OS === 'web') {
      window.location.href = '/';
    } else {
      try { router.replace('/'); } catch (e) { console.log(e); }
    }
    throw httpError('Sesión expirada. Por favor, vuelve a iniciar sesión.', 401);
  }

  if (res.status >= 500) {
    // Guardamos también la explicación del servidor (si la hay) para poder mostrarla
    const errData = await res.json().catch(() => ({}));
    throw Object.assign(httpError('SERVER_ERROR', res.status), { detail: typeof errData.detail === 'string' ? errData.detail : undefined });
  }

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw httpError(errData.detail || `Error HTTP: ${res.status}`, res.status);
  }
  
  return res;
};

const shouldFallbackToOffline = (error: any) => {
  return error.message === 'NETWORK_ERROR' || error.message === 'SERVER_ERROR';
};

export const api = {
  // --- AUTENTICACIÓN ---
  login: async (email, password) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw new Error('Credenciales incorrectas');
    return res.json();
  },
  
  googleLogin: async (googleToken: string, role: string = 'athlete') => {
    const res = await fetch(`${BACKEND_URL}/api/auth/google`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: googleToken, role }),
    });
    if (!res.ok) {
      if (res.status === 403) throw new Error('Esta cuenta de Google no tiene acceso a la app. Entra con el mismo email con el que te dio de alta tu entrenador.');
      if (res.status === 401) throw new Error('Google no ha podido confirmar tu cuenta. Vuelve a intentarlo.');
      throw new Error('Error al iniciar sesión con Google. Inténtalo de nuevo en un momento.');
    }
    return await res.json();
  },

  // Borra de verdad una nota del entrenador (clave del ejercicio: "3" en fuerza, "1-2" en HIIT)
  deleteCoachNote: async (workoutId: string, exerciseKey: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/workouts/${workoutId}/coach-note/${exerciseKey}`, { method: 'DELETE', headers });
    return res.json();
  },

  // --- NOTIFICACIONES PUSH ---
  getPushConfig: async (): Promise<{ public_key: string; prefs: Record<string, boolean>; devices: number }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/push/config`, { headers });
    return res.json();
  },
  savePushPrefs: async (prefs: Record<string, boolean>): Promise<{ prefs: Record<string, boolean> }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/push/prefs`, { method: 'PUT', headers, body: JSON.stringify({ prefs }) });
    return res.json();
  },
  pushSubscribe: async (subscription: any, device: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/push/subscribe`, { method: 'POST', headers, body: JSON.stringify({ subscription, device }) });
    return res.json();
  },
  pushUnsubscribe: async (endpoint: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/push/unsubscribe`, { method: 'POST', headers, body: JSON.stringify({ endpoint }) });
    return res.json();
  },
  pushTest: async (): Promise<{ sent: number; devices: number }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/push/test`, { method: 'POST', headers });
    return res.json();
  },

  // Nombre y teléfono (WhatsApp) del entrenador de esta deportista (cada una ve el suyo)
  getMyTrainer: async (): Promise<{ id: string; name: string; phone: string; whatsapp: boolean }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/my-trainer`, { headers });
    return res.json();
  },

  // Una sesión concreta (con el nombre de la deportista), para el resumen que abre la notificación
  getWorkout: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/workouts/${id}`, { headers });
    return res.json();
  },

  // --- BANDEJA DE NOTIFICACIONES (la campana de Inicio) ---
  getNotifications: async (): Promise<{ items: any[]; unread: number }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/notifications`, { headers });
    return res.json();
  },
  getUnreadNotifications: async (): Promise<{ unread: number }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/notifications/unread-count`, { headers });
    return res.json();
  },
  markNotificationsRead: async (ids?: string[]): Promise<{ unread: number }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/notifications/read`, { method: 'POST', headers, body: JSON.stringify(ids ? { ids } : {}) });
    return res.json();
  },
  deleteNotification: async (id: string): Promise<{ unread: number }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/notifications/${encodeURIComponent(id)}`, { method: 'DELETE', headers });
    return res.json();
  },
  deleteAllNotifications: async (): Promise<{ deleted: number; unread: number }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/notifications`, { method: 'DELETE', headers });
    return res.json();
  },
  // Formulario de bienestar de un día (o el último) con el historial de los días anteriores
  getWellnessDetail: async (athleteId: string, date?: string) => {
    const headers = await getAuthHeaders();
    const q = new URLSearchParams({ athlete_id: athleteId, ...(date ? { date } : {}) }).toString();
    const res = await authFetch(`${BACKEND_URL}/api/wellness/detail?${q}`, { headers });
    return res.json();
  },

  // --- INFORMES DE PROBLEMAS ---
  sendProblemReport: async (data: { category: string; area: string; description: string; screenshot?: string | null; diagnostics?: any }) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/reports`, { method: 'POST', headers, body: JSON.stringify(data) });
    return res.json();
  },
  getProblemReports: async (): Promise<any[]> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/reports`, { headers });
    return res.json();
  },
  getProblemReportScreenshot: async (id: string): Promise<{ data: string }> => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/reports/${id}/screenshot`, { headers });
    return res.json();
  },
  updateProblemReport: async (id: string, data: { status?: 'open' | 'resolved'; reply?: string }) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/reports/${id}`, { method: 'PATCH', headers, body: JSON.stringify(data) });
    return res.json();
  },
  deleteProblemReport: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/reports/${id}`, { method: 'DELETE', headers });
    return res.json();
  },

  // --- VÍDEOS DE TÉCNICA ---
  getTechniqueVideos: async (params?: { athlete_id?: string; workout_id?: string }) => {
    const headers = await getAuthHeaders();
    const query = params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => !!v) as any).toString()}` : '';
    const res = await authFetch(`${BACKEND_URL}/api/videos${query}`, { headers });
    return res.json();
  },
  saveTechniqueVideo: async (data: { url: string; public_id?: string; athlete_id?: string; workout_id?: string; exercise_name?: string; exercise_key?: string; group_id?: string; part?: number; parts?: number }) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/videos`, { method: 'POST', headers, body: JSON.stringify(data) });
    return res.json();
  },
  deleteTechniqueVideo: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/videos/${id}`, { method: 'DELETE', headers });
    return res.json();
  },
  addVideoComment: async (id: string, text: string, time_s?: number | null) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/videos/${id}/comments`, { method: 'POST', headers, body: JSON.stringify({ text, time_s: time_s ?? null }) });
    return res.json();
  },
  deleteVideoComment: async (id: string, commentId: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/videos/${id}/comments/${commentId}`, { method: 'DELETE', headers });
    return res.json();
  },

  // --- IA / GEMINI ---
  generateWorkout: async (data: { userMessage: string; athleteContext: any; chatHistory: any[]; athlete_id?: string }) => {
    const headers = await getAuthHeaders();
    // Como mucho 3 minutos (el servidor puede tardar en despertar y la IA en pensar); después avisamos en vez de esperar sin fin
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 180000);
    try {
      const res = await authFetch(`${BACKEND_URL}/api/brain/generate-workout`, {
        method: 'POST', headers, body: JSON.stringify(data), signal: controller.signal,
      });
      return await res.json();
    } catch (e) {
      if (timedOut) throw new Error('AI_TIMEOUT');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  },
  
  analyzeAnalytics: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/brain/analyze-analytics`, {
      method: 'POST', headers, body: JSON.stringify(data),
    });
    return res.json();
  },
  // --- WELLNESS Y ANALÍTICAS ---
  postWellness: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/wellness`, {
      method: 'POST', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  getWellnessHistory: async (athleteId: string) => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/wellness/history/${athleteId}`, { headers });
      const data = await res.json();
      await syncManager.cacheData(`wellness_${athleteId}`, data);
      return data;
    } catch (e) {
      if (shouldFallbackToOffline(e)) return await syncManager.getCachedData(`wellness_${athleteId}`) || [];
      throw e;
    }
  },

  getSummary: async (athleteId?: string) => {
    const headers = await getAuthHeaders();
    const url = athleteId ? `${BACKEND_URL}/api/analytics/summary?athlete_id=${athleteId}` : `${BACKEND_URL}/api/analytics/summary`;
    try {
      const res = await authFetch(url, { headers });
      const data = await res.json();
      await syncManager.cacheData(`summary_${athleteId || 'all'}`, data);
      return data;
    } catch (e) {
      if (shouldFallbackToOffline(e)) return await syncManager.getCachedData(`summary_${athleteId || 'all'}`) || {};
      throw e;
    }
  },

  // --- ATLETAS ---
  getAthletes: async () => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/athletes`, { headers });
      const data = await res.json();
      await syncManager.cacheData('athletes_list', data);
      return data;
    } catch (e) {
      if (shouldFallbackToOffline(e)) return await syncManager.getCachedData('athletes_list') || [];
      throw e;
    }
  },

  getAthlete: async (id: string) => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/athletes/${id}`, { headers });
      const data = await res.json();
      await syncManager.cacheData(`athlete_${id}`, data);
      return data;
    } catch (e) {
      if (shouldFallbackToOffline(e)) return await syncManager.getCachedData(`athlete_${id}`);
      throw e;
    }
  },

  createAthlete: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/athletes`, {
      method: 'POST', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  updateAthlete: async (id: string, data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/athletes/${id}`, {
      method: 'PUT', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  deleteAthlete: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/athletes/${id}`, { method: 'DELETE', headers });
    return res.json();
  },

  updateProfile: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/profile`, {
      method: 'PUT', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  // --- ENTRENAMIENTOS ---
  getWorkouts: async (params?: { athlete_id?: string; date?: string }) => {
    const headers = await getAuthHeaders();
    let url = `${BACKEND_URL}/api/workouts`;
    if (params) {
      const query = new URLSearchParams(params as any).toString();
      url += `?${query}`;
    }
    try {
      const res = await authFetch(url, { headers });
      const data = await res.json();
      await syncManager.cacheData(`workouts_${params?.athlete_id || 'all'}${params?.date ? `_${params.date}` : ''}`, data);
      return data;
    } catch (e) {
      if (shouldFallbackToOffline(e)) {
        console.log('Modo offline: Cargando entrenamientos desde caché');
        const cached = await syncManager.getCachedData(`workouts_${params?.athlete_id || 'all'}${params?.date ? `_${params.date}` : ''}`);
        return cached || []; 
      }
      throw e;
    }
  },

  // queueIfOffline: false lo usa la sincronización, para que un fallo no vuelva a meter la acción en la cola
  createWorkout: async (data: any, { queueIfOffline = true } = {}) => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/workouts`, {
        method: 'POST', headers, body: JSON.stringify(data),
      });
      return await res.json();
    } catch (e) {
      if (queueIfOffline && shouldFallbackToOffline(e)) {
        console.log('Modo offline: Encolando creación');
        const tempId = `temp_${Date.now()}`;
        const offlineData = { ...data, id: tempId };
        await syncManager.savePendingAction('CREATE_WORKOUT', offlineData);
        return offlineData; 
      }
      throw e;
    }
  },

  createWorkoutsBulk: async (data: { workouts: any[] }) => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/workouts/bulk`, {
        method: 'POST', headers, body: JSON.stringify(data),
      });
      return await res.json();
    } catch (e) {
      // Sin conexión: guardamos cada sesión en la cola y se suben solas al volver la conexión
      if (shouldFallbackToOffline(e)) {
        for (const [i, w] of data.workouts.entries()) {
          await syncManager.savePendingAction('CREATE_WORKOUT', { ...w, id: `temp_${Date.now()}_${i}` });
        }
        return { status: 'queued', inserted: data.workouts.length };
      }
      throw e;
    }
  },

  updateWorkout: async (id: string, data: any, { queueIfOffline = true } = {}) => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/workouts/${id}`, {
        method: 'PUT', headers, body: JSON.stringify(data),
      });
      return await res.json();
    } catch (e) {
      if (queueIfOffline && shouldFallbackToOffline(e)) {
        console.log('Modo offline: Encolando actualización');
        await syncManager.savePendingAction('UPDATE_WORKOUT', data, id);
        return { success: true, offline: true }; 
      }
      throw e;
    }
  },

  deleteWorkout: async (id: string, { queueIfOffline = true } = {}) => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/workouts/${id}`, { method: 'DELETE', headers });
      return await res.json();
    } catch (e) {
      if (queueIfOffline && shouldFallbackToOffline(e)) {
        await syncManager.savePendingAction('DELETE_WORKOUT', null, id);
        return { success: true, offline: true };
      }
      throw e;
    }
  },

  // --- PÍLDORAS (PREHAB/ACTIVACIÓN) ---
  getPills: async () => {
    const headers = await getAuthHeaders();
    try {
      const res = await authFetch(`${BACKEND_URL}/api/pills`, { headers });
      const data = await res.json();
      await syncManager.cacheData('pills_cache', data);
      return data;
    } catch (e) {
      if (shouldFallbackToOffline(e)) {
        const cached = await syncManager.getCachedData('pills_cache');
        return cached || [];
      }
      return [];
    }
  },

  createPill: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/pills`, {
      method: 'POST', headers, body: JSON.stringify(data),
    });
    return await res.json();
  },

  updatePill: async (id: string, data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/pills/${id}`, {
      method: 'PUT', headers, body: JSON.stringify(data),
    });
    return await res.json();
  },

  deletePill: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/pills/${id}`, { method: 'DELETE', headers });
    return await res.json();
  },

  // --- PERIODIZACIÓN ---
  getPeriodizationTree: async (athleteId: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await authFetch(`${BACKEND_URL}/api/periodization/tree/${athleteId}`, { headers });
      
      const data = await res.json();
      const result = Array.isArray(data) 
        ? { macros: data, unassigned_workouts: [] } 
        : { macros: Array.isArray(data?.macros) ? data.macros : [], unassigned_workouts: Array.isArray(data?.unassigned_workouts) ? data.unassigned_workouts : [] };
      
      await syncManager.cacheData(`tree_${athleteId}`, result);
      return result;
      
    } catch (e) {
      if (shouldFallbackToOffline(e)) {
        console.log('Modo offline: Cargando árbol desde caché');
        const cached = await syncManager.getCachedData(`tree_${athleteId}`);
        return cached || { macros: [], unassigned_workouts: [] };
      }
      return { macros: [], unassigned_workouts: [] };
    }
  },

  createMacrociclo: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/macrociclos`, {
      method: 'POST', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  updateMacrociclo: async (id: string, data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/macrociclos/${id}`, {
      method: 'PUT', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  deleteMacrociclo: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/macrociclos/${id}`, { method: 'DELETE', headers });
    return res.json();
  },

  createMicrociclo: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/microciclos`, {
      method: 'POST', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  updateMicrociclo: async (id: string, data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/microciclos/${id}`, {
      method: 'PUT', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  deleteMicrociclo: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/microciclos/${id}`, { method: 'DELETE', headers });
    return res.json();
  },

  // --- TESTS FÍSICOS ---
  // Evolución por test (pantalla /progress): agrupa los registros por nombre, del más antiguo al más reciente
  getProgress: async (athleteId: string) => {
    const tests = await api.getTests({ athlete_id: athleteId });
    const grouped: Record<string, { history: any[]; change_percent: number; lower_better: boolean }> = {};
    for (const t of Array.isArray(tests) ? tests : []) {
      const value = t.value ?? (t.value_left != null && t.value_right != null ? (t.value_left + t.value_right) / 2 : t.value_left ?? t.value_right);
      if (value == null) continue;
      const name = getStandardizedTestName(t.custom_name || t.test_name);
      (grouped[name] ||= { history: [], change_percent: 0, lower_better: isLowerBetter(name, t.unit) }).history.push({ date: t.date, value, unit: t.unit });
    }
    for (const entry of Object.values(grouped)) {
      entry.history.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const first = entry.history[0].value, last = entry.history[entry.history.length - 1].value;
      entry.change_percent = first ? Math.round(((last - first) / first) * 1000) / 10 : 0;
    }
    return grouped;
  },

  getTests: async (params?: { athlete_id?: string; test_type?: string }) => {
    const headers = await getAuthHeaders();
    let url = `${BACKEND_URL}/api/tests`;
    if (params) {
      const query = new URLSearchParams(params as any).toString();
      url += `?${query}`;
    }
    try {
      const res = await authFetch(url, { headers });
      const data = await res.json();
      await syncManager.cacheData(`tests_${params?.athlete_id || 'all'}`, data);
      return data;
    } catch (e) {
      if (shouldFallbackToOffline(e)) return await syncManager.getCachedData(`tests_${params?.athlete_id || 'all'}`) || [];
      throw e;
    }
  },

  createTest: async (data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/tests`, {
      method: 'POST', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  updateTest: async (id: string, data: any) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/tests/${id}`, {
      method: 'PUT', headers, body: JSON.stringify(data),
    });
    return res.json();
  },

  deleteTest: async (id: string) => {
    const headers = await getAuthHeaders();
    const res = await authFetch(`${BACKEND_URL}/api/tests/${id}`, { method: 'DELETE', headers });
    return res.json();
  },
};
