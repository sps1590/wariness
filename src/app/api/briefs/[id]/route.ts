import sharp from "sharp";
import { requireOperator } from "@/lib/auth/server";
import { loadAlertItems } from "@/lib/alerts-server";
import type { AlertItem } from "@/lib/alerts";
import { fmtBST, fmtHeading, fmtUTC } from "@/lib/geo";

export const maxDuration = 30;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMG_W = 1000;

const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

async function fetchResized(url: string | null): Promise<{ buf: Buffer; w: number; h: number } | null> {
  if (!url) return null;
  const res = await fetch(url);
  if (!res.ok) return null;
  const out = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize({ width: IMG_W, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true });
  return { buf: out.data, w: out.info.width, h: out.info.height };
}

/** Draws the AI change zones onto the newest image so the brief is readable without the dashboard. */
async function annotate(img: { buf: Buffer; w: number; h: number }, boxes: NonNullable<AlertItem["detection"]>["bounding_boxes"]): Promise<Buffer> {
  if (!boxes.length) return img.buf;
  const stroke = Math.max(2, Math.round(img.w / 300));
  const font = Math.max(12, Math.round(img.w / 60));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${img.w}" height="${img.h}">${boxes
    .map((b) => {
      const x = Math.round(b.x * img.w);
      const y = Math.round(b.y * img.h);
      const w = Math.round(b.w * img.w);
      const h = Math.round(b.h * img.h);
      const label = esc(`${b.label} ${Math.round(b.confidence)}%`);
      const labelW = Math.min(img.w - x, label.length * font * 0.62 + 10);
      const ly = Math.max(0, y - font - 6);
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="rgba(248,113,113,0.15)" stroke="#f87171" stroke-width="${stroke}"/>
        <rect x="${x}" y="${ly}" width="${labelW}" height="${font + 6}" fill="#f87171"/>
        <text x="${x + 5}" y="${ly + font}" font-family="Arial, sans-serif" font-size="${font}" font-weight="bold" fill="#000">${label}</text>`;
    })
    .join("")}</svg>`;
  return sharp(img.buf).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 85 }).toBuffer();
}

const dataUri = (buf: Buffer) => `data:image/jpeg;base64,${buf.toString("base64")}`;

