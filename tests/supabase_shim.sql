-- Minimal stand-ins for the parts of Supabase that Permit-Setup.sql touches,
-- so the database rules can be tested on any plain Postgres. Test use only:
-- never run this in a real Supabase project.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema auth; create schema extensions; create schema storage;
create extension pgcrypto with schema extensions;

-- auth.users and auth.identities carry the same columns as Supabase's own (nullable, as there),
-- so the in-app "add a person" functions are tested against the real shape.
create table auth.users (instance_id uuid, id uuid primary key default gen_random_uuid(), aud varchar(255), role varchar(255),
  email varchar(255), encrypted_password varchar(255), email_confirmed_at timestamptz,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb not null default '{}', created_at timestamptz, updated_at timestamptz default now(),
  confirmation_token varchar(255), recovery_token varchar(255), email_change_token_new varchar(255), email_change varchar(255),
  email_change_token_current varchar(255) default '', phone_change text default '', phone_change_token varchar(255) default '',
  reauthentication_token varchar(255) default '', banned_until timestamptz, last_sign_in_at timestamptz,
  is_sso_user boolean not null default false, is_anonymous boolean not null default false);
create table auth.identities (provider_id text not null, user_id uuid not null references auth.users (id) on delete cascade,
  identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz,
  email text generated always as (lower(identity_data ->> 'email')) stored, id uuid primary key default gen_random_uuid(),
  unique (provider_id, provider));
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, status text);

-- like Supabase: the signed-in person is read from the request's JWT claims
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;

create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select case when array_length(string_to_array(name, '/'), 1) > 1
              then (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
              else '{}'::text[] end $$;

grant usage on schema auth, extensions, storage, public to anon, authenticated, service_role;
grant execute on function auth.jwt(), auth.uid() to anon, authenticated, service_role;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
-- Newer Supabase projects do NOT give the app's roles access to tables created in SQL: every
-- script must grant what the app needs itself. So no default grants here (that hid a real bug).
