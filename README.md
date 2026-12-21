# SubscribePlease

A lightweight, privacy-first Chrome and Firefox Manifest V3 extension that takes you straight to your chosen YouTube feed when arriving at the homepage from elsewhere, while leaving internal YouTube navigation untouched. On watch and live pages, it also provides a minimalist floating-window (Picture-in-Picture) toggle, customizable keyboard shortcuts, optional automatic Picture-in-Picture, and an opt-in Subscriptions Shorts filter.

## How it works

- **Visiting youtube.com from outside YouTube** (address bar, bookmark, external link), including homepage URLs with query parameters, redirects to your chosen destination (Subscriptions by default) at the network layer via `declarativeNetRequest`, with no flash or intermediate page load.
- **Already browsing YouTube** (clicking the YouTube logo, navigating internally) leaves the homepage alone.
- **Toolbar popup controls** let you pause or resume the redirect, snooze it temporarily (`15m` or `1h`, automatically resumed via `chrome.alarms`), choose a preset destination (Subscriptions, Watch Later, History, Playlists, Liked Videos) or enter a custom YouTube URL (such as a channel or playlist), open your feed directly, or open the YouTube homepage once without disabling the redirect.
- **Optional Subscriptions Shorts filter** hides Shorts shelves and tiles strictly on `/feed/subscriptions` via scoped CSS when enabled.
- **Watching a video or live stream** adds a floating-window icon to YouTube's player controls (positioned before the Fullscreen button) and supports `Alt+P` in-page plus customizable browser commands (`Alt+Shift+P` for floating window and a global redirect toggle configurable in `chrome://extensions/shortcuts`).
- **Switching away from a playing video** can open the floating window automatically when enabled and permitted by Chrome (Chrome 134+ automatic Picture-in-Picture).

### Floating player notes

Chrome supplies the floating window and its controls, including play/pause and close. Additional controls such as seeking depend on Chrome and YouTube's media-session integration; page-rendered captions may not appear in native Picture-in-Picture. Closing the floating window leaves playback running; pause it first if you want playback to stop. Drag the window edges or corners to resize it.

Automatic entry during media playback requires Chrome 134 or later, an audible playing video (not muted), browser eligibility, and Chrome's **Automatic picture-in-picture** site permission set to **Allow** for `youtube.com` (you can open it directly via the **Site settings** link in the popup). Chrome triggers automatic Picture-in-Picture when switching to another tab in the same window. On browsers without video Picture-in-Picture support, the player button is hidden.

## Installation

### Manual / Developer install (Chrome)
1. Clone or download this repository
2. Go to `chrome://extensions` in Chrome
3. Enable **Developer mode** (top right toggle)
4. Click **Load unpacked** and select this folder (or `dist/chrome` after running `npm run package:chrome`)

### Firefox MV3 package
1. Run `npm run package:firefox`
2. Open `about:debugging#/runtime/this-firefox`
3. Click **Load Temporary Add-on...** and select `dist/firefox/manifest.json`

## Privacy

This extension does not collect, track, or transmit user data, and contains no analytics or remote code. Preferences are stored solely via the browser's built-in `storage.sync` API so your settings stay local to your browser profile (or synced by your browser if sync is enabled).

## Development, Testing & Packaging

Run the automated test suite with Node.js (v18+):

```bash
npm test
```

Build clean release archives for Chrome and Firefox (excluding tests and development files):

```bash
npm run package
```

Artifacts are written to `dist/` (`dist/subscribeplease-chrome-v1.3.1.zip` and `dist/subscribeplease-firefox-v1.3.1.zip`).

## Files

```
manifest.json        Extension manifest (Manifest V3)
rules.json           Static declarativeNetRequest redirect and bypass rules
background.js        Service worker syncing redirect rules, snooze alarms, badge, and commands
shared/settings.js   Shared settings schema, URL validation, snooze helpers, and storage helpers
player.js            YouTube watch/live page floating player and Subscriptions Shorts controller
player.css           YouTube player button, tooltip, and scoped Shorts filter styles
popup.html           Extension toolbar popup markup
popup.css            Extension toolbar popup styles (light and dark mode)
popup.js             Extension toolbar popup logic
scripts/package.js   Cross-browser Chrome and Firefox MV3 packaging script
icons/               Square extension icons (16px, 32px, 48px, 128px)
tests/               Automated unit, packaging, and manifest validation tests
LICENSE              MIT License
```

## Support

For bug reports, questions, or feedback, contact [support@yutdimsum.com](mailto:support@yutdimsum.com).

## License

MIT — see [LICENSE](./LICENSE).
