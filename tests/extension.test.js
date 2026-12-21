'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const Settings = require(path.join(ROOT, 'shared', 'settings.js'));
const Background = require(path.join(ROOT, 'background.js'));
const Player = require(path.join(ROOT, 'player.js'));
const Packager = require(path.join(ROOT, 'scripts', 'package.js'));

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(buf.subarray(0, 8).equals(pngSig), true, `${filePath} must be a valid PNG`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test('manifest.json is valid MV3 with exact square icons, referenced files, and isolated content script', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'SubscribePlease');
  assert.deepEqual(manifest.permissions, ['declarativeNetRequest', 'storage', 'alarms']);
  assert.equal(manifest.permissions.includes('tabs'), false);
  assert.ok(manifest.commands && manifest.commands['toggle-pip']);
  assert.ok(manifest.commands && manifest.commands['toggle-redirect']);

  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));

  for (const [sizeKey, iconRelPath] of Object.entries(manifest.icons)) {
    const size = Number(sizeKey);
    const fullPath = path.join(ROOT, iconRelPath);
    assert.ok(fs.existsSync(fullPath), `Missing icon ${iconRelPath}`);
    const dims = readPngDimensions(fullPath);
    assert.deepEqual(dims, { width: size, height: size }, `${iconRelPath} must be ${size}x${size}`);
  }

  for (const ruleset of manifest.declarative_net_request.rule_resources) {
    assert.ok(fs.existsSync(path.join(ROOT, ruleset.path)));
  }

  assert.equal(manifest.content_scripts.length, 1);
  const cs = manifest.content_scripts[0];
  assert.notEqual(cs.world, 'MAIN', 'Content script should run in ISOLATED world');
  for (const file of [...cs.css, ...cs.js]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `Missing content script asset ${file}`);
  }
});

test('rules.json regex filters match expected homepage URLs, bypass URLs, and ignore non-homepage routes', () => {
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules.json'), 'utf8'));
  assert.equal(rules.length, 2);

  const [redirectRule, allowRule] = rules;
  assert.equal(redirectRule.id, 1);
  assert.equal(redirectRule.priority, 1);
  assert.equal(redirectRule.action.type, 'redirect');
  assert.equal(redirectRule.action.redirect.url, 'https://www.youtube.com/feed/subscriptions');
  assert.deepEqual(redirectRule.condition.excludedInitiatorDomains, ['youtube.com']);

  assert.equal(allowRule.id, 2);
  assert.equal(allowRule.priority, 2);
  assert.equal(allowRule.action.type, 'allow');

  const redirectRe = new RegExp(redirectRule.condition.regexFilter);
  const allowRe = new RegExp(allowRule.condition.regexFilter);

  const shouldRedirect = [
    'https://youtube.com',
    'https://youtube.com/',
    'https://www.youtube.com',
    'https://www.youtube.com/',
    'https://www.youtube.com/?hl=en',
    'https://youtube.com?app=desktop',
  ];
  for (const url of shouldRedirect) {
    assert.equal(redirectRe.test(url), true, `Expected redirect match for ${url}`);
    assert.equal(allowRe.test(url), false, `Expected no bypass match for ${url}`);
  }

  const shouldNotRedirect = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/feed/subscriptions',
    'https://www.youtube.com/shorts/abc123',
    'https://www.youtube.com/live/xyz789',
    'https://www.youtube.com/@channel',
    'https://music.youtube.com/',
  ];
  for (const url of shouldNotRedirect) {
    assert.equal(redirectRe.test(url), false, `Expected no redirect match for ${url}`);
  }

  const shouldBypass = [
    'https://www.youtube.com/?sp_bypass=1',
    'https://youtube.com/?sp_bypass=1',
    'https://www.youtube.com/?hl=en&sp_bypass=1',
    'https://www.youtube.com/?sp_bypass=1&hl=en',
    'https://www.youtube.com?sp_bypass=1',
  ];
  for (const url of shouldBypass) {
    assert.equal(allowRe.test(url), true, `Expected bypass allow match for ${url}`);
  }

  assert.equal(allowRe.test('https://www.youtube.com/?sp_bypass=10'), false);
  assert.equal(allowRe.test('https://www.youtube.com/?other_sp_bypass=1'), false);
});

