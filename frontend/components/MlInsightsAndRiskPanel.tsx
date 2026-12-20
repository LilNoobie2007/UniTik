"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Fingerprint,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { ApiError, api } from "../lib/api";

type TurnoutForecast = {
  ok: true;
  daily_velocity: number;
  projected_bookings: number;
  uncapped_demand: number;
  expected_show_rate_pct: number;
  projected_turnout: number;
  estimated_sellout_days: number | null;
  recommended_scanners: number;
  recommended_help_desks: number;
  confidence: string;
  model: string;
};

type TierPricingAdvice = {
  tier_id: string;
  event_id: string;
  event_title: string;
  tier_name: string;
  capacity: number;
  sold: number;
  waitlist_waiting: number;
  base_price: string;
  suggested_price: string;
  multiplier: number;
  delta_pct: number;
  demand_tier: string;
  reason: string;
  model: string;
};

type MlInsightsResponse = {
  ok: true;
  generated_at: string;
  selected_event_id: string | null;
  forecast: TurnoutForecast | null;
  tier_pricing: TierPricingAdvice[];
};

type DeviceCluster = {
  fingerprint_prefix: string;
  account_count: number;
  ticket_count: number;
  sample_device: string;
  max_score: number;
  last_seen_at: string;
};

type FraudRiskItem = {
  ticket_id: string;
  ticket_code: string;
  event_id: string;
  event_title: string;
  booking_device: string | null;
  device_fingerprint_prefix: string | null;
  booking_ip: string | null;
  fraud_risk_score: number;
  risk_level: "low" | "medium" | "high";
  flags: string[];
  risk_reviewed_at: string | null;
  reviewed_by_name: string | null;
  issued_at: string;
  student_name: string;
  student_email: string;
  roll_number: string | null;
  is_verified: boolean;
  college: string | null;
};

type FraudRiskResponse = {
  ok: true;
  generated_at: string;
  summary: {
    total_tickets: number;
    high_risk: number;
    medium_risk: number;
    unreviewed_flagged: number;
    max_score: number;
  };
  device_clusters: DeviceCluster[];
  items: FraudRiskItem[];
};

type MinLevelFilter = "medium" | "high" | "all";

const FLAG_LABELS: Record<string, string> = {
  multi_account_device_high: "4+ Accounts on Device",
  shared_device_detected: "Shared Device",
  velocity_burst_5m: "5m Velocity Burst",
  elevated_burst_5m: "Fast Repeat Booking",
  velocity_spike_1h: "1h Booking Spike",
  shared_ip_cluster: "Shared IP Cluster",
  unverified_account: "Unverified Email",
  brand_new_account: "Account < 1h Old",
  recent_account: "Account < 24h Old",
  max_cap_booking: "Hit Max Cap",
  paid_bulk_unverified: "Paid Bulk Unverified",
};

function formatInr(value: string | number): string {
  const num = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(num) || num <= 0) return "Free";
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function demandBadgeClass(tier: string): string {
  if (tier === "surge") return "border-accent bg-accent text-accent-fg";
  if (tier === "high") return "border-accent text-accent";
  if (tier === "soft") return "border-fg bg-bg text-fg";
  if (tier === "free") return "border-line text-muted";
  return "border-stamp text-stamp";
}

function riskBadgeClass(level: "low" | "medium" | "high"): string {
  if (level === "high") return "border-accent bg-accent text-accent-fg";
  if (level === "medium") return "border-accent text-accent";
  return "border-stamp text-stamp";
}

