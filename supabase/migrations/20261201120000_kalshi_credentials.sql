create table public.user_kalshi_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  key_id text not null,
  private_key text not null,
  updated_at timestamptz not null default now()
);

create table public.global_kalshi_credentials (
  id boolean primary key default true check (id),
  key_id text not null,
  private_key text not null,
  updated_at timestamptz not null default now()
);

alter table public.user_kalshi_credentials enable row level security;
alter table public.global_kalshi_credentials enable row level security;

revoke all on table public.user_kalshi_credentials from public, anon, authenticated;
revoke all on table public.global_kalshi_credentials from public, anon, authenticated;
