import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
  Image,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useTheme } from '../src/hooks/useTheme';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../src/api';
import GoogleWebButton from '../src/components/GoogleWebButton';
import { consumeGoogleRedirect } from '../src/utils/googleRedirect';

// --- IMPORTACIONES PARA GOOGLE OAUTH ---
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import * as AuthSession from 'expo-auth-session'; // <-- 1. AÑADIDO: Para generar la URI en Web
import { isValidIntlPhone } from '../src/utils/whatsapp';
import SummaryChannelsPicker from '../src/components/SummaryChannelsPicker';

// Cierra la sesión del navegador web de Expo si se queda pillada
WebBrowser.maybeCompleteAuthSession();

const SITE_URL = 'https://fit-tracker-azure-iota.vercel.app';
const openLegalPage = (path: string) => Linking.openURL(Platform.OS === 'web' ? path : `${SITE_URL}${path}`);

// Cliente de Google que gestionas en Google Cloud (Credenciales). Lo usan la web y la app nativa.
// En la web, Google devuelve a https://fit-tracker-azure-iota.vercel.app/google-callback, que está autorizado
// en este cliente ("URI de redirección autorizados").
const GOOGLE_CLIENT_ID = '351214985492-nn6efvp8hi5vnqrnk65g6qs1j0qma28e.apps.googleusercontent.com';

