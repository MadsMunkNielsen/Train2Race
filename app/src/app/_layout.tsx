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

  // Sync with the watch on launch and whenever the app comes to the foreground.
  useEffect(() => {
    if (!hydrated) return;
    finishWebConnect().catch(() => undefined);
    const run = () => {
      const g = useAppStore.getState().watch;
      if (g.connected && g.autoSync) syncWatch().catch(() => undefined);
    };
    run();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    return () => sub.remove();
  }, [hydrated]);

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
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="workout/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="guide/[type]" options={{ headerShown: false }} />
        <Stack.Screen name="build" options={{ headerShown: false }} />
        <Stack.Screen name="run/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ presentation: 'modal', title: 'Settings' }} />
      </Stack>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
