-- BD-Sentinel AI - Phase 1 schema
-- Requires PostGIS. On Supabase it lives in the `extensions` schema.

create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------------------
-- monitoring_zones: geofenced border sectors / BOP polygons
-- ---------------------------------------------------------------------------
create table public.monitoring_zones (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  division      text,
  district      text,
  upazila       text,
  border_sector text,
  boundary      extensions.geometry(MultiPolygon, 4326),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index monitoring_zones_boundary_gix on public.monitoring_zones using gist (boundary);

-- ---------------------------------------------------------------------------
-- surveillance_captures: every uploaded / captured image + its telemetry
-- ---------------------------------------------------------------------------
create table public.surveillance_captures (
  id                uuid primary key default gen_random_uuid(),
  zone_id           uuid references public.monitoring_zones(id) on delete set null,
  location          extensions.geometry(Point, 4326) not null,
  latitude          double precision not null,
  longitude         double precision not null,
  gps_accuracy_m    real,
  heading_degrees   real check (heading_degrees is null or (heading_degrees >= 0 and heading_degrees < 360)),
  heading_cardinal  text,
  pitch_degrees     real,
  captured_at       timestamptz not null,
  sha256            text not null,
  source_type       text not null check (source_type in ('mobile_cam', 'drone', 'satellite')),
  sequence_role     text not null check (sequence_role in ('baseline', 'current')),
  location_source   text not null default 'live_gps'
                    check (location_source in ('live_gps', 'exif', 'device_fallback')),
  exif_embedded     boolean not null default false,
  storage_path      text not null,
  image_width       integer,
  image_height      integer,
  size_bytes        integer,
  mime_type         text,
  device_info       jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now()
);
create index surveillance_captures_location_gix on public.surveillance_captures using gist (location);
create index surveillance_captures_captured_at_idx on public.surveillance_captures (captured_at desc);
create unique index surveillance_captures_sha256_uidx on public.surveillance_captures (sha256);

-- ---------------------------------------------------------------------------
-- change_detections: AI analysis results (filled by Phase 2)
-- ---------------------------------------------------------------------------
create table public.change_detections (
  id                   uuid primary key default gen_random_uuid(),
  capture_id           uuid not null references public.surveillance_captures(id) on delete cascade,
  baseline_capture_id  uuid references public.surveillance_captures(id) on delete set null,
  change_detected      boolean not null default false,
  change_percentage    numeric(5,2),
  detected_presets     jsonb not null default '[]'::jsonb,
  bounding_boxes       jsonb not null default '[]'::jsonb,
  detailed_findings    text,
  threat_severity      text check (threat_severity in ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  alert_level          text check (alert_level in ('CRITICAL', 'WARNING', 'NORMAL')),
  division             text,
  district             text,
  upazila              text,
  union_area           text,
  latitude             double precision,
  longitude            double precision,
  heading_degrees      real,
  raw_response         jsonb,
  created_at           timestamptz not null default now()
);
create index change_detections_capture_idx on public.change_detections (capture_id);
create index change_detections_created_idx on public.change_detections (created_at desc);

-- ---------------------------------------------------------------------------
-- alert_presets: configurable threat presets + custom keyword triggers
-- ---------------------------------------------------------------------------
create table public.alert_presets (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  description text,
  keywords    text[] not null default '{}',
  is_active   boolean not null default true,
  is_custom   boolean not null default false,
  created_at  timestamptz not null default now()
);

insert into public.alert_presets (name, description, keywords) values
  ('Human Movement',              'People or groups present, crossing or loitering in the frame.', '{person,people,crowd,group,footprints}'),
  ('Digging / Trenching',         'Fresh excavation, trenches, tunnels or disturbed earth.',       '{trench,tunnel,excavation,disturbed soil}'),
  ('Unauthorized Vehicle',        'Vehicles, boats or tracks not present in the baseline image.',   '{vehicle,truck,boat,motorcycle,tracks}'),
  ('Drone Activity',              'Aerial vehicles or launch/landing indicators.',                  '{drone,uav,aircraft}'),
  ('New Structure / Encroachment','New buildings, fences, bunkers, huts or boundary changes.',      '{structure,building,fence,bunker,hut,encroachment}'),
  ('Vegetation Clearing',         'Cleared or burnt vegetation, felled trees, new paths.',          '{clearing,deforestation,burn,path}');

-- ---------------------------------------------------------------------------
-- nearby_captures(): captures within a radius of a point, newest first
-- ---------------------------------------------------------------------------
create or replace function public.nearby_captures(
  p_lat double precision,
  p_lng double precision,
  p_radius_m double precision default 50,
  p_limit integer default 10,
  p_exclude uuid default null
)
returns table (
  id uuid,
  latitude double precision,
  longitude double precision,
  heading_degrees real,
  captured_at timestamptz,
  storage_path text,
  sequence_role text,
  source_type text,
  distance_m double precision
)
language sql
stable
set search_path = public, extensions
as $$
  select c.id, c.latitude, c.longitude, c.heading_degrees, c.captured_at,
         c.storage_path, c.sequence_role, c.source_type,
         st_distance(c.location::geography,
                     st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography) as distance_m
  from public.surveillance_captures c
  where st_dwithin(c.location::geography,
                   st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
                   p_radius_m)
    and (p_exclude is null or c.id <> p_exclude)
  order by c.captured_at desc
  limit p_limit;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security. No public policies: all access goes through server
-- routes using the service-role key. Phase 3 adds read policies for realtime.
-- ---------------------------------------------------------------------------
alter table public.monitoring_zones      enable row level security;
alter table public.surveillance_captures enable row level security;
alter table public.change_detections     enable row level security;
alter table public.alert_presets         enable row level security;

revoke execute on function public.nearby_captures(double precision, double precision, double precision, integer, uuid) from public, anon, authenticated;
grant  execute on function public.nearby_captures(double precision, double precision, double precision, integer, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Private storage bucket for captured images
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('captures', 'captures', false, 26214400, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
