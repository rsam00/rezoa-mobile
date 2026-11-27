# Add project specific ProGuard rules here.

# react-native-reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# react-native-mmkv & Nitro Modules
-keep class com.margelo.nitro.** { *; }
-keep class com.mrousavy.mmkv.** { *; }
-keep class com.tencent.mmkv.** { *; }

# react-native-track-player & ExoPlayer / Media3
-keep class com.doublesymmetry.trackplayer.** { *; }
-keep class com.doublesymmetry.kotlinaudio.** { *; }

# expo-secure-store
-keep class expo.modules.securestore.** { *; }
