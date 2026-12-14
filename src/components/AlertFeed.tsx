"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, Flag, Loader2, ShieldAlert } from "lucide-react";
import { isActiveAlert, type AlertItem } from "@/lib/alerts";
import { fmtBST } from "@/lib/geo";
import { areaLabel, headline, LEVEL_COLOR, levelOf, timeAgo } from "@/lib/format";

function Icon({ item }: { item: AlertItem }) {
  const lvl = levelOf(item);
  const cls = "h-4 w-4 shrink-0";
  if (lvl === "CRITICAL") return <ShieldAlert className={cls} style={{ color: LEVEL_COLOR.CRITICAL }} />;
  if (lvl === "WARNING") return <AlertTriangle className={cls} style={{ color: LEVEL_COLOR.WARNING }} />;
  if (lvl === "NORMAL") return <CheckCircle2 className={cls} style={{ color: LEVEL_COLOR.NORMAL }} />;
  if (lvl === "BASELINE") return <Flag className={cls} style={{ color: LEVEL_COLOR.BASELINE }} />;
  return item.detection ? <CircleDashed className={cls} style={{ color: LEVEL_COLOR.PENDING }} /> : <Loader2 className={`${cls} animate-spin`} style={{ color: LEVEL_COLOR.PENDING }} />;
}

interface Props {
  items: AlertItem[];
  total: number;
  selectedId: string | null;
  onSelect: (captureId: string) => void;
  now: number;
}

/** Live incident feed. Unacknowledged alerts are pinned to the top, the rest are newest first. */
export default function AlertFeed({ items, total, selectedId, onSelect, now }: Props) {
  const sorted = [...items].sort((a, b) => {
    const pa = isActiveAlert(a) ? 1 : 0;
    const pb = isActiveAlert(b) ? 1 : 0;
    if (pa !== pb) return pb - pa;
    return new Date(b.capture.captured_at).getTime() - new Date(a.capture.captured_at).getTime();
  });

  if (!sorted.length) {
    return (
      <div className="p-6 text-center text-sm text-foreground/60">
        {total === 0 ? "No captures yet. Images shot with the field camera appear here instantly." : "Nothing matches the current filters."}
      </div>
    );
  }

  return (
    <ul className="divide-y divide-line/40">
      {sorted.map((item) => {
        const lvl = levelOf(item);
        const active = isActiveAlert(item);
        const selected = item.capture.id === selectedId;
        return (
          <li key={item.capture.id}>
            <button
              onClick={() => onSelect(item.capture.id)}
              className={`flex w-full gap-3 border-l-4 px-3 py-2.5 text-left transition hover:bg-white/5 ${selected ? "bg-white/10" : ""}`}
              style={{ borderLeftColor: LEVEL_COLOR[lvl] }}
            >
              <div className="mt-0.5">
                <Icon item={item} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{headline(item)}</span>
                  {active && <span className="shrink-0 rounded bg-danger/20 px-1.5 text-[9px] font-semibold tracking-wider text-danger">NEW</span>}
                </div>
                <div className="truncate text-xs text-foreground/70">{areaLabel(item)}</div>
                <div className="mt-0.5 flex flex-wrap justify-between gap-x-3 font-mono text-[10px] text-foreground/50">
                  <span>
                    {item.capture.latitude.toFixed(5)}, {item.capture.longitude.toFixed(5)}
                  </span>
                  <span title={fmtBST(new Date(item.capture.captured_at))}>{timeAgo(item.capture.captured_at, now)}</span>
                </div>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
