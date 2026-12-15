"use client";

import { Clock, Hourglass, MapPin, Users, X } from "lucide-react";
import { formatTierPrice } from "./TicketEventCard";

export type WaitlistItem = {
  id: string;
  event_id: string;
  tier_id: string;
  event_title: string;
  event_date: string;
  event_kind: string;
  venue: string;
  tier_name: string;
  tier_price: string;
  team_name: string | null;
  position: number;
  queue_total: number;
  joined_at: string;
};

type WalletWaitlistSectionProps = {
  items: WaitlistItem[];
  leavingId: string;
  onLeave: (item: WaitlistItem) => void;
  formatWhen: (value: string) => string;
};

export function WalletWaitlistSection({
  items,
  leavingId,
  onLeave,
  formatWhen,
}: WalletWaitlistSectionProps) {
  if (items.length === 0) return null;

  return (
    <div>
      <div className="flex items-baseline justify-between border-b border-line pb-3">
        <h2 className="inline-flex items-center gap-2 font-display text-2xl font-bold tracking-tight text-fg md:text-3xl">
          <Hourglass className="h-5 w-5 text-accent" strokeWidth={1.75} />
          FIFO Waitlist Queue
        </h2>
        <span className="font-mono text-xs uppercase tracking-widest text-muted tabular-nums">
          {items.length} {items.length === 1 ? "Entry" : "Entries"}
        </span>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted">
        You are auto-promoted in strict first-in, first-out order the moment a confirmed student
        cancels a seat in your tier.
      </p>

      <ul className="mt-4 grid gap-4 md:grid-cols-2">
        {items.map((item) => {
          const isLeaving = leavingId === item.id;
          return (
            <li
              key={item.id}
              className="flex flex-col justify-between gap-4 border-2 border-dashed border-fg bg-surface p-5 rounded-card shadow-[3px_3px_0px_var(--fg)]"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 border border-fg bg-fg px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-bg tabular-nums">
                    <Hourglass className="h-3 w-3 text-accent" strokeWidth={2} />
                    Position #{item.position} of {item.queue_total}
                  </span>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                    {item.tier_name} · {formatTierPrice(item.tier_price)}
                  </span>
                </div>

                <h3 className="mt-3 font-display text-xl font-bold leading-snug tracking-tight text-fg">
                  {item.event_title}
                </h3>

                {item.team_name ? (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 border border-fg bg-bg px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-fg">
                    <Users className="h-3 w-3 text-accent" strokeWidth={2} />
                    Team: {item.team_name}
                  </p>
                ) : null}

                <div className="mt-2.5 space-y-1 text-xs text-muted">
                  <p className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-fg" strokeWidth={1.75} />
                    <span>{item.venue}</span>
                  </p>
                  {item.event_date ? (
                    <p className="flex items-center gap-1.5 font-mono tabular-nums">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-fg" strokeWidth={1.75} />
                      <span>{formatWhen(item.event_date)}</span>
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-dashed border-line pt-3.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-stamp font-bold">
                  Auto-Promotes on Seat Drop
                </span>
                <button
                  type="button"
                  disabled={isLeaving}
                  onClick={() => onLeave(item)}
                  className="inline-flex h-8 items-center gap-1 rounded-card border border-line bg-bg px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-muted transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                >
                  <X className="h-3 w-3" strokeWidth={2} />
                  {isLeaving ? "Leaving…" : "Leave Queue"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}