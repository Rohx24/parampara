// Calls to OpenAI made by the book routes. The key stays on the server.

const CHAT_MODEL = "gpt-6-luna";
const EMBEDDING_MODEL = "text-embedding-3-small";

async function post(path, body) {
  const res = await fetch(`https://api.openai.com/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(50_000),
  });
  if (!res.ok) {
    console.error(`OpenAI ${path} failed`, res.status);
    throw new Error("AI service unavailable");
  }
  return res.json();
}

/** Asks for an answer that must match the given JSON schema, and returns it parsed. */
export async function askForJson({ system, content, properties, maxTokens = 1500 }) {
  const data = await post("chat/completions", {
    model: process.env.BOOKS_MODEL || CHAT_MODEL,
    reasoning_effort: "none",
    max_completion_tokens: maxTokens,
    messages: [
      { role: "system", content: system },
      { role: "user", content },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "reply",
        strict: true,
        schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
      },
    },
  });
  return JSON.parse(data.choices[0].message.content);
}

export async function embed(texts) {
  const data = await post("embeddings", { model: EMBEDDING_MODEL, input: texts });
  return data.data.map((row) => row.embedding);
}