export function MlInsightsAndRiskPanel({
  selectedEventId,
  refreshTick,
}: {
  selectedEventId: string;
  refreshTick: number;
}) {
  const [insights, setInsights] = useState<MlInsightsResponse | null>(null);
  const [riskData, setRiskData] = useState<FraudRiskResponse | null>(null);
  const [minLevel, setMinLevel] = useState<MinLevelFilter>("medium");
  const [onlyUnreviewed, setOnlyUnreviewed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyTicketId, setBusyTicketId] = useState("");
  const [error, setError] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const mlParams = new URLSearchParams();
      if (selectedEventId !== "") mlParams.set("event_id", selectedEventId);

      const riskParams = new URLSearchParams();
      if (selectedEventId !== "") riskParams.set("event_id", selectedEventId);
      riskParams.set("min_level", minLevel);
      if (onlyUnreviewed) riskParams.set("only_unreviewed", "1");

      const mlUrl =
        mlParams.toString() !== ""
          ? `/events/ml_insights.php?${mlParams.toString()}`
          : "/events/ml_insights.php";
      const riskUrl = `/admin/fraud_risk.php?${riskParams.toString()}`;

      const [mlRes, riskRes] = await Promise.all([
        api<MlInsightsResponse>(mlUrl),
        api<FraudRiskResponse>(riskUrl),
      ]);
      setInsights(mlRes);
      setRiskData(riskRes);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "ML insights & fraud telemetry could not be loaded."
      );
    } finally {
      setLoading(false);
    }
  }, [selectedEventId, minLevel, onlyUnreviewed]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTick]);

  async function toggleReview(ticketId: string, action: "mark_reviewed" | "reopen") {
    setBusyTicketId(ticketId);
    setError("");
    try {
      const res = await api<{
        ok: true;
        ticket_id: string;
        risk_reviewed_at: string | null;
        risk_reviewed_by_name: string | null;
      }>("/admin/fraud_risk.php", {
        method: "POST",
        body: JSON.stringify({ ticket_id: ticketId, action }),
      });

      setRiskData((prev) => {
        if (!prev) return prev;
        const updatedItems = prev.items
          .map((item) =>
            item.ticket_id === ticketId
              ? {
                  ...item,
                  risk_reviewed_at: res.risk_reviewed_at,
                  reviewed_by_name: res.risk_reviewed_by_name,
                }
              : item
          )
          .filter((item) => !(onlyUnreviewed && item.risk_reviewed_at !== null));

        const delta = action === "mark_reviewed" ? -1 : 1;
        return {
          ...prev,
          summary: {
            ...prev.summary,
            unreviewed_flagged: Math.max(0, prev.summary.unreviewed_flagged + delta),
          },
          items: updatedItems,
        };
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update review status.");
    } finally {
      setBusyTicketId("");
    }
  }

  const forecast = insights?.forecast ?? null;

  return (
    <div className="space-y-8">
      {error !== "" ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-card border border-accent bg-surface px-4 py-3 text-sm text-fg"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Python ML Predictive Resource Analytics & Dynamic Surge Pricing */}
      <div className="rounded-card border border-fg bg-surface p-5 shadow-[4px_4px_0px_var(--fg)] sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <div>
            <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-accent">
              <Cpu className="h-3.5 w-3.5" strokeWidth={1.75} />
              Python ML Engine · Predictive Analytics &amp; Surge Pricing
            </p>
            <h3 className="mt-1 font-display text-xl font-bold tracking-tight text-fg">
              Turnout forecast, gate staffing &amp; price guidance
            </h3>
          </div>
          {forecast ? (
            <span className="inline-flex items-center gap-1.5 rounded-sm border border-line bg-bg px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
              <Sparkles className="h-3 w-3 text-accent" />
              {forecast.model} · {forecast.confidence} confidence
            </span>
          ) : null}
        </div>

        {loading && !forecast ? (
          <p className="font-mono text-xs uppercase tracking-wider text-muted">
            Running Python turnout &amp; surge elasticity models…
          </p>
        ) : forecast ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-card border border-line bg-bg p-4">
                <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                  <TrendingUp className="h-3.5 w-3.5 text-accent" />
                  Projected Bookings
                </p>
                <p className="mt-2 font-display text-2xl font-bold tabular-nums text-fg">
                  {forecast.projected_bookings}
                </p>
                <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                  {forecast.daily_velocity}/day pace · demand {forecast.uncapped_demand}
                </p>
              </div>

              <div className="rounded-card border border-line bg-bg p-4">
                <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                  <Users className="h-3.5 w-3.5 text-stamp" />
                  Expected Gate Turnout
                </p>
                <p className="mt-2 font-display text-2xl font-bold tabular-nums text-stamp">
                  {forecast.projected_turnout}
                </p>
                <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                  ~{forecast.expected_show_rate_pct}% predicted show-up rate
                </p>
              </div>

              <div className="rounded-card border border-line bg-bg p-4">
                <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                  <Activity className="h-3.5 w-3.5 text-fg" />
                  Gate Staffing Plan
                </p>
                <p className="mt-2 font-display text-2xl font-bold tabular-nums text-fg">
                  {forecast.recommended_scanners}{" "}
                  <span className="font-mono text-xs font-normal text-muted">
                    {forecast.recommended_scanners === 1 ? "scanner" : "scanners"}
                  </span>
                </p>
                <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                  + {forecast.recommended_help_desks} help{" "}
                  {forecast.recommended_help_desks === 1 ? "desk" : "desks"} recommended
                </p>
              </div>

              <div className="rounded-card border border-line bg-bg p-4">
                <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  Sell-Out ETA
                </p>
                <p className="mt-2 font-display text-2xl font-bold tabular-nums text-fg">
                  {forecast.estimated_sellout_days === null
                    ? "Stable"
                    : forecast.estimated_sellout_days === 0
                      ? "Sold Out"
                      : `${forecast.estimated_sellout_days}d`}
                </p>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  {forecast.estimated_sellout_days === null
                    ? "Needs more daily velocity"
                    : forecast.estimated_sellout_days === 0
                      ? "All seats currently filled"
                      : "At current weighted pace"}
                </p>
              </div>
            </div>

            {insights && insights.tier_pricing.length > 0 ? (
              <div className="overflow-x-auto border-t border-dashed border-line pt-4">
                <p className="mb-3 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                  Predictive Surge Pricing Guidance (Bounded 0.90x – 1.50x)
                </p>
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                      <th className="py-2 pr-3">Tier</th>
                      <th className="py-2 pr-3">Current</th>
                      <th className="py-2 pr-3">Suggested</th>
                      <th className="py-2 pr-3">Demand Signal</th>
                      <th className="py-2">ML Rationale</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {insights.tier_pricing.map((tp) => (
                      <tr key={tp.tier_id} className="align-middle">
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-fg">{tp.tier_name}</p>
                          {selectedEventId === "" ? (
                            <p className="font-mono text-[10px] text-muted">{tp.event_title}</p>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-fg">
                          {formatInr(tp.base_price)}
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-bold tabular-nums text-fg">
                          {formatInr(tp.suggested_price)}
                          {tp.delta_pct !== 0 ? (
                            <span
                              className={`ml-1.5 text-[10px] ${
                                tp.delta_pct > 0 ? "text-accent" : "text-stamp"
                              }`}
                            >
                              ({tp.delta_pct > 0 ? `+${tp.delta_pct}%` : `${tp.delta_pct}%`})
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`inline-flex items-center rounded-sm border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${demandBadgeClass(
                              tp.demand_tier
                            )}`}
                          >
                            {tp.demand_tier} · {tp.multiplier.toFixed(2)}x
                          </span>
                        </td>
                        <td className="py-2.5 text-muted">{tp.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted">No active events in scope to forecast yet.</p>
        )}
      </div>

      {/* Booking Fraud Risk & Device Fingerprinting Desk */}
      <div className="rounded-card border border-fg bg-surface p-5 shadow-[4px_4px_0px_var(--fg)] sm:p-6 space-y-5">
        <div className="flex flex-col gap-4 border-b border-line pb-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-accent">
              <Fingerprint className="h-3.5 w-3.5" strokeWidth={1.75} />
              Zero-Trust Active Defense · Device Fingerprinting &amp; Fraud Risk
            </p>
            <h3 className="mt-1 font-display text-xl font-bold tracking-tight text-fg">
              Suspicious booking watchlist
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { value: "medium", label: "Flagged (≥0.35)" },
                { value: "high", label: "High Only (≥0.70)" },
                { value: "all", label: "All Scored" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMinLevel(opt.value)}
                className={`h-8 rounded-sm border px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                  minLevel === opt.value
                    ? "border-fg bg-fg text-bg"
                    : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                }`}
              >
                {opt.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setOnlyUnreviewed((v) => !v)}
              className={`h-8 rounded-sm border px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                onlyUnreviewed
                  ? "border-fg bg-accent text-accent-fg"
                  : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
              }`}
            >
              Unreviewed Only
            </button>
          </div>
        </div>

        {riskData ? (
          <>
            {/* Summary Strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-card border border-line bg-bg px-4 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Scored Tickets
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-fg">
                  {riskData.summary.total_tickets}
                </p>
              </div>
              <div className="rounded-card border border-line bg-bg px-4 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  High Risk (≥0.70)
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-accent">
                  {riskData.summary.high_risk}
                </p>
              </div>
              <div className="rounded-card border border-line bg-bg px-4 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Medium Risk
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-fg">
                  {riskData.summary.medium_risk}
                </p>
              </div>
              <div className="rounded-card border border-line bg-bg px-4 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Needs Review
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-accent">
                  {riskData.summary.unreviewed_flagged}
                </p>
              </div>
            </div>

            {/* Multi-Account Shared Device Clusters */}
            {riskData.device_clusters.length > 0 ? (
              <div className="rounded-card border border-accent bg-bg p-4 space-y-2.5">
                <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-accent">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Multi-Account Device Clusters Detected ({riskData.device_clusters.length})
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {riskData.device_clusters.map((cluster) => (
                    <div
                      key={cluster.fingerprint_prefix}
                      className="flex items-center justify-between gap-3 rounded-sm border border-line bg-surface px-3 py-2 font-mono text-[11px]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold text-fg">
                          {cluster.fingerprint_prefix}… · {cluster.sample_device}
                        </p>
                        <p className="text-[10px] text-muted">
                          {cluster.account_count} accounts · {cluster.ticket_count} tickets
                        </p>
                      </div>
                      <span className="shrink-0 rounded-sm border border-accent px-1.5 py-0.5 text-[10px] font-bold text-accent tabular-nums">
                        max {cluster.max_score.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Watchlist Table */}
            {riskData.items.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-card border border-dashed border-line bg-bg p-6 text-sm text-muted">
                <ShieldCheck className="h-4 w-4 text-stamp" />
                <span>No bookings match the current fraud risk filter.</span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                      <th className="py-2.5 pr-3">Score</th>
                      <th className="py-2.5 pr-3">Ticket &amp; Event</th>
                      <th className="py-2.5 pr-3">Student</th>
                      <th className="py-2.5 pr-3">Device / Fingerprint</th>
                      <th className="py-2.5 pr-3">Risk Signals</th>
                      <th className="py-2.5 text-right">Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {riskData.items.map((item) => {
                      const isReviewed = item.risk_reviewed_at !== null;
                      return (
                        <tr key={item.ticket_id} className="align-top">
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-sm border px-2 py-0.5 font-mono text-[11px] font-bold uppercase tabular-nums ${riskBadgeClass(
                                item.risk_level
                              )}`}
                            >
                              {item.fraud_risk_score.toFixed(2)} · {item.risk_level}
                            </span>
                          </td>
                          <td className="py-3 pr-3">
                            <p className="font-mono font-bold tracking-wider text-fg">
                              {item.ticket_code}
                            </p>
                            <p className="text-[11px] text-muted">{item.event_title}</p>
                            <p className="font-mono text-[10px] text-muted">
                              {formatDateTime(item.issued_at)}
                            </p>
                          </td>
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-fg">{item.student_name}</p>
                            <p className="font-mono text-[10px] text-muted">
                              {item.roll_number ? `${item.roll_number} · ` : ""}
                              {item.college ?? item.student_email}
                            </p>
                          </td>
                          <td className="py-3 pr-3 font-mono text-[11px]">
                            <p className="text-fg">{item.booking_device ?? "Legacy booking"}</p>
                            <p className="text-[10px] text-muted">
                              {item.device_fingerprint_prefix
                                ? `fp: ${item.device_fingerprint_prefix}…`
                                : "no fingerprint"}
                              {item.booking_ip ? ` · ${item.booking_ip}` : ""}
                            </p>
                          </td>
                          <td className="py-3 pr-3">
                            {item.flags.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {item.flags.map((flag) => (
                                  <span
                                    key={flag}
                                    className="rounded-sm border border-line bg-bg px-1.5 py-0.5 font-mono text-[10px] text-fg"
                                  >
                                    {FLAG_LABELS[flag] ?? flag}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="font-mono text-[10px] text-muted">Clean</span>
                            )}
                          </td>
                          <td className="py-3 text-right whitespace-nowrap">
                            {isReviewed ? (
                              <div className="inline-flex flex-col items-end gap-1">
                                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase text-stamp">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Cleared
                                </span>
                                <button
                                  type="button"
                                  disabled={busyTicketId === item.ticket_id}
                                  onClick={() => void toggleReview(item.ticket_id, "reopen")}
                                  className="inline-flex items-center gap-1 font-mono text-[10px] text-muted underline hover:text-fg disabled:opacity-50"
                                >
                                  <RotateCcw className="h-2.5 w-2.5" />
                                  Reopen
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={busyTicketId === item.ticket_id}
                                onClick={() => void toggleReview(item.ticket_id, "mark_reviewed")}
                                className="inline-flex h-8 items-center gap-1 rounded-sm border border-fg bg-bg px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3 w-3 text-stamp" />
                                {busyTicketId === item.ticket_id ? "Saving…" : "Mark Reviewed"}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}