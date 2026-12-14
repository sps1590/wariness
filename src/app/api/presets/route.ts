import { requireOperator } from "@/lib/auth/server";
import { cleanKeywords } from "@/lib/analysis/analyze";
import { supabaseAdmin } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CUSTOM = 20;

/** Threat presets (built in) and custom keyword triggers. */
export async function GET(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;

  const { data, error } = await supabaseAdmin()
    .from("alert_presets")
    .select("id, name, description, keywords, is_active, is_custom")
    .order("is_custom")
    .order("name");
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ presets: data ?? [] });
}

/** Save a standing custom trigger. Body: { name: string, keywords?: string[] } */
export async function POST(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as { name?: unknown; keywords?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.replace(/[\r\n"]+/g, " ").trim() : "";
  if (name.length < 2 || name.length > 60) return Response.json({ error: "Name must be 2 to 60 characters" }, { status: 400 });
  const keywords = cleanKeywords(body?.keywords).length ? cleanKeywords(body?.keywords) : [name];

  const sb = supabaseAdmin();
  const { count } = await sb.from("alert_presets").select("id", { count: "exact", head: true }).eq("is_custom", true);
  if ((count ?? 0) >= MAX_CUSTOM) return Response.json({ error: `At most ${MAX_CUSTOM} custom triggers` }, { status: 400 });

  const { data, error } = await sb
    .from("alert_presets")
    .insert({ name, description: `Custom trigger. Look for: ${keywords.join(", ")}.`, keywords, is_custom: true, is_active: true })
    .select("id, name, description, keywords, is_active, is_custom")
    .single();
  if (error) {
    return Response.json({ error: error.code === "23505" ? "A trigger with that name already exists" : error.message }, { status: error.code === "23505" ? 409 : 500 });
  }
  return Response.json({ preset: data }, { status: 201 });
}

/** Remove a custom trigger (built-in presets cannot be deleted). Query: ?id= */
export async function DELETE(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !UUID_RE.test(id)) return Response.json({ error: "id (uuid) is required" }, { status: 400 });

  const { error } = await supabaseAdmin().from("alert_presets").delete().eq("id", id).eq("is_custom", true);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true });
}
