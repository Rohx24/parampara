-- Family Books: parents upload comics, children ask questions about them.
-- Run after 20261223000000_lock_down_access.sql. Safe to run more than once.
--
-- Page pictures live in the private "books" storage bucket as
-- <family id>/<book id>/<page>.jpg. What each page says is stored as scenes, with
-- an embedding for searching by meaning. A family only ever reaches its own.

begin;

create extension if not exists vector with schema extensions;

create table if not exists public.books (
  id         uuid        primary key default gen_random_uuid(),
  family_id  uuid        not null references public.families(id) on delete cascade,
  title      text        not null check (length(title) between 1 and 120),
  page_count integer     not null check (page_count between 1 and 60),
  -- 'reading' until every page has been read, then 'ready'
  status     text        not null default 'reading' check (status in ('reading', 'ready')),
  created_at timestamptz not null default now()
);
create index if not exists books_family_id_idx on public.books(family_id);

create table if not exists public.book_scenes (
  id          bigint  generated always as identity primary key,
  book_id     uuid    not null references public.books(id) on delete cascade,
  page_number integer not null check (page_number between 0 and 60), -- 0 = the whole book
  position    integer not null,
  said        text    not null default '', -- the words on the page, in their own language
  summary     text    not null,            -- what happens, in English
  embedding   extensions.vector(1536) not null,
  search      tsvector generated always as
    (to_tsvector('english'::regconfig, summary) || to_tsvector('simple'::regconfig, said)) stored,
  unique (book_id, page_number, position)
);
-- No vector index: a search only looks inside one book, so an exact scan is
-- fast and never misses a match.

-- Reading a page costs money, so each family has a daily limit.
create table if not exists public.book_usage (
  family_id uuid    not null references public.families(id) on delete cascade,
  day       date    not null default current_date,
  pages     integer not null default 0,
  primary key (family_id, day)
);

alter table public.books enable row level security;
alter table public.book_scenes enable row level security;
alter table public.book_usage enable row level security;
revoke all on public.books, public.book_scenes, public.book_usage from public, anon, authenticated;

create or replace function public.current_family_id()
returns uuid language sql stable security definer set search_path = ''
as $$
  select family_id from public.children where id = public.current_child_id()
$$;

create or replace function public.create_book(p_title text, p_page_count integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid := public.current_family_id();
  v_id     uuid;
begin
  if v_family is null then return jsonb_build_object('status', 'signed_out'); end if;
  if p_title is null or length(trim(p_title)) not between 1 and 120
     or p_page_count is null or p_page_count not between 1 and 60 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('books:' || v_family, 0));
  if (select count(*) from public.books where family_id = v_family) >= 10 then
    return jsonb_build_object('status', 'full');
  end if;
  insert into public.books (family_id, title, page_count)
  values (v_family, trim(p_title), p_page_count) returning id into v_id;
  return jsonb_build_object('status', 'ok', 'id', v_id);
end $$;

-- Checked before paying to read a page: 'ok', 'not_found' or 'limit'.
create or replace function public.claim_page_read(p_book_id uuid, p_page integer)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid := public.current_family_id();
  v_pages  integer;
begin
  if not exists (select 1 from public.books where id = p_book_id and family_id = v_family
                 and p_page between 0 and page_count) then
    return 'not_found';
  end if;
  insert into public.book_usage as u (family_id, pages) values (v_family, 1)
  on conflict (family_id, day) do update set pages = u.pages + 1 where u.pages < 200
  returning pages into v_pages;
  return case when v_pages is null then 'limit' else 'ok' end;
end $$;