test('shared/settings.js normalizes values, resolves destinations, and persists settings', async () => {
  const normalized = Settings.normalizeSettings({
    redirectEnabled: 'yes',
    redirectDestination: 'invalid_target',
    customDestinationUrl: 'https://evil.example.com/feed',
    snoozeUntil: -50,
    hideShortsOnSubscriptions: 'nope',
    pipButtonEnabled: false,
    autoPipEnabled: null,
    exitPipOnNavigate: false,
    pipShortcutEnabled: false,
  });

  assert.deepEqual(normalized, {
    redirectEnabled: true,
    redirectDestination: 'subscriptions',
    customDestinationUrl: '',
    snoozeUntil: 0,
    hideShortsOnSubscriptions: false,
    pipButtonEnabled: false,
    autoPipEnabled: true,
    exitPipOnNavigate: false,
    pipShortcutEnabled: false,
  });

  // Custom URL validation
  assert.deepEqual(Settings.validateCustomDestinationUrl('/@veritasium'), {
    valid: true,
    url: 'https://www.youtube.com/@veritasium',
  });
  assert.deepEqual(Settings.validateCustomDestinationUrl('youtube.com/playlist?list=PL123&sp_bypass=1'), {
    valid: true,
    url: 'https://www.youtube.com/playlist?list=PL123',
  });
  assert.equal(Settings.validateCustomDestinationUrl('https://www.youtube.com/').valid, false);
  assert.equal(Settings.validateCustomDestinationUrl('https://example.com/watch?v=1').valid, false);
  assert.equal(Settings.validateCustomDestinationUrl('javascript:alert(1)').valid, false);

  assert.equal(Settings.getDestinationUrl('watch_later'), 'https://www.youtube.com/playlist?list=WL');
  assert.equal(Settings.getDestinationUrl('history'), 'https://www.youtube.com/feed/history');
  assert.equal(Settings.getDestinationUrl('playlists'), 'https://www.youtube.com/feed/playlists');
  assert.equal(Settings.getDestinationUrl('liked_videos'), 'https://www.youtube.com/playlist?list=LL');
  assert.equal(Settings.getDestinationUrl('subscriptions_list'), 'https://www.youtube.com/feed/subscriptions');
  assert.equal(
    Settings.getDestinationUrl('custom', '/@3blue1brown'),
    'https://www.youtube.com/@3blue1brown'
  );
  assert.equal(
    Settings.getDestinationUrl('custom', ''),
    'https://www.youtube.com/feed/subscriptions'
  );
  assert.equal(Settings.getDestinationUrl('unknown'), 'https://www.youtube.com/feed/subscriptions');
  assert.equal(Settings.getBypassHomepageUrl(), 'https://www.youtube.com/?sp_bypass=1');

  // Snooze helpers
  const now = 1_700_000_000_000;
  assert.equal(Settings.isSnoozed({ redirectEnabled: true, snoozeUntil: now + 900_000 }, now), true);
  assert.equal(Settings.isRedirectActive({ redirectEnabled: true, snoozeUntil: now + 900_000 }, now), false);
  assert.equal(Settings.formatSnoozeRemaining(now + 15 * 60_000, now), '15m');
  assert.equal(Settings.formatSnoozeRemaining(now + 90 * 60_000, now), '1h 30m');
  assert.equal(
    Settings.normalizeSettings({ redirectEnabled: false, snoozeUntil: now + 900_000 }).snoozeUntil,
    0
  );

  const backing = {};
  const mockStorage = {
    sync: {
      async get(keys) {
        const result = {};
        for (const k of keys) {
          if (k in backing) result[k] = backing[k];
        }
        return result;
      },
      async set(obj) {
        Object.assign(backing, obj);
      },
    },
  };

  const initial = await Settings.loadSettings(mockStorage);
  assert.deepEqual(initial, Settings.DEFAULT_SETTINGS);

  const updated = await Settings.saveSettings(
    { redirectDestination: 'watch_later', autoPipEnabled: false },
    mockStorage
  );
  assert.equal(updated.redirectDestination, 'watch_later');
  assert.equal(updated.autoPipEnabled, false);
  assert.equal(updated.redirectEnabled, true);
});

