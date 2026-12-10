import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppMark } from '@/components/TabHeader';
import { Button, Icon, Segmented, Txt } from '@/components/ui';
import { signInWithEmail } from '@/services/account';
import { C, F, R, S, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

// The first screen until someone signs in (the root layout offers nothing else). After that the
// phone stays signed in: the session token is in the keychain.

const noOutline = { outlineStyle: 'none' } as object;

export default function LoginScreen() {
  useScheme();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'athlete' | 'coach'>('athlete');
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      // Signing in flips the root layout to the app; this screen goes away by itself.
      await signInWithEmail(mode, email.trim(), password, coach ? username.trim() : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const signup = mode === 'signup';
  const coach = signup && role === 'coach';
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.page }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <AppMark size={72} />
          <Txt v="hero" style={{ marginTop: S.xl }}>
            {signup ? 'Create your account' : 'Welcome back'}
          </Txt>
          <Txt v="bodyReg" style={{ marginTop: S.sm, marginBottom: S.xl }}>
            {coach
              ? 'Your athletes add you with your username. You then see their plans and workouts, and build their sessions.'
              : signup
                ? 'Your plan and watch connection are saved to it, so they follow you to any phone.'
                : 'Log in to see your plan.'}
          </Txt>
          <Segmented
            value={mode}
            onChange={(m) => {
              setMode(m);
              setError(undefined);
            }}
            options={[
              { value: 'login', label: 'Log in' },
              { value: 'signup', label: 'Create account' },
            ]}
          />
          {signup ? (
            <View style={{ marginTop: S.md }}>
              <Segmented
                value={role}
                onChange={setRole}
                options={[
                  { value: 'athlete', label: 'Athlete' },
                  { value: 'coach', label: 'Coach' },
                ]}
              />
            </View>
          ) : null}
          {coach ? (
            <View style={[styles.inputWrap, { marginTop: S.xl }]}>
              <Icon name="at" size={20} color={C.ink2} />
              <TextInput
                value={username}
                onChangeText={setUsername}
                placeholder="Username your athletes enter"
                placeholderTextColor={C.ink3}
                style={styles.input}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={30}
                accessibilityLabel="Coach username"
                returnKeyType="next"
              />
            </View>
          ) : null}
          <View style={[styles.inputWrap, { marginTop: coach ? S.sm : S.xl }]}>
            <Icon name="email-outline" size={20} color={C.ink2} />
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="Email"
              placeholderTextColor={C.ink3}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              textContentType={signup ? 'username' : 'emailAddress'}
              accessibilityLabel="Email"
              returnKeyType="next"
            />
          </View>
          <View style={[styles.inputWrap, { marginTop: S.sm }]}>
            <Icon name="lock-outline" size={20} color={C.ink2} />
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder={signup ? 'Password (at least 8 characters)' : 'Password'}
              placeholderTextColor={C.ink3}
              style={styles.input}
              secureTextEntry
              autoCapitalize="none"
              autoComplete={signup ? 'new-password' : 'current-password'}
              textContentType={signup ? 'newPassword' : 'password'}
              accessibilityLabel="Password"
              returnKeyType="go"
              onSubmitEditing={submit}
            />
          </View>
          {error ? (
            <Txt v="small" color={C.danger} style={{ marginTop: S.md }}>
              {error}
            </Txt>
          ) : null}
          <Button
            title={coach ? 'Create coach account' : signup ? 'Create account' : 'Log in'}
            onPress={submit}
            loading={busy}
            disabled={!email.trim() || (signup ? password.length < 8 : !password) || (coach && username.trim().replace(/^@/, '').length < 3)}
            style={{ marginTop: S.xl }}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    content: { flexGrow: 1, justifyContent: 'center', padding: S.lg, paddingBottom: S.xxl },
    inputWrap: { flexDirection: 'row', alignItems: 'center', gap: S.sm, backgroundColor: C.card, borderRadius: R.pill, paddingHorizontal: S.xl, height: 56 },
    input: { flex: 1, fontFamily: F.semibold, fontSize: 17, color: C.ink, height: 56, ...noOutline },
  }),
);
