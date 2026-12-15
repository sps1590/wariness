# BD-Sentinel AI

Zero-touch, mobile-first PWA for multi-source change detection along Bangladesh's borders.
Field operators open the app and shoot; GPS, compass heading, tilt, timestamps and an
integrity hash are bound to every image automatically.

## Build status

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | Schema, telemetry camera, EXIF embedding, ghost overlay, map | Done |
| 2 | Sequential comparison + AI preset detection (`/api/analyze-change`) | Done |
| 3 | Command dashboard, before/after slider, search + re-scan, realtime alerts, intel briefs | Done |
| 4 | Sentinel-1/2 viewer, installable PWA, Vercel deploy | Done |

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

## Phase 3: command dashboard

Open `/dashboard` (the old `/map` redirects there).

- **Map**: every capture is a pin coloured by AI result (red critical, amber warning, green normal, blue baseline) with a heading cone. Unacknowledged WARNING/CRITICAL alerts pulse.
- **Compare**: click a pin or a feed row. Drag the handle to swipe previous vs newest image; AI change zones are drawn on the newest image over a telemetry HUD (GPS, heading, BST time, hash).
- **Search**: typing filters map and feed instantly (findings, presets, keywords, area names). *Scan selected / Scan visible* asks the AI to look for that keyword in the real images; *Save trigger* keeps it as a standing trigger for all future captures. Preset and alert-level chips filter too.
- **Live alerts**: a Supabase Realtime broadcast channel (`alerts`) pushes a ping the moment a capture or result is stored. The dashboard shows a banner with area name, exact GPS and time, plays a tone (switch **Sound** on once per device; CRITICAL = triple beep, WARNING = single) and flashes the tab title. The ping carries ids only, never coordinates; details come from the authenticated API. A 60 s poll is the fallback.
- **Intelligence brief**: *Export brief* downloads a self-contained HTML file (print to PDF) with the assessment, location, timing, indicators, both images with change zones drawn on, and SHA-256 hashes.

### Operator sign-in

Every page and every `/api` route requires a signed-in Supabase user whose **app_metadata.role** is `operator` (or `admin`). `app_metadata` can only be written with the service-role key, so someone who merely signs up gets no access. There is no sign-up screen.

1. Supabase dashboard, Authentication, Users, Add user (email + password, tick *Auto Confirm*).
2. Grant the role (SQL editor):

```sql
update auth.users
set raw_app_meta_data = raw_app_meta_data || '{"role":"operator"}'
where email = 'you@example.com';
```

Local development only: set `AUTH_DISABLED=1` and `NEXT_PUBLIC_AUTH_DISABLED=1` in `.env.local` to skip sign-in. Both are ignored in production builds.

## Command Center (administrators)

`/command` is an AI prescriptive dashboard for administrators. It reads every analysed capture and turns them into:

- **Border threat level** and per-area risk scores (transparent rules in `src/lib/command/analytics.ts`: alert level x threat class x confidence x recency x distance to the boundary).
- Three priority classes: **heavy armor / military vehicles**, **armed persons**, **unusual crowds**. The vision AI also returns counts of people, armed people and armoured vehicles per image.
- **Unusual patterns**: crowd surges, repeat activity, escalation, critical alerts on the boundary, coverage gaps.
- **Recommended actions** written by Gemini from the data, with a rule-based fallback if the AI is down. Urgent rule-based items are always shown even if the AI text is older. Each card has Approve / Defer / Reject with a note, saved to `command_decisions`. The system only logs decisions; it dispatches nothing.
- A "Simulated exercise" mode with clearly labelled fictional data (nothing is stored).

Access needs `app_metadata.role = "admin"`. Create or reset an admin (the password goes only to the git-ignored `.credentials/admin-login.txt`):

```bash
node --env-file=.env.local scripts/create-admin.mjs someone@example.com
```

Recommendations are decision support. Automated findings can be wrong, a person must verify before any action, and the advice never includes force against people.

## Satellite capture (administrators)

The Command Center can pull satellite images of any spot, by hand or on a schedule. The source is the free Copernicus Sentinel archive on Microsoft Planetary Computer (no key): Sentinel-2 optical and Sentinel-1 radar, cropped to about 5 km around the point and stored in the private `captures` bucket.

**What it is not:** a live feed. Sentinel passes each place every few days at 10 m per pixel. Every image shows its true acquisition time and age. It can show new clearings, tracks, camps, buildings, boats and ships; it cannot show people, weapons or single vehicles. Bangladesh's own satellite (Bangabandhu-1) is a communications satellite with no public imaging access; true on-demand tasking needs a commercial or national provider contract. The data source is isolated in `src/lib/satellite-server.ts` (`latestSceneAt`, `renderChip`) so another provider can be plugged in there.

- **Manual:** the "Satellite view" button on a recommendation or a selected incident, or "Capture a spot now" by coordinates. Returns the newest optical and radar image and an AI reading; if an earlier image of the same spot exists it compares them.
- **Automatic:** `satellite_watches` lists the border and interior areas (15 are pre-loaded; add, pause, change the interval or remove them in the panel). Vercel Cron calls `/api/cron/satellite` three times a day; an area is only captured when a new pass has appeared since the last one, and the AI flags a change that matters. Needs the `CRON_SECRET` environment variable (Vercel sets the header automatically).
- Flagged changes feed the AI situation assessment. Migration `006_satellite.sql`.

## Phase 4: satellite viewer and installable app

**Satellite tab** (dashboard, right panel). Pick Sentinel-2 optical or Sentinel-1 radar, an area, and a date window, then *Find scenes*. Click a scene to drape it over the map (opacity slider, true or false colour for optical, VV or VH for radar). Areas: eight ready-made sample areas along the border and key sites, or *Current map view*. Searches are clamped to the Bangladesh extent (88.01E to 92.67E, 20.74N to 26.63N).

- Data: Copernicus Sentinel-1 RTC and Sentinel-2 L2A from the Microsoft Planetary Computer STAC catalogue and tile API. No account or key is needed.
- The browser asks `/api/satellite/scenes` (operator-only), which queries the catalogue. Map tiles are then fetched by the browser directly from Planetary Computer, so that service can see which areas are being viewed. Basemap tiles (Esri, OSM) already work the same way.
- The free tile service occasionally answers 503 when busy. Missing tiles are skipped and a notice is shown.
- The code lives in `src/lib/satellite-server.ts` behind a small scene shape, so a second provider (Copernicus Data Space or Sentinel Hub, which need an account) can be added without touching the UI.
- Attribution shown on the map: "Contains modified Copernicus Sentinel data".

**Installable app (PWA).** `/manifest.webmanifest` (from `src/app/manifest.ts`), icons generated by `node scripts/make-icons.mjs`, and `public/sw.js`. The service worker only registers in production builds. It caches the static shell and shows `/offline.html` when there is no signal. It never caches `/api` responses, signed image URLs or satellite tiles, so imagery is not left in a shared phone's cache.

- Android / desktop Chrome and Edge: use the *Install app* button (shown when the browser allows it) or the browser menu.
- iPhone / iPad: Safari, Share, *Add to Home Screen*.
- Photos are not queued offline yet. Capturing needs a connection to upload.

Security headers (nosniff, no framing, camera/geolocation restricted to this site) are set in `next.config.ts`.

## Deploy (Vercel)

1. Import the GitHub repository as a new Vercel project (framework: Next.js, root directory: repo root).
2. Environment variables (Production, Preview): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`. Do **not** set `AUTH_DISABLED`.
3. Deploy. HTTPS is required for the camera, GPS and compass on phones; Vercel provides it.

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
