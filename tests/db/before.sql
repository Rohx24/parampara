-- Copies what Supabase sets up: the API roles, and full table access for them by default.
set client_min_messages = warning;
create role anon nologin;
create role authenticated nologin;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
create schema extensions;
grant usage on schema extensions to anon, authenticated;
create extension pgcrypto with schema extensions;
