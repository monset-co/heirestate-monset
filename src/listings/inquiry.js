// POST /api/inquiries on every site: the enquiry and viewing form (src/sections/Enquiry.jsx). Checked
// here (same site, size, five a minute per address, Turnstile, every field), then saved by the
// admin's Worker through the ADMIN service binding, which alerts the agent. This Worker never holds
// a database key.

// what the visitor wants, as the form's intents name it
export const INTERESTS = { viewing: "Book a viewing", prices: "Price list", plans: "Floor plans", invest: "Investing" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// The posted form, as a lead, or the reason it can't be one. Never asks for or keeps IDs, TINs
// or income documents.
export function validate(b) {
  if (!b || typeof b !== "object") return { error: "Send the form again" };
  const lead = {
    name: text(b.name, 100).replace(/[\r\n\t]+/g, " "), // it goes into an email subject
    mobile: text(b.phone, 40),
    email: text(b.email, 254).toLowerCase(),
    interest: [INTERESTS[b.intent] ?? "Inquiry", text(b.unit, 80)].filter(Boolean).join(": "),
    budget: text(b.budget, 80) || null,
    viewing_time: (b.intent === "viewing" && text(b.date, 40)) || null,
    message: text(b.message, 2000) || null,
    // who referred them, or the agent they'd like: one line, as typed or picked (admin's Worker matches it)
    referred_by: text(b.agent, 100).replace(/[\r\n\t]+/g, " ") || null,
  };
  if (lead.name.length < 2) return { error: "Enter your full name" };
  if (lead.mobile.replace(/\D/g, "").length < 10) return { error: "Enter a mobile number with at least 10 digits" };
  if (!EMAIL.test(lead.email)) return { error: "Enter a valid email address" };
  if (b.consent !== true) return { error: "Tick the consent box so the agents may reply" };
  const listing = typeof b.listing === "string" && /^[a-z0-9-]{1,80}$/.test(b.listing) ? b.listing : null;
  return { lead, listing };
}

const answer = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// GET /api/agents: the agents' names the form suggests, from the admin's Worker (names only, never an
// email). Kept five minutes at the edge; if the admin can't answer, the box still takes any name.
export async function agents(req, env, { url }) {
  if (req.method !== "GET") return answer({ error: "Not found" }, 404);
  const key = `${url.origin}/api/agents`;
  const hit = await caches.default.match(key);
  if (hit) return hit;
  let names = [];
  try {
    names = env.ADMIN ? await env.ADMIN.agents() : [];
  } catch (e) {
    console.error("agents", e);
    return Response.json([], { headers: { "Cache-Control": "no-store" } });
  }
  const res = Response.json(names, { headers: { "Cache-Control": "public, max-age=300" } });
  await caches.default.put(key, res.clone());
  return res;
}

export async function inquiry(req, env, { url, site }) {
  if (req.method !== "POST") return answer({ error: "Not found" }, 404);
  if (req.headers.get("Origin") !== url.origin) return answer({ error: "Not allowed" }, 403);
  if (Number(req.headers.get("Content-Length") ?? 0) > 16384) return answer({ error: "That's too long" }, 413);
  if (!env.ADMIN || !env.TURNSTILE_SECRET) return answer({ error: "The form isn't available right now" }, 503);

  const ip = req.headers.get("CF-Connecting-IP") ?? "";
  if (env.INQUIRY_LIMIT && !(await env.INQUIRY_LIMIT.limit({ key: ip })).success)
    return answer({ error: "Too many tries. Wait a minute and send again." }, 429);

  // read as text first: a chunked request has no Content-Length, so the check above isn't enough
  const raw = await req.text();
  if (raw.length > 16384) return answer({ error: "That's too long" }, 413);
  let b = null;
  try {
    b = JSON.parse(raw);
  } catch {}
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", typeof b?.token === "string" ? b.token : "");
  form.append("remoteip", ip);
  const human = await (await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form })).json();
  // solved on this site, not a token farmed on some other page using the same widget key
  if (!human.success || (human.hostname && human.hostname !== url.hostname))
    return answer({ error: "We couldn't confirm you're not a bot. Reload the page and try again." }, 400);

  const { lead, listing, error } = validate(b);
  if (error) return answer({ error }, 400);
  try {
    await env.ADMIN.inquiry({ ...lead, source_site: site ?? "main" }, listing);
  } catch (e) {
    console.error("inquiry", e);
    return answer({ error: "Your message didn't go through. Please try again in a moment." }, 502);
  }
  return answer({ ok: true });
}
