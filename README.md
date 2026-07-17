# Downshift

A mobile-first breathing web app with two guided modes:

- **Lower Pulse:** continuous inhale/exhale breathing, default 5 seconds in and 5 seconds out.
- **Box Breathing:** inhale, hold, exhale, hold, default 4 seconds each.

## Features

- Smooth animated breathing orb with phase countdown
- 1, 3, 5, and 10 minute sessions
- Optional start/end pulse tracking
- Local session history and average pulse change
- Soft Web Audio cues and mobile vibration cues
- Screen Wake Lock support
- Adjustable timing in Settings
- Offline-capable installable PWA
- No external libraries or trackers

## Run locally

Because service workers require HTTP, run the folder with a local server instead of opening `index.html` directly.

```bash
python -m http.server 8080
```

Then open `http://localhost:8080`.

## Deploy

Upload the folder to any static host, including GitHub Pages, Netlify, Cloudflare Pages, or Vercel.

## Important

This app is a breathing guide, not a medical device. It should not be used to diagnose or treat a medical condition. Users should stop if they feel dizzy, faint, or uncomfortable.
