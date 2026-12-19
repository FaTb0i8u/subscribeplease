((root, factory) => {
  const exported = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
  root.SubscribePleaseSettings = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self, () => {
  const STATIC_RULESET_ID = 'redirect_rules';
  const DYNAMIC_REDIRECT_RULE_ID = 1001;
  const DYNAMIC_BYPASS_RULE_ID = 1002;
  const BYPASS_PARAM = 'sp_bypass';
  const SNOOZE_ALARM_NAME = 'subscribeplease_snooze_end';
  const COMMAND_TOGGLE_PIP = 'toggle-pip';
  const COMMAND_TOGGLE_REDIRECT = 'toggle-redirect';
  const MESSAGE_TOGGLE_PIP = 'subscribeplease:toggle-pip';
  const MESSAGE_SYNC_RULES = 'subscribeplease:sync-rules';
  const MESSAGE_GET_PLAYER_STATUS = 'subscribeplease:get-player-status';
  const HOMEPAGE_REGEX_FILTER = '^https://(www\\.)?youtube\\.com/?(?:\\?.*)?$';
  const BYPASS_REGEX_FILTER = '^https://(www\\.)?youtube\\.com/?\\?(?:[^#]*&)?sp_bypass=1(?:&|$)';

  const SNOOZE_PRESETS = Object.freeze([
    Object.freeze({ minutes: 15, label: '15m' }),
    Object.freeze({ minutes: 60, label: '1h' }),
  ]);

  const REDIRECT_DESTINATIONS = Object.freeze({
    subscriptions: Object.freeze({
      id: 'subscriptions',
      label: 'Subscriptions',
      description: 'Latest uploads from channels you follow',
      url: 'https://www.youtube.com/feed/subscriptions',
    }),
    watch_later: Object.freeze({
      id: 'watch_later',
      label: 'Watch Later',
      description: 'Videos saved to your Watch Later playlist',
      url: 'https://www.youtube.com/playlist?list=WL',
    }),
    history: Object.freeze({
      id: 'history',
      label: 'History',
      description: 'Recently watched videos',
      url: 'https://www.youtube.com/feed/history',
    }),
    playlists: Object.freeze({
      id: 'playlists',
      label: 'Playlists',
      description: 'Your saved and created playlists',
      url: 'https://www.youtube.com/feed/playlists',
    }),
    liked_videos: Object.freeze({
      id: 'liked_videos',
      label: 'Liked Videos',
      description: 'Videos you have liked',
      url: 'https://www.youtube.com/playlist?list=LL',
    }),
    custom: Object.freeze({
      id: 'custom',
      label: 'Custom URL',
      description: 'Any specific YouTube channel, playlist, or feed',
      url: 'https://www.youtube.com/feed/subscriptions',
    }),
  });

  const DEFAULT_SETTINGS = Object.freeze({
    redirectEnabled: true,
    redirectDestination: 'subscriptions',
    customDestinationUrl: '',
    snoozeUntil: 0,
    hideShortsOnSubscriptions: false,
    pipButtonEnabled: true,
    autoPipEnabled: true,
    exitPipOnNavigate: true,
    pipShortcutEnabled: true,
  });

  function isValidDestination(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(REDIRECT_DESTINATIONS, value);
  }

  function validateCustomDestinationUrl(input) {
    if (typeof input !== 'string') {
      return { valid: false, error: 'Enter a YouTube URL or path.' };
    }
    const trimmed = input.trim();
    if (!trimmed) {
      return { valid: false, error: 'Enter a YouTube URL or path.' };
    }

    let candidate = trimmed;
    if (candidate.startsWith('/')) {
      candidate = `https://www.youtube.com${candidate}`;
    } else if (/^(?:www\.)?youtube\.com(?:\/|$|\?)/i.test(candidate)) {
      candidate = `https://${candidate}`;
    }

    let parsed;
    try {
      parsed = new URL(candidate);
    } catch {
      return { valid: false, error: 'Enter a valid YouTube URL (e.g. /@channel or playlist URL).' };
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, error: 'URL must use https://www.youtube.com.' };
    }

    const host = parsed.hostname.toLowerCase();
    if (host !== 'youtube.com' && host !== 'www.youtube.com') {
      return { valid: false, error: 'URL must be on youtube.com or www.youtube.com.' };
    }

    // Prevent infinite redirect loops back to the homepage itself
    if (!parsed.pathname || parsed.pathname === '/') {
      return { valid: false, error: 'Custom destination cannot be the YouTube homepage.' };
    }

    parsed.protocol = 'https:';
    parsed.hostname = 'www.youtube.com';
    parsed.searchParams.delete(BYPASS_PARAM);

    return { valid: true, url: parsed.toString() };
  }

  function normalizeSnoozeUntil(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return 0;
    }
    return Math.floor(value);
  }

  function normalizeSettings(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const customCheck =
      typeof source.customDestinationUrl === 'string' && source.customDestinationUrl.trim()
        ? validateCustomDestinationUrl(source.customDestinationUrl)
        : { valid: false };

    const redirectEnabled =
      typeof source.redirectEnabled === 'boolean'
        ? source.redirectEnabled
        : DEFAULT_SETTINGS.redirectEnabled;

    return {
      redirectEnabled,
      redirectDestination: isValidDestination(source.redirectDestination)
        ? source.redirectDestination
        : DEFAULT_SETTINGS.redirectDestination,
      customDestinationUrl: customCheck.valid ? customCheck.url : '',
      snoozeUntil: redirectEnabled ? normalizeSnoozeUntil(source.snoozeUntil) : 0,
      hideShortsOnSubscriptions:
        typeof source.hideShortsOnSubscriptions === 'boolean'
          ? source.hideShortsOnSubscriptions
          : DEFAULT_SETTINGS.hideShortsOnSubscriptions,
      pipButtonEnabled:
        typeof source.pipButtonEnabled === 'boolean'
          ? source.pipButtonEnabled
          : DEFAULT_SETTINGS.pipButtonEnabled,
      autoPipEnabled:
        typeof source.autoPipEnabled === 'boolean'
          ? source.autoPipEnabled
          : DEFAULT_SETTINGS.autoPipEnabled,
      exitPipOnNavigate:
        typeof source.exitPipOnNavigate === 'boolean'
          ? source.exitPipOnNavigate
          : DEFAULT_SETTINGS.exitPipOnNavigate,
      pipShortcutEnabled:
        typeof source.pipShortcutEnabled === 'boolean'
          ? source.pipShortcutEnabled
          : DEFAULT_SETTINGS.pipShortcutEnabled,
    };
  }

  function isSnoozed(settings, now = Date.now()) {
    const normalized = settings || DEFAULT_SETTINGS;
    return Boolean(normalized.redirectEnabled && normalized.snoozeUntil > now);
  }

  function isRedirectActive(settings, now = Date.now()) {
    const normalized = settings || DEFAULT_SETTINGS;
    return Boolean(normalized.redirectEnabled && !isSnoozed(normalized, now));
  }

  function formatSnoozeRemaining(snoozeUntil, now = Date.now()) {
    const remainingMs = Math.max(0, snoozeUntil - now);
    if (remainingMs <= 0) return '';
    const totalMinutes = Math.ceil(remainingMs / 60000);
    if (totalMinutes < 60) {
      return `${totalMinutes}m`;
    }
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }

  function getDestinationUrl(destinationId, customDestinationUrl) {
    const key = isValidDestination(destinationId)
      ? destinationId
      : DEFAULT_SETTINGS.redirectDestination;

    if (key === 'custom') {
      const checked = validateCustomDestinationUrl(customDestinationUrl);
      return checked.valid ? checked.url : REDIRECT_DESTINATIONS.subscriptions.url;
    }

    return REDIRECT_DESTINATIONS[key].url;
  }

  function getBypassHomepageUrl() {
    return `https://www.youtube.com/?${BYPASS_PARAM}=1`;
  }

  function getStorageArea(storageApi) {
    const api = storageApi || (typeof chrome !== 'undefined' ? chrome.storage : null);
    if (!api) return null;
    return api.sync || api.local || null;
  }

  async function loadSettings(storageApi) {
    const area = getStorageArea(storageApi);
    if (!area || typeof area.get !== 'function') {
      return { ...DEFAULT_SETTINGS };
    }
    try {
      const stored = await area.get(Object.keys(DEFAULT_SETTINGS));
      return normalizeSettings(stored);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  async function saveSettings(partial, storageApi) {
    const current = await loadSettings(storageApi);
    const next = normalizeSettings({ ...current, ...(partial && typeof partial === 'object' ? partial : {}) });
    const area = getStorageArea(storageApi);
    if (area && typeof area.set === 'function') {
      await area.set(next);
    }
    return next;
  }

  return Object.freeze({
    STATIC_RULESET_ID,
    DYNAMIC_REDIRECT_RULE_ID,
    DYNAMIC_BYPASS_RULE_ID,
    BYPASS_PARAM,
    SNOOZE_ALARM_NAME,
    COMMAND_TOGGLE_PIP,
    COMMAND_TOGGLE_REDIRECT,
    MESSAGE_TOGGLE_PIP,
    MESSAGE_SYNC_RULES,
    MESSAGE_GET_PLAYER_STATUS,
    HOMEPAGE_REGEX_FILTER,
    BYPASS_REGEX_FILTER,
    SNOOZE_PRESETS,
    REDIRECT_DESTINATIONS,
    DEFAULT_SETTINGS,
    isValidDestination,
    validateCustomDestinationUrl,
    normalizeSettings,
    isSnoozed,
    isRedirectActive,
    formatSnoozeRemaining,
    getDestinationUrl,
    getBypassHomepageUrl,
    loadSettings,
    saveSettings,
  });
});
