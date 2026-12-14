import { requireOperator } from "@/lib/auth/server";
import { randomUUID } from "node:crypto";
import { BUCKET, supabaseAdmin } from "@/lib/supabase/server";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Issues a one-time signed upload slot so the browser can send the image straight to storage. */
export async function POST(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => null)) as { mime?: string } | null;
  const ext = body?.mime ? EXT[body.mime] : undefined;
  if (!ext) return Response.json({ error: "Only JPEG, PNG or WebP images are accepted" }, { status: 400 });

  const now = new Date();
  const path = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.${ext}`;

  const { data, error } = await supabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return Response.json({ error: error?.message ?? "Could not create upload slot" }, { status: 500 });

  return Response.json({ path: data.path, token: data.token });
}
