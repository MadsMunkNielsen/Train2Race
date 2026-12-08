import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Redirect, Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppStore } from '@/store/appStore';
import { C, F } from '@/theme';
import { useScheme } from '@/theme/scheme';

export default function TabsLayout() {
  useScheme();
  const hasPlan = useAppStore((s) => !!s.plan);
  const insets = useSafeAreaInsets();
  if (!hasPlan) return <Redirect href="/onboarding" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.ink,
        tabBarInactiveTintColor: C.ink3,
        // Tall enough for Barlow's labels, above the home bar.
        tabBarStyle: { backgroundColor: C.card, borderTopColor: C.line, height: 60 + insets.bottom, paddingTop: 0, paddingBottom: insets.bottom + 4 },
        tabBarLabelStyle: { fontFamily: F.semibold, fontSize: 12, lineHeight: 16 },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Today',
          tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="run" size={size + 2} color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="plan"
        options={{
          title: 'Plan',
          tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="chart-bar" size={size + 2} color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="calendar"
        options={{
          title: 'Calendar',
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="calendar-blank-outline" size={size + 2} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="calculator"
        options={{
          title: 'Calculator',
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="calculator-variant-outline" size={size + 2} color={color as string} />
          ),
        }}
      />
    </Tabs>
  );
}
