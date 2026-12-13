"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldBan,
  Trash2,
  X,
} from "lucide-react";
import { ApiError, api } from "../lib/api";

type CollegeOption = {
  id: string;
  name: string;
  short_code: string | null;
  city: string;
};

type BlacklistEntry = {
  id: string;
  college_id: string;
  college_name: string;
  short_code: string | null;
  city: string;
  reason: string | null;
  blocked_by_name: string;
  created_at: string;
};

type BlacklistResponse = {
  ok: true;
  message?: string;
  can_manage: boolean;
  blacklist: BlacklistEntry[];
  colleges: CollegeOption[];
  college?: CollegeOption | null;
};

type PRBlacklistPanelProps = {
  committeeId: string;
  onActivity?: () => void;
};

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

function formatDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function PRBlacklistPanel({ committeeId, onActivity }: PRBlacklistPanelProps) {
  const [blacklist, setBlacklist] = useState<BlacklistEntry[]>([]);
  const [colleges, setColleges] = useState<CollegeOption[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Add blacklist form
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCollegeId, setSelectedCollegeId] = useState("");
  const [reason, setReason] = useState("");
  const [addingBan, setAddingBan] = useState(false);
  const [removingId, setRemovingId] = useState("");

  // Add new canonical college mini-form
  const [showAddCollege, setShowAddCollege] = useState(false);
  const [newCollegeName, setNewCollegeName] = useState("");
  const [newCollegeCode, setNewCollegeCode] = useState("");
  const [newCollegeCity, setNewCollegeCity] = useState("Mumbai");
  const [creatingCollege, setCreatingCollege] = useState(false);

  const inFlightRef = useRef(false);

  const loadBlacklist = useCallback(
    async (silent = false) => {
      if (inFlightRef.current || !committeeId) return;
      inFlightRef.current = true;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setError("");
      }
      try {
        const res = await api<BlacklistResponse>(
          `/committee/blacklist.php?committee_id=${encodeURIComponent(committeeId)}`
        );
        setBlacklist(res.blacklist);
        setColleges(res.colleges);
        setCanManage(res.can_manage);
      } catch (err) {
        if (!silent) setError(failureMessage(err));
      } finally {
        inFlightRef.current = false;
        if (silent) {
          setRefreshing(false);
        } else {
          setLoading(false);
        }
      }
    },
    [committeeId]
  );

  useEffect(() => {
    void loadBlacklist(false);
  }, [loadBlacklist]);

  const blacklistedIds = useMemo(
    () => new Set(blacklist.map((b) => b.college_id.toLowerCase())),
    [blacklist]
  );

  const availableColleges = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return colleges.filter((c) => {
      if (blacklistedIds.has(c.id.toLowerCase())) return false;
      if (q === "") return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.short_code ?? "").toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q)
      );
    });
  }, [colleges, blacklistedIds, searchQuery]);

  useEffect(() => {
    if (
      selectedCollegeId !== "" &&
      !availableColleges.some((c) => c.id === selectedCollegeId)
    ) {
      setSelectedCollegeId("");
    }
  }, [availableColleges, selectedCollegeId]);

  async function handleAddBlacklist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCollegeId) {
      setError("Select a college from the canonical directory first.");
      return;
    }
    setError("");
    setNotice("");
    setAddingBan(true);
    try {
      const res = await api<BlacklistResponse>("/committee/blacklist.php", {
        method: "POST",
        body: JSON.stringify({
          action: "add",
          committee_id: committeeId,
          college_id: selectedCollegeId,
          reason: reason.trim(),
        }),
      });
      setBlacklist(res.blacklist);
      setColleges(res.colleges);
      setSelectedCollegeId("");
      setReason("");
      setSearchQuery("");
      setNotice(res.message ?? "College blacklisted.");
      onActivity?.();
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setAddingBan(false);
    }
  }

  async function handleRemoveBlacklist(entry: BlacklistEntry) {
    if (
      !window.confirm(
        `Unban "${entry.college_name}"? Students from this college will regain visibility and booking access.`
      )
    ) {
      return;
    }
    setRemovingId(entry.college_id);
    setError("");
    setNotice("");
    try {
      const res = await api<BlacklistResponse>("/committee/blacklist.php", {
        method: "POST",
        body: JSON.stringify({
          action: "remove",
          committee_id: committeeId,
          college_id: entry.college_id,
        }),
      });
      setBlacklist(res.blacklist);
      setColleges(res.colleges);
      setNotice(res.message ?? "College removed from blacklist.");
      onActivity?.();
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setRemovingId("");
    }
  }

  async function handleCreateCollege(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setCreatingCollege(true);
    try {
      const res = await api<BlacklistResponse>("/committee/blacklist.php", {
        method: "POST",
        body: JSON.stringify({
          action: "create_college",
          committee_id: committeeId,
          name: newCollegeName.trim(),
          short_code: newCollegeCode.trim().toUpperCase(),
          city: newCollegeCity.trim() || "Mumbai",
        }),
      });
      setBlacklist(res.blacklist);
      setColleges(res.colleges);
      if (res.college?.id) {
        setSelectedCollegeId(res.college.id);
      }
      setNewCollegeName("");
      setNewCollegeCode("");
      setNewCollegeCity("Mumbai");
      setShowAddCollege(false);
      setNotice(res.message ?? "College added to canonical directory.");
      onActivity?.();
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setCreatingCollege(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-fg bg-surface px-5 py-4 rounded-card shadow-[3px_3px_0px_var(--fg)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.16em] text-fg">
            <ShieldBan className="h-4 w-4 text-accent" strokeWidth={1.75} />
            PR College Blacklist
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-sm border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-accent tabular-nums">
            {blacklist.length} Restricted
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadBlacklist(true)}
            aria-label="Refresh blacklist"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-line bg-bg text-muted hover:border-fg hover:text-fg disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>

          {canManage ? (
            <button
              type="button"
              onClick={() => setShowAddCollege((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-card border border-fg bg-bg px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
            >
              <Plus className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
              {showAddCollege ? "Close Directory Form" : "Add Missing College"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="rounded-card border border-dashed border-fg bg-bg px-5 py-3.5 text-xs leading-relaxed text-muted">
        <strong className="font-mono uppercase tracking-wider text-fg">Enforcement Policy:</strong>{" "}
        Blacklisting a college here <strong className="text-fg">silently hides</strong> every
        event, Umbrella Fest, and sub-event linked to this committee from that college&apos;s
        students and enforces a hard <strong className="text-accent">HTTP 403</strong> gate against
        direct booking links.
      </div>

      {notice !== "" ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-card border border-stamp bg-surface px-4 py-3 text-sm text-fg"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-stamp" strokeWidth={1.75} />
            {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice("")}
            aria-label="Dismiss notice"
            className="text-muted hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {error !== "" ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-card border border-accent bg-surface px-4 py-3 text-sm text-fg"
        >
          <span className="inline-flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
            {error}
          </span>
          <button
            type="button"
            onClick={() => setError("")}
            aria-label="Dismiss error"
            className="text-muted hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* Add Missing College to Canonical Directory */}
      {showAddCollege && canManage ? (
        <form
          onSubmit={handleCreateCollege}
          className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
        >
          <div className="flex items-center justify-between border-b border-line bg-bg px-5 py-3">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-fg">
              <Building2 className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
              Add College to Canonical Directory
            </span>
            <span className="font-mono text-[10px] uppercase text-muted">
              Prevents Spelling Bypass
            </span>
          </div>
          <div className="grid gap-4 p-5 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <label
                htmlFor="new-college-name"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Official College Name
              </label>
              <input
                id="new-college-name"
                type="text"
                minLength={3}
                maxLength={160}
                value={newCollegeName}
                onChange={(e) => setNewCollegeName(e.target.value)}
                placeholder="e.g. Bhavan's College, Andheri"
                required
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
              />
            </div>
            <div className="sm:col-span-3">
              <label
                htmlFor="new-college-code"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Short Code
              </label>
              <input
                id="new-college-code"
                type="text"
                maxLength={32}
                value={newCollegeCode}
                onChange={(e) => setNewCollegeCode(e.target.value.toUpperCase())}
                placeholder="e.g. BHAVANS"
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs uppercase text-fg placeholder:normal-case focus:border-fg"
              />
            </div>
            <div className="sm:col-span-3">
              <label
                htmlFor="new-college-city"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                City
              </label>
              <input
                id="new-college-city"
                type="text"
                maxLength={80}
                value={newCollegeCity}
                onChange={(e) => setNewCollegeCity(e.target.value)}
                placeholder="Mumbai"
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
              />
            </div>
            <div className="flex justify-end sm:col-span-12">
              <button
                type="submit"
                disabled={creatingCollege}
                className="inline-flex h-10 items-center gap-2 rounded-card border border-fg bg-fg px-5 font-mono text-xs font-bold uppercase tracking-wider text-bg hover:bg-accent hover:text-accent-fg disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" />
                {creatingCollege ? "Saving…" : "Save to Directory"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {/* Blacklist College Form */}
      {canManage ? (
        <form
          onSubmit={handleAddBlacklist}
          className="border-2 border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg px-6 py-3.5">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-fg">
              <ShieldBan className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
              Restrict a College
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              Authority: TIC · CP · Director · PR VCP · PR Head
            </span>
          </div>

          <div className="grid gap-4 p-6 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label
                htmlFor="bl-search"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Filter Canonical Colleges
              </label>
              <div className="relative mt-1.5">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                  strokeWidth={1.75}
                />
                <input
                  id="bl-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name, short code, or city…"
                  className="h-11 w-full rounded-card border border-line bg-bg pl-9 pr-3.5 text-sm text-fg focus:border-fg"
                />
              </div>
            </div>

            <div className="sm:col-span-7">
              <label
                htmlFor="bl-college-select"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Select College ({availableColleges.length} available)
              </label>
              <select
                id="bl-college-select"
                value={selectedCollegeId}
                onChange={(e) => setSelectedCollegeId(e.target.value)}
                required
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3 font-mono text-xs font-semibold text-fg focus:border-fg"
              >
                <option value="">Choose a canonical college…</option>
                {availableColleges.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.short_code ? ` (${c.short_code})` : ""} — {c.city}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-9">
              <label
                htmlFor="bl-reason"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Internal PR Reason (Optional — Never Shown to Students)
              </label>
              <input
                id="bl-reason"
                type="text"
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Prior contingent misconduct / PR disciplinary hold"
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
              />
            </div>

            <div className="flex items-end sm:col-span-3">
              <button
                type="submit"
                disabled={addingBan || selectedCollegeId === ""}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-card border border-fg bg-accent px-4 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-60"
              >
                <ShieldBan className="h-3.5 w-3.5" strokeWidth={2} />
                {addingBan ? "Blocking…" : "Blacklist"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {/* Active Blacklist Table */}
      <div className="overflow-x-auto border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
            Active Blacklisted Colleges ({blacklist.length})
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
            Silent Feed Hide + 403 Booking Gate
          </span>
        </div>

        {loading ? (
          <p className="p-6 font-mono text-xs text-muted">Loading PR blacklist…</p>
        ) : blacklist.length === 0 ? (
          <p className="p-6 font-mono text-xs text-muted">
            No colleges are currently blacklisted for this committee.
          </p>
        ) : (
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-bg font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                <th className="px-5 py-3">College</th>
                <th className="px-5 py-3">Internal Reason</th>
                <th className="px-5 py-3">Restricted By</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {blacklist.map((entry) => (
                <tr key={entry.id} className="hover:bg-bg/50">
                  <td className="px-5 py-4">
                    <p className="font-display font-bold text-fg">{entry.college_name}</p>
                    <p className="font-mono text-[11px] text-muted">
                      {entry.short_code ? `${entry.short_code} · ` : ""}
                      {entry.city}
                    </p>
                  </td>
                  <td className="px-5 py-4 text-xs text-muted">
                    {entry.reason ? entry.reason : <span className="italic">No internal note</span>}
                  </td>
                  <td className="px-5 py-4 font-mono text-xs text-fg">{entry.blocked_by_name}</td>
                  <td className="px-5 py-4 font-mono text-xs tabular-nums text-muted">
                    {formatDate(entry.created_at)}
                  </td>
                  <td className="px-5 py-4 text-right">
                    {canManage ? (
                      <button
                        type="button"
                        disabled={removingId === entry.college_id}
                        onClick={() => void handleRemoveBlacklist(entry)}
                        className="inline-flex h-8 items-center gap-1 rounded-card border border-line px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted hover:border-stamp hover:text-stamp disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        {removingId === entry.college_id ? "Removing…" : "Unban"}
                      </button>
                    ) : (
                      <span className="font-mono text-[10px] text-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}