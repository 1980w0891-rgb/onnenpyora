/*
 * Onnenpyörä — High-DPI Canvas Fortune Wheel & Physics Engine
 * Exposed globally as window.WheelEngine (classic browser script).
 */
(function (global) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var HALF_PI = Math.PI / 2;
  var POINTER_ANGLE = -HALF_PI; // 12 o'clock in standard Canvas coordinates

  var DEFAULT_PALETTE = [
    '#C8553D', // Terracotta
    '#2A7B76', // Nordic teal
    '#D99B26', // Warm ochre
    '#3B5F8A', // Slate blue
    '#8E3B5E'  // Deep berry
  ];

  var CONFETTI_PALETTE = [
    '#D9AD5B', // Brushed brass
    '#C8553D', // Terracotta
    '#2A7B76', // Nordic teal
    '#FAF6F0', // Warm ivory
    '#8E3B5E', // Berry
    '#E8B84B', // Festival gold
    '#3B5F8A'  // Slate blue
  ];

  // Precomputed smooth physical spin profile:
  // Rapid tactile launch followed by a long, weighty deceleration curve with
  // a suspenseful crawl across the final 3-4 pegs.
  var EASE_SAMPLES = 1024;
  var EASE_TABLE = (function buildEaseTable() {
    var table = new Float64Array(EASE_SAMPLES + 1);
    var dt = 1 / EASE_SAMPLES;
    var acc = 0;

    function velocityRaw(t) {
      if (t <= 0 || t >= 1) return 0;
      var launch = 1 - Math.exp(-t / 0.022);
      var decay = Math.pow(1 - t, 1.78);
      return launch * decay;
    }

    table[0] = 0;
    for (var i = 1; i <= EASE_SAMPLES; i++) {
      var t0 = (i - 1) * dt;
      var t1 = i * dt;
      var tm = (t0 + t1) * 0.5;
      // Simpson's rule for smooth integration
      acc += (dt / 6) * (velocityRaw(t0) + 4 * velocityRaw(tm) + velocityRaw(t1));
      table[i] = acc;
    }

    var total = table[EASE_SAMPLES] || 1;
    for (var j = 0; j <= EASE_SAMPLES; j++) {
      table[j] /= total;
    }
    table[EASE_SAMPLES] = 1;
    return table;
  })();

  function sampleEase(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    var scaled = t * EASE_SAMPLES;
    var idx = Math.floor(scaled);
    if (idx >= EASE_SAMPLES) return 1;
    var frac = scaled - idx;
    return EASE_TABLE[idx] + (EASE_TABLE[idx + 1] - EASE_TABLE[idx]) * frac;
  }

  function normalizeAngle(rad) {
    var r = rad % TWO_PI;
    return r < 0 ? r + TWO_PI : r;
  }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function secureRandom() {
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      var buf = new Uint32Array(1);
      global.crypto.getRandomValues(buf);
      return buf[0] / 4294967296;
    }
    return Math.random();
  }

  function secureRandomInt(maxExclusive) {
    if (maxExclusive <= 1) return 0;
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      var limit = Math.floor(4294967296 / maxExclusive) * maxExclusive;
      var buf = new Uint32Array(1);
      var x;
      do {
        global.crypto.getRandomValues(buf);
        x = buf[0];
      } while (x >= limit);
      return x % maxExclusive;
    }
    return Math.floor(Math.random() * maxExclusive);
  }

  function hexToRgb(hex) {
    if (typeof hex !== 'string') return { r: 140, g: 95, b: 65 };
    var clean = hex.trim().replace(/^#/, '');
    if (clean.length === 3) {
      clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    }
    if (clean.length !== 6) return { r: 140, g: 95, b: 65 };
    var n = parseInt(clean, 16);
    if (isNaN(n)) return { r: 140, g: 95, b: 65 };
    return {
      r: (n >> 16) & 255,
      g: (n >> 8) & 255,
      b: n & 255
    };
  }

  function adjustColor(hex, amount) {
    var c = hexToRgb(hex);
    var r = clamp(Math.round(c.r + amount), 0, 255);
    var g = clamp(Math.round(c.g + amount), 0, 255);
    var b = clamp(Math.round(c.b + amount), 0, 255);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function relativeLuminance(hex) {
    var c = hexToRgb(hex);
    function lin(v) {
      var s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }

  function getInitials(name) {
    var str = String(name || '').trim();
    if (!str) return '?';
    var parts = str.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    }
    return str.slice(0, 2).toUpperCase();
  }

  function WheelEngine(canvas, options) {
    if (!canvas || typeof canvas.getContext !== 'function') {
      throw new Error('WheelEngine requires a valid HTMLCanvasElement.');
    }

    var opts = options || {};

    this._canvas = canvas;
    this._ctx = canvas.getContext('2d');
    this._onTick = typeof opts.onTick === 'function' ? opts.onTick : null;
    this._onSpinStart = typeof opts.onSpinStart === 'function' ? opts.onSpinStart : null;
    this._onSpinEnd = typeof opts.onSpinEnd === 'function' ? opts.onSpinEnd : null;
    this._onCanvasClick = typeof opts.onCanvasClick === 'function' ? opts.onCanvasClick : null;
    this._onHubClick = typeof opts.onHubClick === 'function' ? opts.onHubClick : null;
    this._clickToSpin = opts.clickToSpin !== false;

    this._participants = [];
    this._imageCache = new Map();

    // Layout metrics (CSS pixels)
    this._size = 480;
    this._dpr = Math.min(global.devicePixelRatio || 1, 3);
    this._cx = 240;
    this._cy = 250;
    this._outerRadius = 208;
    this._bezelWidth = 24;
    this._wheelRadius = 184;
    this._hubRadius = 36;

    // Rotation & spin physics state
    this._rotation = 0;
    this._spinning = false;
    this._spinStartTime = 0;
    this._spinDuration = 5200;
    this._spinStartRotation = 0;
    this._spinTotalDelta = 0;
    this._spinTargetWinner = -1;
    this._spinPeakVelocity = 20;
    this._prevRotation = 0;
    this._lastPegIndex = 0;

    // Top flapper spring physics state (angle in radians around top pivot;
    // negative = deflected rightward by clockwise wheel pegs)
    this._pointerAngle = 0;
    this._pointerVel = 0;

    // Visual states
    this._highlightedIndex = null;
    this._highlightStartTime = 0;
    this._hoverZone = 'none'; // 'none' | 'wheel' | 'hub'
    this._confetti = [];

    // Animation loop bookkeeping
    this._rafId = null;
    this._lastFrameTime = 0;
    this._destroyed = false;

    // Motion preference
    this._reducedMotion = false;
    this._motionQuery = null;
    if (typeof global.matchMedia === 'function') {
      this._motionQuery = global.matchMedia('(prefers-reduced-motion: reduce)');
      this._reducedMotion = !!this._motionQuery.matches;
    }

    // Bind handlers
    this._boundTick = this._tick.bind(this);
    this._boundHandleResize = this._handleResizeEvent.bind(this);
    this._boundHandleClick = this._handleCanvasClick.bind(this);
    this._boundHandlePointerMove = this._handlePointerMove.bind(this);
    this._boundHandlePointerLeave = this._handlePointerLeave.bind(this);
    this._boundHandleMotionChange = this._handleMotionChange.bind(this);

    this._setupListeners();

    // Set initial participants & orient segment 0 upright under 12 o'clock
    if (Array.isArray(opts.participants)) {
      this.setParticipants(opts.participants);
    }
    this._resetInitialOrientation();

    this.resize();

    // Redraw once webfonts finish loading so typography uses Fraunces / Plus Jakarta Sans
    if (global.document && global.document.fonts && global.document.fonts.ready) {
      var self = this;
      global.document.fonts.ready.then(function () {
        if (!self._destroyed) {
          self._requestRender();
        }
      });
    }
  }

  WheelEngine.prototype._setupListeners = function () {
    global.addEventListener('resize', this._boundHandleResize);
    this._canvas.addEventListener('click', this._boundHandleClick);
    this._canvas.addEventListener('pointermove', this._boundHandlePointerMove);
    this._canvas.addEventListener('pointerleave', this._boundHandlePointerLeave);

    if (typeof global.ResizeObserver === 'function') {
      var self = this;
      this._resizeObserver = new global.ResizeObserver(function () {
        if (!self._destroyed) {
          self.resize();
        }
      });
      if (this._canvas.parentElement) {
        this._resizeObserver.observe(this._canvas.parentElement);
      } else {
        this._resizeObserver.observe(this._canvas);
      }
    }

    if (this._motionQuery) {
      if (typeof this._motionQuery.addEventListener === 'function') {
        this._motionQuery.addEventListener('change', this._boundHandleMotionChange);
      } else if (typeof this._motionQuery.addListener === 'function') {
        this._motionQuery.addListener(this._boundHandleMotionChange);
      }
    }
  };

  WheelEngine.prototype._handleMotionChange = function (e) {
    this._reducedMotion = !!(e && e.matches);
    if (this._reducedMotion) {
      this._confetti = [];
    }
    this._requestRender();
  };

  WheelEngine.prototype._handleResizeEvent = function () {
    if (!this._destroyed) {
      this.resize();
    }
  };

  WheelEngine.prototype._resetInitialOrientation = function () {
    var count = this._participants.length;
    if (count > 0) {
      var segAngle = TWO_PI / count;
      this._rotation = normalizeAngle(POINTER_ANGLE - segAngle * 0.5);
    } else {
      this._rotation = 0;
    }
    this._prevRotation = this._rotation;
    this._lastPegIndex = this._getPegIndex(this._rotation);
  };

  WheelEngine.prototype._getTotalPegs = function () {
    var count = this._participants.length;
    return count > 0 ? count * 3 : 15;
  };

  WheelEngine.prototype._getPegIndex = function (rotation) {
    var totalPegs = this._getTotalPegs();
    var pegAngle = TWO_PI / totalPegs;
    return Math.floor((rotation - POINTER_ANGLE) / pegAngle);
  };

  /**
   * Computes which segment index is visually directly underneath the 12 o'clock pointer.
   * Segment i occupies wheel-local angles [i * segAngle, (i + 1) * segAngle).
   * Screen angle = wheelLocalAngle + rotation, so wheelLocalAngle = POINTER_ANGLE - rotation.
   */
  WheelEngine.prototype._getSegmentIndexAtRotation = function (rotation) {
    var count = this._participants.length;
    if (count <= 0) return -1;
    var segAngle = TWO_PI / count;
    var localAtPointer = normalizeAngle(POINTER_ANGLE - rotation);
    return Math.floor(localAtPointer / segAngle) % count;
  };

  WheelEngine.prototype.setParticipants = function (participants) {
    var list = Array.isArray(participants) ? participants : [];
    var prevCount = this._participants.length;

    var normalized = [];
    var activeSources = new Set();

    for (var i = 0; i < list.length; i++) {
      var item = list[i] || {};
      var src = typeof item.image === 'string' ? item.image.trim() : '';
      if (src) {
        activeSources.add(src);
      }
      normalized.push({
        id: item.id !== undefined ? item.id : i + 1,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Osallistuja ' + (i + 1),
        color: typeof item.color === 'string' && item.color.trim()
          ? item.color.trim()
          : DEFAULT_PALETTE[i % DEFAULT_PALETTE.length],
        image: src
      });
    }

    this._participants = normalized;

    // Prune unused data URLs from cache to keep memory tight across custom uploads
    this._imageCache.forEach(function (_entry, key) {
      if (key.indexOf('data:') === 0 && !activeSources.has(key)) {
        this._imageCache.delete(key);
      }
    }, this);

    // Preload any new or uncached images
    for (var j = 0; j < normalized.length; j++) {
      if (normalized[j].image) {
        this._ensureImageLoaded(normalized[j].image);
      }
    }

    if (prevCount === 0 && normalized.length > 0 && !this._spinning) {
      this._resetInitialOrientation();
    } else if (this._highlightedIndex !== null && this._highlightedIndex >= normalized.length) {
      this._highlightedIndex = null;
    }

    this._lastPegIndex = this._getPegIndex(this._rotation);
    this._requestRender();
  };

  WheelEngine.prototype._ensureImageLoaded = function (src) {
    if (!src) return null;
    var existing = this._imageCache.get(src);
    if (existing && (existing.status === 'loaded' || existing.status === 'loading')) {
      return existing;
    }

    var self = this;
    var img = new global.Image();
    var entry = { status: 'loading', img: img };
    this._imageCache.set(src, entry);

    img.onload = function () {
      if (self._destroyed) return;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        entry.status = 'loaded';
      } else {
        entry.status = 'error';
      }
      self._requestRender();
    };

    img.onerror = function () {
      if (self._destroyed) return;
      entry.status = 'error';
      self._requestRender();
    };

    img.src = src;

    // Handle synchronous data-URL / browser-cache availability
    if (img.complete && img.naturalWidth > 0) {
      entry.status = 'loaded';
    }

    return entry;
  };

  WheelEngine.prototype.isSpinning = function () {
    return this._spinning;
  };

  WheelEngine.prototype.spin = function () {
    if (this._destroyed || this._spinning || this._participants.length === 0) {
      return false;
    }

    var count = this._participants.length;
    var segAngle = TWO_PI / count;

    // Clear previous winner state
    this._highlightedIndex = null;
    this._confetti = [];

    // 1. Fair uniform winner selection across all participants
    var winnerIndex = secureRandomInt(count);

    // 2. Choose a random resting position inside the winning wedge that avoids
    //    both segment boundary pegs (0, 1) and internal pegs (1/3, 2/3) so the
    //    pointer always settles cleanly and unambiguously inside the winner wedge.
    var pockets = [
      [0.12, 0.28],
      [0.39, 0.61],
      [0.72, 0.88]
    ];
    var totalWidth = 0;
    for (var p = 0; p < pockets.length; p++) {
      totalWidth += pockets[p][1] - pockets[p][0];
    }
    var pick = secureRandom() * totalWidth;
    var u = 0.5;
    for (var q = 0; q < pockets.length; q++) {
      var w = pockets[q][1] - pockets[q][0];
      if (pick <= w || q === pockets.length - 1) {
        u = pockets[q][0] + clamp(pick, 0, w);
        break;
      }
      pick -= w;
    }

    // Desired wheel-local angle to align under POINTER_ANGLE (-PI / 2)
    var targetLocal = (winnerIndex + u) * segAngle;
    var targetMod = normalizeAngle(POINTER_ANGLE - targetLocal);
    var currentMod = normalizeAngle(this._rotation);
    var deltaMod = normalizeAngle(targetMod - currentMod);

    // 5 to 8 full rotations (or 2-3 calm rotations for prefers-reduced-motion)
    var extraTurns = this._reducedMotion
      ? 2 + secureRandomInt(2)
      : 5 + secureRandomInt(4); // 5, 6, 7, or 8

    var totalDelta = extraTurns * TWO_PI + deltaMod;
    var durationMs = this._reducedMotion
      ? 1800 + secureRandom() * 300
      : 4850 + secureRandom() * 900; // 4.85s – 5.75s

    this._spinning = true;
    this._spinStartTime = performance.now();
    this._spinDuration = durationMs;
    this._spinStartRotation = this._rotation;
    this._spinTotalDelta = totalDelta;
    this._spinTargetWinner = winnerIndex;

    // Estimate peak angular velocity (rad/s) for normalized speed scaling in onTick
    var peakNormalizedSlope = (sampleEase(0.08) - sampleEase(0.05)) / 0.03;
    this._spinPeakVelocity = Math.max(8, (totalDelta * peakNormalizedSlope) / (durationMs / 1000));

    this._prevRotation = this._rotation;
    this._lastPegIndex = this._getPegIndex(this._rotation);
    this._updateCursor();

    if (this._onSpinStart) {
      try {
        this._onSpinStart();
      } catch (err) {
        if (global.console && global.console.error) {
          global.console.error('WheelEngine onSpinStart error:', err);
        }
      }
    }

    this._startLoop();
    return true;
  };

  WheelEngine.prototype.highlightWinner = function (index) {
    if (typeof index === 'number' && index >= 0 && index < this._participants.length) {
      this._highlightedIndex = index;
      this._highlightStartTime = performance.now();
      if (!this._reducedMotion) {
        this._startLoop();
      } else {
        this._requestRender();
      }
    }
  };

  WheelEngine.prototype.clearHighlight = function () {
    this._highlightedIndex = null;
    this._requestRender();
  };

  WheelEngine.prototype.resize = function () {
    if (this._destroyed) return;

    var rect = this._canvas.getBoundingClientRect();
    var parentRect = this._canvas.parentElement
      ? this._canvas.parentElement.getBoundingClientRect()
      : null;

    var cssWidth = rect.width;
    var cssHeight = rect.height;

    if (!cssWidth || cssWidth < 40) {
      cssWidth = parentRect && parentRect.width > 40 ? parentRect.width : 480;
    }

    // Pick a clean square dimension; ignore the unstyled HTML default 300x150 ratio
    var cssSize;
    if (cssHeight > 40 && !(cssWidth > 200 && Math.abs(cssHeight - 150) < 2)) {
      cssSize = Math.min(cssWidth, cssHeight);
    } else {
      cssSize = cssWidth;
    }
    cssSize = Math.max(220, Math.round(cssSize));

    var dpr = Math.min(global.devicePixelRatio || 1, 3);
    var targetW = Math.round(cssSize * dpr);
    var targetH = Math.round(cssSize * dpr);

    if (this._canvas.width !== targetW || this._canvas.height !== targetH || this._size !== cssSize || this._dpr !== dpr) {
      this._canvas.width = targetW;
      this._canvas.height = targetH;
      this._size = cssSize;
      this._dpr = dpr;

      // Layout geometry inside the square canvas with room for top pointer & drop shadow
      this._cx = cssSize * 0.5;
      this._cy = cssSize * 0.522;
      this._outerRadius = cssSize * 0.432;
      this._bezelWidth = this._outerRadius * 0.112;
      this._wheelRadius = this._outerRadius - this._bezelWidth;
      this._hubRadius = this._wheelRadius * 0.205;
    }

    this._draw(performance.now());
  };

  WheelEngine.prototype.destroy = function () {
    this._destroyed = true;
    if (this._rafId !== null) {
      global.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    global.removeEventListener('resize', this._boundHandleResize);
    this._canvas.removeEventListener('click', this._boundHandleClick);
    this._canvas.removeEventListener('pointermove', this._boundHandlePointerMove);
    this._canvas.removeEventListener('pointerleave', this._boundHandlePointerLeave);

    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }

    if (this._motionQuery) {
      if (typeof this._motionQuery.removeEventListener === 'function') {
        this._motionQuery.removeEventListener('change', this._boundHandleMotionChange);
      } else if (typeof this._motionQuery.removeListener === 'function') {
        this._motionQuery.removeListener(this._boundHandleMotionChange);
      }
      this._motionQuery = null;
    }

    this._imageCache.clear();
    this._confetti = [];
  };

  WheelEngine.prototype._getPointerCoords = function (evt) {
    var rect = this._canvas.getBoundingClientRect();
    var scaleX = rect.width > 0 ? this._size / rect.width : 1;
    var scaleY = rect.height > 0 ? this._size / rect.height : 1;
    return {
      x: (evt.clientX - rect.left) * scaleX,
      y: (evt.clientY - rect.top) * scaleY
    };
  };

  WheelEngine.prototype._getHitZone = function (x, y) {
    var dx = x - this._cx;
    var dy = y - this._cy;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist <= this._hubRadius * 1.12) return 'hub';
    if (dist <= this._outerRadius) return 'wheel';
    return 'none';
  };

  WheelEngine.prototype._updateCursor = function () {
    var interactive = !this._spinning && this._participants.length > 0 &&
      (this._clickToSpin || this._onCanvasClick || this._onHubClick);
    if (interactive && this._hoverZone !== 'none') {
      this._canvas.style.cursor = 'pointer';
    } else {
      this._canvas.style.cursor = 'default';
    }
  };

  WheelEngine.prototype._handlePointerMove = function (evt) {
    if (this._destroyed) return;
    var pt = this._getPointerCoords(evt);
    var zone = this._getHitZone(pt.x, pt.y);
    if (zone !== this._hoverZone) {
      this._hoverZone = zone;
      this._updateCursor();
      this._requestRender();
    }
  };

  WheelEngine.prototype._handlePointerLeave = function () {
    if (this._destroyed) return;
    if (this._hoverZone !== 'none') {
      this._hoverZone = 'none';
      this._updateCursor();
      this._requestRender();
    }
  };

  WheelEngine.prototype._handleCanvasClick = function (evt) {
    if (this._destroyed) return;
    var pt = this._getPointerCoords(evt);
    var zone = this._getHitZone(pt.x, pt.y);
    if (zone === 'none') return;

    if (zone === 'hub' && this._onHubClick) {
      this._onHubClick();
      return;
    }
    if (this._onCanvasClick) {
      this._onCanvasClick();
      return;
    }
    if (this._clickToSpin && !this._spinning) {
      this.spin();
    }
  };

  WheelEngine.prototype._startLoop = function () {
    if (this._destroyed || this._rafId !== null) return;
    this._lastFrameTime = performance.now();
    this._rafId = global.requestAnimationFrame(this._boundTick);
  };

  WheelEngine.prototype._requestRender = function () {
    if (this._destroyed) return;
    if (this._rafId === null) {
      this._draw(performance.now());
    }
  };

  WheelEngine.prototype._needsAnimation = function () {
    if (this._spinning) return true;
    if (Math.abs(this._pointerAngle) > 0.0015 || Math.abs(this._pointerVel) > 0.006) return true;
    if (this._confetti.length > 0) return true;
    if (this._highlightedIndex !== null && !this._reducedMotion) return true;
    return false;
  };

  WheelEngine.prototype._tick = function (now) {
    if (this._destroyed) return;
    this._rafId = null;

    var dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTime) / 1000));
    this._lastFrameTime = now;

    // 1. Advance wheel rotation
    if (this._spinning) {
      var elapsed = now - this._spinStartTime;
      var t = clamp(elapsed / this._spinDuration, 0, 1);
      var eased = sampleEase(t);

      this._prevRotation = this._rotation;
      this._rotation = this._spinStartRotation + this._spinTotalDelta * eased;

      var deltaAngle = this._rotation - this._prevRotation;
      var angularVelocity = deltaAngle / dt;

      // Detect rim peg crossings at 12 o'clock
      var currentPegIndex = this._getPegIndex(this._rotation);
      if (currentPegIndex > this._lastPegIndex) {
        var crossed = currentPegIndex - this._lastPegIndex;
        this._lastPegIndex = currentPegIndex;

        var speedNorm = clamp(angularVelocity / this._spinPeakVelocity, 0.05, 1);

        // Impulse kicks the hanging pointer tip rightward (negative angle around top pivot)
        var impulse = 9.5 + 17.5 * speedNorm;
        this._pointerVel = Math.max(this._pointerVel - impulse, -28);
        if (this._pointerAngle > -0.14 - 0.24 * speedNorm) {
          this._pointerAngle = Math.min(this._pointerAngle, -(0.11 + 0.16 * speedNorm));
        }

        // Fire synchronized audio/UI tick callback (cap burst to 2 per lagged frame)
        if (this._onTick) {
          var fires = Math.min(crossed, 2);
          for (var f = 0; f < fires; f++) {
            try {
              this._onTick(speedNorm);
            } catch (err) {
              if (global.console && global.console.error) {
                global.console.error('WheelEngine onTick error:', err);
              }
            }
          }
        }
      }

      // Check spin completion
      if (t >= 1) {
        this._rotation = normalizeAngle(this._spinStartRotation + this._spinTotalDelta);
        this._prevRotation = this._rotation;
        this._lastPegIndex = this._getPegIndex(this._rotation);
        this._spinning = false;
        this._updateCursor();

        var resolvedIndex = this._getSegmentIndexAtRotation(this._rotation);
        var winner = resolvedIndex >= 0 ? this._participants[resolvedIndex] : null;

        this.highlightWinner(resolvedIndex);
        if (!this._reducedMotion) {
          this._spawnConfetti();
        }

        if (this._onSpinEnd && winner) {
          try {
            this._onSpinEnd(winner, resolvedIndex);
          } catch (err) {
            if (global.console && global.console.error) {
              global.console.error('WheelEngine onSpinEnd error:', err);
            }
          }
        }
      }
    }

    // 2. Step damped spring physics for the 12 o'clock flapper (4 substeps for stability)
    if (Math.abs(this._pointerAngle) > 0.0005 || Math.abs(this._pointerVel) > 0.002) {
      var subSteps = 4;
      var subDt = dt / subSteps;
      var stiffness = 470;
      var damping = 21;

      for (var s = 0; s < subSteps; s++) {
        var accel = -stiffness * this._pointerAngle - damping * this._pointerVel;
        this._pointerVel += accel * subDt;
        this._pointerAngle += this._pointerVel * subDt;

        // Mechanical stop limits so flapper never over-rotates unnaturally
        if (this._pointerAngle < -0.68) {
          this._pointerAngle = -0.68;
          if (this._pointerVel < 0) this._pointerVel *= -0.18;
        } else if (this._pointerAngle > 0.22) {
          this._pointerAngle = 0.22;
          if (this._pointerVel > 0) this._pointerVel *= -0.25;
        }
      }

      if (!this._spinning && Math.abs(this._pointerAngle) < 0.0015 && Math.abs(this._pointerVel) < 0.006) {
        this._pointerAngle = 0;
        this._pointerVel = 0;
      }
    }

    // 3. Step confetti particles
    if (this._confetti.length > 0) {
      this._updateConfetti(dt);
    }

    // 4. Render frame
    this._draw(now);

    if (this._needsAnimation()) {
      this._rafId = global.requestAnimationFrame(this._boundTick);
    }
  };

  WheelEngine.prototype._spawnConfetti = function () {
    var count = 64;
    var originX = this._cx;
    var originY = this._cy - this._wheelRadius * 0.42;
    var scale = this._size / 480;
    var particles = [];

    for (var i = 0; i < count; i++) {
      // Fan bursts outward in an uplifting festival arc
      var angle = -HALF_PI + (secureRandom() - 0.5) * Math.PI * 1.45;
      var speed = (140 + secureRandom() * 260) * scale;
      var isRibbon = secureRandom() > 0.28;
      particles.push({
        x: originX + (secureRandom() - 0.5) * 34 * scale,
        y: originY + (secureRandom() - 0.5) * 20 * scale,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60 * scale,
        size: (isRibbon ? 6.5 + secureRandom() * 5 : 3.5 + secureRandom() * 3) * scale,
        aspect: isRibbon ? 0.42 + secureRandom() * 0.24 : 1,
        isRibbon: isRibbon,
        color: CONFETTI_PALETTE[i % CONFETTI_PALETTE.length],
        rot: secureRandom() * TWO_PI,
        vRot: (secureRandom() - 0.5) * 11,
        tumble: secureRandom() * TWO_PI,
        vTumble: 5 + secureRandom() * 8,
        life: 0,
        maxLife: 1.9 + secureRandom() * 1.0
      });
    }

    this._confetti = particles;
  };

  WheelEngine.prototype._updateConfetti = function (dt) {
    var gravity = 390 * (this._size / 480);
    var drag = Math.pow(0.28, dt);
    var alive = [];

    for (var i = 0; i < this._confetti.length; i++) {
      var p = this._confetti[i];
      p.life += dt;
      if (p.life >= p.maxLife) continue;

      p.vx *= drag;
      p.vy = p.vy * Math.pow(0.55, dt) + gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
      p.tumble += p.vTumble * dt;

      alive.push(p);
    }

    this._confetti = alive;
  };

  WheelEngine.prototype._draw = function (now) {
    var ctx = this._ctx;
    var size = this._size;
    var dpr = this._dpr;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    // 1. Outer sculpted walnut & brass bezel (stationary frame)
    this._drawOuterBezel(ctx);

    // 2. Rotating wheel segments, portraits, names, and rim pegs
    this._drawWheelBody(ctx, now);

    // 3. Tactile center brass/ivory hub medallion
    this._drawCenterHub(ctx);

    // 4. Sculpted 12 o'clock brass/crimson flapper pointer
    this._drawTopPointer(ctx);

    // 5. Celebratory confetti overlay
    if (this._confetti.length > 0) {
      this._drawConfetti(ctx);
    }
  };

  WheelEngine.prototype._drawOuterBezel = function (ctx) {
    var cx = this._cx;
    var cy = this._cy;
    var outerR = this._outerRadius;
    var wheelR = this._wheelRadius;
    var bezelW = this._bezelWidth;

    ctx.save();

    // Soft ambient shadow beneath wheel assembly
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, TWO_PI);
    ctx.shadowColor = 'rgba(28, 21, 16, 0.28)';
    ctx.shadowBlur = this._size * 0.042;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = this._size * 0.018;
    ctx.fillStyle = '#241A14';
    ctx.fill();
    ctx.restore();

    // Outer brushed brass rim casing
    var outerBrass = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR);
    outerBrass.addColorStop(0, '#E8C57B');
    outerBrass.addColorStop(0.28, '#B88332');
    outerBrass.addColorStop(0.55, '#F0D493');
    outerBrass.addColorStop(0.82, '#8F601E');
    outerBrass.addColorStop(1, '#D6A64E');

    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, TWO_PI);
    ctx.fillStyle = outerBrass;
    ctx.fill();

    // Sculpted deep espresso / walnut wood bezel band
    var woodOuterR = outerR - Math.max(2.2, bezelW * 0.14);
    var woodGrad = ctx.createRadialGradient(
      cx - outerR * 0.22,
      cy - outerR * 0.25,
      wheelR * 0.88,
      cx,
      cy,
      woodOuterR
    );
    woodGrad.addColorStop(0, '#493528');
    woodGrad.addColorStop(0.45, '#2E211A');
    woodGrad.addColorStop(0.85, '#1F1612');
    woodGrad.addColorStop(1, '#17100D');

    ctx.beginPath();
    ctx.arc(cx, cy, woodOuterR, 0, TWO_PI);
    ctx.fillStyle = woodGrad;
    ctx.fill();

    // Subtle inlaid brass pinstripe around the middle of the walnut bezel
    var grooveR = wheelR + bezelW * 0.48;
    ctx.beginPath();
    ctx.arc(cx, cy, grooveR, 0, TWO_PI);
    ctx.strokeStyle = 'rgba(218, 173, 94, 0.34)';
    ctx.lineWidth = Math.max(1, bezelW * 0.055);
    ctx.stroke();

    // Inner chamfered brass collar framing the rotating wheel face
    var innerBrassR = wheelR + Math.max(2.6, bezelW * 0.16);
    var innerBrass = ctx.createLinearGradient(cx - innerBrassR, cy + innerBrassR, cx + innerBrassR, cy - innerBrassR);
    innerBrass.addColorStop(0, '#9B6B23');
    innerBrass.addColorStop(0.45, '#E9C882');
    innerBrass.addColorStop(0.75, '#B47D2C');
    innerBrass.addColorStop(1, '#F2D89B');

    ctx.beginPath();
    ctx.arc(cx, cy, innerBrassR, 0, TWO_PI);
    ctx.fillStyle = innerBrass;
    ctx.fill();

    // Subtle recessed dark seam before the painted wheel face
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR + 0.8, 0, TWO_PI);
    ctx.fillStyle = '#1B1410';
    ctx.fill();
  };

  WheelEngine.prototype._drawWheelBody = function (ctx, now) {
    var cx = this._cx;
    var cy = this._cy;
    var R = this._wheelRadius;
    var participants = this._participants;
    var count = participants.length;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TWO_PI);
    ctx.clip();

    if (count === 0) {
      ctx.fillStyle = '#F2EAE0';
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.restore();
      return;
    }

    var segAngle = TWO_PI / count;
    var pulsePhase = 0;
    if (this._highlightedIndex !== null) {
      pulsePhase = this._reducedMotion
        ? 0.65
        : 0.5 + 0.5 * Math.sin(((now - this._highlightStartTime) / 1000) * 4.4);
    }

    // Rotate into wheel-local space
    ctx.translate(cx, cy);
    ctx.rotate(this._rotation);

    // 1. Draw each wedge background & radial depth gradient
    for (var i = 0; i < count; i++) {
      var p = participants[i];
      var startA = i * segAngle;
      var endA = startA + segAngle;
      var midA = startA + segAngle * 0.5;
      var isWinner = this._highlightedIndex === i;

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, startA, endA);
      ctx.closePath();

      var baseHex = p.color || DEFAULT_PALETTE[i % DEFAULT_PALETTE.length];
      var wedgeGrad = ctx.createRadialGradient(0, 0, this._hubRadius * 0.6, 0, 0, R);
      wedgeGrad.addColorStop(0, adjustColor(baseHex, -16));
      wedgeGrad.addColorStop(0.55, adjustColor(baseHex, 10));
      wedgeGrad.addColorStop(0.88, baseHex);
      wedgeGrad.addColorStop(1, adjustColor(baseHex, -22));

      ctx.fillStyle = wedgeGrad;
      ctx.fill();

      // Gentle radial highlight sheen down the center of the wedge
      var sheenX = Math.cos(midA) * R * 0.52;
      var sheenY = Math.sin(midA) * R * 0.52;
      var sheenGrad = ctx.createRadialGradient(sheenX, sheenY, R * 0.04, sheenX, sheenY, R * 0.52);
      sheenGrad.addColorStop(0, 'rgba(255, 250, 240, 0.14)');
      sheenGrad.addColorStop(1, 'rgba(255, 250, 240, 0)');
      ctx.fillStyle = sheenGrad;
      ctx.fill();

      // Subtle dim on non-winning wedges when a winner is highlighted
      if (this._highlightedIndex !== null && !isWinner) {
        ctx.fillStyle = 'rgba(24, 17, 13, 0.22)';
        ctx.fill();
      }

      // Warm luminous glow on winning wedge
      if (isWinner) {
        var winGlow = ctx.createRadialGradient(0, 0, this._hubRadius, 0, 0, R);
        winGlow.addColorStop(0, 'rgba(255, 232, 163, ' + (0.12 + 0.12 * pulsePhase).toFixed(3) + ')');
        winGlow.addColorStop(0.65, 'rgba(255, 224, 138, ' + (0.14 + 0.14 * pulsePhase).toFixed(3) + ')');
        winGlow.addColorStop(1, 'rgba(255, 212, 105, ' + (0.24 + 0.18 * pulsePhase).toFixed(3) + ')');
        ctx.fillStyle = winGlow;
        ctx.fill();
      }
    }

    // 2. Decorative fine brass-ivory outer track ring inside the wheel face
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.922, 0, TWO_PI);
    ctx.strokeStyle = 'rgba(250, 246, 240, 0.22)';
    ctx.lineWidth = Math.max(1, R * 0.006);
    ctx.stroke();

    // 3. Crisp cream hairline dividers between wedges
    for (var d = 0; d < count; d++) {
      var divA = d * segAngle;
      var cosA = Math.cos(divA);
      var sinA = Math.sin(divA);

      // Subtle shadow line beside divider for crisp tactile depth
      ctx.beginPath();
      ctx.moveTo(cosA * this._hubRadius, sinA * this._hubRadius);
      ctx.lineTo(cosA * R, sinA * R);
      ctx.strokeStyle = 'rgba(24, 16, 12, 0.25)';
      ctx.lineWidth = Math.max(2.2, R * 0.015);
      ctx.stroke();

      // Warm ivory hairline
      ctx.beginPath();
      ctx.moveTo(cosA * this._hubRadius, sinA * this._hubRadius);
      ctx.lineTo(cosA * R, sinA * R);
      ctx.strokeStyle = 'rgba(250, 246, 240, 0.85)';
      ctx.lineWidth = Math.max(1.2, R * 0.0085);
      ctx.stroke();
    }

    // 4. Winner luminous golden wedge border
    if (this._highlightedIndex !== null && this._highlightedIndex >= 0 && this._highlightedIndex < count) {
      var wStart = this._highlightedIndex * segAngle;
      var wEnd = wStart + segAngle;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R - 2, wStart, wEnd);
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255, 224, 130, ' + (0.72 + 0.28 * pulsePhase).toFixed(3) + ')';
      ctx.lineWidth = Math.max(3, R * 0.022);
      ctx.shadowColor = 'rgba(245, 200, 92, 0.85)';
      ctx.shadowBlur = R * (0.04 + 0.03 * pulsePhase);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Circular framed portraits & participant names inside each wedge
    for (var k = 0; k < count; k++) {
      this._drawSegmentContent(ctx, participants[k], k, segAngle, k === this._highlightedIndex, pulsePhase);
    }

    // 6. Subtle vignette shadow around the wheel perimeter (beneath the bezel lip)
    var rimShadow = ctx.createRadialGradient(0, 0, R * 0.88, 0, 0, R);
    rimShadow.addColorStop(0, 'rgba(20, 14, 10, 0)');
    rimShadow.addColorStop(0.75, 'rgba(20, 14, 10, 0.08)');
    rimShadow.addColorStop(1, 'rgba(20, 14, 10, 0.32)');
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TWO_PI);
    ctx.fillStyle = rimShadow;
    ctx.fill();

    // 7. 15 precision brass pegs around the rotating outer rim (3 per segment)
    this._drawRimPegs(ctx, R);

    ctx.restore();
  };

  WheelEngine.prototype._drawSegmentContent = function (ctx, participant, index, segAngle, isWinner, pulsePhase) {
    var R = this._wheelRadius;
    var midA = (index + 0.5) * segAngle;

    // Sizing scales gracefully if segment count varies from 5
    var sinHalf = Math.sin(segAngle * 0.5);
    var photoDist = R * 0.505;
    var maxPhotoR = photoDist * sinHalf * 0.72;
    var photoR = Math.min(R * 0.205, maxPhotoR);
    var nameDist = R * 0.805;

    ctx.save();
    // Orient wedge so its radial center points straight UP (-Y) when at 12 o'clock
    ctx.rotate(midA + HALF_PI);

    // --- Circular Portrait Frame ---
    var py = -photoDist;

    // Soft cast shadow behind portrait medallion
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, py, photoR + Math.max(2, R * 0.016), 0, TWO_PI);
    ctx.shadowColor = isWinner
      ? 'rgba(255, 224, 130, ' + (0.65 + 0.3 * pulsePhase).toFixed(3) + ')'
      : 'rgba(22, 15, 10, 0.34)';
    ctx.shadowBlur = isWinner ? R * (0.06 + 0.03 * pulsePhase) : R * 0.04;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = isWinner ? 0 : R * 0.012;
    ctx.fillStyle = '#FAF6F0';
    ctx.fill();
    ctx.restore();

    // Portrait photo (center-cropped cover) or stylized initials badge
    var cacheEntry = participant.image ? this._imageCache.get(participant.image) : null;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, py, photoR, 0, TWO_PI);
    ctx.clip();

    if (cacheEntry && cacheEntry.status === 'loaded' && cacheEntry.img.naturalWidth > 0) {
      var img = cacheEntry.img;
      var iw = img.naturalWidth;
      var ih = img.naturalHeight;
      var side = Math.min(iw, ih);
      var sx = (iw - side) * 0.5;
      // Slightly top-biased crop for portrait orientation so faces stay nicely centered
      var sy = ih > iw ? (ih - side) * 0.32 : (ih - side) * 0.5;

      // Warm linen backdrop behind transparent PNGs if any
      ctx.fillStyle = '#F2EAE0';
      ctx.fillRect(-photoR, py - photoR, photoR * 2, photoR * 2);

      ctx.drawImage(
        img,
        sx,
        sy,
        side,
        side,
        -photoR,
        py - photoR,
        photoR * 2,
        photoR * 2
      );
    } else {
      // Stylized Nordic initials badge fallback while loading or on missing/broken image
      var badgeGrad = ctx.createRadialGradient(-photoR * 0.25, py - photoR * 0.25, photoR * 0.1, 0, py, photoR);
      badgeGrad.addColorStop(0, '#FAF6F0');
      badgeGrad.addColorStop(1, '#E6D9C7');
      ctx.fillStyle = badgeGrad;
      ctx.fillRect(-photoR, py - photoR, photoR * 2, photoR * 2);

      var initials = getInitials(participant.name);
      var initFontSize = Math.round(photoR * 0.78);
      ctx.font = '700 ' + initFontSize + 'px "Fraunces", Georgia, serif';
      ctx.fillStyle = '#2B211B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials, 0, py + initFontSize * 0.04);
    }

    // Subtle inner rim vignette inside portrait frame
    var innerShade = ctx.createRadialGradient(0, py, photoR * 0.78, 0, py, photoR);
    innerShade.addColorStop(0, 'rgba(30, 22, 16, 0)');
    innerShade.addColorStop(1, 'rgba(30, 22, 16, 0.16)');
    ctx.fillStyle = innerShade;
    ctx.fillRect(-photoR, py - photoR, photoR * 2, photoR * 2);
    ctx.restore();

    // Crisp warm-ivory border ring + fine brushed gold outer hairline
    var ivoryRingW = Math.max(2.4, R * 0.017);
    ctx.beginPath();
    ctx.arc(0, py, photoR + ivoryRingW * 0.5, 0, TWO_PI);
    ctx.strokeStyle = isWinner ? '#FFF4D4' : '#FAF6F0';
    ctx.lineWidth = ivoryRingW;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, py, photoR + ivoryRingW + 0.6, 0, TWO_PI);
    ctx.strokeStyle = isWinner ? '#F5CC6C' : 'rgba(200, 146, 58, 0.72)';
    ctx.lineWidth = Math.max(1, R * 0.007);
    ctx.stroke();

    // --- Participant Name Typography ---
    var maxTextW = Math.max(44, 2 * nameDist * Math.sin(segAngle * 0.41));
    var baseSize = Math.max(11, Math.round(R * 0.092));
    var minSize = Math.max(9, Math.round(R * 0.062));
    var fontSize = baseSize;
    var label = participant.name;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    while (fontSize > minSize) {
      ctx.font = '700 ' + fontSize + 'px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      if (ctx.measureText(label).width <= maxTextW) break;
      fontSize -= 1;
    }

    ctx.font = '700 ' + fontSize + 'px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    if (ctx.measureText(label).width > maxTextW) {
      var trimmed = label;
      while (trimmed.length > 1 && ctx.measureText(trimmed + '…').width > maxTextW) {
        trimmed = trimmed.slice(0, -1);
      }
      label = trimmed + '…';
    }

    var lum = relativeLuminance(participant.color || DEFAULT_PALETTE[index % DEFAULT_PALETTE.length]);
    var useDarkInk = lum > 0.32;

    ctx.save();
    ctx.shadowColor = useDarkInk ? 'rgba(255, 248, 232, 0.42)' : 'rgba(20, 14, 10, 0.42)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = useDarkInk ? '#1E1916' : '#FFFBF5';
    ctx.fillText(label, 0, -nameDist);
    ctx.restore();

    ctx.restore();
  };

  WheelEngine.prototype._drawRimPegs = function (ctx, R) {
    var totalPegs = this._getTotalPegs();
    var pegAngle = TWO_PI / totalPegs;
    var pegOrbit = R * 0.958;
    var pegR = Math.max(3.2, R * 0.023);

    for (var i = 0; i < totalPegs; i++) {
      var a = i * pegAngle;
      var px = Math.cos(a) * pegOrbit;
      var py = Math.sin(a) * pegOrbit;
      var isBoundary = i % 3 === 0;
      var r = isBoundary ? pegR * 1.08 : pegR * 0.94;

      // Recessed shadow under peg
      ctx.beginPath();
      ctx.arc(px + r * 0.16, py + r * 0.22, r * 1.15, 0, TWO_PI);
      ctx.fillStyle = 'rgba(20, 14, 10, 0.38)';
      ctx.fill();

      // Sculpted brushed brass pin head
      var pegGrad = ctx.createRadialGradient(
        px - r * 0.32,
        py - r * 0.32,
        r * 0.12,
        px,
        py,
        r
      );
      pegGrad.addColorStop(0, '#FFF4CE');
      pegGrad.addColorStop(0.38, '#E4B861');
      pegGrad.addColorStop(0.82, '#A57224');
      pegGrad.addColorStop(1, '#6C4713');

      ctx.beginPath();
      ctx.arc(px, py, r, 0, TWO_PI);
      ctx.fillStyle = pegGrad;
      ctx.fill();

      // Tiny crisp specular highlight dot
      ctx.beginPath();
      ctx.arc(px - r * 0.28, py - r * 0.28, r * 0.24, 0, TWO_PI);
      ctx.fillStyle = 'rgba(255, 252, 240, 0.85)';
      ctx.fill();
    }
  };

  WheelEngine.prototype._drawCenterHub = function (ctx) {
    var cx = this._cx;
    var cy = this._cy;
    var r = this._hubRadius;
    var isHovered = !this._spinning && this._hoverZone === 'hub' &&
      (this._clickToSpin || this._onHubClick || this._onCanvasClick);

    ctx.save();

    // Grounded drop shadow over segment meeting point
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TWO_PI);
    ctx.shadowColor = 'rgba(20, 14, 10, 0.36)';
    ctx.shadowBlur = r * 0.42;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = r * 0.12;
    ctx.fillStyle = '#2B2019';
    ctx.fill();
    ctx.restore();

    // Brushed brass outer medallion collar
    var brassGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    brassGrad.addColorStop(0, isHovered ? '#F7DF9F' : '#EED08B');
    brassGrad.addColorStop(0.35, '#C08A33');
    brassGrad.addColorStop(0.68, isHovered ? '#FAE5AA' : '#F2D591');
    brassGrad.addColorStop(1, '#8D5E1D');

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TWO_PI);
    ctx.fillStyle = brassGrad;
    ctx.fill();

    // Recessed dark bronze ring
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.84, 0, TWO_PI);
    ctx.strokeStyle = 'rgba(42, 29, 18, 0.55)';
    ctx.lineWidth = Math.max(1.2, r * 0.045);
    ctx.stroke();

    // Warm ivory / linen tactile center button cap
    var capR = r * 0.81;
    var capGrad = ctx.createRadialGradient(
      cx - capR * 0.25,
      cy - capR * 0.3,
      capR * 0.08,
      cx,
      cy,
      capR
    );
    if (isHovered) {
      capGrad.addColorStop(0, '#FFFDF9');
      capGrad.addColorStop(0.7, '#F7EFE2');
      capGrad.addColorStop(1, '#E6D6BE');
    } else {
      capGrad.addColorStop(0, '#FCF9F3');
      capGrad.addColorStop(0.72, '#F1E8DA');
      capGrad.addColorStop(1, '#DDD0BC');
    }

    ctx.beginPath();
    ctx.arc(cx, cy, capR, 0, TWO_PI);
    ctx.fillStyle = capGrad;
    ctx.fill();

    // Delicate inner brass hairline circle
    ctx.beginPath();
    ctx.arc(cx, cy, capR * 0.88, 0, TWO_PI);
    ctx.strokeStyle = 'rgba(186, 134, 52, 0.48)';
    ctx.lineWidth = Math.max(1, r * 0.028);
    ctx.stroke();

    // Center graphic: crisp "PYÖRÄYTÄ" when idle, refined Nordic star when spinning
    if (this._spinning) {
      this._drawHubStar(ctx, cx, cy, capR * 0.52);
    } else {
      var hubLabel = 'PYÖRÄYTÄ';
      var hubFontStack = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      var maxLabelWidth = capR * 1.48;
      var fontSize = Math.max(6, Math.round(capR * 0.31));
      ctx.font = '800 ' + fontSize + 'px ' + hubFontStack;
      var measured = ctx.measureText(hubLabel).width;
      if (measured > maxLabelWidth && measured > 0) {
        fontSize = Math.max(6, Math.floor(fontSize * (maxLabelWidth / measured) * 10) / 10);
        ctx.font = '800 ' + fontSize + 'px ' + hubFontStack;
        while (fontSize > 6 && ctx.measureText(hubLabel).width > maxLabelWidth) {
          fontSize = Math.round((fontSize - 0.5) * 10) / 10;
          ctx.font = '800 ' + fontSize + 'px ' + hubFontStack;
        }
      }
      ctx.fillStyle = '#241B16';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hubLabel, cx, cy + fontSize * 0.04);
    }
  };

  WheelEngine.prototype._drawHubStar = function (ctx, cx, cy, radius) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this._rotation * 0.5);

    var points = 8;
    var outerR = radius;
    var innerR = radius * 0.38;

    ctx.beginPath();
    for (var i = 0; i < points * 2; i++) {
      var rad = i % 2 === 0 ? outerR : innerR;
      var angle = (i * Math.PI) / points - HALF_PI;
      var x = Math.cos(angle) * rad;
      var y = Math.sin(angle) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();

    var starGrad = ctx.createLinearGradient(-outerR, -outerR, outerR, outerR);
    starGrad.addColorStop(0, '#D9A449');
    starGrad.addColorStop(0.5, '#9F6D22');
    starGrad.addColorStop(1, '#C8923A');
    ctx.fillStyle = starGrad;
    ctx.fill();

    // Tiny ivory dot at star core
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.16, 0, TWO_PI);
    ctx.fillStyle = '#FAF6F0';
    ctx.fill();
    ctx.restore();
  };

  WheelEngine.prototype._drawTopPointer = function (ctx) {
    var cx = this._cx;
    var outerR = this._outerRadius;
    var bezelW = this._bezelWidth;
    var pivotY = this._cy - outerR - bezelW * 0.08;
    var pointerLen = bezelW * 1.52 + this._wheelRadius * 0.048;
    var headR = Math.max(9.5, bezelW * 0.52);

    ctx.save();
    ctx.translate(cx, pivotY);

    // Stationary sculpted walnut & brass mounting housing behind pivot
    ctx.save();
    ctx.shadowColor = 'rgba(20, 14, 10, 0.3)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    ctx.arc(0, 0, headR * 1.18, 0, TWO_PI);
    ctx.fillStyle = '#251B15';
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, headR * 1.12, 0, TWO_PI);
    var mountGrad = ctx.createLinearGradient(-headR, -headR, headR, headR);
    mountGrad.addColorStop(0, '#E8C67C');
    mountGrad.addColorStop(0.5, '#A97426');
    mountGrad.addColorStop(1, '#DFB562');
    ctx.strokeStyle = mountGrad;
    ctx.lineWidth = Math.max(1.8, headR * 0.16);
    ctx.stroke();

    // Rotating physical flapper body
    ctx.save();
    ctx.rotate(this._pointerAngle);

    // Cast shadow onto the wheel face
    ctx.save();
    ctx.shadowColor = 'rgba(20, 14, 10, 0.36)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 4;
    this._tracePointerPath(ctx, headR * 0.78, pointerLen);
    ctx.fillStyle = '#9E2B25';
    ctx.fill();
    ctx.restore();

    // Rich crimson enamel teardrop body
    this._tracePointerPath(ctx, headR * 0.78, pointerLen);
    var bodyGrad = ctx.createLinearGradient(-headR * 0.7, 0, headR * 0.7, pointerLen);
    bodyGrad.addColorStop(0, '#C94435');
    bodyGrad.addColorStop(0.45, '#9F2B23');
    bodyGrad.addColorStop(1, '#781D18');
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Brushed gold chamfered border
    var borderGrad = ctx.createLinearGradient(-headR, 0, headR, pointerLen);
    borderGrad.addColorStop(0, '#F5DB9A');
    borderGrad.addColorStop(0.5, '#C48C34');
    borderGrad.addColorStop(1, '#F1D184');
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = Math.max(2, headR * 0.19);
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Subtle center spine highlight on the teardrop
    ctx.beginPath();
    ctx.moveTo(0, headR * 0.35);
    ctx.lineTo(0, pointerLen * 0.78);
    ctx.strokeStyle = 'rgba(255, 232, 185, 0.38)';
    ctx.lineWidth = Math.max(1, headR * 0.09);
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.restore(); // end flapper rotation

    // Polished brass pivot cap on top of hinge
    var pinR = headR * 0.5;
    var pinGrad = ctx.createRadialGradient(-pinR * 0.3, -pinR * 0.3, pinR * 0.1, 0, 0, pinR);
    pinGrad.addColorStop(0, '#FFF6D8');
    pinGrad.addColorStop(0.45, '#DFB057');
    pinGrad.addColorStop(0.88, '#93621E');
    pinGrad.addColorStop(1, '#694412');

    ctx.beginPath();
    ctx.arc(0, 0, pinR, 0, TWO_PI);
    ctx.fillStyle = pinGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(-pinR * 0.24, -pinR * 0.24, pinR * 0.22, 0, TWO_PI);
    ctx.fillStyle = 'rgba(255, 253, 245, 0.85)';
    ctx.fill();

    ctx.restore();
  };

  WheelEngine.prototype._tracePointerPath = function (ctx, halfW, length) {
    ctx.beginPath();
    ctx.moveTo(0, length);
    ctx.bezierCurveTo(
      halfW * 0.45, length * 0.56,
      halfW * 1.05, length * 0.22,
      halfW * 0.86, -halfW * 0.22
    );
    ctx.arc(0, 0, halfW * 0.88, -0.24, Math.PI + 0.24, true);
    ctx.bezierCurveTo(
      -halfW * 1.05, length * 0.22,
      -halfW * 0.45, length * 0.56,
      0, length
    );
    ctx.closePath();
  };

  WheelEngine.prototype._drawConfetti = function (ctx) {
    ctx.save();
    for (var i = 0; i < this._confetti.length; i++) {
      var p = this._confetti[i];
      var progress = p.life / p.maxLife;
      var alpha = progress < 0.7 ? 1 : 1 - (progress - 0.7) / 0.3;
      if (alpha <= 0.01) continue;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;

      if (p.isRibbon) {
        var scaleY = Math.cos(p.tumble);
        ctx.scale(1, Math.abs(scaleY) < 0.18 ? 0.18 : scaleY);
        var w = p.size;
        var h = p.size * p.aspect;
        ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.5, 0, TWO_PI);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  };

  global.WheelEngine = WheelEngine;
})(window);
