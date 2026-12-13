const AudioController = (() => {
  let context, master, sfx, bgm, music;
  let roundActive = false;
  // Keep the music behind the quiz tones even at maximum music volume.
  const musicLevel = () => preferences.bgmEnabled ? 0.35 * preferences.bgmVolume / 100 : 0;
  let preferences = { masterVolume: 80, masterMuted: false, sfxEnabled: true, bgmEnabled: false, bgmVolume: 50 };

  function apply() {
    if (!context) return;
    const now = context.currentTime;
    function gain(node, value) {
      node.gain.cancelScheduledValues(now);
      node.gain.setTargetAtTime(value, now, 0.01);
    }
    gain(master, preferences.masterMuted ? 0 : preferences.masterVolume / 100);
    gain(sfx, preferences.sfxEnabled ? 1 : 0);
    gain(bgm, musicLevel());
  }
  function unlock() {
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      if (!context) {
        context = new Context();
        master = context.createGain();
        sfx = context.createGain();
        bgm = context.createGain();
        sfx.connect(master);
        bgm.connect(master);
        master.connect(context.destination);
        master.gain.value = preferences.masterMuted ? 0 : preferences.masterVolume / 100;
        sfx.gain.value = preferences.sfxEnabled ? 1 : 0;
        bgm.gain.value = musicLevel();
      }
      if (context.state !== 'running') context.resume().catch(() => {});
      syncMusic();
    } catch { /* Audio support must never block play. */ }
  }
  function syncMusic() {
    if (!roundActive || !preferences.bgmEnabled || preferences.masterMuted ||
        !preferences.masterVolume || !preferences.bgmVolume || window.document?.hidden) {
      music?.pause();
      return;
    }
    if (!context) return;
    try {
      if (!music) {
        const track = new window.Audio();
        track.loop = true;
        track.preload = 'none';
        context.createMediaElementSource(track).connect(bgm);
        track.src = 'sunset-walk.mp3';
        music = track;
      }
      if (music.paused) music.play().catch(() => {
        // Autoplay restrictions or a failed download must not interrupt gameplay.
      });
    } catch { /* Browsers without media graph support can still play the quiz. */ }
  }

  window.document?.addEventListener('visibilitychange', syncMusic);

  function note(from, to, duration, type, level, delay = 0, lowpass = false) {
    if (!context || context.state !== 'running' || preferences.masterMuted ||
        !preferences.sfxEnabled || preferences.masterVolume <= 0) return;
    const start = context.currentTime + delay;
    const end = start + duration;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, end);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.linearRampToValueAtTime(level, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, end);
    let filter;
    if (lowpass) {
      filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 850;
      oscillator.connect(filter).connect(envelope);
    } else {
      oscillator.connect(envelope);
    }
    envelope.connect(sfx);
    oscillator.onended = () => { oscillator.disconnect(); filter?.disconnect(); envelope.disconnect(); };
    oscillator.start(start);
    oscillator.stop(end);
  }
  return {
    unlock,
    configure(value) { preferences = value; apply(); syncMusic(); },
    setRoundActive(active) {
      roundActive = active;
      syncMusic();
      if (!active && music && music.readyState > 0) music.currentTime = 0;
    },
    correct: () => note(440, 660, 0.18, 'triangle', 0.13),
    wrong: () => note(180, 140, 0.18, 'sawtooth', 0.045),
    fifty: () => note(520, 260, 0.16, 'sine', 0.11, 0, true),
    clue: () => [523.25, 659.25, 783.99].forEach((hz, i) => note(hz, hz, 0.18, 'triangle', 0.07, i * 0.055)),
    tick: () => note(340, 340, 0.065, 'sine', 0.07)
  };
})();
