-- BD-Sentinel AI - satellite capture: monitored areas ("watches") and the images captured from Sentinel passes.

-- 1. Areas checked automatically on a schedule (border and interior).
create table if not exists public.satellite_watches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null unique,
  zone text not null check (zone in ('border', 'internal')),
  latitude double precision not null check (latitude between 20.5 and 26.9),
  longitude double precision not null check (longitude between 87.8 and 92.9),
  radius_km real not null default 2.5 check (radius_km between 0.5 and 10),
  -- Sentinel passes a given place every few days, so checking more than daily adds nothing.
  interval_hours integer not null default 24 check (interval_hours in (24, 72, 168)),
  enabled boolean not null default true,
  last_run_at timestamptz,
  last_scene_s2 text,
  last_scene_s1 text,
  created_by text
);
alter table public.satellite_watches enable row level security;

-- 2. One row per captured image (a cropped view of one satellite scene).
create table if not exists public.satellite_captures (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  watch_id uuid references public.satellite_watches(id) on delete set null,
  trigger text not null check (trigger in ('manual', 'auto')),
  requested_by text,
  -- The ground capture / alert that prompted a manual request, if any.
  capture_id uuid references public.surveillance_captures(id) on delete set null,
  label text,
  latitude double precision not null,
  longitude double precision not null,
  radius_km real not null,
  mission text not null check (mission in ('s1', 's2')),
  scene_id text not null,
  scene_datetime timestamptz not null,
  cloud_cover real,
  storage_path text not null,
  width integer,
  height integer,
  previous_id uuid references public.satellite_captures(id) on delete set null,
  analysis jsonb,
  significant boolean not null default false
);
create index if not exists satellite_captures_created_idx on public.satellite_captures (created_at desc);
create index if not exists satellite_captures_watch_idx on public.satellite_captures (watch_id, mission, scene_datetime desc);
-- An automatic run never stores the same scene twice for the same area.
create unique index if not exists satellite_captures_auto_unique on public.satellite_captures (watch_id, mission, scene_id) where trigger = 'auto';
alter table public.satellite_captures enable row level security;

-- 3. Starter areas. Edit, disable or add more from the Command Center.
insert into public.satellite_watches (name, zone, latitude, longitude, interval_hours) values
  ('Teknaf (Naf River, Myanmar border)', 'border', 20.8626, 92.3058, 24),
  ('Ukhia (Kutupalong)', 'border', 21.2087, 92.1523, 24),
  ('Thanchi (Bandarban hills)', 'border', 21.7905, 92.4417, 24),
  ('Jaintiapur (Meghalaya border)', 'border', 25.1311, 92.1169, 24),
  ('Tamabil land port', 'border', 25.1815, 92.0225, 24),
  ('Sharsha (Benapole, India border)', 'border', 23.0552, 88.8733, 24),
  ('Shyamnagar (Sundarbans coast)', 'border', 22.3257, 89.1103, 24),
  ('Hili land port', 'border', 25.2891, 89.0233, 24),
  ('Burimari land port', 'border', 26.3383, 88.9583, 24),
  ('Banglabandha (Tetulia)', 'border', 26.4850, 88.3430, 24),
  ('Dhaka', 'internal', 23.8103, 90.4125, 72),
  ('Chattogram port', 'internal', 22.3100, 91.8150, 72),
  ('Sylhet city', 'internal', 24.8949, 91.8687, 72),
  ('Khulna', 'internal', 22.8456, 89.5403, 72),
  ('Rangpur', 'internal', 25.7439, 89.2752, 72)
on conflict (name) do nothing;
