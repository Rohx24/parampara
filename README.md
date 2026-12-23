# parampara

## Environment

Create a `.env` file with:

```bash
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
OPENAI_API_KEY=your_openai_key
YOUTUBE_API_KEY=your_youtube_key
ADMIN_TOKEN=a_long_random_string
ELEVENLABS_API_KEY=your_elevenlabs_key
ELEVENLABS_VOICE_ID=your_voice_id
```

Set the same values in the Vercel project settings.

The two `ELEVENLABS_` values give Buddy a natural voice. Without them, or once the monthly
allowance is used up, the app uses the device's own voice. On the free plan the voice must be
one you made with Voice Design: library voices need a paid plan, and the old default voices
stop working on 31 December 2026.

Never put a secret in a `VITE_` variable: Vite copies those into the website code,
where anyone can read them. OpenAI and YouTube calls go through the server routes in
`api/`, and `npm run build` fails if a key reaches `dist/`.

## Database

For a new Supabase project, run `supabase/parampara_schema.sql` in the SQL editor, then
the files in `supabase/migrations/` in order. An existing database only needs the
migrations it has not had yet.

The public key alone gives no access to any family's data. `sign_in` checks the kid code
and PIN inside the database and returns a session token, and each token can only reach its
own child's rows. Wrong PINs are limited to 5 per kid code every 15 minutes.

`npm run test:db` checks these rules on a throwaway local Postgres (needs `initdb` and
`psql` on your PATH).

## Family Books

Parents upload a comic (PDF or photos, up to 60 pages) and children ask questions about it.

- **Reading** (`api/books/page.js`): the browser turns each page into a JPEG. The model
  splits it into scenes, with the printed words and an English description. Each scene is
  embedded and saved.
- **Asking** (`api/books/ask.js`): the question is rewritten in English, `search_book`
  combines meaning and word search, and the model answers from the top 6 scenes only. An
  answer that names no real scene is shown as "not in this book".
- The prompts and steps are in `api/_lib/bookRag.js`.
- Limits per family: 10 books and 200 page reads a day.

## Games

The game previously in `game/game-main` has been migrated into the main app.
Use `npm run dev` at the repo root; do not run `npm --prefix game/game-main`.
