'use strict';

if (typeof importScripts === 'function' && !globalThis.SubscribePleaseSettings) {
  importScripts('shared/settings.js');
}

const Settings =
  globalThis.SubscribePleaseSettings ||
  (typeof require === 'function' ? require('./shared/settings.js') : null);

function buildDynamicRules(settings, now = Date.now()) {
  if (!Settings.isRedirectActive(settings, now)) {
    return [];
  }

  const targetUrl = Settings.getDestinationUrl(
    settings.redirectDestination,
    settings.customDestinationUrl
  );

  if (targetUrl === Settings.REDIRECT_DESTINATIONS.subscriptions.url) {
    return [];
  }

  return [
    {
      id: Settings.DYNAMIC_REDIRECT_RULE_ID,
      priority: 2,
      action: {
        type: 'redirect',
        redirect: {
          url: targetUrl,
        },
      },
      condition: {
        regexFilter: Settings.HOMEPAGE_REGEX_FILTER,
        resourceTypes: ['main_frame'],
        excludedInitiatorDomains: ['youtube.com'],
      },
    },
    {
      id: Settings.DYNAMIC_BYPASS_RULE_ID,
      priority: 3,
      action: {
        type: 'allow',
      },
      condition: {
        regexFilter: Settings.BYPASS_REGEX_FILTER,
        resourceTypes: ['main_frame'],
      },
    },
  ];
}

let syncChain = Promise.resolve();

function queueSync(task) {
  syncChain = syncChain.then(task, task);
  return syncChain;
}

async function applyRedirectRules(rawSettings, apis, now = Date.now()) {
  let settings = Settings.normalizeSettings(rawSettings);
  const dnr =
    apis?.declarativeNetRequest ||
    (typeof chrome !== 'undefined' ? chrome.declarativeNetRequest : null);
  const action = apis?.action || (typeof chrome !== 'undefined' ? chrome.action : null);
  const alarms = apis?.alarms || (typeof chrome !== 'undefined' ? chrome.alarms : null);
  const storageApi = apis?.storage || (typeof chrome !== 'undefined' ? chrome.storage : null);

  // Clear expired snooze timestamp so redirect resumes cleanly
  if (settings.snoozeUntil > 0 && settings.snoozeUntil <= now) {
    settings = { ...settings, snoozeUntil: 0 };
    if (storageApi) {
      try {
        await Settings.saveSettings({ snoozeUntil: 0 }, storageApi);
      } catch {
        // Ignore storage write errors during alarm recovery
      }
    }
  }

  const snoozed = Settings.isSnoozed(settings, now);
  const active = Settings.isRedirectActive(settings, now);
  const targetUrl = Settings.getDestinationUrl(
    settings.redirectDestination,
    settings.customDestinationUrl
  );

  if (alarms) {
    if (snoozed && typeof alarms.create === 'function') {
      await alarms.create(Settings.SNOOZE_ALARM_NAME, { when: settings.snoozeUntil });
    } else if (!snoozed && typeof alarms.clear === 'function') {
      await alarms.clear(Settings.SNOOZE_ALARM_NAME);
    }
  }

  if (dnr) {
    const useStaticRuleset =
      active && targetUrl === Settings.REDIRECT_DESTINATIONS.subscriptions.url;

    await dnr.updateEnabledRulesets({
      enableRulesetIds: useStaticRuleset ? [Settings.STATIC_RULESET_ID] : [],
      disableRulesetIds: useStaticRuleset ? [] : [Settings.STATIC_RULESET_ID],
    });

    await dnr.updateDynamicRules({
      removeRuleIds: [Settings.DYNAMIC_REDIRECT_RULE_ID, Settings.DYNAMIC_BYPASS_RULE_ID],
      addRules: buildDynamicRules(settings, now),
    });
  }

  if (action) {
    const destination = Settings.REDIRECT_DESTINATIONS[settings.redirectDestination];
    let badgeText = '';
    let badgeBg = null;
    let title = `SubscribePlease — Redirecting to ${destination.label}`;

    if (!settings.redirectEnabled) {
      badgeText = 'OFF';
      badgeBg = '#6b7280';
      title = 'SubscribePlease — Redirect paused';
    } else if (snoozed) {
      const remaining = Settings.formatSnoozeRemaining(settings.snoozeUntil, now);
      badgeText = 'SNZ';
      badgeBg = '#d97706';
      title = `SubscribePlease — Redirect snoozed (${remaining} remaining)`;
    }

    await Promise.all([
      typeof action.setBadgeText === 'function' ? action.setBadgeText({ text: badgeText }) : undefined,
      typeof action.setBadgeBackgroundColor === 'function' && badgeBg
        ? action.setBadgeBackgroundColor({ color: badgeBg })
        : undefined,
      typeof action.setBadgeTextColor === 'function' && badgeBg
        ? action.setBadgeTextColor({ color: '#ffffff' })
        : undefined,
      typeof action.setTitle === 'function' ? action.setTitle({ title }) : undefined,
    ]);
  }

  return settings;
}

