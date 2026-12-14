-- Simplified boundary polygons do not line up perfectly right on the border, which is exactly
-- where patrol images are taken. If no polygon contains the point, fall back to the nearest
-- polygon of that level within ~1.5 km (0.015 deg). Points far outside Bangladesh still get nulls.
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
    coalesce(
      (select z.name from public.monitoring_zones z, pt where z.level = 'division' and st_contains(z.boundary, pt.g) limit 1),
      (select z.name from public.monitoring_zones z, pt where z.level = 'division' and st_dwithin(z.boundary, pt.g, 0.015) order by st_distance(z.boundary, pt.g) limit 1)),
    coalesce(
      (select z.name from public.monitoring_zones z, pt where z.level = 'district' and st_contains(z.boundary, pt.g) limit 1),
      (select z.name from public.monitoring_zones z, pt where z.level = 'district' and st_dwithin(z.boundary, pt.g, 0.015) order by st_distance(z.boundary, pt.g) limit 1)),
    coalesce(
      (select z.name from public.monitoring_zones z, pt where z.level = 'upazila' and st_contains(z.boundary, pt.g) limit 1),
      (select z.name from public.monitoring_zones z, pt where z.level = 'upazila' and st_dwithin(z.boundary, pt.g, 0.015) order by st_distance(z.boundary, pt.g) limit 1)),
    exists (select 1 from public.monitoring_zones z, pt where z.level = 'country' and st_contains(z.boundary, pt.g)),
    (select st_distance(pt.g::geography, st_boundary(z.boundary)::geography)
       from public.monitoring_zones z, pt where z.level = 'country' limit 1);
$$;

revoke execute on function public.locate_admin(double precision, double precision) from public, anon, authenticated;
grant  execute on function public.locate_admin(double precision, double precision) to service_role;
