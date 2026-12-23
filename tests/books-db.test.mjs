import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asBrowser, createDatabase } from "./helpers/database.mjs";

let db;
let asha;
let bala;

// A 1536-number embedding pointing along one axis, so distances are predictable.
const axis = (i) => JSON.stringify(Array.from({ length: 1536 }, (_, n) => (n === i ? 1 : 0)));
const scene = (summary, i, said = "") => ({ summary, said, embedding: axis(i) });

async function newFamily(name) {
  const [{ r }] = await asBrowser(db, null, "select create_family('1234', $1, 8, 'Tamil') r", [name]);
  const token = r.token;
  const call = (sql, params) => asBrowser(db, token, sql, params);
  const [{ r: book }] = await call("select create_book($1, 3) r", [`${name}'s comic`]);
  return { call, book: book.id, family: r.child.family_id };
}

const save = (who, book, page, scenes) =>
  who.call("select save_book_page($1, $2, $3::jsonb) ok", [book, page, JSON.stringify(scenes)]).then(([row]) => row.ok);
const search = (who, book, i, words) =>
  who.call("select * from search_book($1, $2, $3, 2)", [book, axis(i), words]);

before(async () => {
  db = await createDatabase();
  asha = await newFamily("Asha");
  bala = await newFamily("Bala");
  await save(asha, asha.book, 1, [scene("A thirsty crow finds a pot", 0), scene("The crow drops stones in the pot", 1, "காகம்")]);
  await save(asha, asha.book, 2, [scene("The water rises and Kittu drinks", 2)]);
  await save(bala, bala.book, 1, [scene("A lion sleeps", 0)]);
});

test("a question finds the closest scene by meaning", async () => {
  const rows = await search(asha, asha.book, 1, "zzz");
  assert.equal(rows[0].summary, "The crow drops stones in the pot");
  assert.equal(rows[0].page_number, 1);
  assert.equal(rows.length, 2);
});

test("a name is found by its words even when the meaning search misses it", async () => {
  const rows = await search(asha, asha.book, 9, "Who is Kittu?");
  assert.match(rows[0].summary, /Kittu/);
});

test("reading a page again replaces its scenes", async () => {
  const scenes = [scene("The water rises and Kittu drinks", 2)];
  assert.equal(await save(asha, asha.book, 2, scenes), true);
  const rows = await asha.call("select count(*)::int n from book_scenes where page_number = 2");
  assert.equal(rows[0].n, 1);
});

test("a family never sees, searches, changes or deletes another family's book", async () => {
  assert.equal((await search(bala, asha.book, 0, "crow")).length, 0);
  assert.equal(await save(bala, asha.book, 1, []), false);
  assert.equal((await bala.call("select claim_page_read($1, 1) r", [asha.book]))[0].r, "not_found");
  await bala.call("delete from books where id = $1", [asha.book]);
  assert.deepEqual((await bala.call("select title from books")).map((b) => b.title), ["Bala's comic"]);
  assert.deepEqual((await bala.call("select summary from book_scenes")).map((s) => s.summary), ["A lion sleeps"]);
  assert.equal((await asha.call("select 1 from books")).length, 1);
});

test("without signing in there are no books", async () => {
  assert.equal((await asBrowser(db, null, "select * from books")).length, 0);
  assert.equal((await asBrowser(db, "made-up", "select * from book_scenes")).length, 0);
  const [{ r }] = await asBrowser(db, null, "select create_book('x', 1) r");
  assert.equal(r.status, "signed_out");
});

test("the website cannot write books, scenes or usage directly", async () => {
  await assert.rejects(asha.call("insert into books (family_id, title, page_count) values ($1, 'x', 1)", [asha.family]), /permission denied/);
  await assert.rejects(asha.call("update books set page_count = 60"), /permission denied/);
  await assert.rejects(asha.call("delete from book_scenes"), /permission denied/);
  await assert.rejects(asha.call("select * from book_usage"), /permission denied/);
});

test("page pictures are private to the family and limited to real pages of real books", async () => {
  const put = (who, name) => who.call("insert into storage.objects (bucket_id, name) values ('books', $1)", [name]);
  await put(asha, `${asha.family}/${asha.book}/1.jpg`);
  const refused = [
    [bala, `${asha.family}/${asha.book}/2.jpg`],
    [asha, `${asha.family}/${bala.book}/1.jpg`],
    [asha, `${asha.family}/${asha.book}/61.jpg`],
    [asha, `${asha.family}/${asha.book}/1.html`],
    [asha, `${asha.family}/${asha.book}/x/1.jpg`],
  ];
  for (const [who, name] of refused) await assert.rejects(put(who, name), /row-level security/, name);
  assert.equal((await bala.call("select 1 from storage.objects")).length, 0);
  assert.equal((await asBrowser(db, null, "select 1 from storage.objects")).length, 0);
  await bala.call("delete from storage.objects");
  assert.equal((await asha.call("select 1 from storage.objects")).length, 1);
  assert.equal((await db.query("select public from storage.buckets")).rows[0].public, false);
});

test("saving the summary marks the book ready", async () => {
  await save(asha, asha.book, 0, [scene("A clever crow gets a drink", 5)]);
  assert.equal((await asha.call("select status from books"))[0].status, "ready");
});

test("a family has a daily page limit and a book limit", async () => {
  await db.query("insert into book_usage (family_id, pages) values ($1, 200) on conflict (family_id, day) do update set pages = 200", [asha.family]);
  assert.equal((await asha.call("select claim_page_read($1, 1) r", [asha.book]))[0].r, "limit");
  assert.equal((await bala.call("select claim_page_read($1, 1) r", [bala.book]))[0].r, "ok");
  for (let i = 0; i < 9; i += 1) await bala.call("select create_book('b', 1)");
  assert.equal((await bala.call("select create_book('one more', 1) r"))[0].r.status, "full");
});
