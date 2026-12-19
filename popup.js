'use strict';

(() => {
  const Settings = globalThis.SubscribePleaseSettings;
  if (!Settings) return;

  const elements = {
    statusBadge: document.getElementById('status-badge'),
    statusText: document.getElementById('status-text'),
    redirectEnabled: document.getElementById('redirectEnabled'),
    snoozeRow: document.getElementById('snooze-row'),
    snoozeTitle: document.getElementById('snooze-title'),
    snooze15Btn: document.getElementById('snooze-15-btn'),
    snooze60Btn: document.getElementById('snooze-60-btn'),
    snoozeResumeBtn: document.getElementById('snooze-resume-btn'),
    destinationRow: document.getElementById('destination-row'),
    redirectDestination: document.getElementById('redirectDestination'),
    customUrlForm: document.getElementById('custom-url-form'),
    customDestinationUrl: document.getElementById('customDestinationUrl'),
    saveCustomUrlBtn: document.getElementById('save-custom-url-btn'),
    customUrlFeedback: document.getElementById('custom-url-feedback'),
    openFeedBtn: document.getElementById('open-feed-btn'),
    openHomeBtn: document.getElementById('open-home-btn'),
    hideShortsOnSubscriptions: document.getElementById('hideShortsOnSubscriptions'),
    pipButtonEnabled: document.getElementById('pipButtonEnabled'),
    autoPipEnabled: document.getElementById('autoPipEnabled'),
    autoPipStatus: document.getElementById('auto-pip-status'),
    openSiteSettingsBtn: document.getElementById('open-site-settings-btn'),
    pipShortcutEnabled: document.getElementById('pipShortcutEnabled'),
    openShortcutsBtn: document.getElementById('open-shortcuts-btn'),
    exitPipOnNavigate: document.getElementById('exitPipOnNavigate'),
    versionLabel: document.getElementById('version-label'),
  };

  let currentSettings = { ...Settings.DEFAULT_SETTINGS };
  let snoozeRefreshTimer = null;

  function showCustomUrlFeedback(message, type) {
    if (!message) {
      elements.customUrlFeedback.hidden = true;
      elements.customUrlFeedback.textContent = '';
      elements.customUrlFeedback.classList.remove('is-error', 'is-ok');
      return;
    }
    elements.customUrlFeedback.hidden = false;
    elements.customUrlFeedback.textContent = message;
    elements.customUrlFeedback.classList.toggle('is-error', type === 'error');
    elements.customUrlFeedback.classList.toggle('is-ok', type === 'ok');
  }

  function render(settings) {
    currentSettings = settings;
    const now = Date.now();
    const snoozed = Settings.isSnoozed(settings, now);
    const remaining = snoozed ? Settings.formatSnoozeRemaining(settings.snoozeUntil, now) : '';

    elements.redirectEnabled.checked = settings.redirectEnabled;
    elements.redirectDestination.value = settings.redirectDestination;
    elements.redirectDestination.disabled = !settings.redirectEnabled;
    elements.destinationRow.classList.toggle('is-muted', !settings.redirectEnabled);

    const isCustom = settings.redirectDestination === 'custom';
    elements.customUrlForm.hidden = !isCustom;
    elements.customDestinationUrl.disabled = !settings.redirectEnabled;
    elements.saveCustomUrlBtn.disabled = !settings.redirectEnabled;
    if (document.activeElement !== elements.customDestinationUrl) {
      elements.customDestinationUrl.value = settings.customDestinationUrl || '';
    }

    elements.snoozeRow.classList.toggle('is-muted', !settings.redirectEnabled);
    elements.snooze15Btn.disabled = !settings.redirectEnabled;
    elements.snooze60Btn.disabled = !settings.redirectEnabled;
    elements.snooze15Btn.hidden = snoozed;
    elements.snooze60Btn.hidden = snoozed;
    elements.snoozeResumeBtn.hidden = !snoozed;
    elements.snoozeTitle.textContent = snoozed ? `Snoozed (${remaining} left)` : 'Snooze redirect';

    elements.statusBadge.classList.toggle('is-paused', !settings.redirectEnabled);
    elements.statusBadge.classList.toggle('is-snoozed', snoozed);
    if (!settings.redirectEnabled) {
      elements.statusText.textContent = 'Paused';
    } else if (snoozed) {
      elements.statusText.textContent = `Snoozed · ${remaining}`;
    } else {
      elements.statusText.textContent = 'Active';
    }

    elements.hideShortsOnSubscriptions.checked = settings.hideShortsOnSubscriptions;
    elements.pipButtonEnabled.checked = settings.pipButtonEnabled;
    elements.autoPipEnabled.checked = settings.autoPipEnabled;
    elements.pipShortcutEnabled.checked = settings.pipShortcutEnabled;
    elements.exitPipOnNavigate.checked = settings.exitPipOnNavigate;

    if (snoozeRefreshTimer) {
      clearInterval(snoozeRefreshTimer);
      snoozeRefreshTimer = null;
    }
    if (snoozed) {
      snoozeRefreshTimer = setInterval(() => {
        if (Date.now() >= currentSettings.snoozeUntil) {
          void updateSetting({ snoozeUntil: 0 });
        } else {
          render(currentSettings);
        }
      }, 15000);
    }
  }

  const REDIRECT_SETTING_KEYS = [
    'redirectEnabled',
    'redirectDestination',
    'customDestinationUrl',
    'snoozeUntil',
  ];

  async function updateSetting(patch) {
    const next = Settings.normalizeSettings({ ...currentSettings, ...patch });
    render(next);
    try {
      await Settings.saveSettings(patch);
      const touchesRedirect = REDIRECT_SETTING_KEYS.some((key) => key in patch);
      if (
        touchesRedirect &&
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        typeof chrome.runtime.sendMessage === 'function'
      ) {
        await chrome.runtime.sendMessage({ type: Settings.MESSAGE_SYNC_RULES }).catch(() => {});
      }
    } catch (error) {
      console.warn('SubscribePlease: Could not save setting', error);
    }
  }

  async function refreshAutoPipStatus() {
    if (
      !elements.autoPipStatus ||
      typeof chrome === 'undefined' ||
      !chrome.tabs ||
      typeof chrome.tabs.query !== 'function'
    ) {
      return;
    }

    try {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab || typeof activeTab.id !== 'number') return;
      const status = await chrome.tabs.sendMessage(activeTab.id, {
        type: Settings.MESSAGE_GET_PLAYER_STATUS,
      });
      if (!status || typeof status !== 'object') return;

      if (!status.pipSupported) {
        elements.autoPipStatus.textContent = 'PiP unavailable in this browser ·';
      } else if (status.autoPipPermission === 'denied') {
        elements.autoPipStatus.textContent = 'Blocked for YouTube — allow in';
      } else if (status.autoPipPermission === 'prompt') {
        elements.autoPipStatus.textContent = 'Allow auto-PiP for YouTube in';
      } else if (status.autoPipPermission === 'granted') {
        if (status.isVideoPage && status.isMuted) {
          elements.autoPipStatus.textContent = 'Unmute video for auto-float ·';
        } else {
          elements.autoPipStatus.textContent = 'Ready on tab switch ·';
        }
      } else if (status.isVideoPage && !status.autoPipSupported) {
        elements.autoPipStatus.textContent = 'Not supported in this browser ·';
      }
    } catch {
      // Active tab is not a YouTube page; keep default description
    }
  }

  function openUrl(url) {
    if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.create === 'function') {
      void chrome.tabs.create({ url });
      window.close();
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  elements.redirectEnabled.addEventListener('change', (event) => {
    void updateSetting({ redirectEnabled: event.target.checked, snoozeUntil: 0 });
  });

  elements.snooze15Btn.addEventListener('click', () => {
    void updateSetting({ snoozeUntil: Date.now() + 15 * 60 * 1000 });
  });

  elements.snooze60Btn.addEventListener('click', () => {
    void updateSetting({ snoozeUntil: Date.now() + 60 * 60 * 1000 });
  });

  elements.snoozeResumeBtn.addEventListener('click', () => {
    void updateSetting({ snoozeUntil: 0 });
  });

  elements.redirectDestination.addEventListener('change', (event) => {
    const destination = event.target.value;
    showCustomUrlFeedback('', '');
    void updateSetting({ redirectDestination: destination });
    if (destination === 'custom') {
      elements.customDestinationUrl.focus();
    }
  });

  elements.customUrlForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const checked = Settings.validateCustomDestinationUrl(elements.customDestinationUrl.value);
    if (!checked.valid) {
      showCustomUrlFeedback(checked.error, 'error');
      return;
    }
    elements.customDestinationUrl.value = checked.url;
    showCustomUrlFeedback('Saved custom YouTube destination.', 'ok');
    void updateSetting({ redirectDestination: 'custom', customDestinationUrl: checked.url });
  });

  elements.hideShortsOnSubscriptions.addEventListener('change', (event) => {
    void updateSetting({ hideShortsOnSubscriptions: event.target.checked });
  });

  elements.pipButtonEnabled.addEventListener('change', (event) => {
    void updateSetting({ pipButtonEnabled: event.target.checked });
  });

  elements.autoPipEnabled.addEventListener('change', (event) => {
    void updateSetting({ autoPipEnabled: event.target.checked });
  });

  elements.pipShortcutEnabled.addEventListener('change', (event) => {
    void updateSetting({ pipShortcutEnabled: event.target.checked });
  });

  elements.openShortcutsBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openUrl('chrome://extensions/shortcuts');
  });

  elements.openSiteSettingsBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openUrl('chrome://settings/content/siteDetails?site=https%3A%2F%2Fwww.youtube.com');
  });

  elements.exitPipOnNavigate.addEventListener('change', (event) => {
    void updateSetting({ exitPipOnNavigate: event.target.checked });
  });

  elements.openFeedBtn.addEventListener('click', () => {
    openUrl(
      Settings.getDestinationUrl(
        currentSettings.redirectDestination,
        currentSettings.customDestinationUrl
      )
    );
  });

  elements.openHomeBtn.addEventListener('click', () => {
    const active = Settings.isRedirectActive(currentSettings, Date.now());
    const url = active ? Settings.getBypassHomepageUrl() : 'https://www.youtube.com/';
    openUrl(url);
  });

  const manifestVersion =
    typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function'
      ? chrome.runtime.getManifest().version
      : '';
  if (manifestVersion && elements.versionLabel) {
    elements.versionLabel.textContent = `v${manifestVersion}`;
  }

  void Settings.loadSettings().then((loaded) => {
    render(loaded);
    void refreshAutoPipStatus();
  });
})();
