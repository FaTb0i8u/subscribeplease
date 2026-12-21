'use strict';

((root, factory) => {
  const exported = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  } else if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const controller = exported.createPlayerController({
      document,
      window,
      navigator,
      chrome: typeof chrome !== 'undefined' ? chrome : null,
      Settings: root.SubscribePleaseSettings,
    });
    controller.init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, () => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const VIDEO_EVENTS = [
    'loadedmetadata',
    'loadeddata',
    'canplay',
    'emptied',
    'enterpictureinpicture',
  ];
  const AUTO_PIP_EVENTS = [
    'play',
    'playing',
    'loadedmetadata',
    'loadeddata',
    'canplay',
    'volumechange',
  ];

  function isVideoPage(pathname) {
    return pathname === '/watch' || (typeof pathname === 'string' && pathname.startsWith('/live/'));
  }

  function isSubscriptionsPage(pathname) {
    return pathname === '/feed/subscriptions';
  }

  function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (target.isContentEditable) return true;
    if (typeof target.closest === 'function') {
      return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
    }
    return false;
  }

  function createSvgElement(doc, tag, attrs) {
    const el = doc.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, value);
    }
    return el;
  }

  function createPipIcon(doc, active) {
    const svg = createSvgElement(doc, 'svg', {
      viewBox: '0 0 36 36',
      width: '100%',
      height: '100%',
      'aria-hidden': 'true',
      focusable: 'false',
    });

    svg.appendChild(
      createSvgElement(doc, 'rect', {
        x: '7.5',
        y: '10',
        width: '21',
        height: '15',
        rx: '2',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2',
      })
    );

    if (active) {
      svg.appendChild(
        createSvgElement(doc, 'path', {
          d: 'M23 21.5L15 15M15 15H20M15 15V19.5',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );
    } else {
      svg.appendChild(
        createSvgElement(doc, 'rect', {
          x: '17',
          y: '16',
          width: '8.5',
          height: '6.5',
          rx: '1',
          fill: 'currentColor',
        })
      );
    }

    return svg;
  }

  function createPlayerController(env) {
    const doc = env.document;
    const win = env.window;
    const nav = env.navigator;
    const chromeApi = env.chrome || null;
    const Settings = env.Settings;
    const returnExitDelayMs =
      typeof env.returnExitDelayMs === 'number' ? env.returnExitDelayMs : 120;

    let settings = { ...Settings.DEFAULT_SETTINGS };
    let watchedVideo = null;
    let observedControls = null;
    let expectedButtonContainer = null;
    let observedVideoContainer = null;
    let controlsObserver = null;
    let videoContainerObserver = null;
    let waitingForPlayer = null;
    let toggling = false;
    let exitPipOnReady = false;
    let openedAutomatically = false;
    let syncScheduled = false;
    let lastIconActive = null;
    let autoPipRegistered = false;
    let autoPipPermissionState = 'unknown';
    let autoPipRefreshTimer = null;
    let returnExitTimer = null;
    let returnExitPending = false;
    let repaintPending = false;
    let destroyed = false;

    const miniButton = doc.createElement('button');
    miniButton.type = 'button';
    miniButton.className = 'ytp-button sp-pip-button';
    miniButton.setAttribute('aria-pressed', 'false');

    const scheduleFrame =
      typeof win.requestAnimationFrame === 'function'
        ? (fn) => win.requestAnimationFrame(fn)
        : (fn) => setTimeout(fn, 16);

    function setButtonIcon(active) {
      if (lastIconActive === active) return;
      lastIconActive = active;
      miniButton.replaceChildren(createPipIcon(doc, active));
    }

    function cleanBypassParam() {
      const loc = win.location;
      if (!loc || loc.pathname !== '/' || !loc.search) return;
      try {
        const params = new URLSearchParams(loc.search);
        if (params.get(Settings.BYPASS_PARAM) !== '1') return;
        params.delete(Settings.BYPASS_PARAM);
        const remaining = params.toString();
        const nextUrl = `${loc.pathname}${remaining ? `?${remaining}` : ''}${loc.hash || ''}`;
        win.history?.replaceState?.(null, '', nextUrl);
      } catch {
        // Ignore history API restrictions
      }
    }

    function canOpen(video) {
      return Boolean(
        doc.pictureInPictureEnabled &&
          video &&
          typeof video.requestPictureInPicture === 'function' &&
          !video.disablePictureInPicture &&
          video.readyState > 0
      );
    }

    function getActiveVideo() {
      const player = doc.querySelector('#movie_player');
      return player?.querySelector('video.html5-main-video') || null;
    }

    function formatLabel(base) {
      return settings.pipShortcutEnabled ? `${base} (Alt+P)` : base;
    }

    function updateButton() {
      const isFloating = Boolean(watchedVideo && doc.pictureInPictureElement === watchedVideo);
      const available = canOpen(watchedVideo);
      miniButton.disabled = toggling || (!isFloating && !available);
      miniButton.setAttribute('aria-pressed', String(isFloating));
      setButtonIcon(isFloating);

      let label;
      if (isFloating) {
        label = formatLabel('Return video to tab');
      } else if (!watchedVideo || watchedVideo.readyState === 0) {
        label = 'Waiting for video to load';
      } else if (!available) {
        label = 'Floating window unavailable';
      } else {
        label = formatLabel('Watch in a floating window');
      }

      miniButton.setAttribute('aria-label', label);
      miniButton.setAttribute('data-tooltip', label);
    }

    function cancelAutoPipRefresh() {
      if (autoPipRefreshTimer) {
        clearTimeout(autoPipRefreshTimer);
        autoPipRefreshTimer = null;
      }
    }

    function cancelPendingReturnExit() {
      returnExitPending = false;
      if (returnExitTimer) {
        clearTimeout(returnExitTimer);
        returnExitTimer = null;
      }
    }

    function nudgeVideoRepaint(video) {
      if (!video || !video.style || repaintPending) return;
      repaintPending = true;
      scheduleFrame(() => {
        if (destroyed || !video.isConnected || doc.pictureInPictureElement === video) {
          repaintPending = false;
          return;
        }
        const prevTransform = video.style.transform || '';
        video.style.transform = prevTransform ? `${prevTransform} translateZ(0)` : 'translateZ(0)';
        void video.offsetHeight;
        scheduleFrame(() => {
          if (video.style) {
            video.style.transform = prevTransform;
          }
          repaintPending = false;
        });
      });
    }

    async function refreshAutoPipPermission() {
      if (!nav?.permissions || typeof nav.permissions.query !== 'function') {
        autoPipPermissionState = 'unsupported';
        return autoPipPermissionState;
      }
      try {
        const status = await nav.permissions.query({ name: 'automatic-picture-in-picture' });
        if (status && typeof status.state === 'string') {
          autoPipPermissionState = status.state;
          status.onchange = () => {
            if (typeof status.state === 'string') {
              autoPipPermissionState = status.state;
            }
          };
        }
      } catch {
        autoPipPermissionState = 'unsupported';
      }
      return autoPipPermissionState;
    }

    function scheduleExitOnReturn() {
      if (destroyed || returnExitPending) return;
      returnExitPending = true;

      // Wait for two visible frames plus a short settle delay so Chromium finishes
      // re-attaching the tab's compositor surface and any native Auto-PiP close completes first.
      scheduleFrame(() => {
        if (destroyed || !returnExitPending || doc.visibilityState !== 'visible') {
          cancelPendingReturnExit();
          return;
        }
        scheduleFrame(() => {
          if (destroyed || !returnExitPending || doc.visibilityState !== 'visible') {
            cancelPendingReturnExit();
            return;
          }
          returnExitTimer = setTimeout(() => {
            returnExitTimer = null;
            returnExitPending = false;
            if (destroyed || doc.visibilityState !== 'visible') return;
            if (toggling) {
              exitPipOnReady = true;
            } else if (doc.pictureInPictureElement) {
              void closeMiniPlayer({ preservePlayback: true });
            } else {
              const video = getActiveVideo() || watchedVideo;
              if (video) nudgeVideoRepaint(video);
            }
          }, returnExitDelayMs);
        });
      });
    }

    function clearAutoPiP() {
      cancelAutoPipRefresh();
      autoPipRegistered = false;
      try {
        nav?.mediaSession?.setActionHandler('enterpictureinpicture', null);
      } catch {
        // Ignore unsupported action handler errors
      }
    }

    function registerAutoPiP() {
      if (!settings.autoPipEnabled || !isVideoPage(win.location.pathname) || !doc.pictureInPictureEnabled) {
        clearAutoPiP();
        return;
      }
      if (!nav?.mediaSession || typeof nav.mediaSession.setActionHandler !== 'function') {
        autoPipRegistered = false;
        return;
      }
      try {
        nav.mediaSession.setActionHandler('enterpictureinpicture', () => {
          const video = getActiveVideo() || watchedVideo;
          if (
            settings.autoPipEnabled &&
            isVideoPage(win.location.pathname) &&
            video &&
            !video.paused &&
            !video.ended
          ) {
            void openMiniPlayer({ auto: true });
          }
        });
        autoPipRegistered = true;
      } catch {
        autoPipRegistered = false;
      }
    }

    function handleAutoPipEvent() {
      registerAutoPiP();
      // Re-assert handler shortly after playback events in case YouTube's player resets MediaSession
      cancelAutoPipRefresh();
      autoPipRefreshTimer = setTimeout(() => {
        autoPipRefreshTimer = null;
        registerAutoPiP();
      }, 300);
    }

    function handleLeavePiP() {
      openedAutomatically = false;
      updateButton();
      if (doc.visibilityState === 'visible' && watchedVideo) {
        nudgeVideoRepaint(watchedVideo);
      }
    }

    function handleVisibilityChange() {
      if (!doc.pictureInPictureEnabled) return;

      if (doc.visibilityState === 'visible') {
        if (isVideoPage(win.location.pathname)) {
          registerAutoPiP();
        }
        if (toggling) {
          exitPipOnReady = true;
        } else if (doc.pictureInPictureElement) {
          scheduleExitOnReturn();
        }
        return;
      }

      cancelPendingReturnExit();

      if (!isVideoPage(win.location.pathname)) return;
      if (doc.visibilityState !== 'hidden' || !settings.autoPipEnabled) return;
      if (doc.pictureInPictureElement) return;

      // When Chrome's native automatic PiP permission is granted, let Chrome's
      // MediaSession enterpictureinpicture lifecycle manage tab-switch PiP cleanly.
      if (autoPipRegistered && autoPipPermissionState === 'granted') return;

      const video = getActiveVideo() || watchedVideo;
      if (!video || video.paused || video.ended || !canOpen(video)) return;

      // Best-effort assist when transient user activation is still active (e.g. recent click before tab switch)
      if (nav?.userActivation?.isActive) {
        void openMiniPlayer({ auto: true });
      }
    }

    function handleWindowFocus() {
      if (!doc.pictureInPictureEnabled) return;
      if (doc.visibilityState !== 'visible') return;
      if (isVideoPage(win.location.pathname)) {
        registerAutoPiP();
      }
      if (!openedAutomatically) return;
      if (toggling) {
        exitPipOnReady = true;
      } else if (doc.pictureInPictureElement) {
        scheduleExitOnReturn();
      }
    }

    function detachVideoListeners() {
      if (!watchedVideo) return;
      cancelAutoPipRefresh();
      for (const eventName of AUTO_PIP_EVENTS) {
        watchedVideo.removeEventListener(eventName, handleAutoPipEvent);
      }
      for (const eventName of VIDEO_EVENTS) {
        watchedVideo.removeEventListener(eventName, updateButton);
      }
      watchedVideo.removeEventListener('leavepictureinpicture', handleLeavePiP);
      watchedVideo = null;
    }

    function attachVideoListeners(video) {
      if (watchedVideo === video) return;
      detachVideoListeners();
      watchedVideo = video;
      for (const eventName of AUTO_PIP_EVENTS) {
        video.addEventListener(eventName, handleAutoPipEvent);
      }
      for (const eventName of VIDEO_EVENTS) {
        video.addEventListener(eventName, updateButton);
      }
      video.addEventListener('leavepictureinpicture', handleLeavePiP);
      registerAutoPiP();
    }

    function disconnectObservers() {
      controlsObserver?.disconnect();
      controlsObserver = null;
      observedControls = null;
      expectedButtonContainer = null;

      videoContainerObserver?.disconnect();
      videoContainerObserver = null;
      observedVideoContainer = null;

      waitingForPlayer?.disconnect();
      waitingForPlayer = null;
    }

    function teardownWatchPage() {
      cancelPendingReturnExit();
      miniButton.remove();
      disconnectObservers();
      detachVideoListeners();
      clearAutoPiP();
      openedAutomatically = false;
      exitPipOnReady = false;
    }

    function placeButton(controls) {
      if (!settings.pipButtonEnabled) {
        miniButton.remove();
        expectedButtonContainer = null;
        return;
      }
      const fullscreenBtn = controls.querySelector('.ytp-fullscreen-button');
      const targetContainer = fullscreenBtn?.parentElement || controls;
      expectedButtonContainer = targetContainer;
      if (fullscreenBtn && fullscreenBtn.parentElement === targetContainer) {
        if (
          miniButton.parentElement !== targetContainer ||
          miniButton.nextElementSibling !== fullscreenBtn
        ) {
          targetContainer.insertBefore(miniButton, fullscreenBtn);
        }
      } else if (miniButton.parentElement !== targetContainer) {
        targetContainer.append(miniButton);
      }
    }

    function scheduleSync() {
      if (syncScheduled) return;
      syncScheduled = true;
      scheduleFrame(() => {
        syncScheduled = false;
        syncButton();
      });
    }

    function observeControls(controls) {
      if (observedControls === controls) return;
      controlsObserver?.disconnect();
      observedControls = controls;
      if (controls && typeof win.MutationObserver === 'function') {
        controlsObserver = new win.MutationObserver(() => {
          if (
            settings.pipButtonEnabled &&
            (!miniButton.isConnected ||
              (expectedButtonContainer && miniButton.parentElement !== expectedButtonContainer))
          ) {
            scheduleSync();
          }
        });
        controlsObserver.observe(controls, { childList: true, subtree: true });
      }
    }

    function observeVideoContainer(player) {
      const container = player?.querySelector('.html5-video-container') || player;
      if (observedVideoContainer === container) return;
      videoContainerObserver?.disconnect();
      observedVideoContainer = container;
      if (container && typeof win.MutationObserver === 'function') {
        videoContainerObserver = new win.MutationObserver(() => {
          if (!watchedVideo?.isConnected) {
            scheduleSync();
          }
        });
        videoContainerObserver.observe(container, { childList: true });
      }
    }

    function syncShortsFilter() {
      const rootEl = doc.documentElement;
      if (!rootEl) return;
      const shouldHide = Boolean(
        settings.hideShortsOnSubscriptions && isSubscriptionsPage(win.location.pathname)
      );
      if (shouldHide) {
        rootEl.setAttribute('data-sp-hide-shorts', 'true');
      } else {
        rootEl.removeAttribute?.('data-sp-hide-shorts');
      }
    }

    function syncButton() {
      cleanBypassParam();
      syncShortsFilter();

      const anyFeatureActive =
        settings.pipButtonEnabled || settings.autoPipEnabled || settings.pipShortcutEnabled;

      if (!isVideoPage(win.location.pathname) || !doc.pictureInPictureEnabled || !anyFeatureActive) {
        teardownWatchPage();
        return;
      }

      const player = doc.querySelector('#movie_player');
      const controls = player?.querySelector('.ytp-right-controls') || null;
      const video = player?.querySelector('video.html5-main-video') || null;

      if (video && (!settings.pipButtonEnabled || controls)) {
        waitingForPlayer?.disconnect();
        waitingForPlayer = null;
        if (controls) {
          placeButton(controls);
          observeControls(controls);
        } else {
          miniButton.remove();
          expectedButtonContainer = null;
        }
        observeVideoContainer(player);
        attachVideoListeners(video);
        registerAutoPiP();
        updateButton();
      } else if (!waitingForPlayer && typeof win.MutationObserver === 'function' && doc.documentElement) {
        waitingForPlayer = new win.MutationObserver(scheduleSync);
        waitingForPlayer.observe(doc.documentElement, { childList: true, subtree: true });
      }
    }

    async function openMiniPlayer({ auto = false } = {}) {
      const video = getActiveVideo();
      if (toggling || !canOpen(video) || doc.pictureInPictureElement === video) return;

      toggling = true;
      exitPipOnReady = false;
      updateButton();
      let shouldExitAfterOpen = false;
      try {
        await video.requestPictureInPicture();
        openedAutomatically = Boolean(auto);
        const tabFocused =
          doc.visibilityState === 'visible' &&
          typeof doc.hasFocus === 'function' &&
          doc.hasFocus();
        if (exitPipOnReady || (auto && tabFocused)) {
          shouldExitAfterOpen = true;
        }
      } catch (error) {
        console.warn('SubscribePlease: Could not open floating video window', error);
      } finally {
        toggling = false;
        exitPipOnReady = false;
        updateButton();
      }

      if (shouldExitAfterOpen && doc.pictureInPictureElement) {
        scheduleExitOnReturn();
      }
    }

    async function closeMiniPlayer({ preservePlayback = true } = {}) {
      cancelPendingReturnExit();
      const pipVideo = doc.pictureInPictureElement;
      if (toggling || !pipVideo) return;

      const wasPlaying = preservePlayback && !pipVideo.paused && !pipVideo.ended;
      toggling = true;
      updateButton();
      try {
        await doc.exitPictureInPicture();
        openedAutomatically = false;
        if (wasPlaying && pipVideo.paused && !pipVideo.ended && typeof pipVideo.play === 'function') {
          await pipVideo.play().catch(() => {});
        }
        if (doc.visibilityState === 'visible') {
          nudgeVideoRepaint(pipVideo);
        }
      } catch (error) {
        if (error?.name !== 'InvalidStateError') {
          console.warn('SubscribePlease: Could not return video to tab', error);
        }
      } finally {
        toggling = false;
        updateButton();
      }
    }

    async function toggleMiniPlayer() {
      const video = getActiveVideo();
      if (video && doc.pictureInPictureElement === video) {
        await closeMiniPlayer({ preservePlayback: true });
      } else {
        await openMiniPlayer({ auto: false });
      }
    }

    function handleNavigateStart() {
      if (settings.exitPipOnNavigate && watchedVideo && doc.pictureInPictureElement === watchedVideo) {
        void closeMiniPlayer({ preservePlayback: false });
      }
    }

    function handleKeydown(event) {
      if (!settings.pipShortcutEnabled || !doc.pictureInPictureEnabled) return;
      if (!isVideoPage(win.location.pathname)) return;
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const isPKey = event.code === 'KeyP' || (typeof event.key === 'string' && event.key.toLowerCase() === 'p');
      if (!isPKey) return;
      if (isEditableTarget(event.target)) return;

      event.preventDefault();
      void toggleMiniPlayer();
    }

    async function getPlayerStatus() {
      const video = getActiveVideo() || watchedVideo;
      const autoPipPermission = await refreshAutoPipPermission();

      return {
        isVideoPage: isVideoPage(win.location.pathname),
        pipSupported: Boolean(doc.pictureInPictureEnabled),
        autoPipSupported: autoPipRegistered,
        autoPipPermission,
        isPlaying: Boolean(video && !video.paused && !video.ended),
        isMuted: Boolean(video && (video.muted || video.volume === 0)),
      };
    }

    function handleRuntimeMessage(message, _sender, sendResponse) {
      if (!message || typeof message !== 'object') return false;

      if (message.type === Settings.MESSAGE_GET_PLAYER_STATUS) {
        if (typeof sendResponse === 'function') {
          void getPlayerStatus().then(sendResponse);
          return true;
        }
        return false;
      }

      if (message.type === Settings.MESSAGE_TOGGLE_PIP) {
        if (!settings.pipShortcutEnabled || !doc.pictureInPictureEnabled) return false;
        if (!isVideoPage(win.location.pathname)) return false;
        void toggleMiniPlayer();
      }

      return false;
    }

    function handleStorageChange(changes, areaName) {
      if (areaName !== 'sync' && areaName !== 'local') return;
      const patch = {};
      for (const [key, change] of Object.entries(changes)) {
        if (key in Settings.DEFAULT_SETTINGS) {
          patch[key] = change.newValue;
        }
      }
      if (Object.keys(patch).length === 0) return;
      settings = Settings.normalizeSettings({ ...settings, ...patch });
      syncButton();
    }

    function applySettings(nextSettings) {
      settings = Settings.normalizeSettings(nextSettings);
      syncButton();
    }

    async function init() {
      miniButton.addEventListener('click', () => {
        void toggleMiniPlayer();
      });
      doc.addEventListener('yt-navigate-start', handleNavigateStart);
      doc.addEventListener('yt-navigate-finish', syncButton);
      doc.addEventListener('yt-page-data-updated', syncButton);
      doc.addEventListener('visibilitychange', handleVisibilityChange);
      doc.addEventListener('keydown', handleKeydown);
      win.addEventListener('focus', handleWindowFocus);
      win.addEventListener('popstate', syncButton);
      chromeApi?.storage?.onChanged?.addListener(handleStorageChange);
      chromeApi?.runtime?.onMessage?.addListener(handleRuntimeMessage);

      setButtonIcon(false);
      cleanBypassParam();

      settings = await Settings.loadSettings(chromeApi?.storage);
      await refreshAutoPipPermission();
      syncButton();
    }

    function destroy() {
      destroyed = true;
      teardownWatchPage();
      doc.documentElement?.removeAttribute?.('data-sp-hide-shorts');
      doc.removeEventListener('yt-navigate-start', handleNavigateStart);
      doc.removeEventListener('yt-navigate-finish', syncButton);
      doc.removeEventListener('yt-page-data-updated', syncButton);
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
      doc.removeEventListener('keydown', handleKeydown);
      win.removeEventListener('focus', handleWindowFocus);
      win.removeEventListener('popstate', syncButton);
      chromeApi?.storage?.onChanged?.removeListener?.(handleStorageChange);
      chromeApi?.runtime?.onMessage?.removeListener?.(handleRuntimeMessage);
    }

    return {
      init,
      destroy,
      syncButton,
      applySettings,
      openMiniPlayer,
      closeMiniPlayer,
      toggleMiniPlayer,
      getPlayerStatus,
      handleKeydown,
      handleNavigateStart,
      handleVisibilityChange,
      handleWindowFocus,
      handleRuntimeMessage,
      getButton: () => miniButton,
      getSettings: () => ({ ...settings }),
    };
  }

  return {
    isVideoPage,
    isSubscriptionsPage,
    isEditableTarget,
    createPipIcon,
    createPlayerController,
  };
});