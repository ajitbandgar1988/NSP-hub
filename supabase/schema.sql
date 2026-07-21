-- Campus Hub — schema v2 (with Supabase Auth)
-- Run in Supabase SQL Editor. If you already ran the old schema.sql, run
-- `drop table if exists teacher_data, directory, channels, messages cascade;`
-- first, then run this whole file fresh.

-- One row per authenticated teacher. Populated automatically on sign-up
-- from the name/department passed into supabase.auth.signUp().
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  department text not null,
  created_at timestamptz default now()
);

create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, name, department)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'department', 'General Science')
  );
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Each teacher's private data (classes, attendance, gradebook, tasks).
create table if not exists teacher_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

-- Channels.
create table if not exists channels (
  id text primary key,
  name text not null,
  topic text default '',
  created_at timestamptz default now()
);
insert into channels (id, name, topic) values
  ('general', 'general', 'Campus-wide chatter and quick questions.'),
  ('announcements', 'announcements', 'Official notices — deadlines, room changes, memos.'),
  ('staff-room', 'staff-room', 'Off-topic, coffee-break conversation.')
on conflict (id) do nothing;

-- Messages — channel_key is "msgs:<channel-id>" or "dm:<uuidA>|<uuidB>" (sorted).
create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  channel_key text not null,
  author_id uuid not null references auth.users(id),
  text text not null,
  ts bigint not null,
  created_at timestamptz default now()
);
create index if not exists messages_channel_key_idx on messages (channel_key, ts);

-- Row Level Security — everything now requires a signed-in, verified account.
alter table profiles enable row level security;
alter table teacher_data enable row level security;
alter table channels enable row level security;
alter table messages enable row level security;

drop policy if exists "public read teacher_data" on teacher_data;
drop policy if exists "public upsert teacher_data" on teacher_data;
drop policy if exists "public update teacher_data" on teacher_data;
drop policy if exists "public read channels" on channels;
drop policy if exists "public insert channels" on channels;
drop policy if exists "public read messages" on messages;
drop policy if exists "public insert messages" on messages;

-- Profiles: any signed-in teacher can see everyone (for the DM list, message authors),
-- but can only edit their own row.
create policy "profiles: read all" on profiles for select to authenticated using (true);
create policy "profiles: update own" on profiles for update to authenticated using (auth.uid() = id);

-- Teacher data: strictly private to its owner.
create policy "teacher_data: owner read" on teacher_data for select to authenticated using (auth.uid() = user_id);
create policy "teacher_data: owner insert" on teacher_data for insert to authenticated with check (auth.uid() = user_id);
create policy "teacher_data: owner update" on teacher_data for update to authenticated using (auth.uid() = user_id);

-- Channels: any signed-in teacher can read and create.
create policy "channels: read" on channels for select to authenticated using (true);
create policy "channels: insert" on channels for insert to authenticated with check (true);

-- Messages: any signed-in teacher can read all messages (DMs rely on the app only
-- fetching the relevant channel_key — see note below) and can only post as themselves.
create policy "messages: read" on messages for select to authenticated using (true);
create policy "messages: insert as self" on messages for insert to authenticated with check (auth.uid() = author_id);

-- Enable realtime on messages so chat updates instantly.
alter publication supabase_realtime add table messages;

-- NOTE on DM privacy: the "messages: read" policy above lets any authenticated
-- teacher query any channel_key, including other people's DMs, if they know the
-- exact key (which requires knowing both user IDs). For stronger DM privacy, replace
-- that policy with one that parses channel_key and checks auth.uid() is one of the
-- two IDs it encodes — ask if you'd like that tightened version.

-- Added for in-app channel management (rename, edit topic, delete).
create policy "channels: update" on channels for update to authenticated using (true);
create policy "channels: delete" on channels for delete to authenticated using (true);
-- Needed so deleting a channel can clear out its message history.
create policy "messages: delete" on messages for delete to authenticated using (true);

-- ---------------------------------------------------------------------------
-- Admin roles: restrict channel management to admins; self-service otherwise.
-- Run this block after the sections above (safe to run once on a fresh DB,
-- or as a follow-up migration on a DB that already has the earlier schema).
-- ---------------------------------------------------------------------------

alter table profiles add column if not exists is_admin boolean not null default false;

-- The very first person to ever sign up becomes an admin automatically, so
-- there's always at least one. Everyone after that starts as a regular member.
create or replace function public.handle_new_user()
returns trigger as $$
declare
  is_first boolean;
begin
  select not exists (select 1 from public.profiles) into is_first;
  insert into public.profiles (id, name, department, is_admin)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'department', 'General Science'),
    is_first
  );
  return new;
end;
$$ language plpgsql security definer;
-- (trigger `on_auth_user_created` from earlier in this file already points at
-- this function, so no need to recreate the trigger itself.)

-- Admins can promote/demote other teachers; everyone can still edit their own
-- profile (name/department) via the existing "profiles: update own" policy.
create policy "profiles: admin update any" on profiles for update to authenticated
  using (exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin = true));

-- Replace the old "anyone can manage channels" policies with admin-only ones.
drop policy if exists "channels: insert" on channels;
drop policy if exists "channels: update" on channels;
drop policy if exists "channels: delete" on channels;

create policy "channels: admin insert" on channels for insert to authenticated
  with check (exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin = true));
create policy "channels: admin update" on channels for update to authenticated
  using (exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin = true));
create policy "channels: admin delete" on channels for delete to authenticated
  using (exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin = true));

-- If you already have teachers signed up and want to make one an admin by
-- hand (e.g. before the "first user" rule applied), run:
--   update profiles set is_admin = true where name = 'Dr. Meera Nair';
