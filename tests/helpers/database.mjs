// An in-memory Postgres set up like the Supabase project, with every migration applied.
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { vector } from "@electric-sql/pglite-pgvector";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

// The parts of Supabase Storage that the policies rely on.
const STORAGE = `
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (bucket_id text, name text, body text, primary key (bucket_id, name));
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant all on storage.objects to anon, authenticated;
`;

export async function createDatabase() {
  const db = new PGlite({ extensions: { pgcrypto, vector } });
  await db.exec(read("tests/db/before.sql"));
  await db.exec(STORAGE);
  await db.exec(read("supabase/parampara_schema.sql"));
  const migrations = readdirSync(new URL("supabase/migrations/", root)).sort();
  // Twice, because each one promises to be safe to run again.
  for (const file of [...migrations, ...migrations]) await db.exec(read(`supabase/migrations/${file}`));
  return db;
}

/** Runs one query the way the website would: as anon, with this session token. */
export function asBrowser(db, token, sql, params = []) {
  return db.transaction(async (tx) => {
    const headers = JSON.stringify({ "x-session-token": token ?? "", "cf-connecting-ip": "1.1.1.1" });
    await tx.query("select set_config('request.headers', $1, true)", [headers]);
    await tx.exec("set local role anon");
    return (await tx.query(sql, params)).rows;
  });
}
