# BD-Sentinel AI

Zero-touch, mobile-first PWA for multi-source change detection along Bangladesh's borders.
Field operators open the app and shoot; GPS, compass heading, tilt, timestamps and an
integrity hash are bound to every image automatically.

## Build status

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | Schema, telemetry camera, EXIF embedding, ghost overlay, map | Done |
| 2 | Sequential comparison + AI preset detection (`/api/analyze-change`) | Done |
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

## Phase 2: AI change detection

Every new capture is analysed automatically right after it is stored (`after()` in `POST /api/captures`):

1. It is matched with the earlier images within 50 m, oldest first (Img 1, Img 2, Img 3 ...). The first image at a
   location is the baseline; each later one is compared with the previous image (and the baseline when there are 3+).
2. Images are downscaled (sharp) and sent to Gemini with the active threat presets and any custom keywords. The model
   returns structured JSON: change flag and percentage, matched presets with confidence, keyword matches, bounding
   boxes, a tactical summary, severity and a viewpoint-reliability rating.
3. The Bangladesh administrative location (division, district, upazila, distance to the national boundary) comes from
   PostGIS polygons seeded by `scripts/seed-zones.mjs`. Coordinates are not sent to any geocoding service.
4. The **app** decides the alert level: no change or LOW is NORMAL, MEDIUM or any confident hit is WARNING,
   HIGH or CRITICAL is CRITICAL. An unreliable viewpoint caps the alert at WARNING.

| Endpoint | Purpose |
|----------|---------|
| `POST /api/analyze-change` | Re-scan a capture. Body `{ capture_id, keywords?: string[], force?: boolean }`. 429 with `Retry-After` within 30 s of the last scan. |
| `GET /api/detections` | Results, newest first. Filters: `capture_id`, `alert`, `limit`. |

Models are tried in order: `GEMINI_MODEL` (optional), `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`. The larger Flash
models were too slow or overloaded on this API key during testing.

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
