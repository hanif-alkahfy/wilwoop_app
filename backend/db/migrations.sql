-- Skema wilwoop. Idempoten: aman dijalankan setiap start.

create extension if not exists pgcrypto;

create table if not exists users (
  id           uuid primary key default gen_random_uuid(),
  username     text unique check (username ~ '^[a-z0-9_]{3,20}$'),
  google_id    text not null unique,
  email        text not null,
  display_name text not null,
  avatar_url   text,
  created_at   timestamptz not null default now()
);
-- username kosong sampai user memilihnya di layar onboarding.
alter table users alter column username drop not null;
-- avatar_custom true berarti foto diatur user sendiri (upload), jangan ditimpa Google.
alter table users add column if not exists avatar_custom boolean not null default false;

create table if not exists contact_requests (
  id           bigserial primary key,
  from_user_id uuid not null references users(id) on delete cascade,
  to_user_id   uuid not null references users(id) on delete cascade,
  status       text not null default 'pending'
               check (status in ('pending','accepted','rejected')),
  created_at   timestamptz not null default now(),
  check (from_user_id <> to_user_id)
);
create unique index if not exists contact_requests_one_pending
  on contact_requests (from_user_id, to_user_id) where status = 'pending';
create index if not exists contact_requests_inbox
  on contact_requests (to_user_id) where status = 'pending';

create table if not exists contacts (
  user_id    uuid not null references users(id) on delete cascade,
  contact_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, contact_id),
  check (user_id <> contact_id)
);

create table if not exists messages (
  id          bigserial primary key,
  sender_id   uuid not null references users(id) on delete cascade,
  receiver_id uuid not null references users(id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 4000),
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
alter table messages add column if not exists delivered_at timestamptz;
create index if not exists messages_pair_a on messages (sender_id, receiver_id, id desc);
create index if not exists messages_pair_b on messages (receiver_id, sender_id, id desc);
create index if not exists messages_unread on messages (receiver_id, sender_id) where read_at is null;

create table if not exists calls (
  id          bigserial primary key,
  caller_id   uuid not null references users(id) on delete cascade,
  callee_id   uuid not null references users(id) on delete cascade,
  started_at  timestamptz not null default now(),
  answered_at timestamptz,
  ended_at    timestamptz,
  end_reason  text
);
create index if not exists calls_caller on calls (caller_id, started_at desc);
create index if not exists calls_callee on calls (callee_id, started_at desc);

-- Notes di halaman profil, berlaku 24 jam (expires_at > now()).
create table if not exists profile_notes (
  user_id    uuid primary key references users(id) on delete cascade,
  emoji      text not null,
  body       text not null check (char_length(body) between 1 and 80),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists profile_notes_expires
  on profile_notes (expires_at);