function syncRedirectRules(rawSettings, apis, now = Date.now()) {
  return queueSync(() => applyRedirectRules(rawSettings, apis, now));
}

async function syncFromStorage(apis, now = Date.now()) {
  const storageApi = apis?.storage || (typeof chrome !== 'undefined' ? chrome.storage : null);
  const settings = await Settings.loadSettings(storageApi);
  return syncRedirectRules(settings, apis, now);
}

async function handleAlarm(alarm, apis, now = Date.now()) {
  if (!alarm || alarm.name !== Settings.SNOOZE_ALARM_NAME) return null;
  const storageApi = apis?.storage || (typeof chrome !== 'undefined' ? chrome.storage : null);
  const updated = await Settings.saveSettings({ snoozeUntil: 0 }, storageApi);
  return syncRedirectRules(updated, apis, now);
}

async function handleCommand(command, apis, now = Date.now()) {
  const storageApi = apis?.storage || (typeof chrome !== 'undefined' ? chrome.storage : null);
  const tabsApi = apis?.tabs || (typeof chrome !== 'undefined' ? chrome.tabs : null);

  if (command === Settings.COMMAND_TOGGLE_REDIRECT) {
    const current = await Settings.loadSettings(storageApi);
    const patch = Settings.isSnoozed(current, now)
      ? { redirectEnabled: true, snoozeUntil: 0 }
      : { redirectEnabled: !current.redirectEnabled, snoozeUntil: 0 };
    const updated = await Settings.saveSettings(patch, storageApi);
    return syncRedirectRules(updated, apis, now);
  }

  if (command === Settings.COMMAND_TOGGLE_PIP) {
    const current = await Settings.loadSettings(storageApi);
    if (!current.pipShortcutEnabled || !tabsApi || typeof tabsApi.query !== 'function') {
      return null;
    }
    const activeTabs = await tabsApi.query({ active: true, currentWindow: true });
    const activeTab = activeTabs && activeTabs[0];
    if (!activeTab || typeof activeTab.id !== 'number' || typeof tabsApi.sendMessage !== 'function') {
      return null;
    }
    try {
      await tabsApi.sendMessage(activeTab.id, { type: Settings.MESSAGE_TOGGLE_PIP });
      return true;
    } catch {
      // Active tab is not a YouTube page with the content script loaded
      return false;
    }
  }

  return null;
}

if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.onInstalled?.addListener === 'function') {
  chrome.runtime.onInstalled.addListener(() => {
    void (async () => {
      try {
        const current = await Settings.loadSettings();
        await Settings.saveSettings(current);
        await syncRedirectRules(current);
      } catch (error) {
        console.warn('SubscribePlease: Failed to initialize settings on install', error);
      }
    })();
  });

  chrome.runtime.onStartup?.addListener(() => {
    void syncFromStorage().catch((error) => {
      console.warn('SubscribePlease: Failed to sync rules on startup', error);
    });
  });

  chrome.alarms?.onAlarm?.addListener((alarm) => {
    void handleAlarm(alarm).catch((error) => {
      console.warn('SubscribePlease: Failed to handle snooze alarm', error);
    });
  });

  chrome.commands?.onCommand?.addListener((command) => {
    void handleCommand(command).catch((error) => {
      console.warn('SubscribePlease: Failed to handle command', error);
    });
  });

  chrome.runtime.onMessage?.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== Settings.MESSAGE_SYNC_RULES) return false;
    void syncFromStorage()
      .then((synced) => sendResponse({ ok: true, settings: synced }))
      .catch((error) => {
        console.warn('SubscribePlease: Failed to sync rules on message', error);
        sendResponse({ ok: false });
      });
    return true;
  });

  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'sync' && areaName !== 'local') return;
    if (
      'redirectEnabled' in changes ||
      'redirectDestination' in changes ||
      'customDestinationUrl' in changes ||
      'snoozeUntil' in changes
    ) {
      void syncFromStorage().catch((error) => {
        console.warn('SubscribePlease: Failed to sync rules on storage change', error);
      });
    }
  });
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    buildDynamicRules,
    syncRedirectRules,
    syncFromStorage,
    handleAlarm,
    handleCommand,
  };
}
