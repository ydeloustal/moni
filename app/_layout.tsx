import {
  SchibstedGrotesk_400Regular,
  SchibstedGrotesk_500Medium,
  SchibstedGrotesk_600SemiBold,
  SchibstedGrotesk_700Bold,
  SchibstedGrotesk_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/schibsted-grotesk';
import { DarkTheme, DefaultTheme, ThemeProvider as NavigationTheme } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import Stack from 'expo-router/stack';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ConfirmProvider, HeaderHomeBack, LoadingState, UpdateBanner } from '@/components';
import { useLayout } from '@/hooks/useLayout';
import { useAccountAutoSync } from '@/features/account/useAccountAutoSync';
import { StartupError } from '@/features/app/StartupError';
import { LockGate } from '@/features/lock/components/LockGate';
import { SettingsHeaderActions } from '@/features/settings/components/SettingsHeaderActions';
import { useStoreSnapshot } from '@/hooks/useBudget';
import { cleanupExports } from '@/services/files/files';
import { registerServiceWorker } from '@/services/pwa/registerServiceWorker';
import { budgetStore } from '@/services/store/instance';
import { fontFor, ThemeProvider, useTheme } from '@/theme';

/**
 * A page opened directly (web link, reload) gets the tabs below it: its back button and the browser's lead to
 * the dashboard instead of a dead end.
 */
export const unstable_settings = { anchor: '(tabs)' };

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
registerServiceWorker();

const MODALS = [
  'operation',
  'balance',
  'category',
  'account',
  'goal',
  'backup',
  'pin',
  'transfer-send',
  'transfer-receive',
  'scan',
] as const;
const PAGES: Record<string, string> = {
  settings: 'Réglages',
  security: 'Sécurité',
  categories: 'Catégories',
  subscriptions: 'Abonnements',
  rates: 'Taux des livrets',
  privacy: 'Confidentialité',
  legal: 'Mentions légales et conditions',
  'moni-account': 'Compte Moni',
};

function AppShell() {
  const { colors, scheme } = useTheme();
  const { status } = useStoreSnapshot();
  const { dialogModals } = useLayout();
  useAccountAutoSync(status === 'ready');

  useEffect(() => {
    void budgetStore.init();
    cleanupExports();
    // Save immediately when the app goes to the background: the system may kill it.
    const sub = AppState.addEventListener('change', s => {
      if (s !== 'active') void budgetStore.checkpoint();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  const navigationTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colors.bg,
        card: colors.surface,
        text: colors.ink,
        border: colors.line,
        primary: colors.ink,
      },
    };
  }, [colors, scheme]);

  let content;
  if (status === 'loading') content = <LoadingState label="Ouverture de tes données…" />;
  else if (status === 'error' || status === 'newer') content = <StartupError />;
  else {
    content = (
      <Stack
        screenOptions={{
          contentStyle: { backgroundColor: colors.bg },
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.ink,
          headerTitleStyle: { fontFamily: fontFor('800') },
          headerShadowVisible: false,
          headerBackTitle: 'Retour',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        {MODALS.map(name => (
          <Stack.Screen
            key={name}
            name={name}
            options={{
              // Web on a large screen: the page stays visible behind a centred dialog.
              presentation: dialogModals ? 'transparentModal' : 'modal',
              contentStyle: dialogModals ? { backgroundColor: 'transparent' } : undefined,
              headerShown: false,
            }}
          />
        ))}
        {Object.entries(PAGES).map(([name, title]) => (
          <Stack.Screen
            key={name}
            name={name}
            options={({ navigation }: { navigation: { canGoBack: () => boolean } }) => ({
              title,
              // Nothing to go back to: the back button leads to the dashboard.
              headerLeft: navigation.canGoBack() ? undefined : () => <HeaderHomeBack />,
              headerRight: name === 'settings' ? () => <SettingsHeaderActions /> : undefined,
            })}
          />
        ))}
        <Stack.Screen
          name="+not-found"
          options={{ title: 'Page introuvable', headerLeft: () => <HeaderHomeBack /> }}
        />
      </Stack>
    );
  }

  return (
    <NavigationTheme value={navigationTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <View style={{ flex: 1 }}>
        <LockGate>{content}</LockGate>
        <UpdateBanner />
      </View>
    </NavigationTheme>
  );
}

export default function RootLayout() {
  // Fonts ship inside the app bundle; on failure the app still opens with the system font.
  const [fontsLoaded, fontError] = useFonts({
    SchibstedGrotesk_400Regular,
    SchibstedGrotesk_500Medium,
    SchibstedGrotesk_600SemiBold,
    SchibstedGrotesk_700Bold,
    SchibstedGrotesk_800ExtraBold,
  });
  if (!fontsLoaded && !fontError) return null;
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ConfirmProvider>
          <AppShell />
        </ConfirmProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
