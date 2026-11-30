import { Tabs, router, Redirect, useSegments } from 'expo-router';
import { useTheme } from 'react-native-paper';
import * as import_paper from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuthStore } from '@/store/authStore';
import { useSyncStore } from '@/store/syncStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { View, TouchableOpacity, PanResponder } from 'react-native';
import { useMemo } from 'react';

const TAB_ORDER = ['notes', 'ledger', 'emi'] as const;

export default function TabLayout() {
  const theme = useTheme();
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  const user = useAuthStore(state => state.user);
  const syncStatus = useSyncStore(state => state.syncStatus);
  const insets = useSafeAreaInsets();
  const segments = useSegments();

  const currentTab = segments[1] as (typeof TAB_ORDER)[number] | undefined;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gestureState) =>
          Math.abs(gestureState.dx) > 20 &&
          Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.5,
        onPanResponderRelease: (_evt, gestureState) => {
          const activeTab = currentTab || 'notes';
          const currentIndex = TAB_ORDER.indexOf(activeTab);
          if (currentIndex === -1) return;

          const isSwipeLeft = gestureState.dx < -50 || gestureState.vx < -0.35;
          const isSwipeRight = gestureState.dx > 50 || gestureState.vx > 0.35;

          if (isSwipeLeft && currentIndex < TAB_ORDER.length - 1) {
            router.navigate(`/(tabs)/${TAB_ORDER[currentIndex + 1]}`);
          } else if (isSwipeRight && currentIndex > 0) {
            router.navigate(`/(tabs)/${TAB_ORDER[currentIndex - 1]}`);
          }
        },
      }),
    [currentTab]
  );

  if (!isAuthenticated) {
    return <Redirect href="/login" />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }} {...panResponder.panHandlers}>
      <Tabs
      screenOptions={{
        animation: 'none',
        sceneStyle: { backgroundColor: theme.colors.background },
        tabBarStyle: {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.surfaceVariant,
          height: 65 + insets.bottom,
          paddingBottom: Math.max(insets.bottom, 8),
          paddingTop: 8,
        },
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.onSurfaceVariant,
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: 'bold',
        },
        headerShown: true,
        headerTitle: 'WealthifyPro',
        headerStyle: {
          backgroundColor: theme.colors.surface, // Differentiate from background
          shadowColor: 'transparent',
          elevation: 0,
        },
        headerTitleStyle: {
          fontWeight: 'bold',
          color: theme.colors.primary,
        },
        headerTitleAlign: 'left',
        headerTintColor: theme.colors.onSurface,
        headerRight: () => (
          <TouchableOpacity onPress={() => router.push('/settings')} style={{ marginRight: 16 }}>
            {user?.profilePictureUrl ? (
              <import_paper.Avatar.Image size={32} source={{ uri: user.profilePictureUrl }} />
            ) : (
              <import_paper.Avatar.Text 
                size={32} 
                label={(user?.name?.substring(0, 2) || 'U').toUpperCase()} 
                style={{ backgroundColor: theme.colors.primary }} 
              />
            )}
          </TouchableOpacity>
        ),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          href: null,
        }}
      />
      <Tabs.Screen
        name="notes"
        options={{
          tabBarLabel: 'Notes',
          tabBarIcon: ({ color }) => <MaterialCommunityIcons name="note-multiple" color={typeof color === 'string' ? color : undefined} size={26} />
        }}
      />
      <Tabs.Screen
        name="ledger"
        options={{
          tabBarLabel: 'Ledger',
          tabBarIcon: ({ color }) => <MaterialCommunityIcons name="book-open-page-variant" color={typeof color === 'string' ? color : undefined} size={26} />,
        }}
      />
      <Tabs.Screen
        name="emi"
        options={{
          tabBarLabel: 'EMI',
          tabBarIcon: ({ color }) => <MaterialCommunityIcons name="calculator" color={typeof color === 'string' ? color : undefined} size={26} />
        }}
      />
    </Tabs>

      {syncStatus === 'syncing' && (
        <View style={{
          position: 'absolute',
          bottom: 80 + Math.max(insets.bottom, 8), // Float just above the tab bar
          alignSelf: 'center',
          backgroundColor: theme.colors.primaryContainer,
          paddingHorizontal: 20,
          paddingVertical: 10,
          borderRadius: 30,
          flexDirection: 'row',
          alignItems: 'center',
          elevation: 6,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: 0.25,
          shadowRadius: 5,
        }}>
          <import_paper.ActivityIndicator size="small" color={theme.colors.primary} style={{ marginRight: 12 }} />
          <import_paper.Text variant="labelLarge" style={{ color: theme.colors.primary, fontWeight: 'bold' }}>
            Connecting to Cloud...
          </import_paper.Text>
        </View>
      )}
    </View>
  );
}
