"use client";

import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  FolderTree,
  Hash,
  Mail,
  Maximize2,
  ShieldCheck,
  UserRound,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export type DiagramDepartment = {
  id: string;
  name: string;
  description: string | null;
};

export type DiagramMember = {
  id: string;
  student_id: string;
  full_name: string;
  email: string;
  roll_number: string | null;
  must_change_password?: boolean;
  onboarding_status?: "pending" | "onboarded";
  last_seen_at?: string | null;
  is_online?: boolean;
  rank: "chairperson" | "director" | "vcp" | "head" | "member";
  position_title: string | null;
  display_role: string;
  department_ids: string[];
};

type CommitteeDiagramProps = {
  committeeName: string;
  academicYear: string;
  organizerName: string;
  organizerEmail: string;
  organizerIsOnline?: boolean;
  departments: DiagramDepartment[];
  members: DiagramMember[];
};

type DiagramFilter = "all" | "assigned" | "online";

function formatSeen(value: string | null | undefined, isOnline?: boolean): string {
  if (isOnline) return "Active now";
  if (!value) return "Never signed in";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Offline";
  return `Last seen ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

function sanitizeMermaid(text: string): string {
  return text.replace(/["[\](){}]/g, "").trim();
}

export function CommitteeDiagram({
  committeeName,
  academicYear,
  organizerName,
  organizerEmail,
  organizerIsOnline,
  departments,
  members,
}: CommitteeDiagramProps) {
  const [zoom, setZoom] = useState(1);
  const [filter, setFilter] = useState<DiagramFilter>("all");
  const [selected, setSelected] = useState<DiagramMember | null>(null);
  const [copiedMermaid, setCopiedMermaid] = useState(false);

  const deptById = useMemo(() => {
    const map: Record<string, DiagramDepartment> = {};
    for (const d of departments) map[d.id] = d;
    return map;
  }, [departments]);

  const filteredMembers = useMemo(() => {
    if (filter === "online") return members.filter((m) => Boolean(m.is_online));
    return members;
  }, [members, filter]);

  const chairpersons = filteredMembers.filter((m) => m.rank === "chairperson");
  const directors = filteredMembers.filter((m) => m.rank === "director");
  const vcps = filteredMembers.filter((m) => m.rank === "vcp");

  const vcpCoveredIds = useMemo(
    () => new Set(members.filter((m) => m.rank === "vcp").flatMap((v) => v.department_ids)),
    [members]
  );

  const directDepts = useMemo(() => {
    return departments.filter((d) => {
      if (vcpCoveredIds.has(d.id)) return false;
      const people = filteredMembers.filter(
        (m) => (m.rank === "head" || m.rank === "member") && m.department_ids.includes(d.id)
      );
      if (filter === "assigned" || filter === "online") return people.length > 0;
      return true;
    });
  }, [departments, vcpCoveredIds, filteredMembers, filter]);

  const onlineCount = members.filter((m) => Boolean(m.is_online)).length;
  const offlineCount = members.length - onlineCount;

  function buildMermaidSource(): string {
    const lines: string[] = [
      "graph TD",
      `  ROOT["${sanitizeMermaid(committeeName)} (${sanitizeMermaid(academicYear)})\\nTIC: ${sanitizeMermaid(organizerName)}"]`,
    ];

    const execs = [...members.filter((m) => m.rank === "chairperson" || m.rank === "director")];
    for (const ex of execs) {
      const id = `M_${ex.id.slice(0, 8)}`;
      const status = ex.is_online ? "ONLINE" : "OFFLINE";
      lines.push(
        `  ${id}["${sanitizeMermaid(ex.display_role)}: ${sanitizeMermaid(ex.full_name)} (${status})"]`
      );
      lines.push(`  ROOT --> ${id}`);
    }

    const parentAnchor = execs.length > 0 ? `M_${execs[0].id.slice(0, 8)}` : "ROOT";

    for (const vcp of members.filter((m) => m.rank === "vcp")) {
      const vid = `V_${vcp.id.slice(0, 8)}`;
      const status = vcp.is_online ? "ONLINE" : "OFFLINE";
      lines.push(
        `  ${vid}["VCP: ${sanitizeMermaid(vcp.full_name)} (${status})"]`
      );
      lines.push(`  ${parentAnchor} --> ${vid}`);
      for (const did of vcp.department_ids) {
        const dept = deptById[did];
        if (!dept) continue;
        const dNode = `D_${dept.id.slice(0, 8)}`;
        lines.push(`  ${dNode}["${sanitizeMermaid(dept.name)}/"]`);
        lines.push(`  ${vid} --> ${dNode}`);
      }
    }

    for (const dept of departments) {
      const dNode = `D_${dept.id.slice(0, 8)}`;
      if (!vcpCoveredIds.has(dept.id)) {
        lines.push(`  ${dNode}["${sanitizeMermaid(dept.name)}/"]`);
        lines.push(`  ${parentAnchor} --> ${dNode}`);
      }
      const deptStaff = members.filter(
        (m) => (m.rank === "head" || m.rank === "member") && m.department_ids.includes(dept.id)
      );
      for (const person of deptStaff) {
        const pid = `M_${person.id.slice(0, 8)}`;
        const tag = person.rank === "head" ? "HEAD" : "MEM";
        const status = person.is_online ? "ONLINE" : "OFFLINE";
        lines.push(
          `  ${pid}["${tag}: ${sanitizeMermaid(person.full_name)} (${status})"]`
        );
        lines.push(`  ${dNode} --> ${pid}`);
      }
    }

    return lines.join("\n");
  }

  function copyMermaid() {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(buildMermaidSource());
    setCopiedMermaid(true);
    window.setTimeout(() => setCopiedMermaid(false), 1800);
  }

  function renderPersonChip(person: DiagramMember, prefix: string) {
    const isSelected = selected?.id === person.id;
    const isPending = person.onboarding_status === "pending" || Boolean(person.must_change_password);

    return (
      <button
        key={person.id}
        type="button"
        onClick={() => setSelected(isSelected ? null : person)}
        className={`flex w-full items-center justify-between gap-2 rounded-sm border px-2.5 py-1.5 text-left transition-colors ${
          isSelected
            ? "border-accent bg-accent/10 text-fg"
            : "border-line bg-surface hover:border-fg"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              person.is_online
                ? "bg-stamp shadow-[0_0_0_3px_rgba(21,128,61,0.18)]"
                : "bg-muted/40"
            }`}
            title={person.is_online ? "Online" : "Offline"}
          />
          <span className="truncate font-mono text-[10px] font-bold uppercase text-muted">
            {prefix}
          </span>
          <span className="truncate text-xs font-semibold text-fg">{person.full_name}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isPending ? (
            <span className="font-mono text-[9px] font-bold uppercase text-accent">Pending</span>
          ) : null}
          <span
            className={`font-mono text-[9px] font-bold uppercase ${
              person.is_online ? "text-stamp" : "text-muted"
            }`}
          >
            {person.is_online ? "Online" : "Offline"}
          </span>
        </div>
      </button>
    );
  }

  function renderDeptBranch(dept: DiagramDepartment) {
    const heads = filteredMembers.filter(
      (m) => m.rank === "head" && m.department_ids.includes(dept.id)
    );
    const staff = filteredMembers.filter(
      (m) => m.rank === "member" && m.department_ids.includes(dept.id)
    );
    const total = heads.length + staff.length;
    const deptOnline = [...heads, ...staff].filter((m) => Boolean(m.is_online)).length;

    return (
      <div key={dept.id} className="relative pl-5">
        {/* Horizontal elbow wire from parent vertical rail */}
        <span
          aria-hidden="true"
          className="absolute left-0 top-4 h-0.5 w-5 bg-fg"
        />
        <div className="rounded-card border border-fg bg-bg p-3 shadow-[2px_2px_0px_var(--fg)]">
          <div className="flex items-center justify-between gap-2 border-b border-dashed border-line pb-2">
            <span className="truncate font-mono text-xs font-bold uppercase tracking-wider text-fg">
              {dept.name}/
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
              {deptOnline > 0 ? (
                <span className="inline-flex items-center gap-1 font-bold text-stamp">
                  <span className="h-1.5 w-1.5 rounded-full bg-stamp" />
                  {deptOnline}
                </span>
              ) : null}
              <span className="text-muted">({total})</span>
            </span>
          </div>

          {total === 0 ? (
            <p className="mt-2 font-mono text-[10px] italic text-muted">
              └── unassigned directory
            </p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {heads.map((h) => renderPersonChip(h, "HEAD"))}
              {staff.map((m) => renderPersonChip(m, "MEM"))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* GitDiagram-style Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-fg bg-surface px-4 py-3 rounded-card shadow-[3px_3px_0px_var(--fg)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-fg">
            <FolderTree className="h-4 w-4 text-accent" strokeWidth={1.75} />
            Dependency Graph
          </span>

          <span className="inline-flex items-center gap-1.5 rounded-sm border border-stamp/40 bg-stamp/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-stamp tabular-nums">
            <span className="h-2 w-2 rounded-full bg-stamp" />
            {onlineCount} Online
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-sm border border-line bg-bg px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted tabular-nums">
            <span className="h-2 w-2 rounded-full bg-muted/40" />
            {offlineCount} Offline
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Filter Switcher */}
          <div className="inline-flex rounded-sm border border-line bg-bg p-0.5 font-mono text-[10px] font-bold uppercase">
            {(["all", "assigned", "online"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilter(mode)}
                className={`rounded-sm px-2.5 py-1 transition-colors ${
                  filter === mode ? "bg-fg text-bg" : "text-muted hover:text-fg"
                }`}
              >
                {mode === "all" ? "All Depts" : mode === "assigned" ? "Assigned" : "Online Only"}
              </button>
            ))}
          </div>

          {/* Zoom Controls */}
          <div className="inline-flex items-center rounded-sm border border-line bg-bg">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.1).toFixed(2))))}
              aria-label="Zoom out"
              className="p-1.5 text-muted hover:text-fg"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="px-1.5 font-mono text-[10px] font-bold tabular-nums text-fg">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))}
              aria-label="Zoom in"
              className="p-1.5 text-muted hover:text-fg"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Reset zoom"
              className="border-l border-line p-1.5 text-muted hover:text-fg"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={copyMermaid}
            className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-fg bg-bg px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
          >
            {copiedMermaid ? (
              <Check className="h-3.5 w-3.5 text-stamp" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedMermaid ? "Mermaid Copied" : "Copy Mermaid"}
          </button>
        </div>
      </div>

      {/* Interactive Dotted Blueprint Canvas */}
      <div
        className="relative overflow-x-auto border-2 border-fg bg-bg p-6 md:p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]"
        style={{
          backgroundImage: "radial-gradient(var(--line) 1px, transparent 1px)",
          backgroundSize: "18px 18px",
        }}
      >
        <div
          className="mx-auto min-w-[680px] origin-top transition-transform duration-150"
          style={{ transform: `scale(${zoom})` }}
        >
          {/* TIER 0: ROOT COMMITTEE NODE */}
          <div className="flex flex-col items-center">
            <div className="w-full max-w-md border-2 border-fg bg-fg px-6 py-4 text-bg rounded-card shadow-[4px_4px_0px_var(--accent)]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-accent">
                  ROOT · {academicYear}
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      organizerIsOnline ? "bg-stamp" : "bg-bg/40"
                    }`}
                  />
                  {organizerIsOnline ? "TIC Online" : "TIC Offline"}
                </span>
              </div>
              <p className="mt-1 font-display text-2xl font-bold">{committeeName}/</p>
              <p className="mt-0.5 font-mono text-xs opacity-75">
                Teacher-in-Charge: {organizerName} ({organizerEmail})
              </p>
            </div>

            {/* Connector Spine Down */}
            <div className="h-7 w-0.5 bg-fg" />
          </div>

          {/* TIER 1: EXECUTIVE CORE (CHAIRPERSON & DIRECTOR) */}
          <div className="relative mx-auto max-w-3xl">
            <div className="mx-auto h-0.5 w-1/2 bg-fg" />
            <div className="grid grid-cols-2 gap-6">
              {/* Chairperson Branch */}
              <div className="flex flex-col items-center">
                <div className="h-5 w-0.5 bg-fg" />
                <div className="w-full border-2 border-fg bg-surface p-4 rounded-card shadow-[3px_3px_0px_var(--fg)]">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-accent">
                    Chairperson/
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {chairpersons.length === 0 ? (
                      <p className="font-mono text-[11px] italic text-muted">
                        └── awaiting assignment
                      </p>
                    ) : (
                      chairpersons.map((m) => renderPersonChip(m, "CP"))
                    )}
                  </div>
                </div>
              </div>

              {/* Director Branch */}
              <div className="flex flex-col items-center">
                <div className="h-5 w-0.5 bg-fg" />
                <div className="w-full border-2 border-fg bg-surface p-4 rounded-card shadow-[3px_3px_0px_var(--fg)]">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted">
                    Director/
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {directors.length === 0 ? (
                      <p className="font-mono text-[11px] italic text-muted">
                        └── awaiting assignment
                      </p>
                    ) : (
                      directors.map((m) => renderPersonChip(m, "DIR"))
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Connector Down to VCP & Departments Bus */}
            <div className="mx-auto h-8 w-0.5 bg-fg" />
          </div>

          {/* TIER 2 & 3: VCP SUBTREES + DIRECT DEPARTMENTS */}
          <div className="border-t-2 border-fg pt-6">
            {vcps.length > 0 ? (
              <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {vcps.map((vcp) => {
                  const overseenDepts = vcp.department_ids
                    .map((id) => deptById[id])
                    .filter((d): d is DiagramDepartment => Boolean(d))
                    .filter((d) => {
                      if (filter === "all") return true;
                      const staff = filteredMembers.filter(
                        (m) =>
                          (m.rank === "head" || m.rank === "member") &&
                          m.department_ids.includes(d.id)
                      );
                      return staff.length > 0;
                    });

                  return (
                    <div key={vcp.id} className="flex flex-col">
                      {/* VCP Node */}
                      <div className="border-2 border-fg bg-surface p-4 rounded-card shadow-[3px_3px_0px_var(--accent)]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-accent">
                            {vcp.position_title || "VCP"}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase ${
                              vcp.is_online ? "text-stamp" : "text-muted"
                            }`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                vcp.is_online ? "bg-stamp" : "bg-muted/40"
                              }`}
                            />
                            {vcp.is_online ? "Online" : "Offline"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelected(selected?.id === vcp.id ? null : vcp)}
                          className="mt-1 text-left font-display text-xl font-bold text-fg hover:text-accent"
                        >
                          {vcp.full_name}
                        </button>
                        <p className="font-mono text-[11px] text-muted">{vcp.email}</p>
                      </div>

                      {/* Vertical Directory Rail -> Overseen Departments */}
                      <div className="ml-5 space-y-3 border-l-2 border-fg pt-4">
                        {overseenDepts.length === 0 ? (
                          <p className="pl-4 font-mono text-[11px] italic text-muted">
                            └── no matching departments
                          </p>
                        ) : (
                          overseenDepts.map((dept) => renderDeptBranch(dept))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {/* Departments Directly Under Executive Core (No VCP Assigned Yet) */}
            {directDepts.length > 0 ? (
              <div className={vcps.length > 0 ? "mt-8 border-t border-dashed border-line pt-6" : ""}>
                <p className="mb-4 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted">
                  Departments Directory ({directDepts.length})
                </p>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {directDepts.map((dept) => (
                    <div key={dept.id} className="border-l-2 border-fg">
                      {renderDeptBranch(dept)}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {vcps.length === 0 && directDepts.length === 0 ? (
              <p className="py-8 text-center font-mono text-xs text-muted">
                No nodes match the current filter ({filter}). Switch to &ldquo;All Depts&rdquo; to
                see the full committee map.
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Node Inspector Strip (Opens when clicking any member node) */}
      {selected !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-4 border-2 border-fg bg-surface p-5 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <UserRound className="h-4 w-4 text-accent" strokeWidth={1.75} />
              <h3 className="font-display text-xl font-bold text-fg">{selected.full_name}</h3>
              <span className="border border-fg px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-fg">
                {selected.display_role}
              </span>
              <span
                className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  selected.is_online
                    ? "border-stamp bg-stamp/10 text-stamp"
                    : "border-line bg-bg text-muted"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    selected.is_online ? "bg-stamp" : "bg-muted/50"
                  }`}
                />
                {selected.is_online ? "Online" : "Offline"}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-muted">
              <span className="inline-flex items-center gap-1">
                <Mail className="h-3.5 w-3.5 text-fg" />
                {selected.email}
              </span>
              <span className="inline-flex items-center gap-1">
                <Hash className="h-3.5 w-3.5 text-fg" />
                {selected.roll_number ?? "Roll pending"}
              </span>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-stamp" />
                {selected.onboarding_status === "pending" || selected.must_change_password
                  ? "Pending First Login"
                  : "Onboarded"}
              </span>
              <span>{formatSeen(selected.last_seen_at, selected.is_online)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSelected(null)}
            aria-label="Close inspector"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-line text-muted hover:border-fg hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}