"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Copy,
  Crown,
  Mail,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { ApiError, api } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";

type CommitteeRank = "chairperson" | "director" | "vcp" | "head" | "member";

type Department = {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
};

type CommitteeMember = {
  id: string;
  student_id: string;
  full_name: string;
  email: string;
  roll_number: string | null;
  is_verified: boolean;
  rank: CommitteeRank;
  position_title: string | null;
  display_role: string;
  department_ids: string[];
  joined_at: string;
};

type PendingInvite = {
  id: string;
  email: string;
  rank: CommitteeRank;
  position_title: string | null;
  department_ids: string[];
  expires_at: string;
  created_at: string;
};

type MyCommitteeRole = {
  is_owner: boolean;
  rank: string;
  position_title: string | null;
  display_role: string;
  department_ids: string[];
  invitable_ranks: CommitteeRank[];
  can_manage_committee: boolean;
  can_manage_departments: boolean;
};

type Committee = {
  id: string;
  organizer_id: string;
  organizer_name: string;
  organizer_email: string;
  name: string;
  academic_year: string;
  description: string | null;
  status: string;
  created_at: string;
  departments: Department[];
  members: CommitteeMember[];
  pending_invites: PendingInvite[];
  my_role: MyCommitteeRole;
};

type DeskTab = "org" | "roster" | "departments";

const PRESET_16_DEPARTMENTS = [
  "Hospitality",
  "Social Media",
  "Media Coverage",
  "Public Relations",
  "Events",
  "Admin",
  "Logistics",
  "Security",
  "Sports",
  "Decor",
  "Design",
  "Performing Arts",
  "Accounts",
  "Marketing",
  "Technicals",
  "Video Editing",
];

const RANK_LABELS: Record<CommitteeRank, string> = {
  chairperson: "Chairperson",
  director: "Director",
  vcp: "VCP (Multi-Dept)",
  head: "Department Head",
  member: "Member",
};