test('background.js syncs static ruleset, dynamic destination rules, and toolbar badge state', async () => {
  const calls = [];
  const apis = {
    declarativeNetRequest: {
      async updateEnabledRulesets(arg) {
        calls.push(['updateEnabledRulesets', arg]);
      },
      async updateDynamicRules(arg) {
        calls.push(['updateDynamicRules', arg]);
      },
    },
    action: {
      async setBadgeText(arg) {
        calls.push(['setBadgeText', arg]);
      },
      async setBadgeBackgroundColor(arg) {
        calls.push(['setBadgeBackgroundColor', arg]);
      },
      async setBadgeTextColor(arg) {
        calls.push(['setBadgeTextColor', arg]);
      },
      async setTitle(arg) {
        calls.push(['setTitle', arg]);
      },
    },
  };

  // 1. Default active subscriptions state -> uses static ruleset, clears dynamic rules
  await Background.syncRedirectRules(
    { redirectEnabled: true, redirectDestination: 'subscriptions' },
    apis
  );
  assert.deepEqual(calls[0], [
    'updateEnabledRulesets',
    { enableRulesetIds: ['redirect_rules'], disableRulesetIds: [] },
  ]);
  assert.deepEqual(calls[1], [
    'updateDynamicRules',
    { removeRuleIds: [1001, 1002], addRules: [] },
  ]);
  assert.ok(calls.some(([fn, arg]) => fn === 'setBadgeText' && arg.text === ''));

  // 2. Custom destination -> disables static ruleset, adds dynamic redirect + bypass allow rules
  calls.length = 0;
  await Background.syncRedirectRules(
    { redirectEnabled: true, redirectDestination: 'watch_later' },
    apis
  );
  assert.deepEqual(calls[0], [
    'updateEnabledRulesets',
    { enableRulesetIds: [], disableRulesetIds: ['redirect_rules'] },
  ]);
  assert.equal(calls[1][0], 'updateDynamicRules');
  assert.equal(calls[1][1].addRules.length, 2);
  assert.equal(calls[1][1].addRules[0].action.redirect.url, 'https://www.youtube.com/playlist?list=WL');
  assert.equal(calls[1][1].addRules[0].priority, 2);
  assert.equal(calls[1][1].addRules[1].action.type, 'allow');
  assert.equal(calls[1][1].addRules[1].priority, 3);

  // 3. Paused -> disables static ruleset, clears dynamic rules, sets OFF badge
  calls.length = 0;
  await Background.syncRedirectRules(
    { redirectEnabled: false, redirectDestination: 'watch_later' },
    apis
  );
  assert.deepEqual(calls[0], [
    'updateEnabledRulesets',
    { enableRulesetIds: [], disableRulesetIds: ['redirect_rules'] },
  ]);
  assert.deepEqual(calls[1], [
    'updateDynamicRules',
    { removeRuleIds: [1001, 1002], addRules: [] },
  ]);
  assert.ok(calls.some(([fn, arg]) => fn === 'setBadgeText' && arg.text === 'OFF'));
});

function createMockDomEnv(initialPath = '/watch', initialSearch = '?v=abc123') {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.attributes = new Map();
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.disabled = false;
      this.isContentEditable = false;
    }
    get isConnected() {
      let cur = this;
      while (cur.parentElement) cur = cur.parentElement;
      return cur === doc.documentElement || cur === player;
    }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    removeAttribute(name) {
      this.attributes.delete(name);
    }
    appendChild(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) {
      for (const node of nodes) this.appendChild(node);
    }
    insertBefore(node, refNode) {
      if (refNode && refNode.parentElement !== this) {
        const err = new Error(
          "Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node."
        );
        err.name = 'NotFoundError';
        throw err;
      }
      if (node.parentElement) node.remove();
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      node.parentElement = this;
      if (idx === -1) {
        this.children.push(node);
      } else {
        this.children.splice(idx, 0, node);
      }
      return node;
    }
    replaceChildren(...nodes) {
      for (const child of this.children) child.parentElement = null;
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type, event = {}) {
      for (const fn of this.listeners.get(type) || []) fn(event);
    }
    querySelector(selector) {
      if (selector === '.ytp-right-controls') return controls;
      if (selector === 'video.html5-main-video') return video;
      if (selector === '.ytp-fullscreen-button') return fullscreenBtn;
      if (selector === '.html5-video-container') return videoContainer;
      return null;
    }
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const mediaSessionHandlers = new Map();
  const historyCalls = [];

  const documentElement = new MockElement('html');
  const player = new MockElement('div');
  const controls = new MockElement('div');
  const videoContainer = new MockElement('div');
  const fullscreenBtn = new MockElement('button');
  const video = new MockElement('video');

  documentElement.appendChild(player);
  player.appendChild(videoContainer);
  player.appendChild(controls);
  videoContainer.appendChild(video);
  controls.appendChild(fullscreenBtn);

  video.readyState = 4;
  video.paused = false;
  video.ended = false;
  video.disablePictureInPicture = false;

  let pipRequestCount = 0;
  let pipExitCount = 0;

  const doc = {
    documentElement,
    pictureInPictureEnabled: true,
    pictureInPictureElement: null,
    createElement: (tag) => new MockElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    querySelector: (selector) => {
      if (selector === '#movie_player') return player;
      return null;
    },
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      docListeners.get(type)?.delete(fn);
    },
    dispatch: (type, event = {}) => {
      for (const fn of docListeners.get(type) || []) fn(event);
    },
    exitPictureInPicture: async () => {
      pipExitCount += 1;
      doc.pictureInPictureElement = null;
      video.dispatch('leavepictureinpicture');
    },
  };

  video.requestPictureInPicture = async () => {
    pipRequestCount += 1;
    doc.pictureInPictureElement = video;
    video.dispatch('enterpictureinpicture');
  };

  const win = {
    location: { pathname: initialPath, search: initialSearch, hash: '' },
    history: {
      replaceState: (_state, _title, url) => {
        historyCalls.push(url);
        const parsed = new URL(url, 'https://www.youtube.com');
        win.location.pathname = parsed.pathname;
        win.location.search = parsed.search;
        win.location.hash = parsed.hash;
      },
    },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      winListeners.get(type)?.delete(fn);
    },
    dispatch: (type, event = {}) => {
      for (const fn of winListeners.get(type) || []) fn(event);
    },
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
  };

  const nav = {
    mediaSession: {
      setActionHandler: (action, handler) => {
        mediaSessionHandlers.set(action, handler);
      },
    },
  };

  return {
    doc,
    win,
    nav,
    player,
    controls,
    fullscreenBtn,
    video,
    mediaSessionHandlers,
    historyCalls,
    getCounts: () => ({ pipRequestCount, pipExitCount }),
  };
}

