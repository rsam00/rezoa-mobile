import React from 'react';
import { DimensionValue, StyleSheet, View } from 'react-native';
import { BannerAd, BannerAdSize, TestIds } from 'react-native-google-mobile-ads';

const PROD_DEFAULT_BANNER_ID =
  process.env.EXPO_PUBLIC_ADMOB_BANNER_UNIT_ID || TestIds.ADAPTIVE_BANNER;

export default function AdBanner({
  type = 'inline',
  height,
  width,
  unitId,
}: {
  type?: 'inline' | 'banner';
  height?: DimensionValue;
  width?: DimensionValue;
  unitId?: string;
}) {
  // Always use Google's Test ID in development to prevent AdMob policy violations
  const adUnitId = __DEV__ ? TestIds.ADAPTIVE_BANNER : (unitId || PROD_DEFAULT_BANNER_ID);

  return (
    <View
      style={[
        styles.container,
        type === 'banner' ? styles.banner : styles.inline,
        height ? { height } : {},
        width ? { width } : {},
      ]}
    >
      <BannerAd
        unitId={adUnitId}
        size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
        requestOptions={{
          requestNonPersonalizedAdsOnly: true,
        }}
        onAdFailedToLoad={(error) => {
          console.warn('[AdBanner] Failed to load ad:', error);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.2)',
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  inline: {
    height: 80,
  },
  banner: {
    height: 50,
  },
});
