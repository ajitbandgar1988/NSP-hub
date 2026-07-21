// Bulk-creates teacher accounts. Runs server-side with the service role key,
// which must NEVER be shipped to the browser — that's why this has to live
// here as an Edge Function rather than a plain Supabase call from App.jsx.
//
// Deploy with: supabase functions deploy bulk-invite-teachers
// (Supabase automatically injects SUPABASE_URL, SUPABASE_ANON_KEY, and
// SUPABASE_SERVICE_ROLE_KEY into every Edge Function — nothing to configure.)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

function randomPassword() {
  // 12-char temporary password. Teachers should be told to change it after
  // first sign-in (there's no in-app "change password" yet — see README).
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing Authorization header." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client scoped to whoever called this, so we can verify their identity.
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !user) return json({ error: "Not authenticated." }, 401);

    // Admin client — bypasses RLS, only used after we've confirmed the
    // caller is an admin, and never exposed to the browser.
    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: callerProfile } = await adminClient
      .from("profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle();
    if (!callerProfile?.is_admin) return json({ error: "Admins only." }, 403);

    const body = await req.json();
    const teachers = Array.isArray(body?.teachers) ? body.teachers : null;
    if (!teachers || teachers.length === 0) return json({ error: "No teachers provided." }, 400);
    if (teachers.length > 200) return json({ error: "Limit 200 per batch." }, 400);

    const results = [];
    for (const t of teachers) {
      const email = String(t.email || "").trim().toLowerCase();
      const name = String(t.name || "").trim();
      const department = String(t.department || "General Science").trim();

      if (!email || !email.includes("@")) {
        results.push({ email: t.email || "", name, ok: false, error: "Missing or invalid email." });
        continue;
      }

      const password = randomPassword();
      const { data, error } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true, // no confirmation email sent — avoids the SMTP rate limit
        user_metadata: { name: name || email.split("@")[0], department },
      });

      if (error) {
        results.push({ email, name, ok: false, error: error.message });
      } else {
        results.push({ email, name, department, ok: true, password, id: data.user?.id });
      }
    }

    return json({ results });
  } catch (e) {
    return json({ error: String(e instanceof Error ? e.message : e) }, 500);
  }
});
