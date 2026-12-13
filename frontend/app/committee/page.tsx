"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  FolderTree,
  KeyRound,
  LayoutGrid,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { CommitteeDiagram } from "../../components/CommitteeDiagram";
import { DepartmentSchedulesPanel } from "../../components/DepartmentSchedulesPanel";
import { PRBlacklistPanel } from "../../components/PRBlacklistPanel";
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
  must_change_password?: boolean;
  onboarding_status?: "pending" | "onboarded";
  last_seen_at?: string | null;
  is_online?: boolean;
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
  organizer_is_online?: boolean;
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

type ShareCredentials = {
  committeeName: string;
  memberName: string;
  memberEmail: string;
  roleLabel: string;
  departmentNames: string[];
  tempPassword: string | null;
  accountCreated: boolean;
  loginUrl: string;
};

type DeskTab = "org" | "schedules" | "blacklist" | "roster" | "departments";
type OrgViewMode = "diagram" | "cards";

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
  const [orgView, setOrgView] = useState<OrgViewMode>("diagram");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState("");
  const [notice, setNotice] = useState("");
  const [shareCard, setShareCard] = useState<ShareCredentials | null>(null);
  const [copiedTag, setCopiedTag] = useState<"" | "bundle" | "link" | "pass">("");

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

  // Add Pre-Seeded Member Form
  const [memberName, setMemberName] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRoll, setMemberRoll] = useState("");
  const [inviteRank, setInviteRank] = useState<CommitteeRank>("member");
  const [inviteTitle, setInviteTitle] = useState("");
  const [inviteDeptIds, setInviteDeptIds] = useState<string[]>([]);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState("");

  const inFlightRef = useRef(false);
  const shareCardRef = useRef<HTMLDivElement | null>(null);
  const mustChangePassword = Boolean(user?.must_change_password);

  useEffect(() => {
    document.title = "Committee OS · UniTik";
  }, []);

  const loadCommittees = useCallback(async (silent = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;

    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
      setPageError("");
    }
    try {
      const res = await api<{ ok: true; committees: Committee[] }>("/committee/list.php");
      setCommittees(res.committees);
      setActiveId((prev) => {
        if (prev && res.committees.some((c) => c.id === prev)) return prev;
        return res.committees[0]?.id ?? "";
      });
    } catch (err) {
      if (!silent) setPageError(failureMessage(err));
    } finally {
      inFlightRef.current = false;
      if (silent) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (authStatus === "authenticated" && !mustChangePassword) {
      void loadCommittees(false);
    }
  }, [authStatus, mustChangePassword, loadCommittees]);

  useEffect(() => {
    if (authStatus !== "authenticated" || mustChangePassword) return;

    const triggerSync = () => {
      if (document.visibilityState === "visible") {
        void loadCommittees(true);
      }
    };

    window.addEventListener("focus", triggerSync);
    document.addEventListener("visibilitychange", triggerSync);
    const intervalId = window.setInterval(triggerSync, 15000);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("unitik-sync");
      channel.onmessage = () => {
        void loadCommittees(true);
      };
    }

    return () => {
      window.removeEventListener("focus", triggerSync);
      document.removeEventListener("visibilitychange", triggerSync);
      window.clearInterval(intervalId);
      channel?.close();
    };
  }, [authStatus, mustChangePassword, loadCommittees]);

  const activeCommittee = useMemo(
    () => committees.find((c) => c.id === activeId) ?? committees[0] ?? null,
    [committees, activeId]
  );

  useEffect(() => {
    if (!activeCommittee) return;
    const allowed = activeCommittee.my_role.invitable_ranks;
    if (allowed.length > 0 && !allowed.includes(inviteRank)) {
      setInviteRank(allowed[0]);
      setInviteDeptIds([]);
    }
  }, [activeCommittee, inviteRank]);

  function notifyOtherTabs() {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel("unitik-sync");
      ch.postMessage({ type: "committee-updated", ts: Date.now() });
      ch.close();
    }
  }

  function replaceCommittee(updated: Committee) {
    setCommittees((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    notifyOtherTabs();
  }

  function copyValue(text: string, tag: "bundle" | "link" | "pass") {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text);
    setCopiedTag(tag);
    window.setTimeout(() => {
      setCopiedTag((prev) => (prev === tag ? "" : prev));
    }, 1800);
  }

  function buildShareMessage(card: ShareCredentials): string {
    const deptPart =
      card.departmentNames.length > 0 ? ` (${card.departmentNames.join(", ")})` : "";
    const lines = [
      `UniTik Committee Access — ${card.committeeName}`,
      `Name: ${card.memberName}`,
      `Role: ${card.roleLabel}${deptPart}`,
      `Email: ${card.memberEmail}`,
      card.tempPassword
        ? `Temp Password: ${card.tempPassword}`
        : `Password: Use your existing UniTik password`,
      `Sign In: ${card.loginUrl}`,
      card.tempPassword
        ? `Note: On first login, set a strong password & your Roll Number on the Dashboard.`
        : "",
    ].filter(Boolean);
    return lines.join("\n");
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
      notifyOtherTabs();
      setNotice(
        `Committee "${res.committee.name}" created with ${res.committee.departments.length} department(s).`
      );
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

  async function handleAddMember(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeCommittee) return;

    setPageError("");
    setNotice("");
    setShareCard(null);

    const deptPayload =
      inviteRank === "chairperson" || inviteRank === "director" ? [] : inviteDeptIds;

    setInviteBusy(true);
    try {
      const res = await api<{
        ok: true;
        account_created: boolean;
        temp_password: string | null;
        member_name: string;
        member_email: string;
        role_label: string;
        department_names: string[];
        login_url: string;
        email_sent: boolean;
        committee: Committee;
      }>("/committee/invite.php", {
        method: "POST",
        body: JSON.stringify({
          committee_id: activeCommittee.id,
          full_name: memberName.trim(),
          email: memberEmail.trim().toLowerCase(),
          roll_number: memberRoll.trim().toUpperCase(),
          rank: inviteRank,
          position_title: inviteTitle.trim(),
          department_ids: deptPayload,
        }),
      });

      replaceCommittee(res.committee);
      setMemberName("");
      setMemberEmail("");
      setMemberRoll("");
      setInviteTitle("");
      setInviteDeptIds([]);

      const browserLoginUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/login?email=${encodeURIComponent(res.member_email)}`
          : res.login_url;

      setShareCard({
        committeeName: activeCommittee.name,
        memberName: res.member_name,
        memberEmail: res.member_email,
        roleLabel: res.role_label,
        departmentNames: res.department_names,
        tempPassword: res.temp_password,
        accountCreated: res.account_created,
        loginUrl: browserLoginUrl,
      });

      setNotice(
        res.temp_password
          ? `${res.member_name} added as ${res.role_label}. Share their temporary login card below.`
          : `${res.member_name} linked to ${res.role_label} using their existing UniTik pass.`
      );

      window.setTimeout(() => {
        shareCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 60);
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
        committee: Committee;
      }>("/committee/invites.php", {
        method: "POST",
        body: JSON.stringify({ invite_id: inviteId, action }),
      });
      replaceCommittee(res.committee);
      setNotice(action === "revoke" ? "Legacy invite revoked." : "Legacy invite refreshed.");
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

  const isPlanner = user?.role === "organizer" || user?.role === "admin";
  const isLoading =
    authStatus === "loading" ||
    (authStatus === "authenticated" && !mustChangePassword && loading);

  const deptById = useMemo(() => {
    const map: Record<string, Department> = {};
    for (const d of activeCommittee?.departments ?? []) {
      map[d.id] = d;
    }
    return map;
  }, [activeCommittee]);

  const canManageBlacklist = useMemo(() => {
    if (!activeCommittee) return false;
    const role = activeCommittee.my_role;
    if (role.is_owner || role.rank === "chairperson" || role.rank === "director") {
      return true;
    }
    if (role.rank === "vcp" || role.rank === "head") {
      return role.department_ids.some((id) => {
        const deptName = deptById[id]?.name ?? "";
        return /(^|\b)(pr|public\s+relations?)(\b|$)/i.test(deptName.trim());
      });
    }
    return false;
  }, [activeCommittee, deptById]);

  useEffect(() => {
    if (activeTab === "blacklist" && !canManageBlacklist) {
      setActiveTab("org");
    }
  }, [activeTab, canManageBlacklist]);

  const chairpersons = useMemo(
    () => (activeCommittee?.members ?? []).filter((m) => m.rank === "chairperson"),
    [activeCommittee]
  );
  const directors = useMemo(
    () => (activeCommittee?.members ?? []).filter((m) => m.rank === "director"),
    [activeCommittee]
  );
  const vcps = useMemo(
    () => (activeCommittee?.members ?? []).filter((m) => m.rank === "vcp"),
    [activeCommittee]
  );

  const onboardedCount = (activeCommittee?.members ?? []).filter(
    (m) => m.onboarding_status !== "pending" && !m.must_change_password
  ).length;

  const vcpCoveredDeptIds = useMemo(
    () => new Set(vcps.flatMap((v) => v.department_ids)),
    [vcps]
  );

  const otherVcpDeptIds = useMemo(() => {
    const normalizedEmail = memberEmail.trim().toLowerCase();
    return new Set(
      vcps
        .filter((v) => v.email.trim().toLowerCase() !== normalizedEmail)
        .flatMap((v) => v.department_ids)
    );
  }, [vcps, memberEmail]);

  const invitableDepts = useMemo(() => {
    if (!activeCommittee) return [];
    const role = activeCommittee.my_role;
    const baseDepts =
      role.is_owner || role.rank === "chairperson" || role.rank === "director"
        ? activeCommittee.departments
        : activeCommittee.departments.filter((d) => role.department_ids.includes(d.id));

    if (inviteRank === "vcp") {
      return baseDepts.filter((d) => !otherVcpDeptIds.has(d.id));
    }
    return baseDepts;
  }, [activeCommittee, inviteRank, otherVcpDeptIds]);

  useEffect(() => {
    const allowed = new Set(invitableDepts.map((d) => d.id));
    setInviteDeptIds((prev) => {
      const next = prev.filter((id) => allowed.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [invitableDepts]);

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
            Teachers-in-Charge manage committees and Core leads here. Added committee members view
            their department hierarchy and roster.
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

      {authStatus === "authenticated" && user !== null && mustChangePassword ? (
        <div className="mt-6 max-w-xl border-2 border-accent bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--accent)]">
          <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-accent">
            <Lock className="h-3.5 w-3.5" strokeWidth={2} />
            First-Login Setup Required
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold leading-tight tracking-tight text-fg">
            Secure your account to unlock Committee OS.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            You signed in with a temporary committee password. Set your own strong password and
            confirm your Campus Roll Number on the Dashboard to unlock Committee OS and the Door
            Scanner.
          </p>
          <Link
            href="/dashboard"
            className="mt-6 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)]"
          >
            Complete Setup on Dashboard
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
        </div>
      ) : null}

      {!isLoading && authStatus === "authenticated" && user !== null && !mustChangePassword ? (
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
                    ? "Create a campus committee, configure departments, and pre-seed Core leads with shareable login cards."
                    : "Your committee assignments appear here once a Teacher or Core lead adds you."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {activeCommittee ? (
                <span className="inline-flex h-11 items-center gap-2 rounded-card border border-line bg-surface px-3.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                  <RefreshCw className={`h-3 w-3 text-stamp ${refreshing ? "animate-spin" : ""}`} />
                  {refreshing ? "Syncing…" : "Live Sync"}
                </span>
              ) : null}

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
                onClick={() => setNotice("")}
                aria-label="Dismiss notice"
                className="text-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          {/* Shareable Pre-Seeded Login Card */}
          {shareCard !== null ? (
            <div
              ref={shareCardRef}
              className="border-2 border-fg bg-bg rounded-card shadow-[4px_4px_0px_var(--fg)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fg bg-fg px-5 py-3 text-bg">
                <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em]">
                  <KeyRound className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                  Shareable Member Sign-In Card
                </span>
                <button
                  type="button"
                  onClick={() => setShareCard(null)}
                  aria-label="Close share card"
                  className="text-bg/70 hover:text-bg"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-4 p-5 sm:grid-cols-12 sm:items-center">
                <div className="space-y-1.5 font-mono text-xs sm:col-span-8">
                  <p className="text-fg">
                    <span className="text-muted">MEMBER:</span>{" "}
                    <strong>{shareCard.memberName}</strong> ({shareCard.roleLabel}
                    {shareCard.departmentNames.length > 0
                      ? ` · ${shareCard.departmentNames.join(", ")}`
                      : ""}
                    )
                  </p>
                  <p className="text-fg">
                    <span className="text-muted">EMAIL:</span> {shareCard.memberEmail}
                  </p>
                  {shareCard.tempPassword ? (
                    <p className="text-fg">
                      <span className="text-muted">TEMP PASSWORD:</span>{" "}
                      <span className="rounded-sm border border-fg bg-surface px-2 py-0.5 font-bold text-accent">
                        {shareCard.tempPassword}
                      </span>
                    </p>
                  ) : (
                    <p className="text-stamp">
                      Existing UniTik account linked — member keeps their current password.
                    </p>
                  )}
                  <p className="truncate text-muted">
                    <span className="text-muted">SIGN-IN LINK:</span>{" "}
                    <span className="text-fg">{shareCard.loginUrl}</span>
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 sm:col-span-4 sm:justify-end">
                  <button
                    type="button"
                    onClick={() => copyValue(buildShareMessage(shareCard), "bundle")}
                    className="inline-flex h-10 items-center gap-1.5 rounded-card border border-fg bg-accent px-3.5 font-mono text-[11px] font-bold uppercase tracking-wider text-accent-fg shadow-[2px_2px_0px_var(--fg)]"
                  >
                    {copiedTag === "bundle" ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedTag === "bundle" ? "Copied Details!" : "Copy Share Text"}
                  </button>

                  <button
                    type="button"
                    onClick={() => copyValue(shareCard.loginUrl, "link")}
                    className="inline-flex h-10 items-center gap-1.5 rounded-card border border-fg bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
                  >
                    {copiedTag === "link" ? (
                      <Check className="h-3.5 w-3.5 text-stamp" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedTag === "link" ? "Link Copied" : "Copy Link"}
                  </button>

                  {shareCard.tempPassword ? (
                    <button
                      type="button"
                      onClick={() => copyValue(shareCard.tempPassword ?? "", "pass")}
                      className="inline-flex h-10 items-center gap-1.5 rounded-card border border-line bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:border-fg"
                    >
                      {copiedTag === "pass" ? (
                        <Check className="h-3.5 w-3.5 text-stamp" />
                      ) : (
                        <KeyRound className="h-3.5 w-3.5" />
                      )}
                      {copiedTag === "pass" ? "Copied!" : "Copy Pass"}
                    </button>
                  ) : null}
                </div>
              </div>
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

          {/* Create New Committee Form */}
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

          {/* Committee Switcher */}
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

          {activeCommittee === null ? (
            <div className="border border-dashed border-line bg-surface p-10 rounded-card text-center">
              <Building2 className="mx-auto h-8 w-8 text-muted" strokeWidth={1.5} />
              <p className="mt-3 font-mono text-xs uppercase tracking-[0.18em] text-muted">
                No Active Committees Yet
              </p>
              <p className="mt-2 text-sm text-muted">
                {isPlanner
                  ? 'Click "New Committee" above to initialize your committee hierarchy and departments.'
                  : "You haven't been added to a committee yet."}
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {/* Committee Summary Strip */}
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
                    Onboarded
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-fg">
                    {onboardedCount} / {activeCommittee.members.length}
                  </p>
                </div>
              </div>

              {/* Section Tabs + Cards|Diagram Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3">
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
                    aria-selected={activeTab === "schedules"}
                    onClick={() => setActiveTab("schedules")}
                    className={`inline-flex h-9 items-center gap-2 rounded-sm px-4 font-mono text-xs font-bold uppercase tracking-wider ${
                      activeTab === "schedules" ? "bg-fg text-bg" : "text-muted hover:text-fg"
                    }`}
                  >
                    <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Schedules
                  </button>
                  {canManageBlacklist ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "blacklist"}
                      onClick={() => setActiveTab("blacklist")}
                      className={`inline-flex h-9 items-center gap-2 rounded-sm px-4 font-mono text-xs font-bold uppercase tracking-wider ${
                        activeTab === "blacklist" ? "bg-fg text-bg" : "text-muted hover:text-fg"
                      }`}
                    >
                      <ShieldBan className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                      PR Blacklist
                    </button>
                  ) : null}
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
                    Roster &amp; Onboarding ({activeCommittee.members.length})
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

                {activeTab === "org" ? (
                  <div className="inline-flex border border-fg bg-surface p-1 rounded-card">
                    <button
                      type="button"
                      onClick={() => setOrgView("cards")}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-sm px-3 font-mono text-[11px] font-bold uppercase tracking-wider ${
                        orgView === "cards" ? "bg-fg text-bg" : "text-muted hover:text-fg"
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Cards
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrgView("diagram")}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-sm px-3 font-mono text-[11px] font-bold uppercase tracking-wider ${
                        orgView === "diagram" ? "bg-fg text-bg" : "text-muted hover:text-fg"
                      }`}
                    >
                      <FolderTree className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Diagram
                    </button>
                  </div>
                ) : null}
              </div>

              {/* TAB 1: ORG CHART (DIAGRAM | CARDS) */}
              {activeTab === "org" ? (
                orgView === "diagram" ? (
                  <CommitteeDiagram
                    committeeName={activeCommittee.name}
                    academicYear={activeCommittee.academic_year}
                    organizerName={activeCommittee.organizer_name}
                    organizerEmail={activeCommittee.organizer_email}
                    organizerIsOnline={activeCommittee.organizer_is_online}
                    departments={activeCommittee.departments}
                    members={activeCommittee.members}
                  />
                ) : (
                  <div className="space-y-8">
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
                )
              ) : null}

              {/* TAB 2: DEPARTMENT SCHEDULES & GEOFENCED ATTENDANCE */}
              {activeTab === "schedules" ? (
                <DepartmentSchedulesPanel
                  committeeId={activeCommittee.id}
                  departments={activeCommittee.departments}
                  members={activeCommittee.members}
                  onActivity={notifyOtherTabs}
                />
              ) : null}

              {/* TAB 3: PR COLLEGE BLACKLIST (TIC / CP / Dir / PR VCP / PR Head only) */}
              {activeTab === "blacklist" && canManageBlacklist ? (
                <PRBlacklistPanel
                  committeeId={activeCommittee.id}
                  onActivity={notifyOtherTabs}
                />
              ) : null}

              {/* TAB 4: ROSTER & ONBOARDING */}
              {activeTab === "roster" ? (
                <div className="space-y-8">
                  {activeCommittee.my_role.invitable_ranks.length > 0 ? (
                    <form
                      onSubmit={handleAddMember}
                      className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-6 py-4">
                        <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                          <UserPlus className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                          Add Committee Member (Instant Pre-Seeded Account)
                        </span>
                        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                          No SMTP Required · Shareable Sign-In Card
                        </span>
                      </div>

                      <div className="grid gap-4 p-6 sm:grid-cols-12">
                        <div className="sm:col-span-4">
                          <label
                            htmlFor="add-name"
                            className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                          >
                            Member Full Name
                          </label>
                          <input
                            id="add-name"
                            type="text"
                            maxLength={100}
                            value={memberName}
                            onChange={(e) => setMemberName(e.target.value)}
                            placeholder="e.g. Aarav Sharma"
                            required
                            className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                          />
                        </div>

                        <div className="sm:col-span-5">
                          <label
                            htmlFor="add-email"
                            className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                          >
                            Student Email
                          </label>
                          <input
                            id="add-email"
                            type="email"
                            value={memberEmail}
                            onChange={(e) => setMemberEmail(e.target.value)}
                            placeholder="student@campus.edu"
                            required
                            className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label
                            htmlFor="add-roll"
                            className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                          >
                            Roll No. (Optional)
                          </label>
                          <input
                            id="add-roll"
                            type="text"
                            maxLength={50}
                            value={memberRoll}
                            onChange={(e) => setMemberRoll(e.target.value.toUpperCase())}
                            placeholder="Member fills on login"
                            className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs uppercase text-fg placeholder:normal-case focus:border-fg"
                          />
                        </div>

                        <div className="sm:col-span-5">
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

                        <div className="sm:col-span-7">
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
                                  ? "e.g. Technicals Head"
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
                                {inviteRank === "vcp" && activeCommittee.departments.length > 0
                                  ? "All departments are already assigned to active VCPs. Remove or edit an existing VCP to free up departments."
                                  : "Add departments first in the Departments tab before adding VCPs, Heads, or Members."}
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

                        <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-12">
                          <p className="font-mono text-[11px] text-muted">
                            Generates a temporary password (e.g. <strong>Aara@4829</strong>) &amp;
                            shareable login link. Live Online/Offline status is tracked in the
                            Dependency Graph.
                          </p>
                          <button
                            type="submit"
                            disabled={inviteBusy}
                            className="inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-60"
                          >
                            <UserPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                            {inviteBusy ? "Adding Member…" : "Add & Generate Login"}
                          </button>
                        </div>
                      </div>
                    </form>
                  ) : null}

                  {/* Active Roster Table */}
                  <div className="overflow-x-auto border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]">
                    <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                        Active Committee Roster ({activeCommittee.members.length})
                      </span>
                      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                        {onboardedCount} Onboarded · {activeCommittee.members.length - onboardedCount}{" "}
                        Pending
                      </span>
                    </div>

                    {activeCommittee.members.length === 0 ? (
                      <p className="p-6 font-mono text-xs text-muted">
                        No members added yet. Use the form above to add your Core leads and Heads.
                      </p>
                    ) : (
                      <table className="w-full min-w-[720px] border-collapse text-left">
                        <thead>
                          <tr className="border-b border-line bg-bg font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                            <th className="px-5 py-3">Member</th>
                            <th className="px-5 py-3">Rank / Position</th>
                            <th className="px-5 py-3">Departments</th>
                            <th className="px-5 py-3">Onboarding</th>
                            <th className="px-5 py-3">Joined</th>
                            <th className="px-5 py-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line text-sm">
                          {activeCommittee.members.map((m) => {
                            const isPending =
                              m.onboarding_status === "pending" || Boolean(m.must_change_password);
                            return (
                              <tr key={m.id} className="hover:bg-bg/50">
                                <td className="px-5 py-4">
                                  <p className="font-display font-bold text-fg">{m.full_name}</p>
                                  <p className="font-mono text-xs text-muted">
                                    {m.email}
                                    {m.roll_number ? ` · ${m.roll_number}` : " · Roll pending"}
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
                                <td className="px-5 py-4">
                                  <span
                                    className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                                      isPending
                                        ? "border-accent text-accent"
                                        : "border-stamp text-stamp"
                                    }`}
                                  >
                                    {isPending ? "Pending First Login" : "Onboarded"}
                                  </span>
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
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Legacy Token Invites */}
                  {activeCommittee.my_role.invitable_ranks.length > 0 &&
                  activeCommittee.pending_invites.length > 0 ? (
                    <div className="overflow-x-auto border border-fg bg-surface rounded-card">
                      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                        <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                          <Mail className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                          Legacy Invite Links ({activeCommittee.pending_invites.length})
                        </span>
                      </div>

                      <ul className="divide-y divide-line">
                        {activeCommittee.pending_invites.map((inv) => (
                          <li
                            key={inv.id}
                            className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs"
                          >
                            <div>
                              <p className="font-mono font-bold text-fg">{inv.email}</p>
                              <p className="mt-0.5 text-muted">
                                {inv.position_title || RANK_LABELS[inv.rank]} · Expires{" "}
                                {formatDate(inv.expires_at)}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={actionBusyId === inv.id}
                              onClick={() => void handleInviteAction(inv.id, "revoke")}
                              className="inline-flex h-8 items-center gap-1 rounded-card border border-accent px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-accent hover:bg-accent hover:text-accent-fg disabled:opacity-50"
                            >
                              <X className="h-3 w-3" />
                              Revoke
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* TAB 5: DEPARTMENTS */}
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