test('player.js places button before fullscreen, toggles PiP, supports /live/, and cleans MediaSession on leave', async () => {
  const env = createMockDomEnv('/watch', '?v=abc123');
  const controller = Player.createPlayerController({
    document: env.doc,
    window: env.win,
    navigator: env.nav,
    chrome: null,
    Settings,
  });

  await controller.init();

  const btn = controller.getButton();
  assert.equal(btn.parentElement, env.controls);
  assert.equal(btn.nextElementSibling, env.fullscreenBtn, 'Button must appear before fullscreen button');
  assert.equal(btn.disabled, false);
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(typeof env.mediaSessionHandlers.get('enterpictureinpicture'), 'function');

  // Toggle on
  await controller.toggleMiniPlayer();
  assert.equal(env.getCounts().pipRequestCount, 1);
  assert.equal(env.doc.pictureInPictureElement, env.video);
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.match(btn.getAttribute('aria-label'), /Return video to tab/);

  // Auto-PiP handler respects paused state
  await controller.toggleMiniPlayer();
  assert.equal(env.getCounts().pipExitCount, 1);
  env.video.paused = true;
  env.mediaSessionHandlers.get('enterpictureinpicture')();
  assert.equal(env.getCounts().pipRequestCount, 1, 'Paused video should not trigger auto-PiP');

  env.video.paused = false;
  env.mediaSessionHandlers.get('enterpictureinpicture')();
  await Promise.resolve();
  assert.equal(env.getCounts().pipRequestCount, 2, 'Playing video should trigger auto-PiP');

  // Navigating away closes PiP (when enabled) and clears MediaSession handler
  env.doc.dispatch('yt-navigate-start');
  await Promise.resolve();
  assert.equal(env.doc.pictureInPictureElement, null);

  env.win.location.pathname = '/feed/subscriptions';
  env.doc.dispatch('yt-navigate-finish');
  assert.equal(btn.parentElement, null);
  assert.equal(env.mediaSessionHandlers.get('enterpictureinpicture'), null);

  // /live/ streams are supported
  env.win.location.pathname = '/live/stream123';
  env.doc.dispatch('yt-navigate-finish');
  assert.equal(btn.parentElement, env.controls);

  controller.destroy();
});

