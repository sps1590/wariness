# BD-Sentinel AI

Zero-touch, mobile-first PWA for multi-source change detection along Bangladesh's borders.
Field operators open the app and shoot; GPS, compass heading, tilt, timestamps and an
integrity hash are bound to every image automatically.

## Build status

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | Schema, telemetry camera, EXIF embedding, ghost overlay, map | Done |
| 2 | Sequential comparison + AI preset detection (`/api/analyze-change`) | Planned |
| 3 | Command dashboard, before/after slider, realtime alerts | Planned |
| 4 | Sentinel-1/2 connector, PWA manifest + service worker, Vercel deploy | Planned |

## Setup

```powershell
npm install
copy .env.example .env.local   # then fill in the values
npm run dev
```

The camera, GPS and compass need a secure context: `localhost` or HTTPS.
To test on a phone, use an HTTPS tunnel or the Vercel deployment.

Environment variables (see `.env.example`):

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: public, safe for the browser
- `SUPABASE_SERVICE_ROLE_KEY`: server only, bypasses Row Level Security
- `GEMINI_API_KEY`: server only (Phase 2)

## Database

`supabase/migrations/001_init.sql` enables PostGIS and creates `monitoring_zones`,
`surveillance_captures`, `change_detections`, `alert_presets`, the `nearby_captures()`
radius function and a private `captures` storage bucket. Row Level Security is on with
no public policies, so all data access goes through server routes.

## How a capture flows

1. `useTelemetry` starts `watchPosition` (high accuracy) and compass/tilt sensing on load.
2. The shutter grabs the frame, writes GPS, heading, timestamps and a telemetry JSON block
   into the JPEG's EXIF (`piexifjs`), and computes its SHA-256.
3. `POST /api/captures/prepare` returns a signed upload slot; the image goes straight to storage.
4. `POST /api/captures` re-downloads the file, re-hashes it, rejects any mismatch, then records the
   capture and its place in the 50 m GPS-cluster sequence (baseline, then current).

Gallery and drone uploads read EXIF GPS and time with `exifr`, falling back to the device GPS only
when the file's tags are stripped.

## Data credits

Boundaries: geoBoundaries (CC0 for country and divisions, CC BY 3.0 IGO for districts).
Basemaps: OpenStreetMap contributors; Esri World Imagery.
