import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { useCustomRadios } from '../contexts/CustomRadioContext';
import { useData } from '../contexts/DataContext';
import { useDrawer } from '../contexts/DrawerContext';
import { useFavorites } from '../contexts/FavoritesContext';
import { useHistory } from '../contexts/HistoryContext';

const APP_VERSION = Constants.expoConfig?.version || '1.0.0';

export default function Sidebar() {
  const { t, i18n } = useTranslation();
  const { isOpen, closeDrawer } = useDrawer();
  const { user, signOut } = useAuth();
  const { customRadios, canUseCustomRadio } = useCustomRadios();
  const { favorites } = useFavorites();
  const { history, clearHistory } = useHistory();
  const { refreshData, stations } = useData();
  const router = useRouter();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isLandscape = screenWidth > screenHeight;
  const insets = useSafeAreaInsets();
  const sidebarWidth = Math.min(screenWidth * 0.82, 310);

  const [refreshing, setRefreshing] = useState(false);

  const translateX = useSharedValue(-sidebarWidth);
  const opacity = useSharedValue(0);

  useEffect(() => {
    if (isOpen) {
      translateX.value = withSpring(0, { damping: 22, stiffness: 120 });
      opacity.value = withTiming(1, { duration: 250 });
    } else {
      translateX.value = withTiming(-sidebarWidth, { duration: 240 });
      opacity.value = withTiming(0, { duration: 240 });
    }
  }, [isOpen, sidebarWidth, translateX, opacity]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const lang = (i18n.language || 'en').slice(0, 2).toLowerCase();
  const termsLabel = lang === 'fr' ? 'Conditions' : lang === 'ht' ? 'Kondisyon' : 'Terms';
  const privacyLabel = lang === 'fr' ? 'Confidentialité' : lang === 'ht' ? 'Konfidansyalite' : 'Privacy';

  const handleNav = (path: any) => {
    closeDrawer();
    router.push(path);
  };

  const handleAuth = async () => {
    if (user) {
      await signOut();
      closeDrawer();
    } else {
      closeDrawer();
      router.push('/login');
    }
  };

  const handleOpenFavorites = () => {
    closeDrawer();
    router.push({ pathname: '/(tabs)/explore', params: { filter: 'favorites' } });
  };

  const handleOpenCustomRadios = () => {
    closeDrawer();
    if (!canUseCustomRadio) {
      Alert.alert('Sign In Required', 'Sign in to create and listen to Custom Radios.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign In', onPress: () => router.push('/login') },
      ]);
      return;
    }
    if (customRadios.length > 0) {
      router.push({ pathname: '/custom-radio-details', params: { id: customRadios[0].id } });
    } else {
      router.push('/custom-radio-editor');
    }
  };

  const handleClearHistory = () => {
    if (history.length === 0) {
      Alert.alert('Listening History', 'Your listening history is already empty.');
      return;
    }
    Alert.alert(
      'Clear Listening History',
      'Remove all recently played stations from your history?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            await clearHistory();
          },
        },
      ]
    );
  };

  const handleRefreshCatalog = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshData();
      Alert.alert('Catalog Updated', `Synced ${stations.length.toLocaleString()} live radio stations.`);
    } finally {
      setRefreshing(false);
    }
  };

  const handleShareApp = async () => {
    try {
      await Share.share({
        message: 'Listen to thousands of live Haitian & global radio stations on Rezoa Radio!',
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete Account',
      'To permanently delete your Rezoa account and all saved data, you will be taken to our verified deletion page.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            closeDrawer();
            Linking.openURL('https://rezoa-85f67.web.app/delete-account').catch(() => {});
          },
        },
      ]
    );
  };

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {isOpen && (
        <Animated.View style={[styles.backdrop, backdropStyle]} pointerEvents={isOpen ? 'auto' : 'none'}>
          <TouchableWithoutFeedback onPress={closeDrawer}>
            <View style={StyleSheet.absoluteFill} />
          </TouchableWithoutFeedback>
        </Animated.View>
      )}

      <Animated.View style={[styles.container, animatedStyle, { width: sidebarWidth }]}>
        <LinearGradient
          colors={['#1e1b4b', '#0f0d24', '#09090b']}
          locations={[0, 0.45, 1]}
          style={StyleSheet.absoluteFill}
        />

        <ScrollView
          style={[
            styles.content,
            {
              paddingTop: isLandscape ? Math.max(16, insets.top + 12) : insets.top + 16,
              paddingLeft: isLandscape ? Math.max(18, insets.left + 16) : 20,
            },
          ]}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: Math.max(insets.bottom + 24, 32) }}
          showsVerticalScrollIndicator={false}
        >
          {/* Top Bar with Close Button */}
          <View style={styles.topRow}>
            <Image
              source={require('../assets/images/logo-sidebar.png')}
              style={styles.logoImage}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
            <TouchableOpacity onPress={closeDrawer} style={styles.closeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close" size={20} color="#d4d4d8" />
            </TouchableOpacity>
          </View>

          {/* Account Profile or Standalone Sign In Button */}
          {user ? (
            <View style={styles.userProfile}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{user.email?.[0]?.toUpperCase() || 'U'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.signedInLabel}>SIGNED IN</Text>
                <Text style={styles.userEmail} numberOfLines={1}>
                  {user.email}
                </Text>
              </View>
            </View>
          ) : (
            <TouchableOpacity style={styles.authButton} onPress={handleAuth} activeOpacity={0.85}>
              <LinearGradient
                colors={['#a78bfa', '#7c3aed']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={StyleSheet.absoluteFill}
              />
              <Text style={styles.authButtonText}>{t('sidebar.signIn')}</Text>
            </TouchableOpacity>
          )}

          {/* Quick Actions List */}
          <View style={styles.menuSection}>
            <Text style={styles.sectionLabel}>LIBRARY & TOOLS</Text>

            <TouchableOpacity style={styles.menuRow} onPress={handleOpenCustomRadios} activeOpacity={0.75}>
              <View style={[styles.menuIconBox, { backgroundColor: 'rgba(124, 58, 237, 0.18)' }]}>
                <Ionicons name="radio" size={17} color="#a78bfa" />
              </View>
              <Text style={styles.menuRowText}>Custom Radios</Text>
              {canUseCustomRadio ? (
                <View style={styles.countBadge}>
                  <Text style={styles.countBadgeText}>{customRadios.length}</Text>
                </View>
              ) : (
                <Ionicons name="lock-closed-outline" size={14} color="#71717a" />
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuRow} onPress={handleOpenFavorites} activeOpacity={0.75}>
              <View style={[styles.menuIconBox, { backgroundColor: 'rgba(239, 68, 68, 0.14)' }]}>
                <Ionicons name="heart" size={17} color="#ef4444" />
              </View>
              <Text style={styles.menuRowText}>My Favorites</Text>
              <View style={styles.countBadge}>
                <Text style={styles.countBadgeText}>{favorites.length}</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuRow} onPress={handleClearHistory} activeOpacity={0.75}>
              <View style={[styles.menuIconBox, { backgroundColor: 'rgba(167, 139, 250, 0.14)' }]}>
                <Ionicons name="time-outline" size={17} color="#a78bfa" />
              </View>
              <Text style={styles.menuRowText}>Clear Listening History</Text>
              {history.length > 0 && (
                <View style={styles.countBadge}>
                  <Text style={styles.countBadgeText}>{history.length}</Text>
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuRow} onPress={handleRefreshCatalog} activeOpacity={0.75} disabled={refreshing}>
              <View style={[styles.menuIconBox, { backgroundColor: 'rgba(56, 189, 248, 0.14)' }]}>
                {refreshing ? (
                  <ActivityIndicator size="small" color="#38bdf8" />
                ) : (
                  <Ionicons name="refresh" size={17} color="#38bdf8" />
                )}
              </View>
              <Text style={styles.menuRowText}>Refresh Station Catalog</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuRow} onPress={handleShareApp} activeOpacity={0.75}>
              <View style={[styles.menuIconBox, { backgroundColor: 'rgba(34, 197, 94, 0.14)' }]}>
                <Ionicons name="share-social-outline" size={17} color="#22c55e" />
              </View>
              <Text style={styles.menuRowText}>Share Rezoa</Text>
            </TouchableOpacity>
          </View>

          {/* Signed-in Account Controls */}
          {user && (
            <View style={styles.accountActions}>
              <TouchableOpacity style={styles.signOutBtn} onPress={handleAuth} activeOpacity={0.8}>
                <Ionicons name="log-out-outline" size={18} color="#f87171" />
                <Text style={styles.signOutText}>{t('sidebar.signOut')}</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.deleteAccountLink} onPress={handleDeleteAccount}>
                <Text style={styles.deleteAccountText}>Delete Account</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Footer */}
          <View style={styles.footer}>
            <View style={styles.legalLinksRow}>
              <TouchableOpacity onPress={() => handleNav('/terms')}>
                <Text style={styles.legalFooterText}>{termsLabel}</Text>
              </TouchableOpacity>
              <Text style={styles.legalFooterDot}>•</Text>
              <TouchableOpacity onPress={() => handleNav('/privacy')}>
                <Text style={styles.legalFooterText}>{privacyLabel}</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.version}>Rezoa v{APP_VERSION}</Text>
          </View>
        </ScrollView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.72)',
    zIndex: 1000,
    elevation: 10,
  },
  container: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 1001,
    borderRightWidth: 1,
    borderRightColor: 'rgba(255,255,255,0.08)',
    shadowColor: '#000',
    shadowOffset: { width: 4, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 20,
  },
  content: {
    flex: 1,
    paddingRight: 20,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 22,
  },
  logoImage: {
    width: 44,
    height: 44,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.08)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  userProfile: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
    padding: 14,
    borderRadius: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    marginBottom: 24,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#7c3aed',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    color: '#fff',
    fontWeight: '900',
    fontSize: 18,
  },
  signedInLabel: {
    color: '#a78bfa',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  userEmail: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
    marginTop: 2,
  },
  authButton: {
    height: 48,
    borderRadius: 12,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  authButtonText: {
    color: '#fff',
    fontWeight: '900',
    fontSize: 14,
    letterSpacing: 0.8,
  },
  menuSection: {
    flex: 1,
  },
  sectionLabel: {
    color: '#71717a',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.8,
    marginBottom: 10,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    gap: 12,
  },
  menuIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  menuRowText: {
    flex: 1,
    color: '#e4e4e7',
    fontSize: 14,
    fontWeight: '600',
  },
  countBadge: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  countBadgeText: {
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '700',
  },
  accountActions: {
    marginTop: 18,
    gap: 10,
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.28)',
  },
  signOutText: {
    color: '#f87171',
    fontSize: 14,
    fontWeight: '800',
  },
  deleteAccountLink: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  deleteAccountText: {
    color: '#71717a',
    fontSize: 12,
    textDecorationLine: 'underline',
  },
  footer: {
    marginTop: 28,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
  },
  legalLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 6,
  },
  legalFooterText: {
    color: '#a1a1aa',
    fontSize: 12,
    fontWeight: '600',
  },
  legalFooterDot: {
    color: '#52525b',
    fontSize: 12,
  },
  version: {
    color: '#52525b',
    fontSize: 11,
    fontWeight: '600',
  },
});
