"use client";

import { CATEGORY_META, CATEGORIES, type Category } from "@/lib/threats";
import type { AreaRisk, TimelineBucket } from "@/lib/command/types";
import { LEVEL_COLOR } from "@/components/command/CommandMap";

/** Alerts in the last 72 hours, in 3-hour bars, stacked by threat class. */
export function Timeline({ buckets }: { buckets: TimelineBucket[] }) {
  const order = [...CATEGORIES].sort((a, b) => CATEGORY_META[b].weight - CATEGORY_META[a].weight);
  const totals = buckets.map((b) => Object.values(b.counts).reduce((s, n) => s + (n ?? 0), 0));
  const max = Math.max(3, ...totals);
  const W = 600;
  const H = 130;
  const pad = { l: 22, r: 6, t: 8, b: 20 };
  const bw = (W - pad.l - pad.r) / buckets.length;
  const y = (n: number) => pad.t + (H - pad.t - pad.b) * (1 - n / max);

  const total = totals.reduce((s, n) => s + n, 0);
  const label = `Alerts per 3 hours over the last 72 hours, ${total} in total`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full">
      <title>{label}</title>
      {[0, Math.ceil(max / 2), max].map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="rgba(255,255,255,.08)" />
          <text x={pad.l - 4} y={y(t) + 3} textAnchor="end" fontSize="9" fill="rgba(215,229,218,.5)">
            {t}
          </text>
        </g>
      ))}
      {buckets.map((b, i) => {
        let acc = 0;
        return (
          <g key={b.t}>
            {order.map((c) => {
              const n = b.counts[c] ?? 0;
              if (!n) return null;
              const y0 = y(acc + n);
              const h = y(acc) - y0;
              acc += n;
              return <rect key={c} x={pad.l + i * bw + 1} y={y0} width={Math.max(2, bw - 2)} height={Math.max(1, h - 0.5)} rx="1" fill={CATEGORY_META[c].color} />;
            })}
          </g>
        );
      })}
      <text x={pad.l} y={H - 5} fontSize="9" fill="rgba(215,229,218,.5)">
        72 h ago
      </text>
      <text x={W - pad.r} y={H - 5} fontSize="9" textAnchor="end" fill="rgba(215,229,218,.5)">
        now
      </text>
    </svg>
  );
}

const dot = (c: Category) => <span className="inline-block h-2 w-2 rounded-full" style={{ background: CATEGORY_META[c].color }} />;

/** Areas ranked by risk, with the reasons behind each score. */
export function AreaTable({ areas, onFocus }: { areas: AreaRisk[]; onFocus: (a: AreaRisk) => void }) {
  const rows = areas.filter((a) => a.score > 0).slice(0, 12);
  if (!rows.length) return <p className="p-3 text-sm text-foreground/60">No area has any risk score right now.</p>;
  return (
    <ul className="divide-y divide-line/30">
      {rows.map((a) => (
        <li key={a.key}>
          <button onClick={() => onFocus(a)} className="flex w-full items-start gap-3 px-3 py-2 text-left hover:bg-white/5">
            <span className="mt-0.5 w-[76px] shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-bold text-black" style={{ background: LEVEL_COLOR[a.level] }}>
              {a.level}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-medium">{a.name}</span>
                <span className="shrink-0 font-mono text-xs text-foreground/60">{a.score}</span>
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-foreground/60">
                <span>
                  {a.incidents24h} in 24 h · {a.incidents7d} in 7 d
                </span>
                {(Object.entries(a.categories) as [Category, number][]).map(([c, n]) => (
                  <span key={c} className="inline-flex items-center gap-1">
                    {dot(c)} {n}
                  </span>
                ))}
              </span>
              {a.drivers.length > 0 && <span className="mt-0.5 block text-[11px] text-foreground/50">{a.drivers.join(" · ")}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