test('player.js Alt+P shortcut respects editable targets, settings, and sp_bypass cleanup', async () => {
  const env = createMockDomEnv('/', '?hl=en&sp_bypass=1&theme=dark');
  const controller = Player.createPlayerController({
    document: env.doc,
    window: env.win,
    navigator: env.nav,
    chrome: null,
    Settings,
  });

  await controller.init();
  assert.deepEqual(env.historyCalls, ['/?hl=en&theme=dark']);

  env.win.location.pathname = '/watch';
  env.doc.dispatch('yt-navigate-finish');

  // Alt+P inside an input should be ignored
  let prevented = false;
  env.doc.dispatch('keydown', {
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    code: 'KeyP',
    key: 'p',
    target: { tagName: 'INPUT', isContentEditable: false },
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, false);
  assert.equal(env.getCounts().pipRequestCount, 0);

  // Alt+P outside inputs triggers PiP
  env.doc.dispatch('keydown', {
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    code: 'KeyP',
    key: 'p',
    target: { tagName: 'BODY', isContentEditable: false },
    preventDefault: () => {
      prevented = true;
    },
  });
  await Promise.resolve();
  assert.equal(prevented, true);
  assert.equal(env.getCounts().pipRequestCount, 1);

  // Disabling pipButtonEnabled removes button while keeping autoPipEnabled active
  controller.applySettings({
    ...Settings.DEFAULT_SETTINGS,
    pipButtonEnabled: false,
    autoPipEnabled: true,
    exitPipOnNavigate: false,
  });
  assert.equal(controller.getButton().parentElement, null);
  assert.equal(typeof env.mediaSessionHandlers.get('enterpictureinpicture'), 'function');

  // With exitPipOnNavigate: false, yt-navigate-start does not exit PiP
  env.doc.dispatch('yt-navigate-start');
  await Promise.resolve();
  assert.equal(env.doc.pictureInPictureElement, env.video);

  // Disabling autoPipEnabled clears MediaSession handler
  controller.applySettings({
    ...Settings.DEFAULT_SETTINGS,
    autoPipEnabled: false,
  });
  assert.equal(env.mediaSessionHandlers.get('enterpictureinpicture'), null);

  controller.destroy();
});

test('player.js handles rejected PiP promises safely, guards concurrent toggles, and syncs live storage changes', async () => {
  const env = createMockDomEnv('/watch', '?v=race');
  const storageListeners = [];
  const chromeMock = {
    storage: {
      sync: {
        async get() {
          return {};
        },
      },
      onChanged: {
        addListener(fn) {
          storageListeners.push(fn);
        },
        removeListener() {},
      },
    },
  };

  let resolvePip;
  let requestCalls = 0;
  env.video.requestPictureInPicture = () => {
    requestCalls += 1;
    return new Promise((resolve) => {
      resolvePip = () => {
        env.doc.pictureInPictureElement = env.video;
        resolve();
      };
    });
  };

  const controller = Player.createPlayerController({
    document: env.doc,
    window: env.win,
    navigator: env.nav,
    chrome: chromeMock,
    Settings,
  });

  await controller.init();

  // Trigger two concurrent toggles while first request is still pending
  const first = controller.openMiniPlayer();
  const second = controller.openMiniPlayer();
  assert.equal(requestCalls, 1, 'Concurrent openMiniPlayer calls must be ignored while toggling');
  assert.equal(controller.getButton().disabled, true);
  resolvePip();
  await Promise.all([first, second]);
  assert.equal(controller.getButton().disabled, false);

  // Rejected exitPictureInPicture must not throw unhandled error
  const originalWarn = console.warn;
  let warned = false;
  console.warn = () => {
    warned = true;
  };
  env.doc.exitPictureInPicture = async () => {
    throw new Error('PiP already closed');
  };
  await controller.closeMiniPlayer();
  console.warn = originalWarn;
  assert.equal(warned, true);

  // Live storage update disables PiP button immediately
  assert.equal(storageListeners.length, 1);
  storageListeners[0]({ pipButtonEnabled: { newValue: false } }, 'sync');
  assert.equal(controller.getButton().parentElement, null);

  controller.destroy();
});

test('background.js handles snooze alarms, custom destination rules, and global commands', async () => {
  const calls = [];
  const backing = { ...Settings.DEFAULT_SETTINGS };
  const apis = {
    storage: {
      sync: {
        async get(keys) {
          const out = {};
          for (const k of keys) if (k in backing) out[k] = backing[k];
          return out;
        },
        async set(obj) {
          Object.assign(backing, obj);
        },
      },
    },
    declarativeNetRequest: {
      async updateEnabledRulesets(arg) {
        calls.push(['updateEnabledRulesets', arg]);
      },
      async updateDynamicRules(arg) {
        calls.push(['updateDynamicRules', arg]);
      },
    },
    alarms: {
      async create(name, info) {
        calls.push(['alarms.create', name, info]);
      },
      async clear(name) {
        calls.push(['alarms.clear', name]);
      },
    },
    action: {
      async setBadgeText(arg) {
        calls.push(['setBadgeText', arg]);
      },
      async setBadgeBackgroundColor(arg) {
        calls.push(['setBadgeBackgroundColor', arg]);
      },
      async setBadgeTextColor(arg) {
        calls.push(['setBadgeTextColor', arg]);
      },
      async setTitle(arg) {
        calls.push(['setTitle', arg]);
      },
    },
    tabs: {
      async query() {
        return [{ id: 42 }];
      },
      async sendMessage(tabId, msg) {
        calls.push(['tabs.sendMessage', tabId, msg]);
      },
    },
  };

  const now = 1_700_000_000_000;
  const snoozeUntil = now + 15 * 60_000;

  // 1. Snoozing disables rules, schedules alarm, and sets SNZ badge
  await Background.syncRedirectRules(
    { redirectEnabled: true, redirectDestination: 'subscriptions', snoozeUntil },
    apis,
    now
  );
  assert.ok(calls.some(([fn, name, info]) => fn === 'alarms.create' && name === Settings.SNOOZE_ALARM_NAME && info.when === snoozeUntil));
  assert.ok(calls.some(([fn, arg]) => fn === 'updateEnabledRulesets' && arg.disableRulesetIds.includes('redirect_rules')));
  assert.ok(calls.some(([fn, arg]) => fn === 'setBadgeText' && arg.text === 'SNZ'));

  // 2. Snooze alarm firing clears snooze and re-enables redirect
  calls.length = 0;
  backing.snoozeUntil = snoozeUntil;
  await Background.handleAlarm({ name: Settings.SNOOZE_ALARM_NAME }, apis, snoozeUntil + 1000);
  assert.equal(backing.snoozeUntil, 0);
  assert.ok(calls.some(([fn, name]) => fn === 'alarms.clear' && name === Settings.SNOOZE_ALARM_NAME));
  assert.ok(calls.some(([fn, arg]) => fn === 'updateEnabledRulesets' && arg.enableRulesetIds.includes('redirect_rules')));

  // 3. Custom destination URL installs dynamic redirect rule
  calls.length = 0;
  await Background.syncRedirectRules(
    { redirectEnabled: true, redirectDestination: 'custom', customDestinationUrl: '/playlist?list=PL999' },
    apis,
    now
  );
  const dynamicCall = calls.find(([fn]) => fn === 'updateDynamicRules');
  assert.equal(dynamicCall[1].addRules[0].action.redirect.url, 'https://www.youtube.com/playlist?list=PL999');

  // 4. toggle-redirect command pauses and resumes redirect
  calls.length = 0;
  backing.redirectEnabled = true;
  backing.snoozeUntil = 0;
  await Background.handleCommand(Settings.COMMAND_TOGGLE_REDIRECT, apis, now);
  assert.equal(backing.redirectEnabled, false);
  await Background.handleCommand(Settings.COMMAND_TOGGLE_REDIRECT, apis, now);
  assert.equal(backing.redirectEnabled, true);

  // 5. toggle-pip command messages the active tab when shortcut enabled
  calls.length = 0;
  backing.pipShortcutEnabled = true;
  const sent = await Background.handleCommand(Settings.COMMAND_TOGGLE_PIP, apis, now);
  assert.equal(sent, true);
  assert.deepEqual(
    calls.find(([fn]) => fn === 'tabs.sendMessage'),
    ['tabs.sendMessage', 42, { type: Settings.MESSAGE_TOGGLE_PIP }]
  );
});

test('player.js toggles Shorts filter on /feed/subscriptions and responds to toggle-pip runtime messages', async () => {
  const env = createMockDomEnv('/feed/subscriptions', '');
  const messageListeners = [];
  const chromeMock = {
    storage: {
      sync: { async get() { return { hideShortsOnSubscriptions: true }; } },
      onChanged: { addListener() {}, removeListener() {} },
    },
    runtime: {
      onMessage: {
        addListener(fn) { messageListeners.push(fn); },
        removeListener() {},
      },
    },
  };

  const controller = Player.createPlayerController({
    document: env.doc,
    window: env.win,
    navigator: env.nav,
    chrome: chromeMock,
    Settings,
  });

  await controller.init();
  assert.equal(env.doc.documentElement.getAttribute('data-sp-hide-shorts'), 'true');

  // Navigating to /watch removes Shorts filter attribute
  env.win.location.pathname = '/watch';
  env.doc.dispatch('yt-navigate-finish');
  assert.equal(env.doc.documentElement.getAttribute('data-sp-hide-shorts'), null);

  // Runtime toggle-pip command opens PiP on watch page
  assert.equal(messageListeners.length, 1);
  messageListeners[0]({ type: Settings.MESSAGE_TOGGLE_PIP });
  await Promise.resolve();
  assert.equal(env.getCounts().pipRequestCount, 1);

  // Runtime status query reports auto-PiP readiness and permission state
  env.nav.permissions = {
    async query({ name }) {
      assert.equal(name, 'automatic-picture-in-picture');
      return { state: 'granted' };
    },
  };
  env.video.muted = false;
  env.video.volume = 1;
  const status = await controller.getPlayerStatus();
  assert.equal(status.isVideoPage, true);
  assert.equal(status.pipSupported, true);
  assert.equal(status.autoPipSupported, true);
  assert.equal(status.autoPipPermission, 'granted');
  assert.equal(status.isPlaying, true);
  assert.equal(status.isMuted, false);

  // When native automatic-picture-in-picture permission is granted, visibilitychange (hidden)
  // does not hijack Chrome's native enterpictureinpicture lifecycle
  await controller.closeMiniPlayer();
  env.doc.visibilityState = 'hidden';
  env.nav.userActivation = { isActive: true };
  env.doc.dispatch('visibilitychange');
  assert.equal(env.getCounts().pipRequestCount, 1, 'Should defer to native enterpictureinpicture when granted');

  // When permission is prompt/unsupported, visibilitychange assist works only with user activation
  env.nav.permissions = {
    async query() {
      return { state: 'prompt' };
    },
  };
  await controller.getPlayerStatus();

  env.nav.userActivation = { isActive: false };
  env.doc.dispatch('visibilitychange');
  assert.equal(env.getCounts().pipRequestCount, 1, 'Should not call PiP without user activation');

  env.nav.userActivation = { isActive: true };
  env.doc.dispatch('visibilitychange');
  await Promise.resolve();
  assert.equal(env.getCounts().pipRequestCount, 2, 'Should open PiP on hidden tab when user activation is active');

  controller.destroy();
});

test('player.js inserts PiP button safely when fullscreen button is nested inside .ytp-right-controls', async () => {
  const env = createMockDomEnv('/watch', '?v=nested');
  const rightControlsInner = env.doc.createElement('div');
  rightControlsInner.className = 'ytp-right-controls-right';
  env.fullscreenBtn.remove();
  rightControlsInner.appendChild(env.fullscreenBtn);
  env.controls.appendChild(rightControlsInner);

  const controller = Player.createPlayerController({
    document: env.doc,
    window: env.win,
    navigator: env.nav,
    chrome: null,
    Settings,
  });

  await controller.init();

  const btn = controller.getButton();
  assert.equal(btn.parentElement, rightControlsInner);
  assert.equal(btn.nextElementSibling, env.fullscreenBtn);

  controller.destroy();
});

test('player.js closes PiP after visible settle, preserves playback, and nudges video repaint on tab return', async () => {
  const env = createMockDomEnv('/watch', '?v=return-tab');
  let playCount = 0;
  let repaintReads = 0;
  env.video.style = { transform: '' };
  Object.defineProperty(env.video, 'offsetHeight', {
    get() {
      repaintReads += 1;
      return 720;
    },
  });
  env.video.play = async () => {
    playCount += 1;
    env.video.paused = false;
  };

  // Simulate a browser/player that pauses during exitPictureInPicture
  const originalExit = env.doc.exitPictureInPicture;
  env.doc.exitPictureInPicture = async () => {
    env.video.paused = true;
    await originalExit();
  };

  const controller = Player.createPlayerController({
    document: env.doc,
    window: env.win,
    navigator: env.nav,
    chrome: null,
    Settings,
    returnExitDelayMs: 15,
  });

  await controller.init();

  // 1. Auto-PiP on hidden tab, then return to original tab:
  //    must NOT call exitPictureInPicture synchronously inside visibilitychange,
  //    then closes PiP after settle delay, preserves playback, and nudges video repaint.
  env.doc.visibilityState = 'hidden';
  env.nav.userActivation = { isActive: true };
  env.doc.dispatch('visibilitychange');
  await Promise.resolve();
  assert.equal(env.doc.pictureInPictureElement, env.video);

  env.doc.visibilityState = 'visible';
  env.doc.dispatch('visibilitychange');
  assert.equal(
    env.doc.pictureInPictureElement,
    env.video,
    'Must defer exitPictureInPicture until after tab settles into visible rendering'
  );

  await new Promise((r) => setTimeout(r, 35));
  assert.equal(env.doc.pictureInPictureElement, null, 'PiP should close after tab return settle delay');
  assert.equal(env.video.paused, false, 'Video should continue playing after PiP closes');
  assert.equal(playCount, 1);
  assert.ok(repaintReads >= 1, 'Should force a compositor repaint nudge on the video element');
  assert.equal(env.video.style.transform, '', 'Should restore inline transform after repaint nudge');

  // 2. Switching away again before settle delay cancels pending PiP exit
  await controller.openMiniPlayer();
  env.doc.visibilityState = 'visible';
  env.doc.dispatch('visibilitychange');
  env.doc.visibilityState = 'hidden';
  env.doc.dispatch('visibilitychange');
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(env.doc.pictureInPictureElement, env.video, 'Cancelled return exit must leave PiP open');

  // 3. Paused video in PiP stays paused when returning to original tab
  env.video.paused = true;
  env.doc.visibilityState = 'visible';
  env.doc.dispatch('visibilitychange');
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(env.doc.pictureInPictureElement, null);
  assert.equal(env.video.paused, true, 'Paused video must remain paused on tab return');
  assert.equal(playCount, 1);

  // 4. Window focus closes PiP when opened automatically (e.g. split-screen), but keeps manual PiP open
  env.video.paused = false;
  await controller.openMiniPlayer({ auto: false });
  env.doc.visibilityState = 'visible';
  env.win.dispatch('focus');
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(env.doc.pictureInPictureElement, env.video, 'Manual PiP without tab switch stays open on focus');
  await controller.closeMiniPlayer();

  env.doc.hasFocus = () => false;
  env.mediaSessionHandlers.get('enterpictureinpicture')();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(env.doc.pictureInPictureElement, env.video);

  env.doc.hasFocus = () => true;
  env.win.dispatch('focus');
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(env.doc.pictureInPictureElement, null, 'Auto-PiP should close when window regains focus');

  // 5. Rapid tab-switch race: returning to visible while requestPictureInPicture is still in flight
  let resolveSlowPip;
  env.video.requestPictureInPicture = () =>
    new Promise((resolve) => {
      resolveSlowPip = () => {
        env.doc.pictureInPictureElement = env.video;
        resolve();
      };
    });

  env.doc.visibilityState = 'hidden';
  env.doc.dispatch('visibilitychange');
  env.doc.visibilityState = 'visible';
  env.doc.dispatch('visibilitychange');
  resolveSlowPip();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(env.doc.pictureInPictureElement, null, 'In-flight PiP request must exit once tab is visible again');

  controller.destroy();
});

test('scripts/package.js builds valid Chrome and Firefox MV3 packages excluding dev files', () => {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-pkg-test-'));
  try {
    const chromePkg = Packager.packageTarget('chrome', { rootDir: ROOT, distDir: tmpDist });
    const firefoxPkg = Packager.packageTarget('firefox', { rootDir: ROOT, distDir: tmpDist });

    assert.ok(fs.existsSync(chromePkg.zipPath));
    assert.ok(fs.existsSync(firefoxPkg.zipPath));

    assert.equal(chromePkg.manifest.background.service_worker, 'background.js');
    assert.deepEqual(firefoxPkg.manifest.background.scripts, ['shared/settings.js', 'background.js']);
    assert.ok(firefoxPkg.manifest.browser_specific_settings.gecko.id);

    // Ensure dev/test files are excluded from staged packages
    assert.equal(fs.existsSync(path.join(chromePkg.stageDir, 'tests')), false);
    assert.equal(fs.existsSync(path.join(chromePkg.stageDir, 'scripts')), false);
    assert.equal(fs.existsSync(path.join(chromePkg.stageDir, 'package.json')), false);
    assert.equal(fs.existsSync(path.join(chromePkg.stageDir, 'README.md')), false);
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});

test('repository UI and source files refrain from using emojis', () => {
  const emojiRegex = /\p{Extended_Pictographic}/u;
  const filesToCheck = [
    'manifest.json',
    'rules.json',
    'background.js',
    'shared/settings.js',
    'player.js',
    'player.css',
    'popup.html',
    'popup.css',
    'popup.js',
    'scripts/package.js',
    'package.json',
    'LICENSE',
    'README.md',
  ];
  for (const relPath of filesToCheck) {
    const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    assert.equal(emojiRegex.test(content), false, `Unexpected emoji found in ${relPath}`);
  }
});
