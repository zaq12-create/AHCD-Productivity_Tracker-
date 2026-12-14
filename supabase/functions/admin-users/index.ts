// Supabase Edge Function: admin-users
// Creating an account or setting a password needs Supabase's secret key, which
// must never be in the phone app. The app calls this function instead; it checks
// that the caller is an admin of the site, then does the change.
//
// Deploy: Supabase dashboard > Edge Functions > Deploy a new function > "admin-users",
// paste this file. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are
// provided by Supabase automatically.
//
// Actions (POST JSON, with the signed-in person's token):
//   {action:"create", site_id, login, full_name, role, password, is_admin?, locations?:[uuid]}
//   {action:"reset_password", user_id, password}
//   {action:"set_active", user_id, active}
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const ROLES = ["chargehand", "super_foreman", "engineer", "manager", "executive"];
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// An employee ID such as "WF1234" becomes "wf1234@wf.local"; an email stays as it is.
function loginToEmail(login: string): string {
  const v = login.trim().toLowerCase();
  if (v.includes("@")) return v;
  if (!/^[a-z0-9._-]{2,40}$/.test(v)) throw new Error("BAD_LOGIN");
  return v + "@wf.local";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply("ok");
  if (req.method !== "POST") return reply({ error: "POST only" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return reply({ error: "NOT_SIGNED_IN" }, 401);

  // The caller, with their own rights (row-level security applies).
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser();
  if (whoErr || !who?.user) return reply({ error: "NOT_SIGNED_IN" }, 401);
  const admin = createClient(url, secret, { auth: { persistSession: false } });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ error: "BAD_REQUEST" }, 400); }
  const password = String(body.password ?? "");
  const okPassword = password.length >= 8 && password.length <= 72;

  try {
    if (body.action === "create") {
      const siteId = String(body.site_id ?? "");
      const { data: perms, error: pErr } = await asCaller.rpc("admin_site", { p_site: siteId });
      if (pErr || !perms) return reply({ error: "ADMINS_ONLY" }, 403);
      const fullName = String(body.full_name ?? "").trim();
      const role = String(body.role ?? "");
      if (fullName.length < 2 || fullName.length > 80) return reply({ error: "NAME_NEEDED" }, 400);
      if (!ROLES.includes(role)) return reply({ error: "BAD_ROLE" }, 400);
      if (!okPassword) return reply({ error: "PASSWORD_8_CHARACTERS" }, 400);
      const email = loginToEmail(String(body.login ?? ""));
      const login = email.endsWith("@wf.local") ? email.slice(0, -9) : email;

      const { data: made, error: mErr } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name: fullName },
      });
      if (mErr || !made?.user) {
        return reply({ error: /already/i.test(mErr?.message ?? "") ? "LOGIN_TAKEN" : (mErr?.message ?? "CREATE_FAILED") }, 400);
      }
      const id = made.user.id;
      const steps = [
        await admin.from("profiles").insert({ id, full_name: fullName, login_id: login, role }),
        await admin.from("site_members").insert({ site_id: siteId, user_id: id, is_admin: body.is_admin === true }),
      ];
      const locs = Array.isArray(body.locations) ? body.locations.map(String) : [];
      if (locs.length) {
        const { data: siteLocs } = await admin.from("locations").select("id").eq("site_id", siteId).in("id", locs);
        steps.push(await admin.from("user_locations").insert((siteLocs ?? []).map((l: { id: string }) => ({ user_id: id, location_id: l.id }))));
      }
      const failed = steps.find((s) => s.error);
      if (failed) { await admin.auth.admin.deleteUser(id); return reply({ error: failed.error!.message }, 400); }
      return reply({ id, login });
    }

    const userId = String(body.user_id ?? "");
    const { data: allowed } = await asCaller.rpc("can_manage_user", { p_user: userId });
    if (allowed !== true) return reply({ error: "ADMINS_ONLY" }, 403);

    if (body.action === "reset_password") {
      if (!okPassword) return reply({ error: "PASSWORD_8_CHARACTERS" }, 400);
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return reply({ error: error.message }, 400);
      return reply({ ok: true });
    }
    if (body.action === "set_active") {
      if (userId === who.user.id) return reply({ error: "CANNOT_SWITCH_OFF_SELF" }, 400);
      const active = body.active === true;
      const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: active ? "none" : "876000h" });
      if (error) return reply({ error: error.message }, 400);
      await admin.from("profiles").update({ active }).eq("id", userId);
      return reply({ ok: true });
    }
    return reply({ error: "BAD_ACTION" }, 400);
  } catch (e) {
    return reply({ error: (e as Error).message }, 400);
  }
});
