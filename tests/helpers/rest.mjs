// Answers the /rest/v1 requests the app makes, with the database's own access rules.
import { asBrowser } from "./database.mjs";

const name = (value) => {
  if (!/^\w+$/.test(value)) throw new Error(`Unexpected name: ${value}`);
  return value;
};
const isObject = (value) => value !== null && typeof value === "object";

export async function restRequest(db, url, init = {}) {
  const { pathname, searchParams } = new URL(url);
  const token = new Headers(init.headers).get("x-session-token");
  const body = init.body ? JSON.parse(init.body) : {};
  const [table, fn] = pathname.replace("/rest/v1/", "").split("/");
  try {
    if (table === "rpc") {
      const args = Object.entries(body);
      const list = args.map(([k, v], i) => `${name(k)} => $${i + 1}${isObject(v) ? "::jsonb" : ""}`);
      const params = args.map(([, v]) => (isObject(v) ? JSON.stringify(v) : v));
      const rows = await asBrowser(db, token, `select * from ${name(fn)}(${list.join(", ")})`, params);
      return Response.json(fn === "search_book" ? rows : rows[0]?.[fn] ?? null);
    }
    if (init.method === "POST") {
      const keys = Object.keys(body).map(name);
      const places = keys.map((_, i) => `$${i + 1}`);
      const sql = `insert into ${name(table)} (${keys.join(", ")}) values (${places.join(", ")}) returning *`;
      return Response.json(await asBrowser(db, token, sql, Object.values(body)));
    }
    const filters = [...searchParams].filter(([, v]) => /^(eq|gte)\./.test(v));
    const where = filters.map(([k, v], i) =>
      v.startsWith("eq.") ? `${name(k)}::text = $${i + 1}` : `${name(k)} >= $${i + 1}::int`
    );
    const values = filters.map(([, v]) => v.slice(v.indexOf(".") + 1));
    const sql = `select * from ${name(table)} where ${where.join(" and ") || "true"}`;
    return Response.json(await asBrowser(db, token, sql, values));
  } catch (error) {
    return Response.json({ message: error.message }, { status: 403 });
  }
}
