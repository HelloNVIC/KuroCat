/* KuroCat Typecho plugin — front-end adapter
 * Reuses KuroCat's MIT-licensed spec.js + renderer.js (copied verbatim from
 * https://github.com/chanke17/KuroCat homepage/pet/).
 */
(function () {
  'use strict';

  var Spec = window.KuroSpec;
  var Renderer = window.KuroRenderer;
  var config = window.KuroCatConfig;
  var root = document.getElementById('kurocat-root');
  var canvas = document.getElementById('kurocat-canvas');
  var keyCounterEl = document.getElementById('kurocat-keys');

  if (!Spec || !Renderer || !config || !root || !canvas) {
    return;
  }

  try {
    init();
  } catch (err) {
    if (root) {
      root.style.display = 'none';
    }
    if (window.console && console.warn) {
      console.warn('[KuroCat] initialisation failed', err);
    }
  }

  function init() {
    var ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable');
    }

    var LOGICAL_W = 360;
    var LOGICAL_H = 320;
    var MIN_MOBILE_WIDTH = 500;

    var settings = {
      position: config.position === 'right' ? 'right' : 'left',
      scale: clamp(parseFloat(config.scale) || 1, 0.5, 2),
      scaleMobile: clamp(parseFloat(config.scaleMobile) || 1, 0.5, 2),
      dizzyThreshold: clamp(parseFloat(config.dizzyThreshold) || 3.6, 1, 10),
      skin: typeof config.skin === 'string' ? config.skin : 'siamese',
      skinNames: config.skinNames && typeof config.skinNames === 'object' ? config.skinNames : {},
      switchSkins: Array.isArray(config.switchSkins) ? config.switchSkins.map(String) : null,
      keyboard: config.keyboard !== '0',
      showKeys: config.showKeys !== '0',
      keysLabel: typeof config.keysLabel === 'string' ? config.keysLabel : 'KEYS',
      hideMobile: config.hideMobile !== '0',
      draggable: config.draggable !== '0',
      allowHide: config.allowHide !== '0',
      allowSwitch: config.allowSwitch !== '0',
      randomSkin: config.randomSkin === '1',
      messagesEnabled: config.messagesEnabled !== '0',
      messages: config.messages && typeof config.messages === 'object' ? config.messages : {},
      messagesCustom: config.messagesCustom === true,
      manifest: typeof config.manifest === 'string' ? config.manifest : '',
      extraSkins: config.extraSkins && typeof config.extraSkins === 'object' ? config.extraSkins : {},
      version: typeof config.version === 'string' ? config.version : '1'
    };

    root.classList.remove('kurocat-left', 'kurocat-right');
    root.classList.add('kurocat-root', 'kurocat-' + settings.position);
    root.removeAttribute('aria-hidden');
    canvas.setAttribute('aria-hidden', 'true');
    if (keyCounterEl) {
      keyCounterEl.setAttribute('aria-hidden', 'true');
      keyCounterEl.classList.toggle('kurocat-keys-off', !settings.showKeys);
    }

    var state = Renderer.createDefaultState();
    state.dizzyThreshold = settings.dizzyThreshold;
    var pressedCaps = new Map();
    var skinEntries = [];
    var activeSkinIndex = 0;
    var activeSkin = null;
    var activeEyeTheme = 'siameseBlue';
    var activeKbTheme = 'classicMilk';
    var totalKeys = 0;
    var forcedPose = 'idle';
    var autoTypeTimer = 0;
    var nextBlinkTime = 2.4;
    var manualHidden = false;
    var mobileHidden = false;
    var pageVisible = !document.hidden;
    var canvasOnScreen = true;
    var actionBar = null;
    var switchBtn = null;
    var hideBtn = null;
    var restoreBtn = null;
    var dialogEl = null;
    var dialogTimer = 0;
    var greeted = false;
    var lastTouchMessageAt = -10000;
    var memorySessionSkin = '';
    var dragging = null;
    var posOffset = { dx: 0, dy: 0 };
    var currentScale = 1;
    var lastFrameMs = performance.now();
    var lastCanvasRatio = 0;
    var loopRunning = false;

    var live = {
      lastActivity: performance.now(),
      lastKeyTime: -10000,
      lastMouseClickTime: -10000,
      petHead: 0,
      petBody: 0,
      huntEnergy: 0,
      pointerActive: false,
      yaw: 0,
      pitch: 0,
      gazeX: 0,
      gazeY: 0,
      prevClientX: null,
      prevClientY: null,
      prevMoveTime: 0,
      lastPointerMove: 0,
      mouseVelX: 0,
      mouseVelY: 0
    };

    function clamp(v, lo, hi) {
      return v < lo ? lo : (v > hi ? hi : v);
    }

    function emit(name, detail) {
      try {
        window.dispatchEvent(new CustomEvent(name, { detail: detail }));
      } catch (err) {
        /* older browsers */
      }
    }

    function safeResolve(raw) {
      try {
        return Spec.resolveSkin(raw);
      } catch (err) {
        return null;
      }
    }

    function resizeCanvas() {
      var dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      var ratio = dpr * currentScale;
      if (ratio !== lastCanvasRatio) {
        lastCanvasRatio = ratio;
        canvas.width = Math.round(LOGICAL_W * ratio);
        canvas.height = Math.round(LOGICAL_H * ratio);
      }
    }

    function updateScale() {
      currentScale = window.innerWidth < MIN_MOBILE_WIDTH ? settings.scaleMobile : settings.scale;
      root.style.setProperty('--kurocat-scale', String(currentScale));
      resizeCanvas();
      clampPosition();
    }

    updateScale();

    /* Immediate frame-1 default so the canvas is never blank while skins load. */
    (function seedFallbackSkin() {
      if (!Array.isArray(Spec.OFFICIAL_TEMPLATES)) {
        return;
      }
      var fallback = Spec.OFFICIAL_TEMPLATES.filter(function (item) {
        return item && item.id === 'siamese';
      })[0] || Spec.OFFICIAL_TEMPLATES[0];
      var raw = fallback && (fallback.skin || fallback.fallback);
      if (raw) {
        var resolved = safeResolve(raw);
        if (resolved) {
          activeSkin = resolved;
          Renderer.preloadDecorations(resolved.decorations);
        }
      }
    })();

    function updateKeyCounter() {
      if (keyCounterEl) {
        var prefix = settings.keysLabel ? settings.keysLabel + ' ' : '';
        keyCounterEl.textContent = prefix + totalKeys;
      }
      emit('kurocat:keys', { total: totalKeys });
    }

    function setCounterVisible() {
      if (keyCounterEl) {
        keyCounterEl.classList.toggle('kurocat-keys-off', !settings.showKeys);
      }
    }

    function setPose(pose) {
      forcedPose = pose || 'idle';
      autoTypeTimer = 0;
      live.lastActivity = performance.now();
      emit('kurocat:pose', { pose: forcedPose });
    }

    /* ---------- dialog messages ---------- */

    var DEFAULT_MESSAGES = {
      welcome: ['欢迎来到本站！', '喵~ 今天也要开心哦！'],
      touch: ['你在干什么？', '再摸我就要收费啦！', '喵呜~'],
      skin: ['现在是「{name}」哦~', '「{name}」来啦~'],
      referer: ['欢迎来自「{host}」的朋友！'],
      morning: ['早上好！今天也要元气满满！'],
      afternoon: ['下午好！记得喝口水休息一下~'],
      evening: ['晚上好，欢迎回来！'],
      night: ['夜深了，早点休息哦~']
    };

    function safeSessionGet(key) {
      try {
        return window.sessionStorage.getItem(key);
      } catch (err) {
        return null;
      }
    }

    function safeSessionSet(key, value) {
      try {
        window.sessionStorage.setItem(key, value);
      } catch (err) {
        /* storage may be unavailable */
      }
    }

    function safeSessionRemove(key) {
      try {
        window.sessionStorage.removeItem(key);
      } catch (err) {
        /* storage may be unavailable */
      }
    }

    function getPeriod() {
      var hour = new Date().getHours();
      if (hour < 5 || hour >= 22) {
        return 'night';
      }
      if (hour < 11) {
        return 'morning';
      }
      if (hour < 17) {
        return 'afternoon';
      }
      return 'evening';
    }

    function externalReferrerHost() {
      if (!document.referrer) {
        return '';
      }
      try {
        var anchor = document.createElement('a');
        anchor.href = document.referrer;
        return anchor.host && anchor.host !== window.location.host ? anchor.host : '';
      } catch (err) {
        return '';
      }
    }

    function getMessagePool(type) {
      if (!settings.messagesEnabled) {
        return [];
      }
      if (!settings.messagesCustom) {
        return DEFAULT_MESSAGES[type] || [];
      }
      return settings.messages && Array.isArray(settings.messages[type])
        ? settings.messages[type]
        : [];
    }

    function fillMessage(text, vars) {
      var result = String(text || '');
      if (vars) {
        Object.keys(vars).forEach(function (key) {
          result = result.split('{' + key + '}').join(String(vars[key]));
        });
      }
      return result;
    }

    function showMessage(type, vars) {
      if (!settings.messagesEnabled || !dialogEl || manualHidden || mobileHidden
        || !root.classList.contains('kurocat-ready')) {
        return false;
      }
      var pool = getMessagePool(type);
      if (!pool.length) {
        return false;
      }
      var text = fillMessage(pool[Math.floor(Math.random() * pool.length)], vars);
      if (!text) {
        return false;
      }
      if (type === 'skin' && vars && vars.name
        && text.indexOf(String(vars.name)) === -1) {
        text += '（' + vars.name + '）';
      }

      dialogEl.textContent = text;
      dialogEl.classList.add('active');
      if (dialogTimer) {
        window.clearTimeout(dialogTimer);
      }
      dialogTimer = window.setTimeout(function () {
        dialogEl.classList.remove('active');
        dialogTimer = 0;
      }, 4000);
      emit('kurocat:message', { type: type, text: text });
      return true;
    }

    function greet() {
      if (!settings.messagesEnabled || greeted || manualHidden || mobileHidden
        || !root.classList.contains('kurocat-ready')) {
        return;
      }
      if (safeSessionGet('kurocat.greeted') === '1') {
        greeted = true;
        return;
      }

      var host = externalReferrerHost();
      var type = '';
      var vars = {};
      if (host && getMessagePool('referer').length) {
        type = 'referer';
        vars.host = host;
      } else {
        var period = getPeriod();
        if (getMessagePool(period).length) {
          type = period;
        } else if (getMessagePool('welcome').length) {
          type = 'welcome';
        }
      }
      if (!type) {
        return;
      }
      if (showMessage(type, vars)) {
        greeted = true;
        safeSessionSet('kurocat.greeted', '1');
      }
    }

    function showTouchMessage() {
      var now = performance.now();
      if (now - lastTouchMessageAt < 6000) {
        return;
      }
      if (showMessage('touch')) {
        lastTouchMessageAt = now;
      }
    }

    function showSkinMessage(name) {
      showMessage('skin', { name: name || '' });
    }

    function selectSkinById(id) {
      var idx = skinEntries.findIndex(function (item) {
        return item.id === id;
      });
      if (idx === -1) {
        return false;
      }
      activeSkinIndex = idx;
      var item = skinEntries[idx];
      activeSkin = item.resolved;
      activeEyeTheme = item.eyeTheme || 'siameseBlue';
      activeKbTheme = (item.id === 'black')
        ? 'classicMilk'
        : (item.id === 'siamese' || item.id === 'mackerel-tabby' ? 'retroCream' : 'classicMilk');
      Renderer.preloadDecorations(item.resolved.decorations);
      emit('kurocat:skin', { id: item.id, index: idx });
      return true;
    }

    function clientToCanvasPos(clientX, clientY) {
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        return { x: LOGICAL_W / 2, y: LOGICAL_H / 2 };
      }
      return {
        x: ((clientX - rect.left) / rect.width) * LOGICAL_W,
        y: ((clientY - rect.top) / rect.height) * LOGICAL_H
      };
    }

    function isInteractivePoint(pos, hit) {
      return hit === 'head' || hit === 'body' || hit === 'mouse' || hit === 'keyboard';
    }

    /* ---------- position persistence ---------- */

    function loadPosition() {
      if (!settings.draggable) {
        try {
          window.localStorage.removeItem('kurocat.pos');
        } catch (err) {
          /* storage may be unavailable */
        }
        return { dx: 0, dy: 0 };
      }
      try {
        var raw = JSON.parse(window.localStorage.getItem('kurocat.pos') || 'null');
        if (
          raw &&
          raw.side === settings.position &&
          isFinite(raw.dx) &&
          isFinite(raw.dy)
        ) {
          return { dx: Number(raw.dx), dy: Number(raw.dy) };
        }
      } catch (err) {
        /* ignore corrupt values */
      }
      return { dx: 0, dy: 0 };
    }

    function savePosition() {
      if (!settings.draggable) {
        return;
      }
      try {
        window.localStorage.setItem('kurocat.pos', JSON.stringify({
          side: settings.position,
          dx: Math.round(posOffset.dx),
          dy: Math.round(posOffset.dy)
        }));
      } catch (err) {
        /* storage may be unavailable */
      }
    }

    function applyPosition() {
      root.style.transform = 'translate3d(' + posOffset.dx.toFixed(1) + 'px, '
        + posOffset.dy.toFixed(1) + 'px, 0)';
    }

    function clampPosition() {
      var width = root.offsetWidth || (LOGICAL_W * currentScale);
      var height = root.offsetHeight || (LOGICAL_H * currentScale);
      var maxDx = Math.max(0, window.innerWidth - width);
      var maxDy = Math.max(0, window.innerHeight - height);

      if (settings.position === 'left') {
        posOffset.dx = clamp(posOffset.dx, 0, maxDx);
      } else {
        posOffset.dx = clamp(posOffset.dx, -maxDx, 0);
      }
      posOffset.dy = clamp(posOffset.dy, -maxDy, 0);
      applyPosition();
    }

    /* ---------- hide / restore ---------- */

    function applyVisibility() {
      root.classList.toggle('kurocat-manual-hidden', manualHidden);
      root.classList.toggle('kurocat-mobile-hidden', mobileHidden && !manualHidden);
      if (restoreBtn) {
        restoreBtn.classList.toggle('kurocat-visible', manualHidden && settings.allowHide);
      }
      lastFrameMs = performance.now();
    }

    function updateMobile() {
      mobileHidden = settings.hideMobile && window.innerWidth < MIN_MOBILE_WIDTH;
      updateScale();
      applyVisibility();
      if (!mobileHidden && !manualHidden) {
        startLoop();
        window.setTimeout(greet, 200);
      }
    }

    function hidePet() {
      if (!settings.allowHide) {
        return;
      }
      manualHidden = true;
      pressedCaps.clear();
      try {
        window.localStorage.setItem('kurocat.hidden', '1');
      } catch (err) {
        /* storage may be unavailable */
      }
      applyVisibility();
      emit('kurocat:hidden', { hidden: true });
    }

    function showPet() {
      manualHidden = false;
      try {
        window.localStorage.removeItem('kurocat.hidden');
      } catch (err) {
        /* storage may be unavailable */
      }
      live.lastActivity = performance.now();
      applyVisibility();
      startLoop();
      window.setTimeout(greet, 300);
      emit('kurocat:hidden', { hidden: false });
    }

    function createDialog() {
      dialogEl = document.createElement('div');
      dialogEl.id = 'kurocat-dialog';
      dialogEl.className = 'kurocat-dialog';
      dialogEl.setAttribute('role', 'status');
      dialogEl.setAttribute('aria-live', 'polite');
      dialogEl.setAttribute('aria-atomic', 'true');
      root.appendChild(dialogEl);
    }

    function createControls() {
      actionBar = document.createElement('div');
      actionBar.className = 'kurocat-actions';

      var switchAllowed = !Array.isArray(settings.switchSkins) || settings.switchSkins.length > 0;
      if (settings.allowSwitch && switchAllowed) {
        switchBtn = document.createElement('button');
        switchBtn.type = 'button';
        switchBtn.className = 'kurocat-action-btn kurocat-switch-btn';
        switchBtn.setAttribute('aria-label', '换一只猫');
        switchBtn.setAttribute('title', '换一只猫');
        switchBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">'
          + '<path fill="#fff" d="M12 13.5c-2.5 0-4.6 1.7-4.6 3.6 0 1.4 1.1 2.3 2.5 2.3 1 0 1.6-.4 2.1-.4s1.1.4 2.1.4c1.4 0 2.5-.9 2.5-2.3 0-1.9-2.1-3.6-4.6-3.6zM6.7 9.2c-.9-.2-1.8.7-2 1.9-.2 1.2.4 2.3 1.3 2.5.9.2 1.8-.7 2-1.9.2-1.2-.4-2.3-1.3-2.5zm10.6 0c-.9.2-1.5 1.3-1.3 2.5.2 1.2 1.1 2.1 2 1.9.9-.2 1.5-1.3 1.3-2.5-.2-1.2-1.1-2.1-2-1.9zM9.3 4.7c-.9.1-1.5 1.3-1.3 2.6.2 1.3 1.1 2.3 2 2.2.9-.1 1.5-1.3 1.3-2.6-.2-1.3-1.1-2.3-2-2.2zm5.4 0c-.9-.1-1.8.9-2 2.2-.2 1.3.4 2.5 1.3 2.6.9.1 1.8-.9 2-2.2.2-1.3-.4-2.5-1.3-2.6z"/>'
          + '</svg>';
        switchBtn.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          cycleSkin(1).catch(function () {
            /* keep current skin */
          });
        });
        actionBar.appendChild(switchBtn);
      }

      if (settings.allowHide) {
        hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'kurocat-action-btn kurocat-hide-btn';
        hideBtn.setAttribute('aria-label', '隐藏桌宠');
        hideBtn.setAttribute('title', '隐藏桌宠');
        hideBtn.textContent = '×';
        hideBtn.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          hidePet();
        });
        actionBar.appendChild(hideBtn);

        restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'kurocat-restore kurocat-' + settings.position;
        restoreBtn.setAttribute('aria-label', '显示桌宠');
        restoreBtn.setAttribute('title', '显示桌宠');
        restoreBtn.textContent = '🐱';
        restoreBtn.addEventListener('click', function (event) {
          event.preventDefault();
          showPet();
        });
        document.body.appendChild(restoreBtn);

        try {
          manualHidden = window.localStorage.getItem('kurocat.hidden') === '1';
        } catch (err) {
          manualHidden = false;
        }
      } else {
        manualHidden = false;
        try {
          window.localStorage.removeItem('kurocat.hidden');
        } catch (err) {
          /* storage may be unavailable */
        }
      }

      if (actionBar.children.length) {
        root.appendChild(actionBar);
      }
    }

    /* ---------- pointer tracking ---------- */

    window.addEventListener('pointermove', function (event) {
      var now = performance.now();
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        return;
      }

      if ((actionBar && actionBar.contains(event.target))
        || (restoreBtn && event.target === restoreBtn)) {
        root.classList.add('kurocat-hover');
        return;
      }

      var centerX = rect.left + rect.width * 0.5;
      var centerY = rect.top + rect.height * 0.42;
      var nx = clamp((event.clientX - centerX) / Math.max(220, window.innerWidth * 0.42), -1, 1);
      var ny = clamp((event.clientY - centerY) / Math.max(180, window.innerHeight * 0.42), -1, 1);
      live.pointerActive = true;
      live.lastActivity = now;
      live.lastPointerMove = now;
      live.yaw = nx;
      live.pitch = ny * 0.85;
      live.gazeX = nx;
      live.gazeY = ny;

      if (live.prevClientX !== null && now - live.prevMoveTime < 120) {
        var dtSec = Math.max(0.008, (now - live.prevMoveTime) / 1000);
        var vx = (event.clientX - live.prevClientX) / dtSec;
        var vy = (event.clientY - live.prevClientY) / dtSec;
        var speed = Math.sqrt(vx * vx + vy * vy);
        live.mouseVelX = vx;
        live.mouseVelY = vy;
        if (speed > 1350) {
          live.huntEnergy = clamp(live.huntEnergy + (speed - 1100) / 3600, 0, 1);
          live.lastActivity = now;
        }
      }
      live.prevClientX = event.clientX;
      live.prevClientY = event.clientY;
      live.prevMoveTime = now;

      if (dragging && event.pointerId === dragging.pointerId) {
        var dxTotal = event.clientX - dragging.startX;
        var dyTotal = event.clientY - dragging.startY;
        if (!dragging.engaged && Math.sqrt(dxTotal * dxTotal + dyTotal * dyTotal) > 6) {
          dragging.engaged = true;
          root.classList.add('kurocat-dragging');
          if (forcedPose !== 'idle') {
            setPose('idle');
          }
        }
        if (dragging.engaged) {
          live.lastActivity = now;
          posOffset.dx = dragging.baseDx + dxTotal;
          posOffset.dy = dragging.baseDy + dyTotal;
          clampPosition();

          var swingX = clamp(-(event.clientX - dragging.lastX) * 0.065, -0.95, 0.95);
          var swingY = clamp(-(event.clientY - dragging.lastY) * 0.055, -0.78, 0.78);
          state.dragSwingTarget = clamp((state.dragSwingTarget || 0) * 0.65 + swingX * 0.65, -0.95, 0.95);
          state.dragSwingYTarget = clamp((state.dragSwingYTarget || 0) * 0.65 + swingY * 0.65, -0.78, 0.78);
          dragging.lastX = event.clientX;
          dragging.lastY = event.clientY;
        }
        return;
      }

      var pos = clientToCanvasPos(event.clientX, event.clientY);
      var inCanvas = pos.x >= 0 && pos.x <= LOGICAL_W && pos.y >= 0 && pos.y <= LOGICAL_H;
      var hit = activeSkin && inCanvas ? Renderer.hitTestCat(pos, activeSkin, state) : null;
      var interactive = !!activeSkin && inCanvas && isInteractivePoint(pos, hit);

      canvas.style.pointerEvents = interactive ? 'auto' : 'none';
      root.classList.toggle('kurocat-hover', inCanvas);
      root.classList.toggle('kurocat-interactive', interactive);

      if (activeSkin && inCanvas && typeof Renderer.updateTailHover === 'function') {
        Renderer.updateTailHover(state, activeSkin, pos);
      }

      if (activeSkin && (hit === 'head' || hit === 'body')) {
        if (hit === 'head') {
          live.petHead = Math.min(1, live.petHead + 0.14);
          live.lastActivity = now;
        } else {
          live.petBody = Math.min(1, live.petBody + 0.10);
          live.lastActivity = now;
        }
      }
    }, { passive: true });

    function handlePointerDown(event) {
      if (!activeSkin) {
        return;
      }
      var now = performance.now();
      live.lastActivity = now;
      var pos = clientToCanvasPos(event.clientX, event.clientY);
      var hit = Renderer.hitTestCat(pos, activeSkin, state);

      if (hit === 'head' || hit === 'body') {
        if (settings.draggable) {
          try {
            canvas.setPointerCapture(event.pointerId);
          } catch (err) {
            /* pointer capture may be unavailable */
          }
          dragging = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            lastX: event.clientX,
            lastY: event.clientY,
            baseDx: posOffset.dx,
            baseDy: posOffset.dy,
            hit: hit,
            engaged: false
          };
        } else if (hit === 'head') {
          live.petHead = 1.0;
          showTouchMessage();
        } else {
          live.petBody = 0.9;
          showTouchMessage();
        }
        return;
      }

      if (hit === 'mouse') {
        if (forcedPose !== 'idle') {
          setPose('idle');
        }
        live.lastMouseClickTime = now;
        Renderer.triggerMouseClick(state, activeSkin, event.button === 2);
        totalKeys += 1;
        updateKeyCounter();
      } else if (hit === 'keyboard') {
        if (forcedPose !== 'idle') {
          setPose('idle');
        }
        var cap = Renderer.findNearestKeycap(pos, activeSkin);
        live.lastKeyTime = now;
        Renderer.triggerKeyTap(state, activeSkin, cap);
        totalKeys += 1;
        updateKeyCounter();
      }
    }

    canvas.addEventListener('pointerdown', handlePointerDown);

    /* Touch taps do not fire a pointermove before pointerdown, so the canvas may
     * still be pointer-events:none. Capture at window level and start the same
     * interaction when the point is on the cat or its keyboard/mouse props. */
    window.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse') {
        return;
      }
      if (!activeSkin || manualHidden || mobileHidden
        || !root.classList.contains('kurocat-ready')) {
        return;
      }
      if (event.target === canvas || (actionBar && actionBar.contains(event.target))
        || (restoreBtn && event.target === restoreBtn)) {
        return;
      }
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        return;
      }
      var pos = clientToCanvasPos(event.clientX, event.clientY);
      var inCanvas = pos.x >= 0 && pos.x <= LOGICAL_W && pos.y >= 0 && pos.y <= LOGICAL_H;
      if (!inCanvas) {
        return;
      }
      var hit = Renderer.hitTestCat(pos, activeSkin, state);
      if (!isInteractivePoint(pos, hit)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      canvas.style.pointerEvents = 'auto';
      root.classList.add('kurocat-interactive');
      handlePointerDown(event);
    }, { capture: true });

    function resetTouchPointerEvents(event) {
      if (event.pointerType === 'mouse') {
        return;
      }
      // Touch has no persistent hover: after the gesture ends, restore
      // click-through for transparent canvas areas.
      canvas.style.pointerEvents = 'none';
      root.classList.remove('kurocat-interactive');
    }

    window.addEventListener('pointerup', resetTouchPointerEvents, { capture: true });
    window.addEventListener('pointercancel', resetTouchPointerEvents, { capture: true });

    function endDrag(event) {
      if (!dragging || event.pointerId !== dragging.pointerId) {
        return;
      }
      var wasEngaged = dragging.engaged;
      var hit = dragging.hit;
      dragging = null;
      root.classList.remove('kurocat-dragging');
      if (wasEngaged) {
        savePosition();
      } else if (hit === 'head') {
        live.petHead = 1.0;
        showTouchMessage();
      } else {
        live.petBody = 0.9;
        showTouchMessage();
      }
    }

    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    /* ---------- keyboard ---------- */

    function isEditableTarget(target) {
      if (!target) {
        return false;
      }
      var tag = (target.tagName || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || target.isContentEditable === true;
    }

    if (settings.keyboard || settings.showKeys) {
      window.addEventListener('keydown', function (event) {
        if (!activeSkin || manualHidden || mobileHidden || isEditableTarget(event.target)) {
          return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        var now = performance.now();
        live.lastActivity = now;

        // The counter is independent from the typing animation setting.
        if (!settings.keyboard) {
          if (!event.repeat) {
            totalKeys += 1;
            updateKeyCounter();
          }
          return;
        }

        live.lastKeyTime = now;
        if (forcedPose !== 'idle' && forcedPose !== 'typing') {
          setPose('idle');
        }
        var cap = Renderer.mapKeyboardEventToCap(event);
        if (!event.repeat) {
          pressedCaps.set(event.code || event.key, cap);
          Renderer.triggerKeyTap(state, activeSkin, cap);
          totalKeys += 1;
          updateKeyCounter();
        }
      });

      if (settings.keyboard) {
        window.addEventListener('keyup', function (event) {
          pressedCaps.delete(event.code || event.key);
        });

        window.addEventListener('blur', function () {
          pressedCaps.clear();
        });
      }
    }

    /* ---------- visibility / layout ---------- */

    document.addEventListener('visibilitychange', function () {
      pageVisible = !document.hidden;
      if (pageVisible) {
        startLoop();
      }
    });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          canvasOnScreen = entry.isIntersecting;
        });
        if (canvasOnScreen) {
          startLoop();
        }
      }, { rootMargin: '120px' }).observe(root);
    }

    window.addEventListener('resize', function () {
      updateMobile();
    });

    /* ---------- main loop ---------- */

    function startLoop() {
      if (loopRunning) {
        return;
      }
      loopRunning = true;
      lastFrameMs = performance.now();
      window.requestAnimationFrame(tick);
    }

    function tick(nowMs) {
      if (!activeSkin || manualHidden || mobileHidden || !pageVisible || !canvasOnScreen) {
        loopRunning = false;
        return;
      }
      loopRunning = true;

      var dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      state.time += dt;

      var targetMouseX = clamp((live.mouseVelX || 0) * 0.0045, -5.5, 5.5);
      var targetMouseY = clamp(-(live.mouseVelY || 0) * 0.0045, -4.5, 4.5);
      var mouseK = Math.min(1, dt * 12);
      state.mouseOffsetX += (targetMouseX - state.mouseOffsetX) * mouseK;
      state.mouseOffsetY += (targetMouseY - state.mouseOffsetY) * mouseK;
      live.mouseVelX *= Math.max(0, 1 - dt * 8);
      live.mouseVelY *= Math.max(0, 1 - dt * 8);

      var isPointerDragging = !!(dragging && dragging.engaged);
      var isDraggingNow = isPointerDragging || forcedPose === 'drag';

      live.petHead = Math.max(0, live.petHead - dt * 0.55);
      live.petBody = Math.max(0, live.petBody - dt * 0.55);
      live.huntEnergy = Math.max(0, live.huntEnergy - dt * 0.85);

      var heldCaps = Array.from(pressedCaps.values());
      for (var i = 0; i < heldCaps.length; i++) {
        state.keyGlow[heldCaps[i].id] = 1.0;
      }
      var glowKeys = Object.keys(state.keyGlow);
      for (var g = 0; g < glowKeys.length; g++) {
        var gk = glowKeys[g];
        var stillHeld = heldCaps.some(function (c) {
          return c.id === gk;
        });
        if (!stillHeld) {
          state.keyGlow[gk] = Math.max(0, state.keyGlow[gk] - dt * 3.8);
          if (state.keyGlow[gk] <= 0.01) {
            delete state.keyGlow[gk];
          }
        }
      }

      state.tailPhase += dt * (live.huntEnergy > 0.25 ? 5.2 : 2.2);
      var idleSec = (nowMs - live.lastActivity) / 1000;
      var isSleeping = !isDraggingNow && heldCaps.length === 0 && forcedPose === 'idle' && idleSec > 24;

      if (!isSleeping && forcedPose !== 'sleep' && live.petHead < 0.35) {
        if (state.time >= nextBlinkTime) {
          var blinkEl = state.time - nextBlinkTime;
          if (blinkEl < 0.08) {
            state.blinkProgress = blinkEl / 0.08;
          } else if (blinkEl < 0.17) {
            state.blinkProgress = 1 - (blinkEl - 0.08) / 0.09;
          } else {
            state.blinkProgress = 0;
            nextBlinkTime = state.time + 2.6 + Math.random() * 2.4;
          }
        }
      } else {
        state.blinkProgress += (0 - state.blinkProgress) * Math.min(1, dt * 10);
      }

      var tYaw = live.pointerActive ? live.yaw : Math.sin(state.time * 0.75) * 0.14;
      var tPitch = live.pointerActive ? live.pitch : 0;
      var tHunt = 0;
      var tPetH = 0;
      var tPetB = 0;
      var tSleep = 0;
      var tEarFold = 0;
      var tHind = 0;
      var tSquash = 1;
      var tHeadY = 0;
      var isDouni = activeSkin.renderStyle === 'douni' || activeSkin.typingStyle === 'douni';
      var effectivePose = 'idle';
      state.tailTypingTarget = 0;

      if (isDraggingNow) {
        effectivePose = 'drag';
        tYaw = 0;
        tPitch = 0;
        state.leftPawActive = false;
        state.rightPawActive = false;
      } else if (forcedPose === 'petHead') {
        effectivePose = 'petHead';
        tPetH = 1;
        tEarFold = 0.78;
        tSquash = 0.95;
        tHeadY = 3;
        state.leftPawActive = false;
        state.rightPawActive = false;
      } else if (forcedPose === 'sleep') {
        effectivePose = 'sleep';
        tSleep = 1;
        tPitch = 0.35;
        tHeadY = 6;
        tEarFold = 0.32;
        state.leftPawActive = false;
        state.rightPawActive = false;
      } else if (forcedPose === 'dizzy') {
        effectivePose = 'dizzy';
        tYaw = 0;
        tPitch = 0;
        state.leftPawActive = false;
        state.rightPawActive = false;
      } else if (forcedPose === 'anger') {
        effectivePose = 'anger';
        tPitch = 0.22;
      } else if (forcedPose === 'typing') {
        effectivePose = 'typing';
        autoTypeTimer += dt;
        if (autoTypeTimer > (isDouni ? 0.18 : 0.21)) {
          autoTypeTimer = 0;
          Renderer.triggerKeyTap(state, activeSkin);
        }
        tPitch = 0.26;
      } else {
        var recentKey = heldCaps.length > 0 || (nowMs - live.lastKeyTime < 220);
        var recentMouse = nowMs - live.lastMouseClickTime < 340;
        if (recentKey) {
          effectivePose = 'typing';
          tPitch = Math.max(tPitch, 0.22);
          tSquash = 0.97;
        }
        if (!recentKey && !recentMouse) {
          state.leftPawActive = false;
          state.rightPawActive = false;
        } else if (recentMouse && !recentKey) {
          state.rightPawActive = false;
        }

        // Port of native CatPhysics `leftPawOnMouse`: while the visitor has
        // recently moved the pointer, the cat rests its left paw on the drawn
        // mouse prop (which itself jiggles with pointer velocity).
        var pointerRecent = (nowMs - live.lastPointerMove) < 2200;
        if (!isDouni && !recentKey && !recentMouse && pointerRecent
          && !isSleeping && live.petHead < 0.08 && live.petBody < 0.08) {
          state.leftPaw = {
            x: Renderer.MOUSE_BASE.x + (state.mouseOffsetX || 0) + 2,
            y: Renderer.MOUSE_BASE.y + (state.mouseOffsetY || 0) - 3
          };
          state.leftPawActive = true;
        }
        if (heldCaps.length >= 3 && !isDouni) {
          var c3 = heldCaps[2];
          state.hindFoot = Renderer.screenQuadPoint(
            1 - (c3.xUnits + c3.widthUnits * 0.5),
            1 - (c3.row + 0.5) / 5
          );
          tHind = 1;
        }
        if (heldCaps.length >= 4 && !isDouni) {
          var c4 = heldCaps[3];
          state.tailTipGoal = Renderer.screenQuadPoint(
            1 - (c4.xUnits + c4.widthUnits * 0.5),
            1 - (c4.row + 0.5) / 5
          );
          state.tailTypingTarget = 1;
        }
        if (live.petHead > 0.08) {
          tPetH = live.petHead;
          tEarFold = Math.max(tEarFold, live.petHead * 0.78);
          tSquash = Math.min(tSquash, 1 - live.petHead * 0.05);
          tHeadY = Math.max(tHeadY, live.petHead * 3);
        }
        if (live.petBody > 0.08) {
          tPetB = live.petBody;
          tEarFold = Math.max(tEarFold, live.petBody * 0.45);
          tSquash = Math.min(tSquash, 1 - live.petBody * 0.04);
        }
        if (live.huntEnergy > 0.12 && live.petHead < 0.25) {
          tHunt = live.huntEnergy;
          tSquash = Math.min(tSquash, 1 - live.huntEnergy * 0.10);
          tHeadY = Math.max(tHeadY, live.huntEnergy * 7);
          tEarFold = Math.max(tEarFold, live.huntEnergy * 0.45);
        }
        if (isSleeping) {
          tSleep = Math.min(1, (idleSec - 24) / 3.0);
          tPitch = 0.35 * tSleep;
          tHeadY = 6 * tSleep;
          tEarFold = 0.32 * tSleep;
        }
      }

      var k = Math.min(1, dt * 9);
      var lerp = function (a, b) {
        return a + (b - a) * k;
      };
      state.headYaw = lerp(state.headYaw, tYaw);
      state.headPitch = lerp(state.headPitch, tPitch);
      state.headTilt = lerp(state.headTilt, tYaw * 0.06);
      state.bodyTilt = lerp(state.bodyTilt, tYaw * 0.04);
      state.eyeGazeX = lerp(state.eyeGazeX, live.pointerActive ? live.gazeX : tYaw);
      state.eyeGazeY = lerp(state.eyeGazeY, live.pointerActive ? live.gazeY : tPitch);
      state.huntIntensity = lerp(state.huntIntensity, tHunt);
      state.petHead = lerp(state.petHead, tPetH);
      state.petBody = lerp(state.petBody, tPetB);
      state.sleepiness = lerp(state.sleepiness, tSleep);
      state.earFold = lerp(state.earFold, tEarFold);
      state.earTwitch = lerp(state.earTwitch, 0);
      state.bodySquash = lerp(state.bodySquash, tSquash);
      state.headOffsetY = lerp(state.headOffsetY, tHeadY);
      state.hindFootActive = lerp(state.hindFootActive, tHind);
      Renderer.stepPhysicsExtras(state, activeSkin, effectivePose, dt);

      if (!state.leftPawActive) {
        state.leftPaw.x = lerp(state.leftPaw.x, Renderer.LEFT_PAW_REST.x);
        state.leftPaw.y = lerp(state.leftPaw.y, Renderer.LEFT_PAW_REST.y);
      }
      if (!state.rightPawActive) {
        state.rightPaw.x = lerp(state.rightPaw.x, Renderer.RIGHT_PAW_REST.x);
        state.rightPaw.y = lerp(state.rightPaw.y, Renderer.RIGHT_PAW_REST.y);
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      Renderer.drawScene(ctx, activeSkin, state, {
        kbTheme: activeKbTheme,
        eyeTheme: activeEyeTheme,
        whiteOutline: true
      });

      window.requestAnimationFrame(tick);
    }

    /* ---------- skins ---------- */

    function addManifestEntry(entry) {
      if (!entry || typeof entry.id !== 'string') {
        return;
      }
      var raw = entry.skin || entry.fallback;
      if (!raw) {
        return;
      }
      var resolved = safeResolve(raw);
      if (!resolved) {
        return;
      }
      var fallbackLabel = raw.name || entry.id;
      var item = {
        id: entry.id,
        labelZh: entry.labelZh || fallbackLabel,
        labelEn: entry.labelEn || fallbackLabel,
        eyeTheme: entry.eyeTheme,
        resolved: resolved,
        extra: false
      };
      var existingIndex = skinEntries.findIndex(function (skin) {
        return skin.id === entry.id;
      });
      if (existingIndex !== -1) {
        skinEntries[existingIndex] = item;
      } else {
        skinEntries.push(item);
      }
    }

    function addTemplateEntries() {
      if (!Array.isArray(Spec.OFFICIAL_TEMPLATES)) {
        return;
      }
      Spec.OFFICIAL_TEMPLATES.forEach(function (entry) {
        addManifestEntry(entry);
      });
    }

    function fetchJson(url, timeoutMs) {
      var controller = null;
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
      }
      var timer = null;
      if (controller) {
        timer = window.setTimeout(function () {
          controller.abort();
        }, timeoutMs || 12000);
      }
      var options = { credentials: 'same-origin' };
      if (controller) {
        options.signal = controller.signal;
      }
      return fetch(url, options).then(function (response) {
        return response.json();
      }).then(function (data) {
        if (timer) {
          window.clearTimeout(timer);
        }
        return data;
      }, function (err) {
        if (timer) {
          window.clearTimeout(timer);
        }
        throw err;
      });
    }

    function addExtraSkin(id, raw) {
      var resolved = safeResolve(raw);
      if (!resolved) {
        return false;
      }
      var entry = {
        id: id,
        labelZh: raw && raw.name ? raw.name : id,
        labelEn: raw && raw.name ? raw.name : id,
        eyeTheme: 'siameseBlue',
        resolved: resolved,
        extra: true
      };
      var existingIndex = skinEntries.findIndex(function (item) {
        return item.id === id;
      });
      if (existingIndex !== -1) {
        skinEntries[existingIndex] = entry;
      } else {
        skinEntries.push(entry);
      }
      return true;
    }

    function allSkinIds() {
      var ids = skinEntries.map(function (item) {
        return item.id;
      });
      Object.keys(settings.extraSkins).forEach(function (id) {
        if (ids.indexOf(id) === -1) {
          ids.push(id);
        }
      });
      return ids;
    }

    function switchableSkinIds() {
      var all = allSkinIds();
      if (!Array.isArray(settings.switchSkins)) {
        return all;
      }
      return all.filter(function (id) {
        return settings.switchSkins.indexOf(String(id)) !== -1;
      });
    }

    function getActiveSkinId() {
      return skinEntries[activeSkinIndex] ? skinEntries[activeSkinIndex].id : settings.skin;
    }

    function getSessionSkin() {
      if (!settings.allowSwitch) {
        memorySessionSkin = '';
        safeSessionRemove('kurocat.skin');
        return '';
      }
      var stored = safeSessionGet('kurocat.skin');
      return typeof stored === 'string' && stored ? stored : memorySessionSkin;
    }

    function rememberSessionSkin(id) {
      memorySessionSkin = id;
      safeSessionSet('kurocat.skin', id);
    }

    function resolveDesiredSkin() {
      var pool = switchableSkinIds();
      var sessionSkin = getSessionSkin();
      if (sessionSkin && pool.indexOf(sessionSkin) !== -1) {
        return sessionSkin;
      }
      if (settings.randomSkin && pool.length) {
        return pool[Math.floor(Math.random() * pool.length)];
      }
      var all = allSkinIds();
      if (all.indexOf(settings.skin) !== -1) {
        return settings.skin;
      }
      return all.length ? all[0] : settings.skin;
    }

    function displayName(id, fallback) {
      var alias = settings.skinNames[id];
      return typeof alias === 'string' && alias ? alias : fallback;
    }

    function getSkinLabel(id) {
      var entry = skinEntries.filter(function (item) {
        return item.id === id;
      })[0];
      var fallback = entry ? (entry.labelZh || entry.labelEn || entry.id) : id;
      return displayName(id, fallback);
    }

    function loadAndSelectSkin(id) {
      var entry = skinEntries.filter(function (item) {
        return item.id === id;
      })[0];
      var extraUrl = settings.extraSkins[id];

      // If the id has an extra .kurocat override, fetch it so the directory
      // version wins over the built-in entry with the same id.
      if (extraUrl && (!entry || !entry.extra)) {
        return fetchJson(extraUrl, 15000)
          .then(function (raw) {
            if (!addExtraSkin(id, raw)) {
              return false;
            }
            return selectSkinById(id);
          })
          .catch(function (err) {
            if (window.console && console.warn) {
              console.warn('[KuroCat] extra skin failed', id, err);
            }
            return false;
          });
      }

      return Promise.resolve(selectSkinById(id));
    }

    function cycleSkin(step) {
      if (!settings.allowSwitch) {
        return Promise.resolve(false);
      }
      var ids = switchableSkinIds();
      if (!ids.length) {
        return Promise.resolve(false);
      }
      var current = getActiveSkinId();
      var idx = ids.indexOf(current);
      var nextId;
      if (idx === -1) {
        nextId = ids[0];
      } else {
        var nextIndex = (idx + (step || 1)) % ids.length;
        if (nextIndex < 0) {
          nextIndex += ids.length;
        }
        nextId = ids[nextIndex];
        if (nextId === current) {
          return Promise.resolve(false);
        }
      }

      return loadAndSelectSkin(nextId).then(function (ok) {
        if (!ok) {
          return false;
        }
        rememberSessionSkin(nextId);
        showSkinMessage(getSkinLabel(nextId));
        emit('kurocat:cycle', { id: nextId });
        return true;
      });
    }

    function loadSkins() {
      var manifestTask = settings.manifest
        ? fetchJson(settings.manifest, 12000)
          .then(function (list) {
            if (Array.isArray(list)) {
              list.forEach(addManifestEntry);
            }
          })
          .catch(function () {
            /* manifest unavailable: fall back to OFFICIAL_TEMPLATES */
          })
        : Promise.resolve();

      return manifestTask.then(function () {
        if (!skinEntries.length) {
          addTemplateEntries();
        }
        if (!skinEntries.length) {
          throw new Error('No usable KuroCat skins');
        }

        var desired = resolveDesiredSkin();
        if (!selectSkinById(desired)) {
          selectSkinById(skinEntries[0].id);
        }
        var fallbackId = getActiveSkinId();

        setCounterVisible();
        updateKeyCounter();
        root.classList.add('kurocat-ready');
        startLoop();
        window.setTimeout(greet, 600);

        var selectedExtra = settings.extraSkins[desired];
        if (!selectedExtra) {
          return;
        }

        // The official/fallback cat is already visible. Load only the effective
        // extra skin in the background; all other extras are lazy-loaded on switch.
        return fetchJson(selectedExtra, 15000)
          .then(function (raw) {
            if (getActiveSkinId() !== fallbackId) {
              return;
            }
            if (addExtraSkin(desired, raw)) {
              selectSkinById(desired);
            }
          })
          .catch(function () {
            /* keep the official/fallback skin */
          });
      });
    }

    /* ---------- boot ---------- */

    createDialog();
    createControls();
    posOffset = loadPosition();
    clampPosition();
    updateMobile();
    applyVisibility();

    window.KuroCatPet = {
      canvas: canvas,
      root: root,
      selectSkin: selectSkinById,
      nextSkin: function (step) {
        return cycleSkin(step || 1);
      },
      getSkinId: function () {
        return getActiveSkinId();
      },
      getSkinPool: function () {
        return switchableSkinIds();
      },
      getSkins: function () {
        return skinEntries.map(function (item) {
          return {
            id: item.id,
            labelZh: displayName(item.id, item.labelZh),
            labelEn: displayName(item.id, item.labelEn)
          };
        });
      },
      showMessage: function (type, vars) {
        return showMessage(type, vars || {});
      },
      getMessage: function () {
        return dialogEl ? dialogEl.textContent : '';
      },
      isMessageActive: function () {
        return !!(dialogEl && dialogEl.classList.contains('active'));
      },
      getScale: function () {
        return currentScale;
      },
      setPose: setPose,
      getPose: function () {
        return forcedPose;
      },
      look: function (x, y) {
        live.pointerActive = true;
        live.yaw = clamp(x, -1, 1);
        live.pitch = clamp(y, -1, 1) * 0.85;
        live.gazeX = live.yaw;
        live.gazeY = clamp(y, -1, 1);
      },
      hunt: function (level) {
        live.huntEnergy = clamp(typeof level === 'number' ? level : 1, 0, 1);
        live.lastActivity = performance.now();
      },
      tapKeys: function (count) {
        if (!activeSkin) {
          return;
        }
        for (var i = 0; i < (count || 1); i++) {
          Renderer.triggerKeyTap(state, activeSkin);
          totalKeys += 1;
        }
        live.lastKeyTime = performance.now();
        live.lastActivity = live.lastKeyTime;
        updateKeyCounter();
      },
      holdKeys: function (codes) {
        Array.from(pressedCaps.keys()).forEach(function (key) {
          if (key.indexOf('demo-') === 0) {
            pressedCaps.delete(key);
          }
        });
        if (!activeSkin) {
          return;
        }
        (codes || []).forEach(function (code) {
          var cap = Renderer.mapKeyboardEventToCap({ code: code, key: '' });
          pressedCaps.set('demo-' + code, cap);
          Renderer.triggerKeyTap(state, activeSkin, cap);
        });
        live.lastKeyTime = performance.now();
        live.lastActivity = live.lastKeyTime;
      },
      releaseKeys: function () {
        Array.from(pressedCaps.keys()).forEach(function (key) {
          if (key.indexOf('demo-') === 0) {
            pressedCaps.delete(key);
          }
        });
      },
      hide: hidePet,
      show: showPet,
      isHidden: function () {
        return manualHidden;
      },
      getKeyCount: function () {
        return totalKeys;
      },
      getState: function () {
        return state;
      },
      isLoopRunning: function () {
        return loopRunning;
      }
    };

    emit('kurocat:ready', {});
    startLoop();

    loadSkins().catch(function (err) {
      if (window.console && console.warn) {
        console.warn('[KuroCat] skin loading failed', err);
      }
    });
  }
})();
