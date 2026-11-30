import React, { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Text, useTheme } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { resolveBackendConfig } from '@/services/backendConfig';

const RETRY_DELAY_MS = 3000;

export default function BackendConnectionGuard({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  const [isReady, setIsReady] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [attempt, setAttempt] = useState(1);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const clearRetryTimer = () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  const connectBackend = async (currentAttempt: number) => {
    clearRetryTimer();
    if (!isMountedRef.current) return;

    setIsChecking(true);
    const result = await resolveBackendConfig({ forceRefresh: true });
    if (!isMountedRef.current) return;

    if (result.connected) {
      setErrorMessage(null);
      setIsChecking(false);
      setIsReady(true);
      return;
    }

    setErrorMessage(result.error || 'Unable to reach any configured backend server.');
    setIsChecking(false);

    retryTimerRef.current = setTimeout(() => {
      if (!isMountedRef.current) return;
      const nextAttempt = currentAttempt + 1;
      setAttempt(nextAttempt);
      connectBackend(nextAttempt);
    }, RETRY_DELAY_MS);
  };

  useEffect(() => {
    isMountedRef.current = true;
    connectBackend(1);

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        resolveBackendConfig({ forceRefresh: false }).catch(() => {});
      }
    });

    return () => {
      isMountedRef.current = false;
      clearRetryTimer();
      subscription.remove();
    };
  }, []);

  const handleRetryNow = () => {
    const nextAttempt = attempt + 1;
    setAttempt(nextAttempt);
    connectBackend(nextAttempt);
  };

  const handleContinueOffline = () => {
    clearRetryTimer();
    setIsReady(true);
  };

  if (isReady) {
    return <>{children}</>;
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <MaterialCommunityIcons name="cloud-sync" size={64} color={theme.colors.primary} />
      <ActivityIndicator size="large" color={theme.colors.primary} style={styles.spinner} />
      <Text variant="headlineSmall" style={[styles.title, { color: theme.colors.onSurface }]}>
        Connecting to Backend...
      </Text>
      <Text variant="bodyMedium" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]}>
        {errorMessage
          ? `${errorMessage} Retrying automatically (Attempt ${attempt})...`
          : 'Fetching configuration and verifying server connection...'}
      </Text>

      {errorMessage && (
        <View style={styles.actions}>
          <Button mode="contained" onPress={handleRetryNow} disabled={isChecking} style={styles.button}>
            {isChecking ? 'Connecting...' : 'Retry Now'}
          </Button>
          <Button mode="text" onPress={handleContinueOffline} style={styles.button}>
            Continue Offline
          </Button>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  spinner: {
    marginTop: 24,
    marginBottom: 16,
  },
  title: {
    fontWeight: 'bold',
    textAlign: 'center',
  },
  subtitle: {
    marginTop: 8,
    textAlign: 'center',
    maxWidth: 320,
  },
  actions: {
    marginTop: 24,
    alignItems: 'center',
    gap: 8,
  },
  button: {
    borderRadius: 8,
    minWidth: 160,
  },
});
