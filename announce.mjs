import { getStore } from "@netlify/blobs";

export default async (req, context) => {
  const store = getStore({ name: "announce", consistency: "strong" });
  const reply = (body, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });

  if (req.method === "GET") {
    const out = (await store.get("now", { type: "json" })) ?? {};
    // who is online: each open game checks in, filed under the current minute
    const me = new URL(req.url).searchParams.get("me") ?? "";
    if (/^[a-z0-9]{8,20}$/.test(me)) {
      const min = Math.floor(Date.now() / 60000);
      await store.set(`on/${min}/${me}`, "1");
      const [now, last, stale] = await Promise.all(
        [min, min - 1, min - 2].map((m) => store.list({ prefix: `on/${m}/` })));
      out.online = new Set([...now.blobs, ...last.blobs].map((b) => b.key.split("/")[2])).size;
      await Promise.all(stale.blobs.map((b) => store.delete(b.key)));
    }
    return reply(out);
  }
  if (req.method !== "POST") return reply({}, 405);

  const secret = process.env.ADMIN_CODE; // set in Netlify, never in these files
  if (!secret) return reply({}, 500);
  const body = await req.json().catch(() => ({}));

  // Each try claims a numbered slot first: 5 an hour per person, 20 in total.
  const hour = Math.floor(Date.now() / 3600000);
  const claim = async (who, max) => {
    for (let i = 0; i < max; i++) {
      const key = `try/${hour}/${who}/${i}`;
      if ((await store.set(key, "1", { onlyIfNew: true })).modified) return key;
    }
  };
  const mine = await claim(context.ip, 5);
  const shared = mine && (await claim("all", 20));
  if (!shared) return reply({}, 429);
  if (String(body.code) !== secret) return reply({}, 403);
  await Promise.all([store.delete(mine), store.delete(shared)]); // right code is free

  await store.setJSON("now", { id: Date.now(), text: String(body.text ?? "").trim().slice(0, 200) });
  return reply({ ok: true });
};

export const config = { path: "/api/announce" };
