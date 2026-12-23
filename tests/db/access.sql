set client_min_messages = warning;
create schema test;
grant usage on schema test to anon;

create function test.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAILED: %', label; end if;
end $$;
create function test.denied(q text, label text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when insufficient_privilege then return;
  end;
  raise exception 'FAILED (was allowed): %', label;
end $$;
create function test.headers(token text, ip text default '1.1.1.1') returns void language sql as $$
  select set_config('request.headers',
    json_build_object('x-session-token', token, 'cf-connecting-ip', ip)::text, false)
$$;
grant execute on all functions in schema test to anon;

select test.ok(bool_and(parent_pin_hash like '$2a$10$%'), 'old PINs are re-hashed once') from families;
set role anon;

-- The public key on its own
select test.denied('select * from families', 'read families');
select test.denied('select * from child_sessions', 'read sessions');
select test.denied('select * from auth_attempts', 'read attempts');
select test.denied($$select start_session('00000000-0000-0000-0000-0000000000a1')$$, 'mint a session');
select test.denied($$delete from children$$, 'delete children');
select test.ok((select count(*) = 0 from children), 'no children visible without a token');
select test.ok((select count(*) = 0 from mistakes), 'no mistakes visible without a token');
select test.ok(resume_session() is null, 'nothing to resume without a token');
select test.headers('made-up');
select test.ok((select count(*) = 0 from children), 'a made-up token sees nothing');

-- Signing in with an account from before the change
select test.ok(sign_in('MANGO-1111', '0000')->>'status' = 'invalid', 'wrong PIN');
select test.ok(sign_in('NOPE-0000', '1234')->>'status' = 'invalid', 'unknown code');
select test.ok(sign_in(null, null)->>'status' = 'invalid', 'empty sign-in');
select sign_in('mango-1111', '1234') as r \gset
select test.ok(:'r'::jsonb->>'status' = 'ok', 'old account signs in');
select test.ok(:'r'::text not like '%pin%', 'no PIN data in the reply');
select test.headers(:'r'::jsonb->>'token');
select test.ok((select array_agg(nickname) = array['Asha'] from children), 'sees only own child');
select test.ok(resume_session()->>'nickname' = 'Asha', 'session resumes');
select test.ok((select count(*) = 0 from mistakes), 'cannot see another child''s mistakes');
select test.denied('select * from families', 'read families when signed in');

-- What the app writes
insert into events (child_id, type) values ('00000000-0000-0000-0000-0000000000a1', 'story_start') returning *;
insert into session_results (child_id, language, genre) values ('00000000-0000-0000-0000-0000000000a1', 'Hindi', 'moral') returning id;
insert into mistakes (child_id, domain, item) values ('00000000-0000-0000-0000-0000000000a1', 'speech', 'x')
  on conflict (child_id, domain, item) do update set child_id = excluded.child_id, domain = excluded.domain, item = excluded.item, count = 2 returning id;
update children set progress_summary = '{"lastStoryId": 1}' where id = '00000000-0000-0000-0000-0000000000a1';
select test.ok((select progress_summary->>'lastStoryId' = '1' from children), 'progress saved');

-- What it must not write
update children set progress_summary = '{}' where id = '00000000-0000-0000-0000-0000000000b1';
select test.denied($$update children set family_id = '00000000-0000-0000-0000-00000000000b'$$, 'move family');
select test.denied($$update children set kid_code = 'X'$$, 'change kid code');
select test.denied($$insert into events (child_id, type) values ('00000000-0000-0000-0000-0000000000b1', 'x')$$, 'write another child''s events');
select test.denied($$insert into mistakes (child_id, domain, item) values ('00000000-0000-0000-0000-0000000000b1', 'speech', 'y')$$, 'write another child''s mistakes');
select test.denied($$update mistakes set child_id = '00000000-0000-0000-0000-0000000000b1'$$, 'hand rows to another child');

select sign_out();
select test.ok((select count(*) = 0 from children), 'signed out');

-- New family
select create_family('4321', '  Chitra ', 8, 'Tamil', '{"age": 8}') as n \gset
select test.ok(:'n'::jsonb->'child'->>'nickname' = 'Chitra', 'family created');
select test.ok(sign_in(:'n'::jsonb->'child'->>'kid_code', '4321')->>'status' = 'ok', 'new family signs in');
select test.ok(create_family('12', 'Dev', 8, 'Tamil')->>'status' = 'invalid', 'short PIN refused');
select test.ok(create_family('1234', 'Dev', 40, 'Tamil')->>'status' = 'invalid', 'bad age refused');

-- Guessing: 5 per code, even from many addresses and even if the 6th is right
select test.headers('', 'ip' || i), sign_in('TIGER-2222', '000' || i) from generate_series(1, 5) i;
select test.ok(sign_in('TIGER-2222', '987654')->>'status' = 'locked', 'code locks after 5');
-- and 30 per address across codes
select test.headers('', '9.9.9.9');
select sign_in('GUESS-' || i, '1234') from generate_series(1, 30) i;
select test.ok(sign_in('MANGO-1111', '1234')->>'status' = 'locked', 'address locks after 30');
select test.headers('', '8.8.8.8');
select test.ok(sign_in('MANGO-1111', '1234')->>'status' = 'ok', 'other addresses still work');

reset role;
select test.ok((select progress_summary->>'totalMinutes' = '0' from children where nickname = 'Bala'), 'other child untouched');
update auth_attempts set at = at - interval '16 minutes';
select test.ok(sign_in('TIGER-2222', '987654')->>'status' = 'ok', 'lock expires');
update child_sessions set expires_at = now() - interval '1 second';
select sign_in('MANGO-1111', '1234') as e \gset
update child_sessions set expires_at = now() - interval '1 second';
select test.headers(:'e'::jsonb->>'token');
select test.ok(resume_session() is null, 'expired session refused');