const RANK_WEIGHT: Record<string, number> = {
  organizer: 6,
  chairperson: 5,
  director: 4,
  vcp: 3,
  head: 2,
  member: 1,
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

export default function CommitteePage() {
  const { user, status: authStatus, error: authError } = useAuth();
  const [committees, setCommittees] = useState<Committee[]>([]);
  const [activeId, setActiveId] = useState("");
  const [activeTab, setActiveTab] = useState<DeskTab>("org");
  const [loading, setLoading] = useState(false);
  const [pageError, setPageError] = useState("");
  const [notice, setNotice] = useState("");
  const [lastInviteUrl, setLastInviteUrl] = useState("");

  // Create Committee Form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newYear, setNewYear] = useState("2026-27");
  const [newDesc, setNewDesc] = useState("");
  const [newDeptsText, setNewDeptsText] = useState("");
  const [creatingCommittee, setCreatingCommittee] = useState(false);

  // Department CRUD
  const [deptNameInput, setDeptNameInput] = useState("");
  const [deptBusy, setDeptBusy] = useState("");

  // Invite Form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRank, setInviteRank] = useState<CommitteeRank>("member");
  const [inviteTitle, setInviteTitle] = useState("");
  const [inviteDeptIds, setInviteDeptIds] = useState<string[]>([]);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState("");

  useEffect(() => {
    document.title = "Committee OS · UniTik";
  }, []);

  const loadCommittees = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      const res = await api<{ ok: true; committees: Committee[] }>("/committee/list.php");
      setCommittees(res.committees);
      setActiveId((prev) => {
        if (prev && res.committees.some((c) => c.id === prev)) return prev;
        return res.committees[0]?.id ?? "";
      });
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authStatus === "authenticated") {
      void loadCommittees();
    }
  }, [authStatus, loadCommittees]);

  const activeCommittee = useMemo(
    () => committees.find((c) => c.id === activeId) ?? committees[0] ?? null,
    [committees, activeId]
  );

  // Sync default invite rank when switching committees
  useEffect(() => {
    if (!activeCommittee) return;
    const allowed = activeCommittee.my_role.invitable_ranks;
    if (allowed.length > 0 && !allowed.includes(inviteRank)) {
      setInviteRank(allowed[0]);
      setInviteDeptIds([]);
    }
  }, [activeCommittee, inviteRank]);

  function replaceCommittee(updated: Committee) {
    setCommittees((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  }

  async function handleCreateCommittee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPageError("");
    setNotice("");
    const depts = newDeptsText
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s !== "");

    setCreatingCommittee(true);
    try {
      const res = await api<{ ok: true; committee: Committee }>("/committee/create.php", {
        method: "POST",
        body: JSON.stringify({
          action: "create",
          name: newName.trim(),
          academic_year: newYear.trim() || "2026-27",
          description: newDesc.trim(),
          departments: depts,
        }),
      });
      setCommittees((prev) => [res.committee, ...prev]);
      setActiveId(res.committee.id);
      setNewName("");
      setNewDesc("");
      setNewDeptsText("");
      setShowCreateForm(false);
      setNotice(`Committee "${res.committee.name}" created with ${res.committee.departments.length} department(s).`);
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setCreatingCommittee(false);
    }
  }

  async function handleAddDepartment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeCommittee || deptNameInput.trim() === "") return;
    setDeptBusy("add");
    setPageError("");
    setNotice("");
    try {
      const res = await api<{ ok: true; committee: Committee }>("/committee/departments.php", {
        method: "POST",
        body: JSON.stringify({
          action: "create",
          committee_id: activeCommittee.id,
          name: deptNameInput.trim(),
        }),
      });
      replaceCommittee(res.committee);
      setDeptNameInput("");
      setNotice("Department added.");
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setDeptBusy("");
    }
  }

  async function handleDeleteDepartment(deptId: string, deptName: string) {
    if (!activeCommittee) return;
    if (!window.confirm(`Delete department "${deptName}"? Members will be unassigned from it.`)) {
      return;
    }
    setDeptBusy(deptId);
    setPageError("");
    try {
      const res = await api<{ ok: true; committee: Committee }>("/committee/departments.php", {
        method: "POST",
        body: JSON.stringify({
          action: "delete",
          committee_id: activeCommittee.id,
          department_id: deptId,
        }),
      });
      replaceCommittee(res.committee);
      setNotice(`Removed department "${deptName}".`);
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setDeptBusy("");
    }
  }

  async function handleSendInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeCommittee) return;

    setPageError("");
    setNotice("");
    setLastInviteUrl("");

    const deptPayload =
      inviteRank === "chairperson" || inviteRank === "director" ? [] : inviteDeptIds;

    setInviteBusy(true);
    try {
      const res = await api<{
        ok: true;
        email_sent: boolean;
        email_error: string | null;
        invite_url: string;
        committee: Committee;
      }>("/committee/invite.php", {
        method: "POST",
        body: JSON.stringify({
          committee_id: activeCommittee.id,
          email: inviteEmail.trim().toLowerCase(),
          rank: inviteRank,
          position_title: inviteTitle.trim(),
          department_ids: deptPayload,
        }),
      });
      replaceCommittee(res.committee);
      setInviteEmail("");
      setInviteTitle("");
      setInviteDeptIds([]);
      setLastInviteUrl(res.invite_url);
      setNotice(
        res.email_sent
          ? "Invitation email dispatched with a 7-day onboarding link."
          : `Invitation created (email warning: ${res.email_error ?? "SMTP offline"}). Copy the direct link below.`
      );
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setInviteBusy(false);
    }
  }

  async function handleInviteAction(inviteId: string, action: "revoke" | "resend") {
    setActionBusyId(inviteId);
    setPageError("");
    setNotice("");
    try {
      const res = await api<{
        ok: true;
        message?: string;
        email_sent?: boolean;
        invite_url?: string;
        committee: Committee;
      }>("/committee/invites.php", {
        method: "POST",
        body: JSON.stringify({ invite_id: inviteId, action }),
      });
      replaceCommittee(res.committee);
      if (res.invite_url) setLastInviteUrl(res.invite_url);
      setNotice(
        action === "revoke"
          ? "Invitation revoked."
          : res.email_sent
            ? "Fresh 7-day invitation link emailed."
            : "Fresh invitation link generated (copy below)."
      );
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setActionBusyId("");
    }
  }

  async function handleRemoveMember(member: CommitteeMember) {
    if (!window.confirm(`Remove ${member.full_name} (${member.display_role}) from this committee?`)) {
      return;
    }
    setActionBusyId(member.id);
    setPageError("");
    try {
      const res = await api<{ ok: true; committee: Committee }>("/committee/members.php", {
        method: "POST",
        body: JSON.stringify({ action: "remove", member_id: member.id }),
      });
      replaceCommittee(res.committee);
      setNotice(`Removed ${member.full_name} from the committee.`);
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setActionBusyId("");
    }
  }

  function copyLink(url: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(url);
      setNotice("Invite link copied to clipboard.");
    }
  }

  const isPlanner = user?.role === "organizer" || user?.role === "admin";
  const isLoading = authStatus === "loading" || (authStatus === "authenticated" && loading);

  // Derived org chart buckets for the active committee
  const deptById = useMemo(() => {
    const map: Record<string, Department> = {};
    for (const d of activeCommittee?.departments ?? []) {
      map[d.id] = d;
    }
    return map;
  }, [activeCommittee]);

  const invitableDepts = useMemo(() => {
    if (!activeCommittee) return [];
    const role = activeCommittee.my_role;
    if (role.is_owner || role.rank === "chairperson" || role.rank === "director") {
      return activeCommittee.departments;
    }
    return activeCommittee.departments.filter((d) => role.department_ids.includes(d.id));
  }, [activeCommittee]);

  const chairpersons = (activeCommittee?.members ?? []).filter((m) => m.rank === "chairperson");
  const directors = (activeCommittee?.members ?? []).filter((m) => m.rank === "director");
  const vcps = (activeCommittee?.members ?? []).filter((m) => m.rank === "vcp");

  const vcpCoveredDeptIds = new Set(vcps.flatMap((v) => v.department_ids));
  const unassignedDepts = (activeCommittee?.departments ?? []).filter(
    (d) => !vcpCoveredDeptIds.has(d.id)
  );

  function canRemoveMember(target: CommitteeMember): boolean {
    if (!activeCommittee || !user) return false;
    const myRole = activeCommittee.my_role;
    if (myRole.is_owner) return true;
    if (target.student_id === user.id) return false;
    if ((RANK_WEIGHT[myRole.rank] ?? 0) <= (RANK_WEIGHT[target.rank] ?? 0)) return false;
    if (myRole.rank === "vcp" || myRole.rank === "head") {
      return target.department_ids.some((id) => myRole.department_ids.includes(id));
    }
    return true;
  }

  return (
    <section className="mx-auto max-w-6xl px-5 py-12 md:py-20">
      <p className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-muted">
        <Building2 className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
        Committee OS · Hierarchy &amp; Digital Desk
      </p>

      {isLoading ? (
        <div className="mt-6 border-t border-line pt-8">
          <h1 className="font-display text-4xl font-bold tracking-tight text-fg md:text-5xl">
            Loading committees…
          </h1>
        </div>
      ) : null}

      {authStatus === "signed-out" ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            Sign in to open Committee OS.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Teachers-in-Charge manage committees and Core leads here. Invited students view their
            department hierarchy and invites.
          </p>
          <Link
            href="/login"
            className="mt-7 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)]"
          >
            Sign in
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
        </div>
      ) : null}

      {authStatus === "error" ? (
        <div className="mt-6 max-w-xl border border-accent bg-surface p-8 rounded-card">
          <p role="alert" className="text-sm text-muted">
            {authError}
          </p>
        </div>
      ) : null}

      {!isLoading && authStatus === "authenticated" && user !== null ? (
        <div className="mt-5 space-y-8">
          {/* Header Row */}
          <div className="flex flex-col gap-5 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-fg md:text-5xl">
                {activeCommittee ? activeCommittee.name : "Your committees."}
              </h1>
              <p className="mt-3 max-w-xl text-base leading-relaxed text-muted">
                {activeCommittee
                  ? `${activeCommittee.academic_year} · Teacher-in-Charge: ${activeCommittee.organizer_name}`
                  : isPlanner
                    ? "Create a campus committee, configure departments, and invite your Core leads."
                    : "Your committee assignments appear here once you accept an email invitation."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {isPlanner ? (
                <button
                  type="button"
                  onClick={() => setShowCreateForm((v) => !v)}
                  className="inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-5 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} />
                  {showCreateForm ? "Close Form" : "New Committee"}
                </button>
              ) : null}
            </div>
          </div>

          {notice !== "" ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-stamp bg-surface px-4 py-3 text-sm text-fg"
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-stamp" strokeWidth={1.75} />
                <span>{notice}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNotice("");
                  setLastInviteUrl("");
                }}
                aria-label="Dismiss notice"
                className="text-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          {lastInviteUrl !== "" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-fg bg-bg px-4 py-3 font-mono text-xs">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] uppercase tracking-[0.16em] text-muted">
                  Direct Onboarding Link (7-day single-use)
                </p>
                <p className="mt-1 truncate text-fg">{lastInviteUrl}</p>
              </div>
              <button
                type="button"
                onClick={() => copyLink(lastInviteUrl)}
                className="inline-flex h-9 items-center gap-1.5 rounded-card border border-fg bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
              >
                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                Copy Link
              </button>
            </div>
          ) : null}

          {pageError !== "" ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-card border border-accent bg-surface px-4 py-3 text-sm text-fg"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
              <span>{pageError}</span>
            </div>
          ) : null}

          {/* Teacher-in-Charge: Create New Committee Form */}
          {showCreateForm && isPlanner ? (
            <form
              onSubmit={handleCreateCommittee}
              className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
            >
              <div className="flex items-center justify-between border-b border-line px-6 py-4">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                  Create Campus Committee
                </span>
                <button
                  type="button"
                  onClick={() => setNewDeptsText(PRESET_16_DEPARTMENTS.join(", "))}
                  className="font-mono text-[11px] font-bold uppercase tracking-wider text-accent underline underline-offset-4"
                >
                  Load 16-Dept Fest Preset
                </button>
              </div>
              <div className="grid gap-4 p-6 sm:grid-cols-12">
                <div className="sm:col-span-8">
                  <label
                    htmlFor="comm-name"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    Committee Name
                  </label>
                  <input
                    id="comm-name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Systematic Chaos Committee"
                    maxLength={120}
                    required
                    className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label
                    htmlFor="comm-year"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    Academic Year
                  </label>
                  <input
                    id="comm-year"
                    value={newYear}
                    onChange={(e) => setNewYear(e.target.value)}
                    placeholder="2026-27"
                    maxLength={30}
                    required
                    className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-sm text-fg focus:border-fg"
                  />
                </div>
                <div className="sm:col-span-12">
                  <label
                    htmlFor="comm-depts"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    Initial Departments (comma-separated)
                  </label>
                  <input
                    id="comm-depts"
                    value={newDeptsText}
                    onChange={(e) => setNewDeptsText(e.target.value)}
                    placeholder="Hospitality, Events, Logistics, Security, Technicals, PR…"
                    className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                  />
                </div>
                <div className="sm:col-span-12">
                  <label
                    htmlFor="comm-desc"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    Description (Optional)
                  </label>
                  <textarea
                    id="comm-desc"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Mandate, fest edition, or department notes…"
                    className="mt-1.5 min-h-20 w-full rounded-card border border-line bg-bg px-3.5 py-2.5 text-sm text-fg focus:border-fg"
                  />
                </div>
                <div className="flex justify-end sm:col-span-12">
                  <button
                    type="submit"
                    disabled={creatingCommittee}
                    className="inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-60"
                  >
                    {creatingCommittee ? "Creating…" : "Create Committee"}
                  </button>
                </div>
              </div>
            </form>
          ) : null}

          {/* Committee Switcher (for multi-committee users) */}
          {committees.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              {committees.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveId(c.id)}
                  className={`h-9 rounded-card border px-3.5 font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
                    activeCommittee?.id === c.id
                      ? "border-fg bg-fg text-bg"
                      : "border-line bg-surface text-muted hover:border-fg hover:text-fg"
                  }`}
                >
                  {c.name} · {c.academic_year}
                </button>
              ))}
            </div>
          ) : null}

          {/* Empty State */}
          {activeCommittee === null ? (
            <div className="border border-dashed border-line bg-surface p-10 rounded-card text-center">
              <Building2 className="mx-auto h-8 w-8 text-muted" strokeWidth={1.5} />
              <p className="mt-3 font-mono text-xs uppercase tracking-[0.18em] text-muted">
                No Active Committees Yet
              </p>
              <p className="mt-2 text-sm text-muted">
                {isPlanner
                  ? 'Click "New Committee" above to initialize your committee hierarchy and departments.'
                  : "You haven't joined a committee yet. Open an invite link from your email to join."}
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {/* My Committee Assignment Banner */}
              <div className="grid gap-4 border border-fg bg-surface p-5 rounded-card shadow-[4px_4px_0px_var(--fg)] sm:grid-cols-4">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Your Role
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-sm font-bold text-fg">
                    <ShieldCheck className="h-4 w-4 text-stamp" strokeWidth={1.75} />
                    {activeCommittee.my_role.display_role}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Department Scope
                  </p>
                  <p className="mt-1 font-mono text-xs font-semibold text-fg">
                    {activeCommittee.my_role.department_ids.length > 0
                      ? activeCommittee.my_role.department_ids
                          .map((id) => deptById[id]?.name ?? "Dept")
                          .join(", ")
                      : "Committee-Wide"}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Departments
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-fg">
                    {activeCommittee.departments.length}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Active Members
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-fg">
                    {activeCommittee.members.length}
                  </p>
                </div>
              </div>

              {/* Section Tabs */}
              <div
                role="tablist"
                aria-label="Committee sections"
                className="inline-flex flex-wrap border border-fg bg-surface p-1 rounded-card"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "org"}
                  onClick={() => setActiveTab("org")}
                  className={`inline-flex h-9 items-center gap-2 rounded-sm px-4 font-mono text-xs font-bold uppercase tracking-wider ${
                    activeTab === "org" ? "bg-fg text-bg" : "text-muted hover:text-fg"
                  }`}
                >
                  <Crown className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Org Chart
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "roster"}
                  onClick={() => setActiveTab("roster")}
                  className={`inline-flex h-9 items-center gap-2 rounded-sm px-4 font-mono text-xs font-bold uppercase tracking-wider ${
                    activeTab === "roster" ? "bg-fg text-bg" : "text-muted hover:text-fg"
                  }`}
                >
                  <Users className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Roster &amp; Invites ({activeCommittee.members.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "departments"}
                  onClick={() => setActiveTab("departments")}
                  className={`inline-flex h-9 items-center gap-2 rounded-sm px-4 font-mono text-xs font-bold uppercase tracking-wider ${
                    activeTab === "departments" ? "bg-fg text-bg" : "text-muted hover:text-fg"
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Departments ({activeCommittee.departments.length})
                </button>
              </div>

              {/* TAB 1: ORG CHART */}
              {activeTab === "org" ? (
                <div className="space-y-8">
                  {/* Top Leadership Tier: Chairperson & Director */}
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="border-2 border-fg bg-fg p-5 rounded-card text-bg shadow-[4px_4px_0px_var(--accent)]">
                      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent">
                        Chairperson
                      </p>
                      {chairpersons.length === 0 ? (
                        <p className="mt-2 font-mono text-xs opacity-70">Not assigned yet</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5">
                          {chairpersons.map((m) => (
                            <li key={m.id}>
                              <p className="font-display text-2xl font-bold">{m.full_name}</p>
                              <p className="font-mono text-xs opacity-75">
                                {m.display_role} · {m.email}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="border-2 border-fg bg-surface p-5 rounded-card shadow-[4px_4px_0px_var(--fg)]">
                      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted">
                        Director
                      </p>
                      {directors.length === 0 ? (
                        <p className="mt-2 font-mono text-xs text-muted">Not assigned yet</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5">
                          {directors.map((m) => (
                            <li key={m.id}>
                              <p className="font-display text-2xl font-bold text-fg">
                                {m.full_name}
                              </p>
                              <p className="font-mono text-xs text-muted">
                                {m.display_role} · {m.email}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* VCP Columns with Overseen Departments */}
                  {vcps.length > 0 ? (
                    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                      {vcps.map((vcp) => {
                        const overseenDepts = vcp.department_ids
                          .map((id) => deptById[id])
                          .filter((d): d is Department => Boolean(d));

                        return (
                          <div
                            key={vcp.id}
                            className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
                          >
                            <div className="border-b border-fg bg-bg px-5 py-4">
                              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-accent">
                                {vcp.position_title || "VCP"}
                              </p>
                              <p className="mt-1 font-display text-xl font-bold text-fg">
                                {vcp.full_name}
                              </p>
                              <p className="font-mono text-[11px] text-muted">{vcp.email}</p>
                            </div>

                            <ul className="divide-y divide-line p-4 space-y-3">
                              {overseenDepts.map((dept) => {
                                const heads = activeCommittee.members.filter(
                                  (m) => m.rank === "head" && m.department_ids.includes(dept.id)
                                );
                                const members = activeCommittee.members.filter(
                                  (m) => m.rank === "member" && m.department_ids.includes(dept.id)
                                );
                                return (
                                  <li key={dept.id} className="pt-3 first:pt-0">
                                    <div className="flex items-center justify-between gap-2">
                                      <p className="font-mono text-xs font-bold uppercase tracking-wider text-fg">
                                        {dept.name}
                                      </p>
                                      <span className="font-mono text-[10px] text-muted tabular-nums">
                                        {heads.length}H · {members.length}M
                                      </span>
                                    </div>
                                    <p className="mt-1 text-xs text-muted">
                                      <strong className="text-fg">Heads:</strong>{" "}
                                      {heads.length > 0
                                        ? heads.map((h) => h.full_name).join(", ")
                                        : "Unassigned"}
                                    </p>
                                    {members.length > 0 ? (
                                      <p className="mt-0.5 text-xs text-muted">
                                        Members: {members.map((m) => m.full_name).join(", ")}
                                      </p>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* Remaining Departments Without a VCP Yet */}
                  {unassignedDepts.length > 0 ? (
                    <div className="border border-line bg-surface p-5 rounded-card">
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                        Departments Awaiting VCP Assignment ({unassignedDepts.length})
                      </p>
                      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {unassignedDepts.map((dept) => {
                          const heads = activeCommittee.members.filter(
                            (m) => m.rank === "head" && m.department_ids.includes(dept.id)
                          );
                          const members = activeCommittee.members.filter(
                            (m) => m.rank === "member" && m.department_ids.includes(dept.id)
                          );
                          return (
                            <div
                              key={dept.id}
                              className="rounded-card border border-line bg-bg p-3.5"
                            >
                              <p className="font-mono text-xs font-bold uppercase tracking-wider text-fg">
                                {dept.name}
                              </p>
                              <p className="mt-1 text-xs text-muted">
                                Heads:{" "}
                                {heads.length > 0
                                  ? heads.map((h) => h.full_name).join(", ")
                                  : "—"}
                              </p>
                              <p className="mt-0.5 font-mono text-[10px] text-muted tabular-nums">
                                {members.length} member(s)
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* TAB 2: ROSTER & INVITES */}
              {activeTab === "roster" ? (
                <div className="space-y-8">
                  {/* Invite Composer (Only for actors with invite authority) */}
                  {activeCommittee.my_role.invitable_ranks.length > 0 ? (
                    <form
                      onSubmit={handleSendInvite}
                      className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
                    >
                      <div className="flex items-center justify-between border-b border-line px-6 py-4">
                        <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                          <UserPlus className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                          Invite Committee Member via Email Link
                        </span>
                        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                          7-Day Single-Use Link
                        </span>
                      </div>

                      <div className="grid gap-4 p-6 sm:grid-cols-12">
                        <div className="sm:col-span-5">
                          <label
                            htmlFor="inv-email"
                            className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                          >
                            Student Email
                          </label>
                          <input
                            id="inv-email"
                            type="email"
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            placeholder="student@campus.edu"
                            required
                            className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label
                            htmlFor="inv-rank"
                            className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                          >
                            Position Rank
                          </label>
                          <select
                            id="inv-rank"
                            value={inviteRank}
                            onChange={(e) => {
                              setInviteRank(e.target.value as CommitteeRank);
                              setInviteDeptIds([]);
                            }}
                            className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3 font-mono text-xs font-semibold text-fg focus:border-fg"
                          >
                            {activeCommittee.my_role.invitable_ranks.map((r) => (
                              <option key={r} value={r}>
                                {RANK_LABELS[r]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-4">
                          <label
                            htmlFor="inv-title"
                            className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                          >
                            Custom Title (Optional)
                          </label>
                          <input
                            id="inv-title"
                            type="text"
                            maxLength={100}
                            value={inviteTitle}
                            onChange={(e) => setInviteTitle(e.target.value)}
                            placeholder={
                              inviteRank === "vcp"
                                ? "e.g. VCP Operations"
                                : inviteRank === "head"
                                  ? "e.g. Security Head"
                                  : "Optional display title"
                            }
                            className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                          />
                        </div>

                        {inviteRank !== "chairperson" && inviteRank !== "director" ? (
                          <div className="sm:col-span-12">
                            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
                              {inviteRank === "vcp"
                                ? "Assign Overseen Departments (select 1 or more)"
                                : "Assign Department (select 1)"}
                            </p>

                            {invitableDepts.length === 0 ? (
                              <p className="mt-2 font-mono text-xs text-accent">
                                Add departments first in the Departments tab before inviting VCPs,
                                Heads, or Members.
                              </p>
                            ) : (
                              <div className="mt-2 flex flex-wrap gap-2">
                                {invitableDepts.map((dept) => {
                                  const selected = inviteDeptIds.includes(dept.id);
                                  return (
                                    <button
                                      key={dept.id}
                                      type="button"
                                      onClick={() => {
                                        if (inviteRank === "vcp") {
                                          setInviteDeptIds((prev) =>
                                            prev.includes(dept.id)
                                              ? prev.filter((id) => id !== dept.id)
                                              : [...prev, dept.id]
                                          );
                                        } else {
                                          setInviteDeptIds([dept.id]);
                                        }
                                      }}
                                      className={`h-9 rounded-card border px-3 font-mono text-xs font-semibold transition-colors ${
                                        selected
                                          ? "border-fg bg-fg text-bg"
                                          : "border-line bg-bg text-fg hover:border-fg"
                                      }`}
                                    >
                                      {dept.name}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ) : null}

                        <div className="flex justify-end sm:col-span-12">
                          <button
                            type="submit"
                            disabled={inviteBusy}
                            className="inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-60"
                          >
                            <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
                            {inviteBusy ? "Sending Invite…" : "Send Invite Link"}
                          </button>
                        </div>
                      </div>
                    </form>
                  ) : null}

                  {/* Active Roster Table */}
                  <div className="overflow-x-auto border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]">
                    <div className="border-b border-line px-5 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                      Active Committee Roster ({activeCommittee.members.length})
                    </div>
                    {activeCommittee.members.length === 0 ? (
                      <p className="p-6 font-mono text-xs text-muted">
                        No members have accepted invitations yet.
                      </p>
                    ) : (
                      <table className="w-full min-w-[680px] border-collapse text-left">
                        <thead>
                          <tr className="border-b border-line bg-bg font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                            <th className="px-5 py-3">Member</th>
                            <th className="px-5 py-3">Rank / Position</th>
                            <th className="px-5 py-3">Departments</th>
                            <th className="px-5 py-3">Joined</th>
                            <th className="px-5 py-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line text-sm">
                          {activeCommittee.members.map((m) => (
                            <tr key={m.id} className="hover:bg-bg/50">
                              <td className="px-5 py-4">
                                <p className="font-display font-bold text-fg">{m.full_name}</p>
                                <p className="font-mono text-xs text-muted">
                                  {m.email}
                                  {m.roll_number ? ` · ${m.roll_number}` : ""}
                                </p>
                              </td>
                              <td className="px-5 py-4">
                                <span className="inline-block border border-fg px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-fg">
                                  {m.rank}
                                </span>
                                <p className="mt-1 text-xs text-muted">{m.display_role}</p>
                              </td>
                              <td className="px-5 py-4 font-mono text-xs text-fg">
                                {m.department_ids.length > 0
                                  ? m.department_ids
                                      .map((id) => deptById[id]?.name ?? "Dept")
                                      .join(", ")
                                  : "Committee-Wide"}
                              </td>
                              <td className="px-5 py-4 font-mono text-xs tabular-nums text-muted">
                                {formatDate(m.joined_at)}
                              </td>
                              <td className="px-5 py-4 text-right">
                                {canRemoveMember(m) ? (
                                  <button
                                    type="button"
                                    disabled={actionBusyId === m.id}
                                    onClick={() => void handleRemoveMember(m)}
                                    className="inline-flex h-8 items-center gap-1 rounded-card border border-line px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted hover:border-accent hover:text-accent disabled:opacity-50"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Remove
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

                  {/* Pending Invites Table */}
                  {activeCommittee.my_role.invitable_ranks.length > 0 ? (
                    <div className="overflow-x-auto border border-fg bg-surface rounded-card">
                      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                        <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                          <Mail className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                          Pending Invitations ({activeCommittee.pending_invites.length})
                        </span>
                      </div>

                      {activeCommittee.pending_invites.length === 0 ? (
                        <p className="p-6 font-mono text-xs text-muted">
                          No pending invitations.
                        </p>
                      ) : (
                        <ul className="divide-y divide-line">
                          {activeCommittee.pending_invites.map((inv) => (
                            <li
                              key={inv.id}
                              className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs"
                            >
                              <div>
                                <p className="font-mono font-bold text-fg">{inv.email}</p>
                                <p className="mt-0.5 text-muted">
                                  {inv.position_title || RANK_LABELS[inv.rank]} ·{" "}
                                  {inv.department_ids.length > 0
                                    ? inv.department_ids
                                        .map((id) => deptById[id]?.name ?? "Dept")
                                        .join(", ")
                                    : "Committee-Wide"}{" "}
                                  · Expires {formatDate(inv.expires_at)}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={actionBusyId === inv.id}
                                  onClick={() => void handleInviteAction(inv.id, "resend")}
                                  className="inline-flex h-8 items-center gap-1 rounded-card border border-fg bg-bg px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg disabled:opacity-50"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  Resend
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusyId === inv.id}
                                  onClick={() => void handleInviteAction(inv.id, "revoke")}
                                  className="inline-flex h-8 items-center gap-1 rounded-card border border-accent px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-accent hover:bg-accent hover:text-accent-fg disabled:opacity-50"
                                >
                                  <X className="h-3 w-3" />
                                  Revoke
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* TAB 3: DEPARTMENTS */}
              {activeTab === "departments" ? (
                <div className="space-y-6">
                  {activeCommittee.my_role.can_manage_departments ? (
                    <form
                      onSubmit={handleAddDepartment}
                      className="flex flex-col gap-3 border border-fg bg-surface p-5 rounded-card shadow-[4px_4px_0px_var(--fg)] sm:flex-row"
                    >
                      <input
                        value={deptNameInput}
                        onChange={(e) => setDeptNameInput(e.target.value)}
                        placeholder="Add new department (e.g. Technicals, Security, PR)…"
                        maxLength={100}
                        required
                        className="h-11 flex-1 rounded-card border border-line bg-bg px-4 text-sm text-fg focus:border-fg"
                      />
                      <button
                        type="submit"
                        disabled={deptBusy === "add"}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-card border border-fg bg-accent px-5 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-60"
                      >
                        <Plus className="h-4 w-4" />
                        {deptBusy === "add" ? "Adding…" : "Add Department"}
                      </button>
                    </form>
                  ) : null}

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {activeCommittee.departments.map((dept) => {
                      const deptMembers = activeCommittee.members.filter((m) =>
                        m.department_ids.includes(dept.id)
                      );
                      return (
                        <div
                          key={dept.id}
                          className="flex flex-col justify-between border border-fg bg-surface p-5 rounded-card shadow-[3px_3px_0px_var(--fg)]"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="font-display text-xl font-bold text-fg">
                                {dept.name}
                              </h3>
                              {activeCommittee.my_role.can_manage_departments ? (
                                <button
                                  type="button"
                                  disabled={deptBusy === dept.id}
                                  onClick={() => void handleDeleteDepartment(dept.id, dept.name)}
                                  aria-label={`Delete ${dept.name}`}
                                  className="text-muted hover:text-accent disabled:opacity-40"
                                >
                                  <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                                </button>
                              ) : null}
                            </div>
                            <p className="mt-1 font-mono text-[11px] uppercase tracking-wider text-muted tabular-nums">
                              {deptMembers.length} assigned
                            </p>
                          </div>

                          {deptMembers.length > 0 ? (
                            <ul className="mt-4 space-y-1 border-t border-dashed border-line pt-3 text-xs text-muted">
                              {deptMembers.map((m) => (
                                <li key={m.id} className="flex items-center justify-between gap-2">
                                  <span className="truncate text-fg">{m.full_name}</span>
                                  <span className="shrink-0 font-mono text-[10px] uppercase text-accent">
                                    {m.rank}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}