import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

/** Keep the auth boundary closed while giving slow/failed initialization a way to recover. */
export function AuthStartupScreen() {
  const [stalled, setStalled] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStalled(true), 20000);
    return () => clearTimeout(timer);
  }, []);

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryFailed(false);
    try {
      const updates = require('expo-updates') as typeof import('expo-updates');
      await updates.reloadAsync();
    } catch {
      setRetryFailed(true);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <View testID="startup-screen" style={styles.container}>
      <Image source={require('../../assets/logo1.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="Edutu" />
      <Text style={styles.title}>Edutu</Text>
      {stalled && (
        <View style={styles.recovery}>
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            {retryFailed ? 'Please close and reopen Edutu to retry.' : 'Connecting is taking longer than expected.'}
          </Text>
          <Text style={styles.message}>Check your internet connection and try again.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Retry connection" accessibilityState={{ disabled: retrying, busy: retrying }}
            disabled={retrying} onPress={() => { void retry(); }} style={styles.button}>
            <Text style={styles.buttonText}>{retrying ? 'Retrying…' : 'Retry connection'}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#08090D', alignItems: 'center', justifyContent: 'center', padding: 24 },
  logo: { width: 104, height: 104 },
  title: { color: '#FFFFFF', fontSize: 22, fontWeight: '800', marginTop: 14 },
  recovery: { marginTop: 24, alignItems: 'center', gap: 12 },
  message: { color: '#D1D5DB', textAlign: 'center', fontSize: 15 },
  button: { backgroundColor: '#FFFFFF', borderRadius: 12, minHeight: 48, paddingHorizontal: 24, justifyContent: 'center' },
  buttonText: { color: '#08090D', fontWeight: '700', fontSize: 16 },
});