function renderHtml(item: AlertItem, operator: string, images: { after: string | null; before: string | null }): string {
  const c = item.capture;
  const d = item.detection!;
  const now = new Date();
  const level = d.alert_level ?? "NORMAL";
  const levelColor = level === "CRITICAL" ? "#b91c1c" : level === "WARNING" ? "#b45309" : "#166534";
  const area = [d.division, d.district, d.upazila].filter(Boolean).join(" › ") || "Outside mapped Bangladesh area";
  const meta = d.comparison_meta ?? {};
  const gap = meta.time_gap_hours != null ? `${meta.time_gap_hours.toFixed(1)} h` : "n/a";
  const row = (k: string, v: unknown) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`;

  const indicators = d.detected_presets.length
    ? `<table class="grid"><tr><th>Type</th><th>Indicator</th><th>Confidence</th><th>Evidence</th></tr>${d.detected_presets
        .map((p) => `<tr><td>${esc(p.kind)}</td><td>${esc(p.name)}</td><td>${Math.round(p.confidence)}%</td><td>${esc(p.evidence)}</td></tr>`)
        .join("")}</table>`
    : "<p>No threat presets or keywords matched.</p>";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Intelligence brief ${esc(c.id.slice(0, 8))}</title>
<style>
  *{box-sizing:border-box} body{font:14px/1.45 Arial,Helvetica,sans-serif;color:#111;max-width:900px;margin:24px auto;padding:0 20px}
  h1{font-size:20px;margin:0} h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #999;padding-bottom:3px;text-transform:uppercase;letter-spacing:.05em}
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
  .mark{font-size:11px;font-weight:bold;letter-spacing:.12em;color:#7f1d1d;border:1px solid #7f1d1d;padding:2px 8px;display:inline-block;margin-top:6px}
  .banner{margin:14px 0;padding:10px 14px;color:#fff;font-weight:bold;font-size:16px;background:${levelColor}}
  table{border-collapse:collapse;width:100%} th,td{text-align:left;vertical-align:top;padding:4px 8px;border:1px solid #ccc}
  table.kv th{width:30%;background:#f3f4f6} table.grid th{background:#f3f4f6}
  .imgs{display:grid;grid-template-columns:1fr;gap:12px} .imgs figure{margin:0} .imgs img{width:100%;border:1px solid #999;display:block}
  figcaption{font-size:12px;color:#444;margin-top:3px} .mono{font-family:Consolas,Menlo,monospace;font-size:12px;word-break:break-all}
  .note{font-size:12px;color:#444;margin-top:24px;border-top:1px solid #999;padding-top:8px}
  button{font:inherit;padding:6px 12px;cursor:pointer} @media print{button{display:none}} @page{margin:14mm}
</style></head><body>
<div class="top"><div><h1>BD-SENTINEL AI · INTELLIGENCE BRIEF</h1><span class="mark">SENSITIVE · AUTHORISED PERSONNEL ONLY</span></div>
<button onclick="window.print()">Print / Save as PDF</button></div>
<table class="kv" style="margin-top:12px">
${row("Brief reference", c.id)}${row("Generated", `${fmtUTC(now)} / ${fmtBST(now)}`)}${row("Prepared by", operator)}
</table>
<div class="banner">${esc(level)} · severity ${esc(d.threat_severity ?? "n/a")} · ${esc(d.detected_presets.map((p) => p.name).join(", ") || (d.change_detected ? "Change detected" : "No significant change"))}</div>

<h2>Assessment</h2>
<p>${esc(d.detailed_findings || "No findings recorded.")}</p>

<h2>Location</h2>
<table class="kv">
${row("Administrative area", area)}
${row("Coordinates (WGS84)", `${c.latitude.toFixed(6)}, ${c.longitude.toFixed(6)}`)}
${row("GPS accuracy", c.gps_accuracy_m != null ? `±${Math.round(c.gps_accuracy_m)} m` : "n/a (taken from image EXIF)")}
${row("Camera heading / tilt", `${fmtHeading(c.heading_degrees)} / ${c.pitch_degrees != null ? c.pitch_degrees.toFixed(0) + "°" : "n/a"}`)}
${row("Distance to national boundary", d.boundary_distance_m != null ? `${(d.boundary_distance_m / 1000).toFixed(2)} km (land border or coast)` : "n/a")}
${row("Location source", c.location_source)}
</table>

<h2>Timing</h2>
<table class="kv">
${row("Newest image", `${fmtUTC(new Date(c.captured_at))} / ${fmtBST(new Date(c.captured_at))}`)}
${row("Previous image", item.previous ? `${fmtUTC(new Date(item.previous.captured_at))} / ${fmtBST(new Date(item.previous.captured_at))}` : "none (baseline)")}
${row("Gap between images", gap)}
${row("Position in sequence", d.sequence_index != null ? `Image #${d.sequence_index} at this location` : "n/a")}
</table>

<h2>Indicators</h2>
${indicators}

<h2>Imagery</h2>
<div class="imgs">
${images.before ? `<figure><img src="${images.before}" alt="Previous image"><figcaption>BEFORE · ${esc(fmtBST(new Date(item.previous!.captured_at)))} · heading ${esc(fmtHeading(item.previous!.heading_degrees))}</figcaption></figure>` : ""}
${images.after ? `<figure><img src="${images.after}" alt="Newest image"><figcaption>AFTER · ${esc(fmtBST(new Date(c.captured_at)))} · heading ${esc(fmtHeading(c.heading_degrees))}${d.bounding_boxes.length ? " · red boxes mark AI change zones" : ""}</figcaption></figure>` : ""}
</div>

<h2>Analysis details</h2>
<table class="kv">
${row("Change in scene", d.change_percentage != null ? `${Number(d.change_percentage).toFixed(0)}%` : "n/a")}
${row("Viewpoint reliability", `${meta.viewpoint_reliability ?? "n/a"}${meta.viewpoint_note ? ` — ${meta.viewpoint_note}` : ""}`)}
${row("Custom keywords scanned", d.keywords.length ? d.keywords.join(", ") : "none")}
${row("Model", d.model ?? "n/a")}
${row("Source type", c.source_type)}
</table>

<h2>Integrity</h2>
<table class="kv">
<tr><th>SHA-256 newest image</th><td class="mono">${esc(c.sha256)}</td></tr>
${item.previous ? `<tr><th>SHA-256 previous image</th><td class="mono">${esc(item.previous.sha256)}</td></tr>` : ""}
</table>
<p class="note">Hashes are computed on the capturing device and re-verified by the server when the image is received. This is an AI-generated assessment that must be verified by a human analyst before any action is taken.</p>
</body></html>`;
}

/** One-click intelligence brief for a capture. Returns a self-contained HTML file. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return Response.json({ error: "Invalid id" }, { status: 400 });

  const [item] = await loadAlertItems({ captureId: id });
  if (!item) return Response.json({ error: "Capture not found" }, { status: 404 });
  if (!item.detection || item.detection.status === "failed") {
    return Response.json({ error: "No completed analysis for this capture yet" }, { status: 409 });
  }

  const [after, before] = await Promise.all([fetchResized(item.capture.image_url), fetchResized(item.previous?.image_url ?? null)]);
  const afterBuf = after ? await annotate(after, item.detection.bounding_boxes) : null;

  const html = renderHtml(item, auth.operator.email ?? auth.operator.id, {
    after: afterBuf ? dataUri(afterBuf) : null,
    before: before ? dataUri(before.buf) : null,
  });

  const stamp = new Date(item.capture.captured_at).toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const area = (item.detection.district ?? "location").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": `attachment; filename="intel-brief-${area}-${stamp}.html"`,
      "Cache-Control": "no-store",
    },
  });
}
