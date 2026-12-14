(function () {
  'use strict';

  const DEFAULT_PARTICIPANTS = [
    {
      id: 1,
      name: 'Henkilö 1',
      color: '#C8553D',
      image: 'assets/person-1.jpg',
      defaultImage: 'assets/person-1.jpg'
    },
    {
      id: 2,
      name: 'Henkilö 2',
      color: '#2A7B76',
      image: 'assets/person-2.jpg',
      defaultImage: 'assets/person-2.jpg'
    },
    {
      id: 3,
      name: 'Henkilö 3',
      color: '#D99B26',
      image: 'assets/person-3.jpg',
      defaultImage: 'assets/person-3.jpg'
    },
    {
      id: 4,
      name: 'Henkilö 4',
      color: '#3B5F8A',
      image: 'assets/person-4.jpg',
      defaultImage: 'assets/person-4.jpg'
    },
    {
      id: 5,
      name: 'Henkilö 5',
      color: '#8E3B5E',
      image: 'assets/person-5.jpg',
      defaultImage: 'assets/person-5.jpg'
    }
  ];

  const STORAGE_KEYS = {
    participants: 'onnenpyora_participants_v2',
    history: 'onnenpyora_history_v2',
    audio: 'onnenpyora_audio_v1'
  };

  const MAX_HISTORY_ITEMS = 12;
  const AVATAR_OUTPUT_SIZE = 256;
  const MODAL_OPEN_DELAY_MS = 420;
  const CONFETTI_COLORS = ['#C8553D', '#2A7B76', '#D99B26', '#3B5F8A', '#8E3B5E', '#C8923A'];

  const state = {
    participants: [],
    history: [],
    isSpinning: false,
    lastWinnerIndex: null,
    muted: false,
    volume: 0.72,
    modalTimer: null,
    audioUnlocked: false
  };

  const dom = {
    canvasWrap: document.getElementById('wheel-canvas-wrap'),
    canvas: document.getElementById('wheel-canvas'),
    spinBtn: document.getElementById('spin-btn'),
    spinBtnLabel: document.getElementById('spin-btn-label'),
    wheelStatus: document.getElementById('wheel-status'),
    audioBar: document.querySelector('.audio-bar'),
    muteBtn: document.getElementById('mute-btn'),
    muteBtnLabel: document.getElementById('mute-btn-label'),
    volumeSlider: document.getElementById('volume-slider'),
    participantsPanel: document.getElementById('participants-panel'),
    participantsList: document.getElementById('participants-list'),
    resetDefaultsBtn: document.getElementById('reset-defaults-btn'),
    historyEmpty: document.getElementById('history-empty'),
    historyList: document.getElementById('history-list'),
    clearHistoryBtn: document.getElementById('clear-history-btn'),
    winnerModal: document.getElementById('winner-modal'),
    winnerDialog: document.getElementById('winner-dialog'),
    winnerPortraitWrap: document.getElementById('winner-portrait-wrap'),
    winnerImage: document.getElementById('winner-image'),
    winnerTitle: document.getElementById('winner-title'),
    winnerSubtitle: document.getElementById('winner-subtitle'),
    winnerSpinAgainBtn: document.getElementById('winner-spin-again-btn'),
    winnerCloseBtn: document.getElementById('winner-close-btn'),
    winnerCloseIcon: document.getElementById('winner-close-icon'),
    modalConfetti: document.getElementById('modal-confetti'),
    toastRegion: document.getElementById('toast-region')
  };

  let wheelEngine = null;
  let supportsWebpExport = null;
  let resizeRafId = null;

  /* ========================================================================
     Safe Helpers: Audio, Storage, Fallbacks & Toasts
     ======================================================================== */

  function audioCall(methodName) {
    const audio = window.WheelAudio;
    if (!audio || typeof audio[methodName] !== 'function') {
      return undefined;
    }
    const args = Array.prototype.slice.call(arguments, 1);
    try {
      return audio[methodName].apply(audio, args);
    } catch (_) {
      return undefined;
    }
  }

  function ensureAudioUnlocked() {
    if (!state.audioUnlocked) {
      state.audioUnlocked = true;
    }
    audioCall('unlock');
  }

  function safeStorageGet(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
        showToast('Selaimen tallennustila on täynnä — muutos säilyy tämän istunnon ajan.');
      }
      return false;
    }
  }

  function createFallbackAvatarDataUrl(name, color) {
    const label = (name || '?').trim().slice(0, 2).toUpperCase() || '?';
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(color || '') ? color : '#C8923A';
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">' +
      '<rect width="128" height="128" fill="' + safeColor + '"/>' +
      '<text x="64" y="74" text-anchor="middle" fill="#FAF6F0" font-family="sans-serif" font-size="44" font-weight="700">' +
      escapeXml(label) +
      '</text></svg>';
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  function escapeXml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function createSvgElement(type) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (type === 'camera') {
      svg.setAttribute('class', 'icon icon-xs');
      svg.innerHTML =
        '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>' +
        '<circle cx="12" cy="13" r="4"></circle>';
    } else if (type === 'reset') {
      svg.setAttribute('class', 'icon icon-xs');
      svg.innerHTML =
        '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path>' +
        '<polyline points="3 3 3 8 8 8"></polyline>';
    } else if (type === 'upload') {
      svg.setAttribute('class', 'icon icon-xs');
      svg.innerHTML =
        '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>' +
        '<polyline points="17 8 12 3 7 8"></polyline>' +
        '<line x1="12" y1="3" x2="12" y2="15"></line>';
    }
    return svg;
  }

  function showToast(message) {
    if (!dom.toastRegion || !message) return;

    // Keep at most 2 stacked toasts so the screen stays calm
    while (dom.toastRegion.children.length >= 2) {
      dom.toastRegion.removeChild(dom.toastRegion.firstChild);
    }

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    dom.toastRegion.appendChild(toast);

    window.setTimeout(function () {
      toast.classList.add('is-leaving');
      window.setTimeout(function () {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      }, 200);
    }, 2800);
  }

  /* ========================================================================
     State Loading & Persistence
     ======================================================================== */

  function cloneDefaults() {
    return DEFAULT_PARTICIPANTS.map(function (p) {
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        image: p.defaultImage,
        defaultImage: p.defaultImage
      };
    });
  }

  function loadState() {
    const defaults = cloneDefaults();
    const savedParticipants = safeStorageGet(STORAGE_KEYS.participants);

    if (Array.isArray(savedParticipants) && savedParticipants.length === DEFAULT_PARTICIPANTS.length) {
      state.participants = defaults.map(function (def, idx) {
        const saved = savedParticipants[idx];
        if (!saved || typeof saved !== 'object') return def;

        const cleanName = typeof saved.name === 'string' && saved.name.trim()
          ? saved.name.trim().slice(0, 24)
          : def.name;

        const hasValidCustom =
          typeof saved.customImage === 'string' &&
          saved.customImage.indexOf('data:image/') === 0;

        return {
          id: def.id,
          name: cleanName,
          color: def.color,
          image: hasValidCustom ? saved.customImage : def.defaultImage,
          defaultImage: def.defaultImage
        };
      });
    } else {
      state.participants = defaults;
    }

    const savedHistory = safeStorageGet(STORAGE_KEYS.history);
    if (Array.isArray(savedHistory)) {
      state.history = savedHistory
        .filter(function (entry) {
          return entry && typeof entry === 'object' && typeof entry.name === 'string';
        })
        .slice(0, MAX_HISTORY_ITEMS);
    } else {
      state.history = [];
    }

    const savedAudio = safeStorageGet(STORAGE_KEYS.audio);
    if (savedAudio && typeof savedAudio === 'object') {
      if (typeof savedAudio.muted === 'boolean') {
        state.muted = savedAudio.muted;
      }
      if (typeof savedAudio.volume === 'number' && !Number.isNaN(savedAudio.volume)) {
        state.volume = Math.max(0, Math.min(1, savedAudio.volume));
      }
    }
  }

  function persistParticipants() {
    const payload = state.participants.map(function (p) {
      return {
        id: p.id,
        name: p.name,
        customImage: p.image !== p.defaultImage ? p.image : null
      };
    });
    safeStorageSet(STORAGE_KEYS.participants, payload);
  }

  function persistHistory() {
    safeStorageSet(STORAGE_KEYS.history, state.history);
  }

  function persistAudio() {
    safeStorageSet(STORAGE_KEYS.audio, {
      muted: state.muted,
      volume: state.volume
    });
  }

  function getWheelParticipants() {
    return state.participants.map(function (p, idx) {
      const displayName = (p.name || '').trim() || DEFAULT_PARTICIPANTS[idx].name;
      return {
        id: p.id,
        name: displayName,
        color: p.color,
        image: p.image
      };
    });
  }

  function syncWheelParticipants() {
    if (wheelEngine && typeof wheelEngine.setParticipants === 'function') {
      wheelEngine.setParticipants(getWheelParticipants());
    }
  }

  /* ========================================================================
     Client-Side Offscreen Canvas Image Processor (256x256 square crop)
     ======================================================================== */

  function checkWebpSupport(canvas) {
    if (supportsWebpExport !== null) return supportsWebpExport;
    try {
      const test = canvas.toDataURL('image/webp', 0.8);
      supportsWebpExport = test.indexOf('data:image/webp') === 0;
    } catch (_) {
      supportsWebpExport = false;
    }
    return supportsWebpExport;
  }

  function loadDrawableFromFile(file) {
    if (typeof window.createImageBitmap === 'function') {
      return window.createImageBitmap(file).then(function (bitmap) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: function () {
            if (typeof bitmap.close === 'function') bitmap.close();
          }
        };
      });
    }

    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onerror = function () {
        reject(new Error('Tiedoston lukeminen epäonnistui.'));
      };
      reader.onload = function () {
        const img = new Image();
        img.onload = function () {
          resolve({
            source: img,
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
            cleanup: function () {}
          });
        };
        img.onerror = function () {
          reject(new Error('Kuvan avaaminen epäonnistui.'));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function processImageFile(file) {
    if (!file || !file.type || file.type.indexOf('image/') !== 0) {
      return Promise.reject(new Error('Valitse kuvatiedosto (esim. JPG, PNG tai WebP).'));
    }

    return loadDrawableFromFile(file).then(function (drawable) {
      try {
        const srcW = drawable.width;
        const srcH = drawable.height;
        if (!srcW || !srcH) {
          throw new Error('Kuvan mittoja ei voitu lukea.');
        }

        const cropSize = Math.min(srcW, srcH);
        const sx = Math.round((srcW - cropSize) / 2);
        const sy = Math.round((srcH - cropSize) / 2);

        const offscreen = document.createElement('canvas');
        offscreen.width = AVATAR_OUTPUT_SIZE;
        offscreen.height = AVATAR_OUTPUT_SIZE;

        const ctx = offscreen.getContext('2d');
        ctx.fillStyle = '#FAF6F0';
        ctx.fillRect(0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          drawable.source,
          sx,
          sy,
          cropSize,
          cropSize,
          0,
          0,
          AVATAR_OUTPUT_SIZE,
          AVATAR_OUTPUT_SIZE
        );

        const mime = checkWebpSupport(offscreen) ? 'image/webp' : 'image/jpeg';
        const quality = mime === 'image/webp' ? 0.84 : 0.85;
        return offscreen.toDataURL(mime, quality);
      } finally {
        drawable.cleanup();
      }
    });
  }

  function handleParticipantPhotoUpload(index, file) {
    if (state.isSpinning) return;
    const participant = state.participants[index];
    if (!participant) return;

    processImageFile(file)
      .then(function (dataUrl) {
        participant.image = dataUrl;
        persistParticipants();
        syncWheelParticipants();
        updateParticipantRowDom(index);
        renderHistory();
        ensureAudioUnlocked();
        audioCall('playPhotoAdded');
        showToast('Kuva päivitetty: ' + participant.name);
      })
      .catch(function (err) {
        showToast(err && err.message ? err.message : 'Kuvan käsittely epäonnistui.');
      });
  }

  /* ========================================================================
     Audio UI Controls
     ======================================================================== */

  function syncAudioUi() {
    const pct = Math.round(state.volume * 100);
    const effectiveMuted = state.muted || pct === 0;

    audioCall('setMuted', effectiveMuted);
    audioCall('setVolume', state.volume);

    if (dom.muteBtn) {
      dom.muteBtn.setAttribute('aria-pressed', String(effectiveMuted));
      const label = effectiveMuted ? 'Ota äänet käyttöön' : 'Mykistä äänet';
      dom.muteBtn.setAttribute('aria-label', label);
      dom.muteBtn.setAttribute('title', label);
    }

    if (dom.muteBtnLabel) {
      dom.muteBtnLabel.textContent = effectiveMuted ? 'Mykistetty' : 'Äänet';
    }

    if (dom.audioBar) {
      dom.audioBar.classList.toggle('is-muted', effectiveMuted);
    }

    if (dom.volumeSlider) {
      dom.volumeSlider.value = String(pct);
      dom.volumeSlider.style.setProperty('--vol-pct', pct + '%');
    }
  }

  function bindAudioControls() {
    if (dom.muteBtn) {
      dom.muteBtn.addEventListener('click', function () {
        ensureAudioUnlocked();
        if (state.muted || state.volume === 0) {
          state.muted = false;
          if (state.volume === 0) {
            state.volume = 0.72;
          }
          syncAudioUi();
          persistAudio();
          audioCall('playUiClick');
        } else {
          state.muted = true;
          syncAudioUi();
          persistAudio();
        }
      });
    }

    if (dom.volumeSlider) {
      dom.volumeSlider.addEventListener('input', function () {
        ensureAudioUnlocked();
        const val = Number(dom.volumeSlider.value);
        state.volume = Math.max(0, Math.min(1, val / 100));
        if (state.volume > 0 && state.muted) {
          state.muted = false;
        }
        syncAudioUi();
        persistAudio();
      });
    }
  }

  /* ========================================================================
     Participant List Rendering & Interactions
     ======================================================================== */

  function attachFallbackErrorHandler(imgEl, participant) {
    imgEl.onerror = function () {
      if (imgEl.dataset.fallbackApplied === '1') return;
      imgEl.dataset.fallbackApplied = '1';
      imgEl.src = createFallbackAvatarDataUrl(participant.name, participant.color);
    };
  }

  function renderParticipantsList() {
    if (!dom.participantsList) return;
    dom.participantsList.innerHTML = '';

    state.participants.forEach(function (participant, index) {
      const li = document.createElement('li');
      li.id = 'participant-row-' + participant.id;
      li.className = 'participant-row';
      li.dataset.index = String(index);
      li.style.setProperty('--row-color', participant.color);

      if (state.lastWinnerIndex === index) {
        li.classList.add('is-winner');
      }

      // Drag-over visual cue
      const dropHint = document.createElement('div');
      dropHint.className = 'drop-overlay-hint';
      dropHint.appendChild(createSvgElement('upload'));
      const dropText = document.createElement('span');
      dropText.textContent = 'Pudota kuva tähän';
      dropHint.appendChild(dropText);
      li.appendChild(dropHint);

      // Hidden file input
      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.id = 'file-input-' + participant.id;
      fileInput.className = 'sr-only';
      fileInput.tabIndex = -1;
      fileInput.setAttribute('aria-hidden', 'true');
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files[0]) {
          handleParticipantPhotoUpload(index, fileInput.files[0]);
        }
        fileInput.value = '';
      });
      li.appendChild(fileInput);

      // Circular avatar trigger
      const avatarBtn = document.createElement('button');
      avatarBtn.type = 'button';
      avatarBtn.id = 'avatar-btn-' + participant.id;
      avatarBtn.className = 'avatar-trigger';
      avatarBtn.title = 'Vaihda kuva';
      avatarBtn.setAttribute('aria-label', 'Vaihda kuva: ' + participant.name);

      const avatarImg = document.createElement('img');
      avatarImg.className = 'avatar-img';
      avatarImg.width = 54;
      avatarImg.height = 54;
      avatarImg.alt = participant.name;
      avatarImg.src = participant.image;
      attachFallbackErrorHandler(avatarImg, participant);

      const hoverScrim = document.createElement('span');
      hoverScrim.className = 'avatar-hover-scrim';
      hoverScrim.setAttribute('aria-hidden', 'true');
      hoverScrim.appendChild(createSvgElement('camera'));

      avatarBtn.appendChild(avatarImg);
      avatarBtn.appendChild(hoverScrim);
      avatarBtn.addEventListener('click', function () {
        if (state.isSpinning) return;
        ensureAudioUnlocked();
        audioCall('playUiClick');
        fileInput.click();
      });
      li.appendChild(avatarBtn);

      // Name input column
      const mainDiv = document.createElement('div');
      mainDiv.className = 'participant-main';

      const nameWrap = document.createElement('div');
      nameWrap.className = 'name-field-wrap';

      const dot = document.createElement('span');
      dot.className = 'segment-dot';
      dot.setAttribute('aria-hidden', 'true');

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.id = 'name-input-' + participant.id;
      nameInput.className = 'participant-name-input';
      nameInput.value = participant.name;
      nameInput.maxLength = 24;
      nameInput.autocomplete = 'off';
      nameInput.spellcheck = false;
      nameInput.placeholder = DEFAULT_PARTICIPANTS[index].name;
      nameInput.setAttribute('aria-label', 'Osallistujan ' + participant.id + ' nimi');

      nameInput.addEventListener('input', function () {
        if (state.isSpinning) return;
        const raw = nameInput.value.slice(0, 24);
        participant.name = raw.trim() ? raw : DEFAULT_PARTICIPANTS[index].name;
        avatarImg.alt = participant.name;
        avatarBtn.setAttribute('aria-label', 'Vaihda kuva: ' + participant.name);
        uploadBtn.setAttribute('aria-label', 'Vaihda kuva: ' + participant.name);
        resetPhotoBtn.setAttribute('aria-label', 'Palauta oletuskuva: ' + participant.name);
        syncWheelParticipants();
        persistParticipants();
      });

      nameInput.addEventListener('blur', function () {
        const trimmed = nameInput.value.trim().slice(0, 24);
        const finalName = trimmed || DEFAULT_PARTICIPANTS[index].name;
        participant.name = finalName;
        nameInput.value = finalName;
        avatarImg.alt = finalName;
        avatarBtn.setAttribute('aria-label', 'Vaihda kuva: ' + finalName);
        uploadBtn.setAttribute('aria-label', 'Vaihda kuva: ' + finalName);
        resetPhotoBtn.setAttribute('aria-label', 'Palauta oletuskuva: ' + finalName);
        syncWheelParticipants();
        persistParticipants();
      });

      nameWrap.appendChild(dot);
      nameWrap.appendChild(nameInput);
      mainDiv.appendChild(nameWrap);
      li.appendChild(mainDiv);

      // Action buttons
      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'participant-actions';

      const uploadBtn = document.createElement('button');
      uploadBtn.type = 'button';
      uploadBtn.id = 'upload-btn-' + participant.id;
      uploadBtn.className = 'row-action-btn';
      uploadBtn.title = 'Vaihda kuva';
      uploadBtn.setAttribute('aria-label', 'Vaihda kuva: ' + participant.name);
      uploadBtn.appendChild(createSvgElement('camera'));
      const uploadLabel = document.createElement('span');
      uploadLabel.className = 'row-action-label';
      uploadLabel.textContent = 'Kuva';
      uploadBtn.appendChild(uploadLabel);
      uploadBtn.addEventListener('click', function () {
        if (state.isSpinning) return;
        ensureAudioUnlocked();
        audioCall('playUiClick');
        fileInput.click();
      });

      const resetPhotoBtn = document.createElement('button');
      resetPhotoBtn.type = 'button';
      resetPhotoBtn.id = 'reset-photo-btn-' + participant.id;
      resetPhotoBtn.className = 'row-action-btn row-reset-btn';
      resetPhotoBtn.title = 'Palauta oletuskuva';
      resetPhotoBtn.setAttribute('aria-label', 'Palauta oletuskuva: ' + participant.name);
      resetPhotoBtn.hidden = participant.image === participant.defaultImage;
      resetPhotoBtn.appendChild(createSvgElement('reset'));
      resetPhotoBtn.addEventListener('click', function () {
        if (state.isSpinning) return;
        ensureAudioUnlocked();
        audioCall('playUiClick');
        participant.image = participant.defaultImage;
        persistParticipants();
        syncWheelParticipants();
        updateParticipantRowDom(index);
        renderHistory();
        showToast('Oletuskuva palautettu: ' + participant.name);
      });

      actionsDiv.appendChild(uploadBtn);
      actionsDiv.appendChild(resetPhotoBtn);
      li.appendChild(actionsDiv);

      // Drag-and-drop image upload per row
      let dragDepth = 0;

      li.addEventListener('dragenter', function (e) {
        if (state.isSpinning) return;
        e.preventDefault();
        dragDepth += 1;
        li.classList.add('is-dragover');
      });

      li.addEventListener('dragover', function (e) {
        if (state.isSpinning) return;
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = 'copy';
        }
      });

      li.addEventListener('dragleave', function (e) {
        e.preventDefault();
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) {
          li.classList.remove('is-dragover');
        }
      });

      li.addEventListener('drop', function (e) {
        e.preventDefault();
        dragDepth = 0;
        li.classList.remove('is-dragover');
        if (state.isSpinning) return;

        const files = e.dataTransfer && e.dataTransfer.files;
        if (files && files[0]) {
          handleParticipantPhotoUpload(index, files[0]);
        }
      });

      dom.participantsList.appendChild(li);
    });

    setEditingLocked(state.isSpinning);
  }

  function updateParticipantRowDom(index) {
    const participant = state.participants[index];
    if (!participant) return;
    const row = document.getElementById('participant-row-' + participant.id);
    if (!row) return;

    const img = row.querySelector('.avatar-img');
    if (img) {
      img.dataset.fallbackApplied = '0';
      img.src = participant.image;
      img.alt = participant.name;
      attachFallbackErrorHandler(img, participant);
    }

    const input = document.getElementById('name-input-' + participant.id);
    if (input && document.activeElement !== input) {
      input.value = participant.name;
    }

    const resetBtn = document.getElementById('reset-photo-btn-' + participant.id);
    if (resetBtn) {
      resetBtn.hidden = participant.image === participant.defaultImage;
    }
  }

  function updateWinnerRowHighlight() {
    if (!dom.participantsList) return;
    const rows = dom.participantsList.querySelectorAll('.participant-row');
    rows.forEach(function (row, idx) {
      row.classList.toggle('is-winner', state.lastWinnerIndex === idx);
    });
  }

  function setEditingLocked(locked) {
    if (dom.participantsPanel) {
      dom.participantsPanel.classList.toggle('is-locked', locked);
    }
    if (dom.resetDefaultsBtn) {
      dom.resetDefaultsBtn.disabled = locked;
    }
    if (dom.clearHistoryBtn) {
      dom.clearHistoryBtn.disabled = locked;
    }
    if (dom.participantsList) {
      const controls = dom.participantsList.querySelectorAll('button, input[type="text"]');
      controls.forEach(function (el) {
        el.disabled = locked;
      });
    }
  }

  /* ========================================================================
     Recent Winners History Strip
     ======================================================================== */

  function formatTimeShort(ts) {
    try {
      const d = new Date(ts);
      return d.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  function findParticipantImage(participantId, fallbackName, fallbackColor) {
    const match = state.participants.find(function (p) {
      return p.id === participantId;
    });
    if (match) return match.image;
    return createFallbackAvatarDataUrl(fallbackName, fallbackColor);
  }

  function renderHistory() {
    if (!dom.historyList || !dom.historyEmpty || !dom.clearHistoryBtn) return;

    const hasItems = state.history.length > 0;
    dom.historyEmpty.hidden = hasItems;
    dom.historyList.hidden = !hasItems;
    dom.clearHistoryBtn.hidden = !hasItems;

    dom.historyList.innerHTML = '';
    if (!hasItems) return;

    state.history.forEach(function (item, idx) {
      const li = document.createElement('li');
      li.className = 'history-chip' + (idx === 0 ? ' is-latest' : '');
      li.style.setProperty('--chip-color', item.color || '#C8923A');

      const img = document.createElement('img');
      img.className = 'history-chip-avatar';
      img.width = 24;
      img.height = 24;
      img.alt = '';
      img.src = findParticipantImage(item.participantId, item.name, item.color);
      img.onerror = function () {
        if (img.dataset.fallbackApplied === '1') return;
        img.dataset.fallbackApplied = '1';
        img.src = createFallbackAvatarDataUrl(item.name, item.color);
      };

      const nameSpan = document.createElement('span');
      nameSpan.className = 'history-chip-name';
      nameSpan.textContent = item.name;

      li.appendChild(img);
      li.appendChild(nameSpan);

      if (item.timestamp) {
        const timeSpan = document.createElement('span');
        timeSpan.className = 'history-chip-time';
        timeSpan.textContent = formatTimeShort(item.timestamp);
        li.appendChild(timeSpan);
      }

      dom.historyList.appendChild(li);
    });
  }

  /* ========================================================================
     Winner Celebration Modal & Subtle Confetti
     ======================================================================== */

  function prefersReducedMotion() {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function spawnModalConfetti() {
    if (!dom.modalConfetti) return;
    dom.modalConfetti.innerHTML = '';
    if (prefersReducedMotion()) return;

    const count = 34;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      const left = Math.random() * 100;
      const w = 6 + Math.round(Math.random() * 5);
      const h = 10 + Math.round(Math.random() * 8);
      const drift = Math.round((Math.random() - 0.5) * 140);
      const rot = Math.round(280 + Math.random() * 520) * (Math.random() > 0.5 ? 1 : -1);
      const dur = (2.1 + Math.random() * 1.4).toFixed(2);
      const delay = (Math.random() * 0.45).toFixed(2);
      const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];

      piece.style.left = left.toFixed(1) + '%';
      piece.style.setProperty('--c-w', w + 'px');
      piece.style.setProperty('--c-h', h + 'px');
      piece.style.setProperty('--c-drift', drift + 'px');
      piece.style.setProperty('--c-rot', rot + 'deg');
      piece.style.setProperty('--c-dur', dur + 's');
      piece.style.setProperty('--c-delay', delay + 's');
      piece.style.setProperty('--c-color', color);
      frag.appendChild(piece);
    }
    dom.modalConfetti.appendChild(frag);
  }

  function openWinnerModal(winner) {
    if (!dom.winnerModal || !winner) return;

    dom.winnerTitle.textContent = 'Voittaja on ' + winner.name + '!';
    dom.winnerSubtitle.textContent =
      'Onnea kierroksen voittajalle — kaikki viisi pysyvät mukana seuraavallakin kierroksella.';

    dom.winnerImage.dataset.fallbackApplied = '0';
    dom.winnerImage.src = winner.image;
    dom.winnerImage.alt = winner.name;
    attachFallbackErrorHandler(dom.winnerImage, winner);

    if (dom.winnerPortraitWrap) {
      dom.winnerPortraitWrap.style.background =
        'linear-gradient(145deg, #DDB05D, ' + (winner.color || '#C8923A') + ')';
    }

    dom.winnerModal.hidden = false;
    spawnModalConfetti();

    window.requestAnimationFrame(function () {
      if (dom.winnerSpinAgainBtn) {
        dom.winnerSpinAgainBtn.focus();
      }
    });
  }

  function closeWinnerModal(restoreFocus) {
    if (state.modalTimer) {
      window.clearTimeout(state.modalTimer);
      state.modalTimer = null;
    }
    if (!dom.winnerModal || dom.winnerModal.hidden) return;

    dom.winnerModal.hidden = true;
    if (dom.modalConfetti) {
      dom.modalConfetti.innerHTML = '';
    }
    if (restoreFocus && dom.spinBtn) {
      dom.spinBtn.focus();
    }
  }

  function isWinnerModalOpen() {
    return Boolean(dom.winnerModal && !dom.winnerModal.hidden);
  }

  /* ========================================================================
     Spin Lifecycle & Wheel Integration
     ======================================================================== */

  function handleSpinStart() {
    if (state.isSpinning) return;
    state.isSpinning = true;

    closeWinnerModal(false);
    ensureAudioUnlocked();
    audioCall('playSpinStart');

    setEditingLocked(true);

    if (dom.spinBtn) {
      dom.spinBtn.disabled = true;
      dom.spinBtn.classList.add('is-spinning');
    }
    if (dom.spinBtnLabel) {
      dom.spinBtnLabel.textContent = 'Pyörii…';
    }
    if (dom.canvas) {
      dom.canvas.classList.add('is-spinning');
    }
    if (dom.wheelStatus) {
      dom.wheelStatus.textContent = 'Arvotaan voittajaa…';
    }
  }

  function handleSpinEnd(winnerParticipant, winnerIndex) {
    state.isSpinning = false;
    setEditingLocked(false);

    if (dom.spinBtn) {
      dom.spinBtn.disabled = false;
      dom.spinBtn.classList.remove('is-spinning');
    }
    if (dom.spinBtnLabel) {
      dom.spinBtnLabel.textContent = 'Pyöräytä!';
    }
    if (dom.canvas) {
      dom.canvas.classList.remove('is-spinning');
    }

    // Resolve winner cleanly; ALL 5 participants ALWAYS remain on the wheel
    let resolvedIndex = typeof winnerIndex === 'number' ? winnerIndex : -1;
    if (resolvedIndex < 0 || resolvedIndex >= state.participants.length) {
      if (winnerParticipant && winnerParticipant.id != null) {
        resolvedIndex = state.participants.findIndex(function (p) {
          return p.id === winnerParticipant.id;
        });
      }
    }
    if (resolvedIndex < 0 || resolvedIndex >= state.participants.length) {
      resolvedIndex = 0;
    }

    const winner = state.participants[resolvedIndex];
    state.lastWinnerIndex = resolvedIndex;
    updateWinnerRowHighlight();

    if (wheelEngine && typeof wheelEngine.highlightWinner === 'function') {
      wheelEngine.highlightWinner(resolvedIndex);
    }

    audioCall('playWinFanfare');

    // Record in persistent recent winners history
    state.history.unshift({
      participantId: winner.id,
      name: winner.name,
      color: winner.color,
      timestamp: Date.now()
    });
    if (state.history.length > MAX_HISTORY_ITEMS) {
      state.history = state.history.slice(0, MAX_HISTORY_ITEMS);
    }
    persistHistory();
    renderHistory();

    if (dom.wheelStatus) {
      dom.wheelStatus.textContent =
        'Viimeisin voittaja: ' + winner.name + ' — kaikki 5 pysyvät pyörässä.';
    }

    if (state.modalTimer) {
      window.clearTimeout(state.modalTimer);
    }
    state.modalTimer = window.setTimeout(function () {
      state.modalTimer = null;
      if (!state.isSpinning) {
        openWinnerModal(winner);
      }
    }, MODAL_OPEN_DELAY_MS);
  }

  function triggerSpin() {
    if (state.isSpinning) return;
    if (!wheelEngine || typeof wheelEngine.spin !== 'function') return;
    if (typeof wheelEngine.isSpinning === 'function' && wheelEngine.isSpinning()) return;

    closeWinnerModal(false);
    ensureAudioUnlocked();

    if (typeof wheelEngine.clearHighlight === 'function') {
      wheelEngine.clearHighlight();
    }

    const started = wheelEngine.spin();
    if (started && !state.isSpinning) {
      handleSpinStart();
    }
  }

  function initWheel() {
    if (!dom.canvas || typeof window.WheelEngine !== 'function') {
      if (dom.wheelStatus) {
        dom.wheelStatus.textContent = 'Pyörämoottorin lataus epäonnistui. Päivitä sivu.';
      }
      return;
    }

    wheelEngine = new window.WheelEngine(dom.canvas, {
      participants: getWheelParticipants(),
      clickToSpin: false,
      onTick: function (speedNorm) {
        audioCall('playTick', speedNorm);
      },
      onSpinStart: handleSpinStart,
      onSpinEnd: handleSpinEnd,
      onCanvasClick: triggerSpin
    });

    const scheduleResize = function () {
      if (resizeRafId) return;
      resizeRafId = window.requestAnimationFrame(function () {
        resizeRafId = null;
        if (wheelEngine && typeof wheelEngine.resize === 'function') {
          wheelEngine.resize();
        }
      });
    };

    if (typeof window.ResizeObserver === 'function' && dom.canvasWrap) {
      const ro = new window.ResizeObserver(scheduleResize);
      ro.observe(dom.canvasWrap);
    }
    window.addEventListener('resize', scheduleResize);
  }

  /* ========================================================================
     Global Event Wiring & Boot
     ======================================================================== */

  function bindGlobalEvents() {
    // Unlock Web Audio cleanly on very first user gesture
    const unlockOnce = function () {
      ensureAudioUnlocked();
    };
    document.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
    document.addEventListener('keydown', unlockOnce, { once: true, passive: true });

    if (dom.spinBtn) {
      dom.spinBtn.addEventListener('click', triggerSpin);
    }

    if (dom.resetDefaultsBtn) {
      dom.resetDefaultsBtn.addEventListener('click', function () {
        if (state.isSpinning) return;
        ensureAudioUnlocked();
        audioCall('playUiClick');

        state.participants = cloneDefaults();
        state.lastWinnerIndex = null;
        persistParticipants();

        if (wheelEngine && typeof wheelEngine.clearHighlight === 'function') {
          wheelEngine.clearHighlight();
        }
        syncWheelParticipants();
        renderParticipantsList();
        renderHistory();

        if (dom.wheelStatus) {
          dom.wheelStatus.textContent = 'Klikkaa pyörää tai paina välilyöntiä';
        }
        showToast('Oletusnimet ja -kuvat palautettu.');
      });
    }

    if (dom.clearHistoryBtn) {
      dom.clearHistoryBtn.addEventListener('click', function () {
        if (state.isSpinning) return;
        ensureAudioUnlocked();
        audioCall('playUiClick');
        state.history = [];
        persistHistory();
        renderHistory();
        showToast('Arvontahistoria tyhjennetty.');
      });
    }

    // Winner modal buttons & backdrop click
    if (dom.winnerSpinAgainBtn) {
      dom.winnerSpinAgainBtn.addEventListener('click', function () {
        ensureAudioUnlocked();
        triggerSpin();
      });
    }

    if (dom.winnerCloseBtn) {
      dom.winnerCloseBtn.addEventListener('click', function () {
        ensureAudioUnlocked();
        audioCall('playUiClick');
        closeWinnerModal(true);
      });
    }

    if (dom.winnerCloseIcon) {
      dom.winnerCloseIcon.addEventListener('click', function () {
        ensureAudioUnlocked();
        audioCall('playUiClick');
        closeWinnerModal(true);
      });
    }

    if (dom.winnerModal) {
      dom.winnerModal.addEventListener('click', function (e) {
        if (e.target === dom.winnerModal) {
          audioCall('playUiClick');
          closeWinnerModal(true);
        }
      });
    }

    // Keyboard shortcuts: Space to spin, Escape to close modal
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isWinnerModalOpen()) {
        e.preventDefault();
        closeWinnerModal(true);
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        if (isWinnerModalOpen() || state.isSpinning) return;
        const active = document.activeElement;
        if (active) {
          const tag = active.tagName;
          if (
            tag === 'INPUT' ||
            tag === 'TEXTAREA' ||
            tag === 'SELECT' ||
            tag === 'BUTTON' ||
            active.isContentEditable
          ) {
            return;
          }
        }
        e.preventDefault();
        triggerSpin();
      }
    });
  }

  function init() {
    loadState();
    syncAudioUi();
    bindAudioControls();
    renderParticipantsList();
    renderHistory();
    initWheel();
    bindGlobalEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
