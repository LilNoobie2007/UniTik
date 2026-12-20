"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Hourglass,
  IndianRupee,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Ticket,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { API_BASE, ApiError, api } from "../lib/api";
import { MlInsightsAndRiskPanel } from "./MlInsightsAndRiskPanel";

type AnalyticsEventOption = {
  id: string;
  title: string;
  event_kind: string;
  parent_event_id: string | null;
  event_date: string;
  venue: string;
  committee_name: string | null;
  page_views: number;
  capacity: number;
  booked: number;
  checked_in: number;
  revenue: string;
  waitlist_waiting: number;
  waitlist_promoted: number;
};

type AnalyticsSummary = {
  events_count: number;
  total_capacity: number;
  total_booked: number;
  total_remaining: number;
  fill_rate_pct: number;
  total_checked_in: number;
  pending_check_ins: number;
  check_in_rate_pct: number;
  gross_revenue: string;
  total_views: number;
  view_to_booking_pct: number;
  waitlist_waiting: number;
  waitlist_promoted: number;
};

type TierAnalytics = {
  tier_id: string;
  event_id: string;
  event_title: string;
  name: string;
  price: string;
  capacity: number;
  sold: number;
  remaining: number;
  checked_in: number;
  fill_rate_pct: number;
  check_in_rate_pct: number;
  revenue: string;
  waitlist_waiting: number;
};

type TimelinePoint = {
  day: string;
  bookings: number;
  revenue: string;
};

type CollegePoint = {
  college_name: string;
  short_code: string | null;
  count: number;
  checked_in: number;
};

type RosterEntry = {
  row_key: string;
  event_id: string;
  event_title: string;
  event_kind: string;
  ticket_code: string;
  tier_name: string;
  tier_price: string;
  team_name: string | null;
  is_auto_gate: boolean;
  is_checked_in: boolean;
  scanned_at: string | null;
  scanned_gate: string | null;
  registered_at: string | null;
  student_name: string;
  student_email: string;
  roll_number: string | null;
  college_name: string | null;
  college_short_code: string | null;
};

type WaitlistAnalyticsEntry = {
  id: string;
  event_id: string;
  event_title: string;
  tier_name: string;
  position: number;
  team_name: string | null;
  joined_at: string;
  student_name: string;
  student_email: string;
  roll_number: string | null;
  college_name: string | null;
  college_short_code: string | null;
};

type AnalyticsResponse = {
  ok: true;
  generated_at: string;
  selected_event_id: string | null;
  events: AnalyticsEventOption[];
  summary: AnalyticsSummary;
  tiers: TierAnalytics[];
  booking_timeline: TimelinePoint[];
  college_breakdown: CollegePoint[];
  roster: RosterEntry[];
  roster_total: number;
  roster_truncated: boolean;
  waitlist: WaitlistAnalyticsEntry[];
};

type StatusFilter = "all" | "checked_in" | "pending";
type TableView = "attendees" | "waitlist";

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

function formatInr(value: string | number): string {
  const num = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(num)) return "₹0";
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

