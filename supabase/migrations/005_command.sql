-- BD-Sentinel AI - command dashboard: new threat classes, stored AI assessments, commander decisions.

-- 1. Threat classes the vision AI evaluates on every new comparison.
insert into public.alert_presets (name, description, keywords, is_custom)
values
  ('Heavy Armor / Military Vehicle',
   'Tanks, armoured personnel carriers, artillery pieces, military trucks or convoys of heavy military vehicles. Ordinary cars, tractors and civilian trucks do not count.',
   '{tank,armored vehicle,apc,artillery,military truck,convoy}', false),
  ('Armed Persons',
   'People clearly carrying rifles, machine guns or other weapons, or uniformed armed groups. Tools, sticks, umbrellas, fishing gear and farm implements do not count.',
   '{armed person,rifle,weapon,gunman}', false),
  ('Unusual Crowd Gathering',
   'An unexpected large group or mass movement of people (about 15 or more) that was not present in earlier images, including build-ups at the boundary line or crossing points.',
   '{crowd,mass gathering,large group}', false)
on conflict do nothing;

-- 2. AI situation assessments (one row per generation). Server-side access only.
create table if not exists public.command_assessments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by text,
  window_days integer not null default 14,
  input_digest text not null,
  model text,
  threat_level text,
  content jsonb not null,
  stats jsonb not null default '{}'::jsonb
);
create index if not exists command_assessments_created_idx on public.command_assessments (created_at desc);
alter table public.command_assessments enable row level security;

-- 3. Decisions taken on recommendations. The system records them; it never acts on them.
create table if not exists public.command_decisions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  assessment_id uuid references public.command_assessments(id) on delete set null,
  recommendation_key text not null,
  recommendation_title text not null,
  area text,
  capture_ids uuid[] not null default '{}',
  decision text not null check (decision in ('approved', 'deferred', 'rejected')),
  note text,
  decided_by text not null
);
create index if not exists command_decisions_created_idx on public.command_decisions (created_at desc);
create index if not exists command_decisions_key_idx on public.command_decisions (recommendation_key, created_at desc);
alter table public.command_decisions enable row level security;