-- Replaces a page's scenes, so reading a page twice never doubles it.
-- Page 0 is the summary of the whole book and is saved last.
create or replace function public.save_book_page(p_book_id uuid, p_page integer, p_scenes jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if jsonb_array_length(p_scenes) > 12
     or not exists (select 1 from public.books where id = p_book_id
                    and family_id = public.current_family_id()
                    and p_page between 0 and page_count) then
    return false;
  end if;
  delete from public.book_scenes where book_id = p_book_id and page_number = p_page;
  insert into public.book_scenes (book_id, page_number, position, said, summary, embedding)
  select p_book_id, p_page, n, left(coalesce(s->>'said', ''), 2000), left(s->>'summary', 2000),
         (s->>'embedding')::extensions.vector
  from jsonb_array_elements(p_scenes) with ordinality as e(s, n);
  if p_page = 0 then update public.books set status = 'ready' where id = p_book_id; end if;
  return true;
end $$;

-- Finds the scenes that best match a question, by meaning and by exact words.
-- Each search ranks the scenes, and the two rankings are added together
-- (reciprocal rank fusion), so a name that only matches by word still surfaces.
create or replace function public.search_book(
  p_book_id uuid, p_embedding text, p_query text, p_limit integer default 6)
returns table (page_number integer, "position" integer, said text, summary text, similarity real)
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select s.* from public.book_scenes s join public.books b on b.id = s.book_id
    where b.id = p_book_id and b.family_id = public.current_family_id()
  ),
  q as (
    select p_embedding::extensions.vector as v,
           replace(plainto_tsquery('english', p_query)::text, '&', '|')::tsquery as words
  ),
  by_meaning as (
    select id, embedding operator(extensions.<=>) q.v as distance,
           row_number() over (order by embedding operator(extensions.<=>) q.v) as rank
    from mine, q
  ),
  by_words as (
    select id, row_number() over (order by ts_rank(search, q.words) desc, id) as rank
    from mine, q where search @@ q.words
  )
  select m.page_number, m.position, m.said, m.summary, (1 - v.distance)::real
  from mine m
  join by_meaning v using (id)
  left join by_words w using (id)
  order by 1.0 / (60 + v.rank) + coalesce(1.0 / (60 + w.rank), 0) desc, m.id
  limit least(greatest(p_limit, 1), 12)
$$;

revoke all on function
  public.current_family_id(), public.create_book(text, integer),
  public.claim_page_read(uuid, integer), public.save_book_page(uuid, integer, jsonb),
  public.search_book(uuid, text, text, integer)
from public, anon, authenticated;
grant execute on function
  public.current_family_id(), public.create_book(text, integer),
  public.claim_page_read(uuid, integer), public.save_book_page(uuid, integer, jsonb),
  public.search_book(uuid, text, text, integer)
to anon;

grant select, delete on public.books to anon;
grant select on public.book_scenes to anon;

drop policy if exists own_books_select on public.books;
create policy own_books_select on public.books for select to anon
  using (family_id = (select public.current_family_id()));
drop policy if exists own_books_delete on public.books;
create policy own_books_delete on public.books for delete to anon
  using (family_id = (select public.current_family_id()));
drop policy if exists own_scenes_select on public.book_scenes;
create policy own_scenes_select on public.book_scenes for select to anon
  using (book_id in (select id from public.books));

-- ─── Page pictures ───────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('books', 'books', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists own_book_pages_select on storage.objects;
create policy own_book_pages_select on storage.objects for select to anon
  using (bucket_id = 'books'
         and (storage.foldername(name))[1] = (select public.current_family_id())::text);
-- Only <family>/<existing book>/<1-60>.jpg, which also caps how much a family can store.
drop policy if exists own_book_pages_insert on storage.objects;
create policy own_book_pages_insert on storage.objects for insert to anon
  with check (bucket_id = 'books'
              and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/([1-9]|[1-5][0-9]|60)\.jpg$'
              and (storage.foldername(name))[1] = (select public.current_family_id())::text
              and exists (select 1 from public.books b
                          where b.id::text = (storage.foldername(name))[2]));
drop policy if exists own_book_pages_delete on storage.objects;
create policy own_book_pages_delete on storage.objects for delete to anon
  using (bucket_id = 'books'
         and (storage.foldername(name))[1] = (select public.current_family_id())::text);

commit;

notify pgrst, 'reload schema';
