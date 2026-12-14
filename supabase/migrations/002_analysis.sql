-- BD-Sentinel AI - Phase 2: AI analysis columns + offline Bangladesh admin geocoding

-- ---------------------------------------------------------------------------
-- monitoring_zones doubles as the administrative boundary store
-- (country / division / district / upazila polygons from geoBoundaries).
-- ---------------------------------------------------------------------------
alter table public.monitoring_zones
  add column if not exists level  text check (level in ('country', 'division', 'district', 'upazila', 'border_sector')),
  add column if not exists source text;

create index if not exists monitoring_zones_level_idx on public.monitoring_zones (level);

-- ---------------------------------------------------------------------------
-- change_detections: comparison bookkeeping
-- ---------------------------------------------------------------------------
alter table public.change_detections
  add column if not exists previous_capture_id uuid references public.surveillance_captures(id) on delete set null,
  add column if not exists sequence_index      integer,
  add column if not exists keywords            text[] not null default '{}',
  add column if not exists model               text,
  add column if not exists status              text not null default 'completed'
                                               check (status in ('completed', 'failed', 'baseline')),
  add column if not exists error               text,
  add column if not exists comparison_meta     jsonb not null default '{}'::jsonb,
  add column if not exists boundary_distance_m double precision;

create index if not exists change_detections_alert_idx on public.change_detections (alert_level, created_at desc);

-- ---------------------------------------------------------------------------
-- locate_admin(): offline reverse geocoder. Which division / district / upazila is
-- this point in, and how far is it from the national boundary (land border or coast)?
-- Coordinates never leave the database.
-- ---------------------------------------------------------------------------
create or replace function public.locate_admin(p_lat double precision, p_lng double precision)
returns table (
  division text,
  district text,
  upazila text,
  inside_bangladesh boolean,
  boundary_distance_m double precision
)
language sql
stable
set search_path = public, extensions
as $$
  with pt as (select st_setsrid(st_makepoint(p_lng, p_lat), 4326) as g)
  select
    (select z.name from public.monitoring_zones z, pt where z.level = 'division' and st_contains(z.boundary, pt.g) limit 1),
    (select z.name from public.monitoring_zones z, pt where z.level = 'district' and st_contains(z.boundary, pt.g) limit 1),
    (select z.name from public.monitoring_zones z, pt where z.level = 'upazila'  and st_contains(z.boundary, pt.g) limit 1),
    exists (select 1 from public.monitoring_zones z, pt where z.level = 'country' and st_contains(z.boundary, pt.g)),
    (select st_distance(pt.g::geography, st_boundary(z.boundary)::geography)
       from public.monitoring_zones z, pt where z.level = 'country' limit 1);
$$;

revoke execute on function public.locate_admin(double precision, double precision) from public, anon, authenticated;
grant  execute on function public.locate_admin(double precision, double precision) to service_role;
