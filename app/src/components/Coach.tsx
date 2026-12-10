import { useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabHeader, clientLabel } from '@/components/TabHeader';
import { Button, Card, Txt } from '@/components/ui';
import { refreshCoach } from '@/services/account';
import { useAppStore } from '@/store/appStore';
import { C, S } from '@/theme';
import { useScheme } from '@/theme/scheme';

// Coach accounts: every screen shows one athlete's plan (the switcher in TabHeader picks which).
// Until there is one to show, the tabs make way for this.

/** A coach with no athletes yet, or whose athlete has not made their program yet. */
export function CoachEmpty() {
  useScheme();
  const clients = useAppStore((s) => s.clients);
  const client = useAppStore((s) => s.client);
  const username = useAppStore((s) => s.account?.username);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const current = clients.find((c) => c.id === client);

  const check = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await refreshCoach();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.page }}>
      <TabHeader title={current ? 'No program yet' : 'Athletes'} />
      <View style={{ padding: S.lg }}>
        <Card>
          <Txt v="title">{current ? `${clientLabel(current)} has no program yet` : 'No athletes yet'}</Txt>
          <Txt v="bodyReg" style={{ marginTop: S.sm }}>
            {current
              ? 'Ask them to make one in the app: Running, Ironman or Hybrid, then "Own program". It then shows here, and you build their sessions with the same tools.'
              : `Athletes add you in their app under Settings → Coach with your username, @${username}. They show here straight away: you don't need to accept.`}
          </Txt>
          {error ? (
            <Txt v="small" color={C.danger} style={{ marginTop: S.md }}>
              {error}
            </Txt>
          ) : null}
          <Button title="Check again" icon="refresh" variant="secondary" loading={busy} onPress={check} style={{ marginTop: S.lg }} />
        </Card>
      </View>
    </SafeAreaView>
  );
}
