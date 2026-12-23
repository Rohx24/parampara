-- The live database as it was: open policies, SHA-256 PINs, no session_results.
drop table session_results;
alter table children add column session_token text;
create policy "mvp_allow_all_families" on families for all using (true) with check (true);
create policy "mvp_allow_all_children" on children for all using (true) with check (true);
create policy "some_other_open_policy" on events for select using (true);
insert into families (id, parent_pin_hash) values
  ('00000000-0000-0000-0000-00000000000a', encode(extensions.digest('1234', 'sha256'), 'hex')),
  ('00000000-0000-0000-0000-00000000000b', encode(extensions.digest('987654', 'sha256'), 'hex'));
insert into children (id, family_id, kid_code, nickname, age, session_token) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 'MANGO-1111', 'Asha', 7, 'old'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 'TIGER-2222', 'Bala', 9, 'old');
insert into mistakes (child_id, domain, item) values ('00000000-0000-0000-0000-0000000000b1', 'speech', 'secret');
