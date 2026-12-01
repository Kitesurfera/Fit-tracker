import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { syncManager } from '../offline';

import { BACKEND_URL } from '../config';
import { forgetPushOnLogout } from '../utils/push';
import { Platform } from 'react-native';

interface User {
  id: string;
  email: string;
  name: string;
  role: 'trainer' | 'athlete';
  [key: string]: any; // Para permitir otros campos que puedan venir del backend
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, extra?: { phone?: string; summary_app?: boolean; summary_whatsapp?: boolean }) => Promise<void>;
  loginWithToken: (token: string, user: User) => Promise<void>; // NUEVO: Para Google Auth
  logout: () => Promise<void>;
  updateUser: (data: Partial<User>) => void;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    initializeAuth();
  }, []);

  const initializeAuth = async () => {
    try {
      const savedToken = await AsyncStorage.getItem('auth_token');
      const savedUser = await AsyncStorage.getItem('user_data');

      if (savedToken && savedUser) {
        setToken(savedToken);
        setUser(JSON.parse(savedUser));
      } else {
        // Sesión incompleta: quitamos solo los datos de sesión (no los cambios pendientes ni las plantillas)
        await AsyncStorage.multiRemove(['auth_token', 'user_data']);
      }
    } catch (e) {
      console.error("Error inicializando auth:", e);
    } finally {
      setLoading(false);
    }
  };

  const login = async (email: string, password: string) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.detail || 'Error en el login');
    }

    const data = await res.json();
    await AsyncStorage.setItem('auth_token', data.token);
    await AsyncStorage.setItem('user_data', JSON.stringify(data.user));
    
    setToken(data.token);
    setUser(data.user);
  };

  // NUEVO: Función para registrar un usuario tradicional (necesaria para tu pantalla de login)
  const register = async (name: string, email: string, password: string, extra: { phone?: string; summary_app?: boolean; summary_whatsapp?: boolean } = {}) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password, ...extra }),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.detail || 'Error en el registro');
    }

    const data = await res.json();
    await AsyncStorage.setItem('auth_token', data.token);
    await AsyncStorage.setItem('user_data', JSON.stringify(data.user));
    
    setToken(data.token);
    setUser(data.user);
  };

  // NUEVO: Función para inyectar directamente el token y el usuario (ideal para OAuth)
  const loginWithToken = async (newToken: string, newUser: User) => {
    await AsyncStorage.setItem('auth_token', newToken);
    await AsyncStorage.setItem('user_data', JSON.stringify(newUser));
    
    setToken(newToken);
    setUser(newUser);
  };

  const logout = async () => {
    // Este dispositivo deja de recibir las notificaciones de esta cuenta (antes de borrar la sesión: hace falta para avisar al servidor)
    if (Platform.OS === 'web') await forgetPushOnLogout();
    try {
      // Borramos la sesión y los datos de esta cuenta, pero no las preferencias ni las plantillas guardadas en el dispositivo
      await AsyncStorage.multiRemove(['auth_token', 'user_data', 'cached_avatar']);
      await syncManager.clearUserData();
    } catch (e) {
      console.log("Error menor limpiando storage", e);
    }
    setToken(null);
    setUser(null);
  };

  const updateUser = (data: Partial<User>) => {
    if (user) {
      const updated = { ...user, ...data };
      setUser(updated);
      AsyncStorage.setItem('user_data', JSON.stringify(updated));
    }
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, loginWithToken, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
