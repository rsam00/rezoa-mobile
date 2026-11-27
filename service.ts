import TrackPlayer, { Event, State } from 'react-native-track-player';

let wasPlayingBeforeDuck = false;

module.exports = async function () {
  TrackPlayer.addEventListener(Event.RemotePlay, () => TrackPlayer.play());
  TrackPlayer.addEventListener(Event.RemotePause, () => TrackPlayer.pause());
  TrackPlayer.addEventListener(Event.RemoteStop, () => TrackPlayer.stop());

  // Handle audio focus changes (incoming phone calls, GPS prompts, other media apps)
  TrackPlayer.addEventListener(Event.RemoteDuck, async (event) => {
    if (event.permanent) {
      wasPlayingBeforeDuck = false;
      await TrackPlayer.pause();
      return;
    }

    if (event.paused) {
      const playback = await TrackPlayer.getPlaybackState();
      const state = (playback as any)?.state ?? playback;
      wasPlayingBeforeDuck = state === State.Playing || state === State.Buffering;
      await TrackPlayer.pause();
    } else if (wasPlayingBeforeDuck) {
      wasPlayingBeforeDuck = false;
      await TrackPlayer.setVolume(1.0);
      await TrackPlayer.play();
    } else {
      await TrackPlayer.setVolume(1.0);
    }
  });
};
