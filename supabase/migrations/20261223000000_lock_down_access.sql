-- Closes the open "allow all" access to family and child data.
--
-- * The website can no longer read families at all. PINs are checked here, in
--   sign_in(), never in the browser.
-- * Signing in returns a random session token. The website sends it back in the
--   x-session-token header, and each token can only reach its own child's rows.
-- * Existing accounts, kid codes and PINs keep working. Devices that are already
--   signed in have to enter the PIN once.
--
-- Safe to run more than once. It runs as one transaction: all of it or nothing.

begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- The live database never got this table, so quiz results were not being saved.
create table if not exists public.session_results (
  id                 uuid        primary key default gen_random_uuid(),
  child_id           uuid        not null references public.children(id) on delete cascade,
  ts                 timestamptz not null default now(),
  language           text        not null,
  genre              text        not null,
  words_in_story     integer     not null default 0,
  questions_total    integer     not null default 0,
  questions_answered integer     not null default 0,
  correct_count      integer     not null default 0,
  accuracy_pct       integer     not null default 0 check (accuracy_pct between 0 and 100),
  weak_words_used    jsonb,
  rag_enabled        boolean     not null default true,
  metadata           jsonb
);
create index if not exists session_results_ts_idx on public.session_results(child_id, ts desc);

-- Only hashes of tokens are stored, so a leaked table cannot be used to sign in.
create table if not exists public.child_sessions (
  token_hash text        primary key,
  child_id   uuid        not null references public.children(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index if not exists child_sessions_child_id_idx on public.child_sessions(child_id);

-- One row per failed sign-in or new family, used for rate limits.
create table if not exists public.auth_attempts (
  key text        not null,
  at  timestamptz not null default now()
);
create index if not exists auth_attempts_key_idx on public.auth_attempts(key, at);

-- Old tokens were stored in plain text, readable by anyone, and never checked.
alter table public.children drop column if exists session_token;

-- PINs were stored as plain SHA-256, which is quick to reverse for 4-6 digits.
update public.families
set parent_pin_hash = extensions.crypt(parent_pin_hash, extensions.gen_salt('bf', 10))
where parent_pin_hash ~ '^[0-9a-f]{64}$';

-- ─── Remove all existing access ──────────────────────────────────────────────

do $$
declare
  t text;
  p record;
begin
  foreach t in array array['families', 'children', 'events', 'mistakes',
                           'session_results', 'child_sessions', 'auth_attempts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
  end loop;
end $$;

-- ─── Helpers (not callable from the website) ─────────────────────────────────

create or replace function public.request_header(p_name text)
returns text language sql stable set search_path = ''
as $$
  select nullif(current_setting('request.headers', true), '')::json ->> p_name
$$;

create or replace function public.pin_digest(p_pin text)
returns text language sql immutable set search_path = ''
as $$
  select encode(extensions.digest(p_pin, 'sha256'), 'hex')
$$;

create or replace function public.client_ip_key(p_prefix text)
returns text language sql stable set search_path = ''
as $$
  select p_prefix || coalesce(
    public.request_header('cf-connecting-ip'),
    split_part(public.request_header('x-forwarded-for'), ',', 1),
    'unknown')
$$;

-- Counts recent attempts. The lock makes parallel guesses queue up, so they
-- cannot all slip in before the first one is counted.
create or replace function public.over_limit(p_key text, p_max integer, p_window interval)
returns boolean language plpgsql set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_key, 0));
  return (select count(*) from public.auth_attempts
          where key = p_key and at > now() - p_window) >= p_max;
end $$;

create or replace function public.start_session(p_child_id uuid)
returns text language plpgsql set search_path = ''
as $$
declare
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from public.child_sessions where expires_at < now();
  delete from public.auth_attempts where at < now() - interval '1 day';
  insert into public.child_sessions (token_hash, child_id)
  values (public.pin_digest(v_token), p_child_id);
  return v_token;
end $$;

-- ─── What the website can call ───────────────────────────────────────────────

-- The child that the request's session token belongs to, or null.
create or replace function public.current_child_id()
returns uuid language sql stable security definer set search_path = ''
as $$
  select child_id from public.child_sessions
  where token_hash = public.pin_digest(public.request_header('x-session-token'))
    and expires_at > now()
$$;

-- Failures are returned, not raised: raising would roll back the attempt count.
create or replace function public.sign_in(p_kid_code text, p_pin text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_code_key text := 'code:' || left(upper(coalesce(p_kid_code, '')), 40);
  v_ip_key   text := public.client_ip_key('ip:');
  v_child    public.children;
  v_hash     text;
begin
  if public.over_limit(v_code_key, 5, interval '15 minutes')
     or public.over_limit(v_ip_key, 30, interval '15 minutes') then
    return jsonb_build_object('status', 'locked');
  end if;

  select * into v_child from public.children where kid_code = upper(p_kid_code);
  select parent_pin_hash into v_hash from public.families where id = v_child.family_id;
  -- An unknown code does the same slow check, so timing does not reveal it.
  v_hash := coalesce(v_hash, extensions.gen_salt('bf', 10));

  if v_child.id is null
     or extensions.crypt(public.pin_digest(coalesce(p_pin, '')), v_hash) <> v_hash then
    insert into public.auth_attempts (key) values (v_code_key), (v_ip_key);
    return jsonb_build_object('status', 'invalid');
  end if;

  delete from public.auth_attempts where key = v_code_key;
  update public.families set last_active_at = now() where id = v_child.family_id;
  update public.children set last_active_at = now() where id = v_child.id returning * into v_child;
  return jsonb_build_object(
    'status', 'ok', 'token', public.start_session(v_child.id), 'child', to_jsonb(v_child));
end $$;

create or replace function public.create_family(
  p_pin text, p_nickname text, p_age integer, p_language text, p_onboarding jsonb default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_words  text[] := array['MANGO','LOTUS','RIVER','SUNNY','CLOUD','KITE',
                           'LAMP','BIRD','PEARL','SPICE','TIGER','BANYAN'];
  v_ip_key text := public.client_ip_key('new:');
  v_family uuid;
  v_child  public.children;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,6}$'
     or p_nickname is null or length(trim(p_nickname)) not between 2 and 60
     or p_age is null or p_age not between 5 and 15
     or p_language is null or length(p_language) not between 1 and 40
     or length(p_onboarding::text) > 4000 then
    return jsonb_build_object('status', 'invalid');
  end if;
  if public.over_limit(v_ip_key, 20, interval '1 hour') then
    return jsonb_build_object('status', 'locked');
  end if;
  insert into public.auth_attempts (key) values (v_ip_key);

  insert into public.families (parent_pin_hash, last_active_at)
  values (extensions.crypt(public.pin_digest(p_pin), extensions.gen_salt('bf', 10)), now())
  returning id into v_family;

  for i in 1..20 loop
    insert into public.children (family_id, kid_code, nickname, age, preferred_language, onboarding, last_active_at)
    values (v_family,
            v_words[1 + floor(random() * 12)::int] || '-' || (1000 + floor(random() * 9000)::int),
            trim(p_nickname), p_age, p_language, p_onboarding, now())
    on conflict (kid_code) do nothing
    returning * into v_child;
    exit when v_child.id is not null;
  end loop;
  if v_child.id is null then
    raise exception 'Unable to generate unique kid code. Try again.';
  end if;

  return jsonb_build_object(
    'status', 'ok', 'token', public.start_session(v_child.id), 'child', to_jsonb(v_child));
end $$;

-- Called when the site opens. Returns the child's row, or null if signed out.
create or replace function public.resume_session()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_child public.children;
begin
  update public.children set last_active_at = now()
  where id = public.current_child_id() returning * into v_child;
  if v_child.id is null then return null; end if;
  update public.families set last_active_at = now() where id = v_child.family_id;
  return to_jsonb(v_child);
end $$;

create or replace function public.sign_out()
returns void language sql security definer set search_path = ''
as $$
  delete from public.child_sessions
  where token_hash = public.pin_digest(public.request_header('x-session-token'))
$$;

revoke all on function
  public.request_header(text), public.pin_digest(text), public.client_ip_key(text),
  public.over_limit(text, integer, interval), public.start_session(uuid),
  public.current_child_id(), public.sign_in(text, text),
  public.create_family(text, text, integer, text, jsonb),
  public.resume_session(), public.sign_out()
from public, anon, authenticated;

grant execute on function
  public.current_child_id(), public.sign_in(text, text),
  public.create_family(text, text, integer, text, jsonb),
  public.resume_session(), public.sign_out()
to anon;

-- ─── Each signed-in child reaches only their own rows ────────────────────────
-- families, child_sessions and auth_attempts get no grants and no policies.

grant select on public.children to anon;
grant update (progress_summary) on public.children to anon;
grant select, insert on public.events to anon;
grant select, insert, update on public.mistakes to anon;
grant select, insert on public.session_results to anon;

create policy own_child_select on public.children for select to anon
  using (id = (select public.current_child_id()));
create policy own_child_update on public.children for update to anon
  using (id = (select public.current_child_id()))
  with check (id = (select public.current_child_id()));

create policy own_events_select on public.events for select to anon
  using (child_id = (select public.current_child_id()));
create policy own_events_insert on public.events for insert to anon
  with check (child_id = (select public.current_child_id()));

create policy own_mistakes_select on public.mistakes for select to anon
  using (child_id = (select public.current_child_id()));
create policy own_mistakes_insert on public.mistakes for insert to anon
  with check (child_id = (select public.current_child_id()));
create policy own_mistakes_update on public.mistakes for update to anon
  using (child_id = (select public.current_child_id()))
  with check (child_id = (select public.current_child_id()));

create policy own_results_select on public.session_results for select to anon
  using (child_id = (select public.current_child_id()));
create policy own_results_insert on public.session_results for insert to anon
  with check (child_id = (select public.current_child_id()));

commit;

-- Tell the API layer about the new functions straight away.
notify pgrst, 'reload schema';