function formatShortDay(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  if (Number.isNaN(date.getTime())) return day.slice(5);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ConversionRing({
  label,
  pct,
  detail,
  accentColor,
}: {
  label: string;
  pct: number;
  detail: string;
  accentColor: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="flex items-center gap-4 rounded-card border border-fg bg-surface p-4 shadow-[3px_3px_0px_var(--fg)]">
      <div className="relative h-20 w-20 shrink-0">
        <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke="var(--line)"
            strokeWidth="8"
          />
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke={accentColor}
            strokeWidth="8"
            strokeLinecap="butt"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className="transition-all duration-500"
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center font-mono text-sm font-bold tabular-nums text-fg">
          {clamped.toFixed(0)}%
        </span>
      </div>
      <div className="min-w-0">
        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
          {label}
        </p>
        <p className="mt-1 font-display text-lg font-bold leading-tight text-fg tabular-nums">
          {clamped.toFixed(1)}%
        </p>
        <p className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">{detail}</p>
      </div>
    </div>
  );
}

export function EventAnalyticsPanel() {
  const [selectedEventId, setSelectedEventId] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [tableView, setTableView] = useState<TableView>("attendees");
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const buildQueryString = useCallback(
    (includeScope?: TableView) => {
      const params = new URLSearchParams();
      if (selectedEventId !== "") params.set("event_id", selectedEventId);
      if (includeScope) params.set("scope", includeScope);
      if (includeScope !== "waitlist" && statusFilter !== "all") {
        params.set("status", statusFilter);
      }
      if (debouncedSearch !== "") params.set("q", debouncedSearch);
      return params.toString();
    },
    [selectedEventId, statusFilter, debouncedSearch]
  );

  const loadAnalytics = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError("");
      try {
        const qs = buildQueryString();
        const url = qs !== "" ? `/events/analytics.php?${qs}` : "/events/analytics.php";
        const res = await api<AnalyticsResponse>(url);
        setData(res);
      } catch (err) {
        setError(failureMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [buildQueryString]
  );

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  const selectedEvent = useMemo(() => {
    if (!data || selectedEventId === "") return null;
    return data.events.find((ev) => ev.id === selectedEventId) ?? null;
  }, [data, selectedEventId]);

  const filteredWaitlist = useMemo(() => {
    if (!data) return [];
    const needle = debouncedSearch.toLowerCase();
    if (needle === "") return data.waitlist;
    return data.waitlist.filter((w) =>
      [
        w.student_name,
        w.student_email,
        w.roll_number ?? "",
        w.team_name ?? "",
        w.college_name ?? "",
        w.college_short_code ?? "",
        w.event_title,
        w.tier_name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle)
    );
  }, [data, debouncedSearch]);

  const maxTimelineBookings = useMemo(() => {
    if (!data || data.booking_timeline.length === 0) return 1;
    return Math.max(1, ...data.booking_timeline.map((pt) => pt.bookings));
  }, [data]);

  const maxCollegeCount = useMemo(() => {
    if (!data || data.college_breakdown.length === 0) return 1;
    return Math.max(1, ...data.college_breakdown.map((c) => c.count));
  }, [data]);

  async function handleExportCsv() {
    setExportingCsv(true);
    setError("");
    try {
      const qs = buildQueryString(tableView);
      const res = await fetch(`${API_BASE}/events/export_roster.php?${qs}`, {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) {
        let msg = "CSV roster export failed.";
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson?.error) msg = errJson.error;
        } catch {
          // Keep default error message
        }
        throw new ApiError(res.status, msg);
      }

      const disposition = res.headers.get("Content-Disposition") ?? "";
      const nameMatch = disposition.match(/filename="([^"]+)"/i);
      const filename =
        nameMatch?.[1] ?? `unitik-${tableView}-${new Date().toISOString().slice(0, 10)}.csv`;

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setExportingCsv(false);
    }
  }

  function handlePrintPdf() {
    if (!data) return;
    setError("");

    const popup = window.open("", "_blank", "width=1060,height=760");
    if (!popup) {
      setError("Allow pop-ups for this site to generate the printable PDF roster.");
      return;
    }

    const scopeLabel = selectedEvent ? selectedEvent.title : "All Managed Campus Events";
    const generatedLabel = formatDateTime(data.generated_at);
    const isWaitlist = tableView === "waitlist";

    const tableHead = isWaitlist
      ? `<tr>
          <th>#</th>
          <th>Student</th>
          <th>Roll / Email</th>
          <th>College</th>
          <th>Event &amp; Tier</th>
          <th>Team</th>
          <th>Joined</th>
        </tr>`
      : `<tr>
          <th>Code</th>
          <th>Student</th>
          <th>Roll / Email</th>
          <th>College</th>
          <th>Event &amp; Tier</th>
          <th>Team</th>
          <th>Price</th>
          <th>Status</th>
        </tr>`;

    const tableBody = isWaitlist
      ? filteredWaitlist
          .map(
            (w) => `<tr>
              <td class="mono">#${w.position}</td>
              <td><strong>${escapeHtml(w.student_name)}</strong></td>
              <td class="mono">${escapeHtml(w.roll_number ?? "—")}<br/><span class="muted">${escapeHtml(w.student_email)}</span></td>
              <td>${escapeHtml(w.college_short_code ?? w.college_name ?? "—")}</td>
              <td>${escapeHtml(w.event_title)}<br/><span class="muted">${escapeHtml(w.tier_name)}</span></td>
              <td>${escapeHtml(w.team_name ?? "—")}</td>
              <td class="mono">${escapeHtml(formatDateTime(w.joined_at))}</td>
            </tr>`
          )
          .join("")
      : data.roster
          .map(
            (r) => `<tr>
              <td class="mono">${escapeHtml(r.ticket_code)}</td>
              <td><strong>${escapeHtml(r.student_name)}</strong></td>
              <td class="mono">${escapeHtml(r.roll_number ?? "—")}<br/><span class="muted">${escapeHtml(r.student_email)}</span></td>
              <td>${escapeHtml(r.college_short_code ?? r.college_name ?? "—")}</td>
              <td>${escapeHtml(r.event_title)}<br/><span class="muted">${escapeHtml(r.tier_name)}${r.is_auto_gate ? " (Auto Gate)" : ""}</span></td>
              <td>${escapeHtml(r.team_name ?? "—")}</td>
              <td class="mono">${escapeHtml(formatInr(r.tier_price))}</td>
              <td><span class="badge ${r.is_checked_in ? "ok" : "pending"}">${r.is_checked_in ? "Checked In" : "Pending"}</span></td>
            </tr>`
          )
          .join("");

    const truncationNote =
      !isWaitlist && data.roster_truncated
        ? `<p class="warn">Showing first ${data.roster.length} of ${data.roster_total} matching rows. Use CSV Export for the full unfiltered roster.</p>`
        : "";

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>UniTik ${isWaitlist ? "Waitlist" : "Attendee"} Roster — ${escapeHtml(scopeLabel)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111; margin: 24px; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 16px; }
    h1 { margin: 0; font-size: 20px; }
    .meta { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: #444; text-align: right; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi { border: 1px solid #111; padding: 8px 10px; }
    .kpi label { display: block; font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #555; }
    .kpi strong { font-size: 16px; font-family: ui-monospace, monospace; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #111; color: #fff; font-family: ui-monospace, monospace; font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; }
    tr:nth-child(even) td { background: #f9f9f9; }
    .mono { font-family: ui-monospace, SFMono-Regular, monospace; }
    .muted { color: #666; font-size: 10px; }
    .badge { display: inline-block; padding: 2px 6px; font-family: ui-monospace, monospace; font-size: 9px; font-weight: 700; text-transform: uppercase; border: 1px solid #111; }
    .badge.ok { color: #0b6b3a; border-color: #0b6b3a; }
    .badge.pending { color: #555; border-color: #999; }
    .warn { font-family: ui-monospace, monospace; font-size: 11px; color: #b91c1c; margin: 10px 0; }
    @media print { body { margin: 10mm; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>UniTik · ${isWaitlist ? "FIFO Waitlist Queue" : "Attendee Roster"}</h1>
      <p style="margin:4px 0 0;font-size:13px;">${escapeHtml(scopeLabel)}</p>
    </div>
    <div class="meta">
      Generated: ${escapeHtml(generatedLabel)}<br/>
      Rows: ${isWaitlist ? filteredWaitlist.length : data.roster.length}${!isWaitlist ? ` / ${data.roster_total}` : ""}
    </div>
  </header>
  <div class="kpis">
    <div class="kpi"><label>Gross Revenue</label><strong>${escapeHtml(formatInr(data.summary.gross_revenue))}</strong></div>
    <div class="kpi"><label>Booked / Cap</label><strong>${data.summary.total_booked} / ${data.summary.total_capacity}</strong></div>
    <div class="kpi"><label>Checked In</label><strong>${data.summary.total_checked_in} (${data.summary.check_in_rate_pct}%)</strong></div>
    <div class="kpi"><label>Waitlist Active</label><strong>${data.summary.waitlist_waiting}</strong></div>
  </div>
  ${truncationNote}
  <table>
    <thead>${tableHead}</thead>
    <tbody>${tableBody || `<tr><td colspan="${isWaitlist ? 7 : 8}" style="text-align:center;color:#666;padding:16px;">No matching records.</td></tr>`}</tbody>
  </table>
</body>
</html>`;

    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    popup.opener = null;
    popup.focus();
    window.setTimeout(() => {
      try {
        popup.print();
      } catch {
        // User can print manually if auto-print is suppressed
      }
    }, 250);
  }

  return (
    <div className="space-y-8">
      {/* Scope & Action Toolbar */}
      <div className="flex flex-col gap-4 rounded-card border border-fg bg-surface p-5 shadow-[4px_4px_0px_var(--fg)] lg:flex-row lg:items-end lg:justify-between">
        <div className="flex-1 space-y-1.5">
          <label
            htmlFor="analytics-event-scope"
            className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted"
          >
            <BarChart3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
            Analytics Scope
          </label>
          <select
            id="analytics-event-scope"
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            className="h-11 w-full max-w-lg rounded-card border border-line bg-bg px-3.5 font-mono text-xs font-semibold text-fg focus:border-fg"
          >
            <option value="">
              All Managed Events ({data?.events.length ?? 0})
            </option>
            {(data?.events ?? []).map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.event_kind === "sub_event" ? "↳ " : ""}
                {ev.title} · {ev.booked}/{ev.capacity} booked · {formatInr(ev.revenue)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => {
              setRefreshTick((t) => t + 1);
              void loadAnalytics(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-card border border-line bg-bg px-3.5 font-mono text-xs font-bold uppercase tracking-wider text-fg hover:border-fg disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            Refresh
          </button>

          <button
            type="button"
            disabled={!data || exportingCsv}
            onClick={() => void handleExportCsv()}
            className="inline-flex h-10 items-center gap-1.5 rounded-card border border-fg bg-accent px-4 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
            {exportingCsv
              ? "Exporting…"
              : tableView === "waitlist"
                ? "Export Waitlist CSV"
                : "Export CSV"}
          </button>

          <button
            type="button"
            disabled={!data}
            onClick={handlePrintPdf}
            className="inline-flex h-10 items-center gap-1.5 rounded-card border border-fg bg-bg px-4 font-mono text-xs font-bold uppercase tracking-wider text-fg shadow-[3px_3px_0px_var(--fg)] transition-colors hover:bg-fg hover:text-bg disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
            Print / PDF
          </button>
        </div>
      </div>

      {error !== "" ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-card border border-accent bg-surface px-4 py-3 text-sm text-fg"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
          <span>{error}</span>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="rounded-card border border-dashed border-line bg-surface p-10 text-center">
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-muted">
            Crunching live tier revenue, check-in conversions &amp; rosters…
          </p>
        </div>
      ) : null}

      {data && data.events.length === 0 ? (
        <div className="rounded-card border border-dashed border-line bg-surface p-10 text-center text-sm text-muted">
          Publish your first event on the Schedule tab to unlock live analytics and exports.
        </div>
      ) : null}

      {data && data.events.length > 0 ? (
        <>
          {/* Headline KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-card border border-fg bg-surface p-5 shadow-[3px_3px_0px_var(--fg)]">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                <IndianRupee className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                Gross Revenue
              </p>
              <p className="mt-2 font-display text-3xl font-bold tabular-nums text-fg">
                {formatInr(data.summary.gross_revenue)}
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                Across {data.summary.events_count}{" "}
                {data.summary.events_count === 1 ? "event" : "events"}
              </p>
            </div>

            <div className="rounded-card border border-fg bg-surface p-5 shadow-[3px_3px_0px_var(--fg)]">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                <Ticket className="h-3.5 w-3.5 text-stamp" strokeWidth={1.75} />
                Seats Booked
              </p>
              <p className="mt-2 font-display text-3xl font-bold tabular-nums text-fg">
                {data.summary.total_booked}
                <span className="ml-1 font-mono text-base font-normal text-muted">
                  / {data.summary.total_capacity}
                </span>
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                {data.summary.total_remaining} remaining · {data.summary.fill_rate_pct}% full
              </p>
            </div>

            <div className="rounded-card border border-fg bg-surface p-5 shadow-[3px_3px_0px_var(--fg)]">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                <CheckCircle2 className="h-3.5 w-3.5 text-stamp" strokeWidth={1.75} />
                Gate Check-Ins
              </p>
              <p className="mt-2 font-display text-3xl font-bold tabular-nums text-stamp">
                {data.summary.total_checked_in}
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                {data.summary.pending_check_ins} pending · {data.summary.check_in_rate_pct}% rate
              </p>
            </div>

            <div className="rounded-card border border-fg bg-surface p-5 shadow-[3px_3px_0px_var(--fg)]">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                <Eye className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                Discovery &amp; Waitlist
              </p>
              <p className="mt-2 font-display text-3xl font-bold tabular-nums text-fg">
                {data.summary.total_views.toLocaleString()}
                <span className="ml-1 font-mono text-xs font-normal text-muted">views</span>
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                {data.summary.waitlist_waiting} queued · {data.summary.waitlist_promoted} promoted
              </p>
            </div>
          </div>

          {/* Conversion Rings */}
          <div className="grid gap-4 md:grid-cols-3">
            <ConversionRing
              label="Seat Fill Rate"
              pct={data.summary.fill_rate_pct}
              detail={`${data.summary.total_booked} of ${data.summary.total_capacity} seats`}
              accentColor="var(--fg)"
            />
            <ConversionRing
              label="Check-In Conversion"
              pct={data.summary.check_in_rate_pct}
              detail={`${data.summary.total_checked_in} scanned at gate`}
              accentColor="var(--stamp)"
            />
            <ConversionRing
              label="View-to-Booking"
              pct={data.summary.view_to_booking_pct}
              detail={`${data.summary.total_booked} bookings / ${data.summary.total_views} views`}
              accentColor="var(--accent)"
            />
          </div>

          {/* Tier Revenue & Capacity Breakdown */}
          <div className="rounded-card border border-fg bg-surface p-5 shadow-[4px_4px_0px_var(--fg)] sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
              <h3 className="font-display text-xl font-bold tracking-tight text-fg">
                Tier revenue &amp; fill breakdown
              </h3>
              <span className="font-mono text-[11px] uppercase tracking-widest text-muted tabular-nums">
                {data.tiers.length} {data.tiers.length === 1 ? "Tier" : "Tiers"}
              </span>
            </div>

            {data.tiers.length === 0 ? (
              <p className="mt-4 text-sm text-muted">No ticket tiers configured in this scope.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                      <th className="py-2.5 pr-4">Tier</th>
                      <th className="py-2.5 pr-4">Price</th>
                      <th className="py-2.5 pr-4">Fill</th>
                      <th className="py-2.5 pr-4">Checked In</th>
                      <th className="py-2.5 pr-4">Waitlist</th>
                      <th className="py-2.5 text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.tiers.map((tier) => (
                      <tr key={tier.tier_id} className="align-middle">
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-fg">{tier.name}</p>
                          {selectedEventId === "" ? (
                            <p className="font-mono text-[10px] text-muted">{tier.event_title}</p>
                          ) : null}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums text-fg">
                          {Number.parseFloat(tier.price) === 0 ? "Free" : formatInr(tier.price)}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="w-40">
                            <div className="flex justify-between font-mono text-[10px] tabular-nums text-muted">
                              <span>
                                {tier.sold}/{tier.capacity}
                              </span>
                              <span>{tier.fill_rate_pct}%</span>
                            </div>
                            <div className="mt-1 h-2 w-full overflow-hidden rounded-sm border border-line bg-bg">
                              <div
                                className="h-full bg-fg transition-all"
                                style={{ width: `${Math.min(100, tier.fill_rate_pct)}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums text-stamp">
                          {tier.checked_in} ({tier.check_in_rate_pct}%)
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                          {tier.waitlist_waiting > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-sm border border-accent px-2 py-0.5 text-[10px] font-bold text-accent">
                              <Hourglass className="h-3 w-3" />
                              {tier.waitlist_waiting}
                            </span>
                          ) : (
                            <span className="text-muted">0</span>
                          )}
                        </td>
                        <td className="py-3 text-right font-mono text-xs font-bold tabular-nums text-fg">
                          {formatInr(tier.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Booking Velocity & College Breakdown */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-card border border-fg bg-surface p-5 shadow-[3px_3px_0px_var(--fg)]">
              <div className="flex items-baseline justify-between border-b border-line pb-3">
                <h3 className="inline-flex items-center gap-1.5 font-display text-lg font-bold text-fg">
                  <TrendingUp className="h-4 w-4 text-accent" strokeWidth={1.75} />
                  Booking velocity (30 active days)
                </h3>
              </div>

              {data.booking_timeline.length === 0 ? (
                <p className="mt-4 text-sm text-muted">No bookings recorded yet.</p>
              ) : (
                <div className="mt-5 flex h-44 items-end gap-1.5 overflow-x-auto pb-1">
                  {data.booking_timeline.map((pt) => {
                    const heightPct = Math.max(8, (pt.bookings / maxTimelineBookings) * 100);
                    return (
                      <div
                        key={pt.day}
                        title={`${formatShortDay(pt.day)}: ${pt.bookings} booking(s) · ${formatInr(pt.revenue)}`}
                        className="flex min-w-[26px] flex-1 flex-col items-center justify-end gap-1"
                      >
                        <span className="font-mono text-[10px] font-bold tabular-nums text-fg">
                          {pt.bookings}
                        </span>
                        <div className="flex h-28 w-full items-end rounded-sm bg-bg border border-line/60">
                          <div
                            className="w-full bg-accent transition-all"
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[9px] text-muted whitespace-nowrap">
                          {formatShortDay(pt.day)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-card border border-fg bg-surface p-5 shadow-[3px_3px_0px_var(--fg)]">
              <div className="flex items-baseline justify-between border-b border-line pb-3">
                <h3 className="inline-flex items-center gap-1.5 font-display text-lg font-bold text-fg">
                  <Building2 className="h-4 w-4 text-fg" strokeWidth={1.75} />
                  Top participating colleges
                </h3>
              </div>

              {data.college_breakdown.length === 0 ? (
                <p className="mt-4 text-sm text-muted">No college registrations yet.</p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {data.college_breakdown.map((col) => {
                    const widthPct = Math.max(4, (col.count / maxCollegeCount) * 100);
                    return (
                      <li key={`${col.college_name}-${col.short_code ?? ""}`} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-fg">
                            {col.college_name}
                            {col.short_code ? (
                              <span className="ml-1.5 font-mono text-[10px] text-muted">
                                ({col.short_code})
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
                            <strong className="text-fg">{col.count}</strong> · {col.checked_in} in
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-sm border border-line bg-bg">
                          <div className="h-full bg-fg" style={{ width: `${widthPct}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Python ML Turnout Forecast, Surge Pricing & Fraud Risk Watchlist */}
          <MlInsightsAndRiskPanel
            selectedEventId={selectedEventId}
            refreshTick={refreshTick}
          />

          {/* Attendee Roster & FIFO Waitlist Queue Table */}
          <div className="rounded-card border border-fg bg-surface p-5 shadow-[4px_4px_0px_var(--fg)] sm:p-6">
            <div className="flex flex-col gap-4 border-b border-line pb-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTableView("attendees")}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-card border px-3.5 font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
                    tableView === "attendees"
                      ? "border-fg bg-fg text-bg"
                      : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                  }`}
                >
                  <Users className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Attendees ({data.roster_total})
                </button>
                <button
                  type="button"
                  onClick={() => setTableView("waitlist")}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-card border px-3.5 font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
                    tableView === "waitlist"
                      ? "border-fg bg-fg text-bg"
                      : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                  }`}
                >
                  <Hourglass className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                  Waitlist ({data.waitlist.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1 sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                    strokeWidth={1.75}
                  />
                  <input
                    type="search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search name, roll, college, team, code…"
                    aria-label="Search roster"
                    className="h-9 w-full rounded-card border border-line bg-bg pl-8 pr-8 text-xs text-fg placeholder:text-muted/65 focus:border-fg"
                  />
                  {searchInput !== "" ? (
                    <button
                      type="button"
                      onClick={() => setSearchInput("")}
                      aria-label="Clear roster search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-fg"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                {tableView === "attendees" ? (
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { value: "all", label: "All" },
                        { value: "checked_in", label: "Checked In" },
                        { value: "pending", label: "Pending" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setStatusFilter(opt.value)}
                        className={`h-9 rounded-sm border px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                          statusFilter === opt.value
                            ? "border-fg bg-accent text-accent-fg"
                            : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {tableView === "attendees" ? (
              <>
                {data.roster_truncated ? (
                  <p className="mt-3 font-mono text-[11px] text-accent">
                    Showing first {data.roster.length} of {data.roster_total} matching attendees —
                    use <strong>Export CSV</strong> to download all rows.
                  </p>
                ) : null}

                {data.roster.length === 0 ? (
                  <p className="mt-6 text-center text-sm text-muted">
                    No matching attendee registrations found.
                  </p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[780px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-line font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                          <th className="py-2.5 pr-3">Code</th>
                          <th className="py-2.5 pr-3">Student</th>
                          <th className="py-2.5 pr-3">College</th>
                          <th className="py-2.5 pr-3">Event &amp; Tier</th>
                          <th className="py-2.5 pr-3">Team</th>
                          <th className="py-2.5 pr-3">Status</th>
                          <th className="py-2.5 text-right">Registered</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {data.roster.map((row) => (
                          <tr key={row.row_key} className="align-top">
                            <td className="py-3 pr-3 font-mono font-bold tracking-wider text-fg">
                              {row.ticket_code}
                            </td>
                            <td className="py-3 pr-3">
                              <p className="font-semibold text-fg">{row.student_name}</p>
                              <p className="font-mono text-[10px] text-muted">
                                {row.roll_number ? `${row.roll_number} · ` : ""}
                                {row.student_email}
                              </p>
                            </td>
                            <td className="py-3 pr-3 text-fg">
                              {row.college_short_code ?? row.college_name ?? (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td className="py-3 pr-3">
                              <p className="font-semibold text-fg">{row.event_title}</p>
                              <p className="font-mono text-[10px] text-muted">
                                {row.tier_name} · {formatInr(row.tier_price)}
                              </p>
                            </td>
                            <td className="py-3 pr-3 font-mono text-fg">
                              {row.team_name ?? <span className="text-muted">—</span>}
                            </td>
                            <td className="py-3 pr-3">
                              {row.is_checked_in ? (
                                <span className="inline-flex items-center gap-1 border border-stamp px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-stamp">
                                  <CheckCircle2 className="h-3 w-3" />
                                  In
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 border border-line px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                                  <Clock className="h-3 w-3" />
                                  Pending
                                </span>
                              )}
                              {row.scanned_gate ? (
                                <p className="mt-1 font-mono text-[9px] text-muted">
                                  Gate: {row.scanned_gate}
                                </p>
                              ) : null}
                            </td>
                            <td className="py-3 text-right font-mono text-[10px] tabular-nums text-muted whitespace-nowrap">
                              {formatDateTime(row.registered_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : filteredWaitlist.length === 0 ? (
              <p className="mt-6 text-center text-sm text-muted">
                No active waitlist entries in this scope.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                      <th className="py-2.5 pr-3">Queue</th>
                      <th className="py-2.5 pr-3">Student</th>
                      <th className="py-2.5 pr-3">College</th>
                      <th className="py-2.5 pr-3">Event &amp; Tier</th>
                      <th className="py-2.5 pr-3">Team</th>
                      <th className="py-2.5 text-right">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredWaitlist.map((w) => (
                      <tr key={w.id} className="align-top">
                        <td className="py-3 pr-3 font-mono font-bold text-accent">
                          #{w.position}
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-fg">{w.student_name}</p>
                          <p className="font-mono text-[10px] text-muted">
                            {w.roll_number ? `${w.roll_number} · ` : ""}
                            {w.student_email}
                          </p>
                        </td>
                        <td className="py-3 pr-3 text-fg">
                          {w.college_short_code ?? w.college_name ?? (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-fg">{w.event_title}</p>
                          <p className="font-mono text-[10px] text-muted">{w.tier_name}</p>
                        </td>
                        <td className="py-3 pr-3 font-mono text-fg">
                          {w.team_name ?? <span className="text-muted">—</span>}
                        </td>
                        <td className="py-3 text-right font-mono text-[10px] tabular-nums text-muted whitespace-nowrap">
                          {formatDateTime(w.joined_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p className="mt-4 border-t border-dashed border-line pt-3 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
              Snapshot generated {formatDateTime(data.generated_at)}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}