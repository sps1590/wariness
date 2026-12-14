-- BD-Sentinel AI - Phase 3: operators can acknowledge alerts (stops the map marker pulsing).
alter table public.change_detections
  add column if not exists acknowledged_at timestamptz,
  add column if not exists acknowledged_by text;

create index if not exists change_detections_unacked_idx
  on public.change_detections (created_at desc)
  where alert_level in ('CRITICAL', 'WARNING') and acknowledged_at is null;