export default function LoginScreen() {
  const { user, loading, login, register, loginWithToken } = useAuth() as any; 
  const router = useRouter();
  const { colors, isDark } = useTheme();

  const [isLogin, useState_isLogin] = useState(true);
  const isLoginValue = isLogin;
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [channels, setChannels] = useState({ app: false, whatsapp: false });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  // --- 2. CONFIGURACIÓN DE GOOGLE OAUTH ---
  // En la web se usa el botón oficial de Google (GoogleWebButton); este flujo queda para la app nativa
  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    clientId: GOOGLE_CLIENT_ID,
    webClientId: GOOGLE_CLIENT_ID,
    androidClientId: '351214985492-ahg14f57mak2mcj47q6jucsvcieu4dq9.apps.googleusercontent.com',
    iosClientId: '351214985492-r7k26kmllj5j7nef3bpdcv8vg5c4robk.apps.googleusercontent.com',
    redirectUri: AuthSession.makeRedirectUri(), // <-- GARANTIZA COMPATIBILIDAD EN FIREFOX/WEB
    prompt: 'select_account',
  });

  // 3. CAPTURA DEL TOKEN MÁS ROBUSTA PARA WEB Y MÓVIL
  useEffect(() => {
    if (response?.type === 'success') {
      // En Expo Web moderno suele venir en authentication?.idToken
      const idToken = response.authentication?.idToken || response.params?.id_token;
      if (idToken) {
        handleGoogleLoginToBackend(idToken);
      } else {
        setError("No se pudo obtener el ID Token de Google.");
      }
    } else if (response?.type === 'error') {
      setError("No se pudo completar el inicio de sesión con Google.");
    }
  }, [response]);

  const handleGoogleLoginToBackend = async (idToken: string, mode?: 'login' | 'register') => {
    setIsGoogleLoading(true);
    setError('');
    try {
      const role = (mode ? mode === 'login' : isLoginValue) ? 'athlete' : 'trainer';
      const data = await api.googleLogin(idToken, role);
      
      if (loginWithToken) {
        await loginWithToken(data.token, data.user);
      } else {
        throw new Error("Falta configurar loginWithToken en AuthContext");
      }
    } catch (e: any) {
      setError(e.message || 'Error al conectar con Google');
    } finally {
      setIsGoogleLoading(false);
    }
  };

  // Web: al volver de la página de Google, la respuesta llega en la dirección (#id_token=…)
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const result = consumeGoogleRedirect();
    if (!result) return;
    if ('error' in result) { setError(result.error); return; }
    if (result.mode === 'register') useState_isLogin(false);
    handleGoogleLoginToBackend(result.idToken, result.mode);
  }, []);

  useEffect(() => {
    if (!loading && user) {
      router.replace('/home');
    }
  }, [user, loading]);

  if (loading) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (user) return null;

  const handleSubmit = async () => {
    setError('');
    if (!email || !password || (!isLoginValue && !name)) {
      setError('Completa todos los campos');
      return;
    }
    if (!isLoginValue && !channels.app && !channels.whatsapp) {
      setError('Elige cómo quieres recibir los resúmenes de tus deportistas (puedes elegir las dos).');
      return;
    }
    if (!isLoginValue && channels.whatsapp && !isValidIntlPhone(phone)) {
      setError('Para WhatsApp, elige el prefijo del país y escribe tu teléfono.');
      return;
    }
    setSubmitting(true);
    try {
      if (isLoginValue) {
        await login(email, password);
      } else {
        await register(name, email, password, { phone: channels.whatsapp ? phone : '', summary_app: channels.app, summary_whatsapp: channels.whatsapp });
      }
    } catch (e: any) {
      setError(e.message || 'Error inesperado');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView 
          contentContainerStyle={styles.scrollContent} 
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <Image
              source={require('../assets/images/icon.png')}
              style={styles.logo}
            />
            <Text style={[styles.brandTitle, { color: colors.textPrimary }]}>AM COACHING</Text>
            <Text style={[styles.tagline, { color: colors.textSecondary }]}>
              {isLoginValue ? 'GESTIÓN DE ALTO RENDIMIENTO' : 'REGISTRO DE ENTRENADOR'}
            </Text>
          </View>

          <View style={styles.form}>
            {!isLoginValue && (
              <View style={styles.inputGroup}>
                <Text style={[styles.label, { color: colors.textSecondary }]}>NOMBRE</Text>
                <TextInput
                  style={[styles.input, { backgroundColor: colors.surfaceHighlight, color: colors.textPrimary, borderColor: colors.border }]}
                  value={name}
                  onChangeText={setName}
                  placeholder="Tu nombre completo"
                  placeholderTextColor="#888"
                  autoCapitalize="words"
                />
              </View>
            )}


            <View style={styles.inputGroup}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>EMAIL</Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.surfaceHighlight, color: colors.textPrimary, borderColor: colors.border }]}
                value={email}
                onChangeText={setEmail}
                placeholder="atleta@amcoaching.com"
                placeholderTextColor="#888"
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>PASSWORD</Text>
              <View style={styles.passwordContainer}>
                <TextInput
                  style={[styles.input, styles.passwordInput, { backgroundColor: colors.surfaceHighlight, color: colors.textPrimary, borderColor: colors.border }]}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="********"
                  placeholderTextColor="#888"
                  secureTextEntry={!showPassword}
                />
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"} 
                  style={styles.eyeBtn} 
                  onPress={() => setShowPassword(!showPassword)}
                >
                  <Ionicons 
                    name={showPassword ? "eye-off-outline" : "eye-outline"} 
                    size={22} 
                    color={colors.textSecondary} 
                  />
                </TouchableOpacity>
              </View>
            </View>

            {!isLoginValue && (
              <View style={styles.inputGroup}>
                <Text style={[styles.label, { color: colors.textSecondary }]}>¿CÓMO QUIERES RECIBIR LOS RESÚMENES DE TUS DEPORTISTAS?</Text>
                <SummaryChannelsPicker app={channels.app} whatsapp={channels.whatsapp} phone={phone} colors={colors}
                  onChange={v => { setChannels({ app: v.app, whatsapp: v.whatsapp }); setPhone(v.phone); }} />
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 8 }}>Puedes elegir las dos y cambiarlo cuando quieras en Ajustes.</Text>
              </View>
            )}

            {error ? (
              <View style={[styles.errorContainer, { backgroundColor: colors.error + '15' }]}>
                <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={[styles.mainBtn, { backgroundColor: colors.primary }]}
              onPress={handleSubmit}
              disabled={submitting || isGoogleLoading}
              activeOpacity={0.8}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.mainBtnText}>
                  {isLoginValue ? 'INICIAR SESIÓN' : 'CREAR CUENTA'}
                </Text>
              )}
            </TouchableOpacity>

            <View style={styles.dividerContainer}>
              <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
              <Text style={[styles.dividerText, { color: colors.textSecondary }]}>O continúa con</Text>
              <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
            </View>

            {Platform.OS === 'web' ? (
              isGoogleLoading ? (
                <ActivityIndicator color={colors.textPrimary} style={{ minHeight: 44 }} />
              ) : (
                <GoogleWebButton
                  clientId={GOOGLE_CLIENT_ID}
                  mode={isLoginValue ? 'login' : 'register'}
                  dark={isDark}
                  disabled={submitting}
                  onError={setError}
                />
              )
            ) : (
            <TouchableOpacity 
              style={[styles.googleBtn, { backgroundColor: colors.surfaceHighlight, borderColor: colors.border }]}
              onPress={() => promptAsync().catch((e: any) => setError(e?.message || 'No se pudo abrir el inicio de sesión de Google.'))}
              disabled={!request || submitting || isGoogleLoading}
              activeOpacity={0.8}
            >
              {isGoogleLoading ? (
                <ActivityIndicator color={colors.textPrimary} />
              ) : (
                <>
                  <Ionicons name="logo-google" size={20} color={colors.textPrimary} />
                  <Text style={[styles.googleBtnText, { color: colors.textPrimary }]}>
                    Google
                  </Text>
                </>
              )}
            </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={() => { useState_isLogin(!isLoginValue); setError(''); }}
              style={styles.toggleBtn}
            >
              <Text style={[styles.toggleText, { color: colors.textSecondary }]}>
                {isLoginValue ? '¿No tienes cuenta? ' : '¿Ya tienes cuenta? '}
                <Text style={{ color: colors.primary, fontWeight: '800' }}>
                  {isLoginValue ? 'Regístrate' : 'Inicia sesión'}
                </Text>
              </Text>
            </TouchableOpacity>

            {/* Enlaces legales (Google pide que la página principal enlace a la política de privacidad) */}
            <View style={styles.legalLinks}>
              <Text accessibilityRole="link" onPress={() => openLegalPage('/sobre')} style={[styles.legalText, { color: colors.textSecondary }]}>Qué es AM Coaching</Text>
              <Text style={[styles.legalText, { color: colors.textSecondary }]}> · </Text>
              <Text accessibilityRole="link" onPress={() => openLegalPage('/privacidad')} style={[styles.legalText, { color: colors.textSecondary }]}>Privacidad</Text>
              <Text style={[styles.legalText, { color: colors.textSecondary }]}> · </Text>
              <Text accessibilityRole="link" onPress={() => openLegalPage('/terminos')} style={[styles.legalText, { color: colors.textSecondary }]}>Condiciones de uso</Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scrollContent: { flexGrow: 1, justifyContent: 'center', padding: 25 },
  header: { alignItems: 'center', marginBottom: 40 },
  logo: {
    width: 140, 
    height: 140, 
    marginBottom: 15,
    resizeMode: 'contain',
  },
  brandTitle: { fontSize: 32, fontWeight: '900', letterSpacing: 2 },
  tagline: { fontSize: 10, fontWeight: '800', letterSpacing: 1.5, marginTop: 5 },
  form: { gap: 15 },
  inputGroup: { gap: 6 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  input: {
    borderRadius: 12,
    padding: 16,
    fontSize: 16,
    borderWidth: 1,
  },
  passwordContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  passwordInput: {
    flex: 1,
  },
  eyeBtn: {
    position: 'absolute',
    right: 15,
  },
  errorContainer: { padding: 12, borderRadius: 10 },
  errorText: { textAlign: 'center', fontSize: 13, fontWeight: '600' },
  mainBtn: {
    borderRadius: 15,
    padding: 18,
    alignItems: 'center',
    marginTop: 10,
  },
  mainBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', letterSpacing: 1 },
  dividerContainer: { flexDirection: 'row', alignItems: 'center', marginVertical: 10 },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { marginHorizontal: 16, fontSize: 12, fontWeight: '600', textTransform: 'uppercase' },
  googleBtn: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    justifyContent: 'center', 
    gap: 10, 
    paddingVertical: 16, 
    borderRadius: 15, 
    borderWidth: 1 
  },
  googleBtnText: { fontSize: 15, fontWeight: '800', letterSpacing: 0.5 },
  legalLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: 16,
  },
  legalText: {
    fontSize: 13,
    textDecorationLine: 'underline',
  },
  toggleBtn: { alignItems: 'center', paddingVertical: 20 },
  toggleText: { fontSize: 14 },
});
