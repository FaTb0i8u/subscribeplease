# SubscribePlease

A minimal Chrome extension that redirects YouTube's homepage to your subscriptions feed when navigating from outside YouTube — so you skip the algorithm and go straight to the content you actually want.

## How it works

- **Visiting youtube.com from outside YouTube** (address bar, bookmark, external link) → redirected to `youtube.com/feed/subscriptions` instantly
- **Already browsing YouTube** (clicking the YouTube logo, navigating internally) → homepage loads normally

The redirect happens at the network layer using Chrome's `declarativeNetRequest` API, so there is no flash or intermediate page load.

## Installation

### From the Chrome Web Store
Search for **SubscribePlease** or install directly from the Chrome Web Store listing.

### Manual / Developer install
1. Clone or download this repository
2. Go to `chrome://extensions` in Chrome
3. Enable **Developer mode** (top right toggle)
4. Click **Load unpacked** and select this folder

## Privacy

This extension collects, stores, and transmits no user data whatsoever. It contains no analytics, no remote code, and no network requests beyond the redirect itself.

## Files

```
manifest.json   Extension configuration
rules.json      declarativeNetRequest redirect rule
icons/          Extension icons (16px, 48px, 128px)
```

## License

MIT
