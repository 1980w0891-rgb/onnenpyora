/* ============================================================================
 * Onnenpyörä — Web Audio Sound Effects Module (window.WheelAudio)
 * Zero-dependency classic browser script (compatible with HTTP and file://).
 * Warm wooden/brass acoustic synthesis with master bus compression.
 * ============================================================================ */
(function (global) {
  'use strict';

  var DEFAULT_VOLUME = 0.72;
  var MIN_TICK_INTERVAL_SEC = 0.018; // ~18ms minimum spacing between rapid ticks

  var ctx = null;
  var busGain = null;
  var compressor = null;
  var masterGain = null;

  var whiteNoiseBuffer = null;
  var pinkNoiseBuffer = null;

  var muted = false;
  var volume = DEFAULT_VOLUME;
  var lastTickAudioTime = -1;
  var lastTickWallTime = 0;

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function getAudioContextCtor() {
    if (!global) return null;
    return global.AudioContext || global.webkitAudioContext || null;
  }

  function getEffectiveGain() {
    return muted ? 0 : volume;
  }

  function applyMasterGain(immediate) {
    if (!ctx || !masterGain) return;
    try {
      var target = getEffectiveGain();
      var now = ctx.currentTime;
      var param = masterGain.gain;
      if (typeof param.cancelScheduledValues === 'function') {
        param.cancelScheduledValues(now);
      }
      if (immediate || typeof param.setTargetAtTime !== 'function') {
        if (typeof param.setValueAtTime === 'function') {
          param.setValueAtTime(target, now);
        } else {
          param.value = target;
        }
      } else {
        param.setTargetAtTime(target, now, 0.014);
      }
    } catch (_) {
      // Never throw on audio parameter updates
    }
  }

  function buildNoiseBuffers(audioCtx) {
    try {
      var sampleRate = audioCtx.sampleRate || 44100;

      // Short crisp white noise buffer (0.2s) for mechanical wood/brass transients
      var whiteLen = Math.max(1, Math.floor(sampleRate * 0.2));
      var wBuf = audioCtx.createBuffer(1, whiteLen, sampleRate);
      var wData = wBuf.getChannelData(0);
      for (var i = 0; i < whiteLen; i++) {
        wData[i] = Math.random() * 2 - 1;
      }
      whiteNoiseBuffer = wBuf;

      // Warm pink noise buffer (1.8s) using Paul Kellet's filter for whoosh & applause swell
      var pinkLen = Math.max(1, Math.floor(sampleRate * 1.8));
      var pBuf = audioCtx.createBuffer(1, pinkLen, sampleRate);
      var pData = pBuf.getChannelData(0);
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (var j = 0; j < pinkLen; j++) {
        var white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        var pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
        pData[j] = clamp(pink, -1, 1);
      }
      pinkNoiseBuffer = pBuf;
    } catch (_) {
      whiteNoiseBuffer = null;
      pinkNoiseBuffer = null;
    }
  }

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'closed') {
        ctx = null;
        busGain = null;
        compressor = null;
        masterGain = null;
        whiteNoiseBuffer = null;
        pinkNoiseBuffer = null;
      } else {
        return ctx;
      }
    }

    var Ctor = getAudioContextCtor();
    if (!Ctor) return null;

    try {
      ctx = new Ctor();
      busGain = ctx.createGain();
      busGain.gain.value = 1.0;

      // Gentle bus compressor/limiter prevents clipping on rapid ticks & fanfare swells
      if (typeof ctx.createDynamicsCompressor === 'function') {
        compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -11;
        compressor.knee.value = 14;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.14;
      } else {
        compressor = null;
      }

      masterGain = ctx.createGain();
      masterGain.gain.value = getEffectiveGain();

      if (compressor) {
        busGain.connect(compressor);
        compressor.connect(masterGain);
      } else {
        busGain.connect(masterGain);
      }
      masterGain.connect(ctx.destination);

      buildNoiseBuffers(ctx);
      return ctx;
    } catch (_) {
      ctx = null;
      busGain = null;
      compressor = null;
      masterGain = null;
      return null;
    }
  }

  function resumeQuietly(audioCtx) {
    if (!audioCtx || typeof audioCtx.resume !== 'function') return;
    try {
      var res = audioCtx.resume();
      if (res && typeof res.catch === 'function') {
        res.catch(function () {});
      }
    } catch (_) {
      // Ignore autoplay policy rejections
    }
  }

  /**
   * Returns a live, running AudioContext ready for synthesis, or null if
   * muted, zero-volume, unavailable, or suspended.
   */
  function getPlayableContext() {
    if (muted || volume <= 0) return null;
    var audioCtx = ensureContext();
    if (!audioCtx) return null;
    if (audioCtx.state === 'suspended') {
      resumeQuietly(audioCtx);
      return null;
    }
    if (audioCtx.state !== 'running') {
      return null;
    }
    return audioCtx;
  }

  function getWallTimeMs() {
    if (global && global.performance && typeof global.performance.now === 'function') {
      return global.performance.now();
    }
    return Date.now();
  }

  // --------------------------------------------------------------------------
  // Synthesis helpers
  // --------------------------------------------------------------------------

  function scheduleNoiseBurst(audioCtx, buffer, startTime, duration, filterType, freqStart, freqEnd, q, peakGain, attackTime) {
    if (!buffer || !busGain) return;
    var src = audioCtx.createBufferSource();
    src.buffer = buffer;

    var filter = audioCtx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(40, freqStart), startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startTime + duration);
    }

    var env = audioCtx.createGain();
    var atk = Math.min(attackTime || 0.002, duration * 0.45);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), startTime + atk);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(busGain);

    var maxOffset = Math.max(0, buffer.duration - duration - 0.01);
    var offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
    src.start(startTime, offset, duration + 0.015);
    src.stop(startTime + duration + 0.02);
  }

  function scheduleWoodyClick(audioCtx, startTime, baseFreq, gainScale, decaySec) {
    // 1. Warm woody body resonance (pitched triangle drop)
    var bodyOsc = audioCtx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(baseFreq, startTime);
    bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(90, baseFreq * 0.38), startTime + 0.022);

    var bodyFilter = audioCtx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.setValueAtTime(baseFreq * 3.1, startTime);
    bodyFilter.Q.value = 1.4;

    var bodyEnv = audioCtx.createGain();
    bodyEnv.gain.setValueAtTime(0.0001, startTime);
    bodyEnv.gain.linearRampToValueAtTime(0.42 * gainScale, startTime + 0.0015);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec);

    bodyOsc.connect(bodyFilter);
    bodyFilter.connect(bodyEnv);
    bodyEnv.connect(busGain);

    bodyOsc.start(startTime);
    bodyOsc.stop(startTime + decaySec + 0.01);

    // 2. Subtle crafted-brass harmonic overtone ping
    var brassOsc = audioCtx.createOscillator();
    brassOsc.type = 'sine';
    var brassFreq = baseFreq * 2.85;
    brassOsc.frequency.setValueAtTime(brassFreq, startTime);
    brassOsc.frequency.exponentialRampToValueAtTime(brassFreq * 0.92, startTime + decaySec * 0.8);

    var brassEnv = audioCtx.createGain();
    brassEnv.gain.setValueAtTime(0.0001, startTime);
    brassEnv.gain.linearRampToValueAtTime(0.11 * gainScale, startTime + 0.0012);
    brassEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec * 0.72);

    brassOsc.connect(brassEnv);
    brassEnv.connect(busGain);

    brassOsc.start(startTime);
    brassOsc.stop(startTime + decaySec + 0.01);

    // 3. Crisp physical flapper transient
    scheduleNoiseBurst(
      audioCtx,
      whiteNoiseBuffer,
      startTime,
      0.014,
      'bandpass',
      clamp(baseFreq * 3.2, 1200, 4200),
      clamp(baseFreq * 2.1, 900, 3000),
      2.1,
      0.22 * gainScale,
      0.001
    );
  }

  /**
   * Schedules a warm marimba-brass hybrid note for the celebratory fanfare.
   */
  function scheduleFanfareVoice(audioCtx, freq, startTime, duration, level) {
    // Layer A: Warm woody marimba/mallet core
    var malletOsc = audioCtx.createOscillator();
    malletOsc.type = 'triangle';
    malletOsc.frequency.setValueAtTime(freq, startTime);

    var malletEnv = audioCtx.createGain();
    malletEnv.gain.setValueAtTime(0.0001, startTime);
    malletEnv.gain.linearRampToValueAtTime(level * 0.72, startTime + 0.008);
    malletEnv.gain.exponentialRampToValueAtTime(Math.max(0.0001, level * 0.16), startTime + Math.min(0.18, duration * 0.4));
    malletEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    malletOsc.connect(malletEnv);
    malletEnv.connect(busGain);
    malletOsc.start(startTime);
    malletOsc.stop(startTime + duration + 0.02);

    // Layer B: Subtle warm brassy sawtooth bloom (softly low-pass sculpted)
    var brassOsc = audioCtx.createOscillator();
    brassOsc.type = 'sawtooth';
    brassOsc.frequency.setValueAtTime(freq * 1.0015, startTime); // tiny chorus warmth

    var brassFilter = audioCtx.createBiquadFilter();
    brassFilter.type = 'lowpass';
    brassFilter.Q.value = 1.1;
    brassFilter.frequency.setValueAtTime(freq * 1.6, startTime);
    brassFilter.frequency.exponentialRampToValueAtTime(Math.min(4800, freq * 3.4), startTime + 0.055);
    brassFilter.frequency.exponentialRampToValueAtTime(Math.max(600, freq * 1.9), startTime + duration);

    var brassEnv = audioCtx.createGain();
    brassEnv.gain.setValueAtTime(0.0001, startTime);
    brassEnv.gain.linearRampToValueAtTime(level * 0.34, startTime + 0.028);
    brassEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    brassOsc.connect(brassFilter);
    brassFilter.connect(brassEnv);
    brassEnv.connect(busGain);
    brassOsc.start(startTime);
    brassOsc.stop(startTime + duration + 0.02);

    // Layer C: Gentle mallet wood-bar attack overtone (4th harmonic tap)
    var overtoneOsc = audioCtx.createOscillator();
    overtoneOsc.type = 'sine';
    overtoneOsc.frequency.setValueAtTime(freq * 3.98, startTime);

    var overtoneEnv = audioCtx.createGain();
    overtoneEnv.gain.setValueAtTime(0.0001, startTime);
    overtoneEnv.gain.linearRampToValueAtTime(level * 0.11, startTime + 0.004);
    overtoneEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.055);

    overtoneOsc.connect(overtoneEnv);
    overtoneEnv.connect(busGain);
    overtoneOsc.start(startTime);
    overtoneOsc.stop(startTime + 0.07);
  }

  /**
   * Schedules a delicate sparkle bell chime harmonic.
   */
  function scheduleSparkleBell(audioCtx, freq, startTime, duration, level) {
    var fundamental = audioCtx.createOscillator();
    fundamental.type = 'sine';
    fundamental.frequency.setValueAtTime(freq, startTime);

    var env1 = audioCtx.createGain();
    env1.gain.setValueAtTime(0.0001, startTime);
    env1.gain.linearRampToValueAtTime(level, startTime + 0.006);
    env1.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    fundamental.connect(env1);
    env1.connect(busGain);
    fundamental.start(startTime);
    fundamental.stop(startTime + duration + 0.02);

    // Soft bell partial (2.756x inharmonic celesta shimmer, kept very subtle)
    var partial = audioCtx.createOscillator();
    partial.type = 'sine';
    partial.frequency.setValueAtTime(freq * 2.0, startTime);

    var env2 = audioCtx.createGain();
    env2.gain.setValueAtTime(0.0001, startTime);
    env2.gain.linearRampToValueAtTime(level * 0.28, startTime + 0.004);
    env2.gain.exponentialRampToValueAtTime(0.0001, startTime + duration * 0.52);

    partial.connect(env2);
    env2.connect(busGain);
    partial.start(startTime);
    partial.stop(startTime + duration * 0.56);
  }

  // --------------------------------------------------------------------------
  // Public API methods
  // --------------------------------------------------------------------------

  function unlock() {
    try {
      var audioCtx = ensureContext();
      if (!audioCtx) return false;
      if (audioCtx.state === 'suspended') {
        resumeQuietly(audioCtx);
      }
      applyMasterGain(true);
      return true;
    } catch (_) {
      return false;
    }
  }

  function setMuted(isNowMuted) {
    muted = Boolean(isNowMuted);
    applyMasterGain(false);
  }

  function isMuted() {
    return muted;
  }

  function setVolume(vol) {
    var num = Number(vol);
    if (!Number.isFinite(num)) return;
    volume = clamp(num, 0, 1);
    applyMasterGain(false);
  }

  function getVolume() {
    return volume;
  }

  /**
   * Tactile launch sound: mechanical ratchet click + warm rising whoosh.
   */
  function playSpinStart() {
    try {
      var audioCtx = getPlayableContext();
      if (!audioCtx) return;

      var now = audioCtx.currentTime;

      // Subtle mechanical ratchet double-click (cock & release)
      scheduleWoodyClick(audioCtx, now, 520, 0.58, 0.036);
      scheduleWoodyClick(audioCtx, now + 0.036, 700, 0.78, 0.044);

      // Warm rising whoosh (bandpass-swept pink noise)
      if (pinkNoiseBuffer) {
        var src = audioCtx.createBufferSource();
        src.buffer = pinkNoiseBuffer;

        var bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 1.5;
        bp.frequency.setValueAtTime(240, now + 0.01);
        bp.frequency.exponentialRampToValueAtTime(1420, now + 0.24);
        bp.frequency.exponentialRampToValueAtTime(620, now + 0.46);

        var whooshEnv = audioCtx.createGain();
        whooshEnv.gain.setValueAtTime(0.0001, now + 0.01);
        whooshEnv.gain.linearRampToValueAtTime(0.32, now + 0.14);
        whooshEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);

        src.connect(bp);
        bp.connect(whooshEnv);
        whooshEnv.connect(busGain);
        src.start(now + 0.01, 0, 0.5);
        src.stop(now + 0.52);
      }

      // Warm weighted tonal momentum glide underneath the whoosh
      var glideOsc = audioCtx.createOscillator();
      glideOsc.type = 'triangle';
      glideOsc.frequency.setValueAtTime(165, now + 0.015);
      glideOsc.frequency.exponentialRampToValueAtTime(370, now + 0.24);

      var glideFilter = audioCtx.createBiquadFilter();
      glideFilter.type = 'lowpass';
      glideFilter.frequency.setValueAtTime(740, now + 0.015);

      var glideEnv = audioCtx.createGain();
      glideEnv.gain.setValueAtTime(0.0001, now + 0.015);
      glideEnv.gain.linearRampToValueAtTime(0.13, now + 0.08);
      glideEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.30);

      glideOsc.connect(glideFilter);
      glideFilter.connect(glideEnv);
      glideEnv.connect(busGain);
      glideOsc.start(now + 0.015);
      glideOsc.stop(now + 0.32);
    } catch (_) {
      // Safe no-op
    }
  }

  /**
   * Crisp wooden/brass peg click modulated by speedNorm (0..1) with subtle
   * organic pitch/gain randomization and minimum ~18ms interval throttling.
   */
  function playTick(speedNorm) {
    try {
      var audioCtx = getPlayableContext();
      if (!audioCtx) return;

      var now = audioCtx.currentTime;
      var wallNow = getWallTimeMs();

      // Guard against ultra-fast overlapping ticks (<18ms apart)
      if (lastTickAudioTime >= 0 && (now - lastTickAudioTime) < MIN_TICK_INTERVAL_SEC) {
        if ((wallNow - lastTickWallTime) < MIN_TICK_INTERVAL_SEC * 1000) {
          return;
        }
      }
      lastTickAudioTime = now;
      lastTickWallTime = wallNow;

      var s = Number.isFinite(Number(speedNorm)) ? clamp(Number(speedNorm), 0, 1) : 0.5;

      // Subtle organic jitter so rapid ticks sound handcrafted and physical
      var pitchJitter = 1 + (Math.random() - 0.5) * 0.075;
      var gainJitter = 0.90 + Math.random() * 0.18;

      // Higher speed -> slightly brighter, tighter, slightly lighter so rapid streams stay smooth
      // Lower speed -> deeper, warmer woody body with suspenseful presence
      var baseFreq = (540 + s * 340) * pitchJitter;
      var decaySec = 0.056 - s * 0.022; // 56ms when slow -> 34ms when fast
      var gainScale = (0.86 - s * 0.16) * gainJitter;

      scheduleWoodyClick(audioCtx, now, baseFreq, gainScale, decaySec);
    } catch (_) {
      // Safe no-op
    }
  }

  /**
   * Joyful, warm celebratory fanfare (~1.4s):
   * F Major 9 marimba-brass arpeggio + warm chord bloom + sparkle bells + soft applause shimmer.
   */
  function playWinFanfare() {
    try {
      var audioCtx = getPlayableContext();
      if (!audioCtx) return;

      var now = audioCtx.currentTime;

      // 1. Warm bass foundation (F3 -> F3+C4 bloom)
      var bassNotes = [
        { freq: 174.61, start: 0.00, dur: 0.34, level: 0.17 }, // F3
        { freq: 174.61, start: 0.38, dur: 0.96, level: 0.22 }, // F3 resolve
        { freq: 261.63, start: 0.39, dur: 0.92, level: 0.14 }  // C4 warmth
      ];
      for (var b = 0; b < bassNotes.length; b++) {
        var bn = bassNotes[b];
        var bOsc = audioCtx.createOscillator();
        bOsc.type = 'triangle';
        bOsc.frequency.setValueAtTime(bn.freq, now + bn.start);

        var bLP = audioCtx.createBiquadFilter();
        bLP.type = 'lowpass';
        bLP.frequency.setValueAtTime(520, now + bn.start);

        var bEnv = audioCtx.createGain();
        bEnv.gain.setValueAtTime(0.0001, now + bn.start);
        bEnv.gain.linearRampToValueAtTime(bn.level, now + bn.start + 0.025);
        bEnv.gain.exponentialRampToValueAtTime(0.0001, now + bn.start + bn.dur);

        bOsc.connect(bLP);
        bLP.connect(bEnv);
        bEnv.connect(busGain);
        bOsc.start(now + bn.start);
        bOsc.stop(now + bn.start + bn.dur + 0.03);
      }

      // 2. Rising F Major 9 arpeggio (F4, A4, C5, E5, G5)
      var arp = [
        { freq: 349.23, offset: 0.00,  dur: 0.32, level: 0.22 }, // F4
        { freq: 440.00, offset: 0.072, dur: 0.32, level: 0.23 }, // A4
        { freq: 523.25, offset: 0.144, dur: 0.34, level: 0.24 }, // C5
        { freq: 659.25, offset: 0.216, dur: 0.38, level: 0.23 }, // E5
        { freq: 783.99, offset: 0.288, dur: 0.44, level: 0.21 }  // G5 (9th)
      ];
      for (var a = 0; a < arp.length; a++) {
        scheduleFanfareVoice(audioCtx, arp[a].freq, now + arp[a].offset, arp[a].dur, arp[a].level);
      }

      // 3. Lush Fmaj9 celebratory chord bloom at t = 0.38s -> ~1.36s
      var chord = [
        { freq: 349.23, offset: 0.38, dur: 0.96, level: 0.19 }, // F4
        { freq: 440.00, offset: 0.39, dur: 0.95, level: 0.17 }, // A4
        { freq: 523.25, offset: 0.40, dur: 0.94, level: 0.17 }, // C5
        { freq: 659.25, offset: 0.41, dur: 0.93, level: 0.15 }, // E5
        { freq: 783.99, offset: 0.42, dur: 0.92, level: 0.14 }, // G5 (9th)
        { freq: 880.00, offset: 0.44, dur: 0.90, level: 0.12 }  // A5 top glow
      ];
      for (var c = 0; c < chord.length; c++) {
        scheduleFanfareVoice(audioCtx, chord[c].freq, now + chord[c].offset, chord[c].dur, chord[c].level);
      }

      // 4. Gentle sparkle bell harmonics (tasteful golden shimmer)
      var sparkles = [
        { freq: 1046.50, offset: 0.44, dur: 0.55, level: 0.070 }, // C6
        { freq: 1318.51, offset: 0.56, dur: 0.52, level: 0.055 }, // E6
        { freq: 1567.98, offset: 0.68, dur: 0.54, level: 0.048 }, // G6
        { freq: 1760.00, offset: 0.80, dur: 0.56, level: 0.042 }, // A6 (soft)
        { freq: 1318.51, offset: 0.93, dur: 0.45, level: 0.036 }  // E6 echo
      ];
      for (var s = 0; s < sparkles.length; s++) {
        scheduleSparkleBell(audioCtx, sparkles[s].freq, now + sparkles[s].offset, sparkles[s].dur, sparkles[s].level);
      }

      // 5. Soft applause & warm shimmer swell (t = 0.34s -> 1.40s)
      if (pinkNoiseBuffer) {
        // Warm crowd-like body swell
        var bodySrc = audioCtx.createBufferSource();
        bodySrc.buffer = pinkNoiseBuffer;

        var bodyFilter = audioCtx.createBiquadFilter();
        bodyFilter.type = 'bandpass';
        bodyFilter.Q.value = 0.85;
        bodyFilter.frequency.setValueAtTime(1050, now + 0.34);
        bodyFilter.frequency.linearRampToValueAtTime(1450, now + 0.78);
        bodyFilter.frequency.linearRampToValueAtTime(920, now + 1.38);

        var bodyEnv = audioCtx.createGain();
        bodyEnv.gain.setValueAtTime(0.0001, now + 0.34);
        bodyEnv.gain.linearRampToValueAtTime(0.11, now + 0.64);
        bodyEnv.gain.exponentialRampToValueAtTime(0.0001, now + 1.40);

        bodySrc.connect(bodyFilter);
        bodyFilter.connect(bodyEnv);
        bodyEnv.connect(busGain);
        bodySrc.start(now + 0.34, 0, 1.08);
        bodySrc.stop(now + 1.42);

        // Airy golden shimmer layer
        var airSrc = audioCtx.createBufferSource();
        airSrc.buffer = pinkNoiseBuffer;

        var airFilter = audioCtx.createBiquadFilter();
        airFilter.type = 'bandpass';
        airFilter.Q.value = 1.5;
        airFilter.frequency.setValueAtTime(2500, now + 0.38);
        airFilter.frequency.exponentialRampToValueAtTime(3800, now + 0.82);
        airFilter.frequency.exponentialRampToValueAtTime(2100, now + 1.38);

        var airEnv = audioCtx.createGain();
        airEnv.gain.setValueAtTime(0.0001, now + 0.38);
        airEnv.gain.linearRampToValueAtTime(0.065, now + 0.68);
        airEnv.gain.exponentialRampToValueAtTime(0.0001, now + 1.38);

        airSrc.connect(airFilter);
        airFilter.connect(airEnv);
        airEnv.connect(busGain);
        airSrc.start(now + 0.38, 0.25, 1.02);
        airSrc.stop(now + 1.42);

        // Subtle dappled hand-clap texture ripples inside the applause swell
        var clapOffsets = [0.42, 0.50, 0.57, 0.65, 0.72, 0.81, 0.90, 1.01];
        for (var k = 0; k < clapOffsets.length; k++) {
          var tClap = now + clapOffsets[k] + (Math.random() - 0.5) * 0.018;
          var clapFreq = 1250 + Math.random() * 750;
          var clapAmp = 0.045 * (1 - Math.abs(k - 3.5) / 5.5);
          scheduleNoiseBurst(audioCtx, whiteNoiseBuffer, tClap, 0.036, 'bandpass', clapFreq, clapFreq * 0.8, 1.8, clapAmp, 0.004);
        }
      }
    } catch (_) {
      // Safe no-op
    }
  }

  /**
   * Subtle soft tactile click for UI buttons.
   */
  function playUiClick() {
    try {
      var audioCtx = getPlayableContext();
      if (!audioCtx) return;

      var now = audioCtx.currentTime;
      var jitter = 1 + (Math.random() - 0.5) * 0.05;

      var osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(760 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(340 * jitter, now + 0.018);

      var env = audioCtx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.16, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.024);

      osc.connect(env);
      env.connect(busGain);
      osc.start(now);
      osc.stop(now + 0.03);

      scheduleNoiseBurst(audioCtx, whiteNoiseBuffer, now, 0.009, 'bandpass', 2400 * jitter, 1800 * jitter, 2.0, 0.06, 0.001);
    } catch (_) {
      // Safe no-op
    }
  }

  /**
   * Cheerful gentle 2-note chime when a participant's photo is uploaded.
   */
  function playPhotoAdded() {
    try {
      var audioCtx = getPlayableContext();
      if (!audioCtx) return;

      var now = audioCtx.currentTime;
      // Friendly ascending fifth (C5 -> G5) in the warm Fmaj9 sonic family
      var notes = [
        { freq: 523.25, offset: 0.00,  dur: 0.28, level: 0.19 }, // C5
        { freq: 783.99, offset: 0.095, dur: 0.42, level: 0.21 }  // G5
      ];

      for (var i = 0; i < notes.length; i++) {
        var n = notes[i];
        var t0 = now + n.offset;

        // Warm pure bell fundamental
        var osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, t0);

        var env = audioCtx.createGain();
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(n.level, t0 + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);

        osc.connect(env);
        env.connect(busGain);
        osc.start(t0);
        osc.stop(t0 + n.dur + 0.02);

        // Gentle octave harmonic sparkle
        var harm = audioCtx.createOscillator();
        harm.type = 'sine';
        harm.frequency.setValueAtTime(n.freq * 2, t0);

        var hEnv = audioCtx.createGain();
        hEnv.gain.setValueAtTime(0.0001, t0);
        hEnv.gain.linearRampToValueAtTime(n.level * 0.22, t0 + 0.005);
        hEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur * 0.5);

        harm.connect(hEnv);
        hEnv.connect(busGain);
        harm.start(t0);
        harm.stop(t0 + n.dur * 0.55);
      }
    } catch (_) {
      // Safe no-op
    }
  }

  global.WheelAudio = {
    unlock: unlock,
    setMuted: setMuted,
    isMuted: isMuted,
    setVolume: setVolume,
    getVolume: getVolume,
    playSpinStart: playSpinStart,
    playTick: playTick,
    playWinFanfare: playWinFanfare,
    playUiClick: playUiClick,
    playPhotoAdded: playPhotoAdded
  };
})(typeof window !== 'undefined' ? window : globalThis);
