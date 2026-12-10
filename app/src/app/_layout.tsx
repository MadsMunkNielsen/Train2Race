import { Barlow_400Regular } from '@expo-google-fonts/barlow/400Regular';
import { Barlow_500Medium } from '@expo-google-fonts/barlow/500Medium';
import { Barlow_600SemiBold } from '@expo-google-fonts/barlow/600SemiBold';
import { Barlow_700Bold } from '@expo-google-fonts/barlow/700Bold';
import { BarlowCondensed_600SemiBold } from '@expo-google-fonts/barlow-condensed/600SemiBold';
import { BarlowCondensed_700Bold } from '@expo-google-fonts/barlow-condensed/700Bold';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useLayoutEffect } from 'react';
import { AppState, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { refreshCoach, refreshFromAccount, startSavingToAccount } from '@/services/account';
import { finishWebConnect, syncWatch } from '@/services/sync';
import { useAppStore, useHydrated } from '@/store/appStore';
import { C, currentScheme, F, setPalette } from '@/theme';
import { useSchemeStore } from '@/theme/scheme';

export default function RootLayout() {
  const hydrated = useHydrated();
  // Colour scheme: the setting, or the phone's when it follows the system.
  const appearance = useAppStore((s) => s.appearance);
  const system = useColorScheme();
  const scheme = appearance === 'system' ? (system === 'dark' ? 'dark' : 'light') : appearance;
  // Colours switch before this render draws; screens hear about it right after and redraw.
  if (currentScheme() !== scheme) setPalette(scheme);
  useLayoutEffect(() => {
    useSchemeStore.setState({ scheme });
  }, [scheme]);
  const [fontsLoaded] = useFonts({
    Barlow_400Regular,
    Barlow_500Medium,
    Barlow_600SemiBold,
    Barlow_700Bold,
    BarlowCondensed_600SemiBold,
    BarlowCondensed_700Bold,
  });

  // EXPO_PUBLIC_SKIP_LOGIN=1 npx expo start: look around without an account (development only;
  // nothing is saved to an account, and the watch can't connect).
  const signedIn = useAppStore((s) => !!s.account) || (__DEV__ && process.env.EXPO_PUBLIC_SKIP_LOGIN === '1');

  // Save plan changes to the account as they happen.
  useEffect(() => (hydrated ? startSavingToAccount() : undefined), [hydrated]);

  // On launch and whenever the app comes to the foreground: pick up the plan if another phone (or
  // the coach) changed it, then sync with the watch. A coach's phone picks up their athletes instead.
  useEffect(() => {
    if (!hydrated || !signedIn) return;
    finishWebConnect().catch(() => undefined);
    const run = async () => {
      if (useAppStore.getState().account?.username) return refreshCoach();
      await refreshFromAccount();
      const g = useAppStore.getState().watch;
      if (g.connected && g.autoSync) await syncWatch();
    };
    run().catch(() => undefined);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run().catch(() => undefined);
    });
    return () => sub.remove();
  }, [hydrated, signedIn]);

  if (!hydrated || !fontsLoaded) return <View style={{ flex: 1, backgroundColor: C.page }} />;

  const nav = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: C.page }}>
      <ThemeProvider value={{ ...nav, colors: { ...nav.colors, background: C.page, card: C.card, text: C.ink, border: C.line, primary: C.ink } }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: C.page },
          headerTintColor: C.ink,
          headerTitleStyle: { fontFamily: F.bold, fontSize: 18 },
          contentStyle: { backgroundColor: C.page },
        }}
      >
        {/* Signing in comes first; the phone then stays signed in (session token in the keychain). */}
        <Stack.Protected guard={signedIn} redirectTo="login">
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="workout/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="guide/[type]" options={{ headerShown: false }} />
          <Stack.Screen name="build" options={{ headerShown: false }} />
          <Stack.Screen name="run/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="lift/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="settings" options={{ presentation: 'modal', title: 'Settings' }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" options={{ headerShown: false, gestureEnabled: false }} />
        </Stack.Protected>
      </Stack>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
