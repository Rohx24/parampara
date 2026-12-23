// Database calls made on behalf of the signed-in child. They use the public key
// plus the child's own session token, so the database's access rules still apply
// and the server never holds a key that could reach other families.

async function call(request, path, init = {}) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Database is not configured");
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "x-session-token": request.headers.get("x-session-token") ?? "",
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error(`Database ${path.split("?")[0]} failed`, res.status);
    throw new Error("Database unavailable");
  }
  return res.json();
}

export const rpc = (request, name, args) =>
  call(request, `rpc/${name}`, { method: "POST", body: JSON.stringify(args) });

export const select = (request, table, query) => call(request, `${table}?${new URLSearchParams(query)}`);
