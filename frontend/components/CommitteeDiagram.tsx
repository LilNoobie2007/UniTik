"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  const [zoomMode, setZoomMode] = useState<"fit" | "manual">("fit");
  const [manualZoom, setManualZoom] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const [naturalHeight, setNaturalHeight] = useState(0);
  const [filter, setFilter] = useState<DiagramFilter>("all");
  const [selected, setSelected] = useState<DiagramMember | null>(null);
  const [copiedMermaid, setCopiedMermaid] = useState(false);
  
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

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
  const isCompact = vcps.length >= 4;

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

  // Measure available card width vs natural tree width so the diagram always fits cleanly
  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;

    const measure = () => {
      const availW = viewport.clientWidth;
      const natW = content.scrollWidth;
      const natH = content.scrollHeight;
      if (availW > 0 && natW > 0) {
        const nextScale = natW > availW ? Math.max(0.45, availW / natW) : 1;
        setFitScale(Number(nextScale.toFixed(3)));
      }
      if (natH > 0) {
        setNaturalHeight(natH);
      }
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(content);
    return () => observer.disconnect();
  }, [vcps.length, departments.length, members.length, filter]);

  const activeZoom = zoomMode === "fit" ? fitScale : manualZoom;
  const onlineCount = members.filter((m) => Boolean(m.is_online)).length;
  const offlineCount = members.length - onlineCount;

  function stepZoom(delta: number) {
    const base = zoomMode === "fit" ? fitScale : manualZoom;
    const next = Math.min(1.25, Math.max(0.5, Number((base + delta).toFixed(2))));
    setZoomMode("manual");
    setManualZoom(next);
  }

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
      lines.push(`  ${vid}["VCP: ${sanitizeMermaid(vcp.full_name)} (${status})"]`);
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
        lines.push(`  ${pid}["${tag}: ${sanitizeMermaid(person.full_name)} (${status})"]`);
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
        className={`flex w-full items-center justify-between gap-1.5 rounded-sm border px-2 py-1 text-left transition-colors ${
          isSelected
            ? "border-accent bg-accent/10 text-fg"
            : "border-line bg-surface hover:border-fg"
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              person.is_online
                ? "bg-stamp shadow-[0_0_0_3px_rgba(21,128,61,0.18)]"
                : "bg-muted/40"
            }`}
            title={person.is_online ? "Online" : "Offline"}
          />
          <span className="shrink-0 font-mono text-[9px] font-bold uppercase text-muted">
            {prefix}
          </span>
          <span className="truncate text-[11px] font-semibold text-fg">{person.full_name}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isPending ? (
            <span className="font-mono text-[8px] font-bold uppercase text-accent">Pending</span>
          ) : null}
          <span
            className={`font-mono text-[9px] font-bold uppercase ${
              person.is_online ? "text-stamp" : "text-muted"
            }`}
          >
            {isCompact ? (person.is_online ? "ON" : "OFF") : person.is_online ? "Online" : "Offline"}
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
      <div key={dept.id} className={`relative ${isCompact ? "pl-3" : "pl-4"}`}>
        <span
          aria-hidden="true"
          className={`absolute left-0 top-3.5 h-0.5 bg-fg ${isCompact ? "w-3" : "w-4"}`}
        />
        <div
          className={`rounded-card border border-fg bg-bg shadow-[2px_2px_0px_var(--fg)] ${
            isCompact ? "p-2" : "p-2.5"
          }`}
        >
          <div className="flex items-center justify-between gap-1.5 border-b border-dashed border-line pb-1">
            <span
              className={`truncate font-mono font-bold uppercase tracking-wider text-fg ${
                isCompact ? "text-[10px]" : "text-[11px]"
              }`}
              title={dept.name}
            >
              {dept.name}/
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[9px] tabular-nums">
              {deptOnline > 0 ? (
                <span className="inline-flex items-center gap-0.5 font-bold text-stamp">
                  <span className="h-1.5 w-1.5 rounded-full bg-stamp" />
                  {deptOnline}
                </span>
              ) : null}
              <span className="text-muted">({total})</span>
            </span>
          </div>

          {total === 0 ? (
            <p className="mt-1 truncate font-mono text-[9px] italic text-muted">
              └── {isCompact ? "unassigned" : "unassigned directory"}
            </p>
          ) : (
            <div className="mt-1.5 space-y-1">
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
      {/* Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-fg bg-surface px-4 py-3 rounded-card shadow-[3px_3px_0px_var(--fg)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-fg">
            <FolderTree className="h-4 w-4 text-accent" strokeWidth="{1.75}"/>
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

          <div className="inline-flex items-center rounded-sm border border-line bg-bg">
            <button
              type="button"
              onClick={() => stepZoom(-0.1)}
              aria-label="Zoom out"
              className="p-1.5 text-muted hover:text-fg"
            >
              <ZoomOut className="h-3.5 w-3.5"/>
            </button>
            <span className="px-1.5 font-mono text-[10px] font-bold tabular-nums text-fg">
              {Math.round(activeZoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => stepZoom(0.1)}
              aria-label="Zoom in"
              className="p-1.5 text-muted hover:text-fg"
            >
              <ZoomIn className="h-3.5 w-3.5"/>
            </button>
            <button
              type="button"
              onClick={() => setZoomMode("fit")}
              title="Fit entire committee inside card"
              className={`inline-flex items-center gap-1 border-l border-line px-2 py-1.5 font-mono text-[10px] font-bold uppercase ${
                zoomMode === "fit" ? "bg-fg text-bg" : "text-muted hover:text-fg"
              }`}
            >
              <Maximize2 className="h-3 w-3"/>
              Fit
            </button>
          </div>

          <button
            type="button"
            onClick={copyMermaid}
            title="Copy diagram code for GitHub README or mermaid.live"
            className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-fg bg-bg px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
          >
            {copiedMermaid ? (
              <Check className="h-3.5 w-3.5 text-stamp"/>
            ) : (
              <Copy className="h-3.5 w-3.5"/>
            )}
            {copiedMermaid ? "Diagram Copied" : "Export Code"}
          </button>
        </div>
      </div>

      {/* Interactive Dotted Blueprint Canvas */}
      <div
        className={`relative border-2 border-fg bg-bg p-4 sm:p-5 rounded-card shadow-[4px_4px_0px_var(--fg)] ${
          zoomMode === "fit" ? "overflow-hidden" : "overflow-x-auto"
        }`}
        style={{
          backgroundImage: "radial-gradient(var(--line) 1px, transparent 1px)",
          backgroundSize: "18px 18px",
        }}
      >
        <div
          ref={viewportRef}
          className="relative w-full"
          style={
            naturalHeight > 0
              ? { height: `${Math.ceil(naturalHeight * activeZoom)}px` }
              : undefined
          }
        >
          <div
            ref={contentRef}
            className="w-max min-w-full origin-top-left transition-transform duration-150"
            style={{ transform: `scale(${activeZoom})` }}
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

              <div className="h-6 w-0.5 bg-fg" />
            </div>

            {/* TIER 1: EXECUTIVE CORE (CHAIRPERSON & DIRECTOR) */}
            <div className="relative mx-auto max-w-3xl">
              <div className="mx-auto h-0.5 w-1/2 bg-fg" />
              <div className="grid grid-cols-2 gap-6">
                <div className="flex flex-col items-center">
                  <div className="h-5 w-0.5 bg-fg" />
                  <div className="w-full border-2 border-fg bg-surface p-3.5 rounded-card shadow-[3px_3px_0px_var(--fg)]">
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

                <div className="flex flex-col items-center">
                  <div className="h-5 w-0.5 bg-fg" />
                  <div className="w-full border-2 border-fg bg-surface p-3.5 rounded-card shadow-[3px_3px_0px_var(--fg)]">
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

              <div className="mx-auto h-6 w-0.5 bg-fg" />
            </div>

            {/* TIER 2 & 3: SINGLE-ROW AUTO-FITTING VCP TREE */}
            {vcps.length > 0 ? (
              <div className="flex flex-nowrap items-start justify-center">
                {vcps.map((vcp, idx) => {
                  const isFirst = idx === 0;
                  const isLast = idx === vcps.length - 1;
                  const isOnly = vcps.length === 1;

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
                    <div
                      key={vcp.id}
                      className={`relative flex flex-1 flex-col pt-6 px-1.5 ${
                        isCompact ? "min-w-[164px] max-w-[235px]" : "min-w-[210px] max-w-[280px]"
                      }`}
                    >
                      {/* Seamless horizontal bus rail across all VCP columns */}
                      {!isOnly ? (
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute top-0 h-0.5 bg-fg ${
                            isFirst
                              ? "left-1/2 right-0"
                              : isLast
                                ? "left-0 right-1/2"
                                : "left-0 right-0"
                          }`}
                        />
                      ) : null}

                      {/* Vertical drop wire from horizontal rail into this VCP card */}
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-1/2 top-0 h-6 w-0.5 -translate-x-1/2 bg-fg"
                      />

                      {/* VCP Node */}
                      <div
                        className={`border-2 border-fg bg-surface rounded-card shadow-[3px_3px_0px_var(--accent)] ${
                          isCompact ? "p-2.5" : "p-3.5"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className={`truncate font-mono font-bold uppercase tracking-[0.14em] text-accent ${
                              isCompact ? "text-[9px]" : "text-[10px]"
                            }`}
                            title={vcp.position_title || "VCP"}
                          >
                            {vcp.position_title || "VCP"}
                          </span>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 font-mono font-bold uppercase ${
                              isCompact ? "text-[9px]" : "text-[10px]"
                            } ${vcp.is_online ? "text-stamp" : "text-muted"}`}
                            title={vcp.is_online ? "Online" : "Offline"}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                vcp.is_online ? "bg-stamp" : "bg-muted/40"
                              }`}
                            />
                            {isCompact
                              ? vcp.is_online
                                ? "ON"
                                : "OFF"
                              : vcp.is_online
                                ? "Online"
                                : "Offline"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelected(selected?.id === vcp.id ? null : vcp)}
                          className={`mt-1 block w-full truncate text-left font-display font-bold text-fg hover:text-accent ${
                            isCompact ? "text-base" : "text-lg"
                          }`}
                          title={vcp.full_name}
                        >
                          {vcp.full_name}
                        </button>
                        <p
                          className={`truncate font-mono text-muted ${
                            isCompact ? "text-[10px]" : "text-[11px]"
                          }`}
                          title={vcp.email}
                        >
                          {vcp.email}
                        </p>
                      </div>

                      {/* Vertical Directory Rail -> Overseen Departments */}
                      <div
                        className={`space-y-2 border-l-2 border-fg pt-3 ${
                          isCompact ? "ml-2.5" : "ml-4"
                        }`}
                      >
                        {overseenDepts.length === 0 ? (
                          <p className="pl-3 font-mono text-[10px] italic text-muted">
                            └── no matching depts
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

            {/* Unassigned Departments Directory (No VCP Assigned Yet) */}
            {directDepts.length > 0 ? (
              <div
                className={
                  vcps.length > 0
                    ? "mt-8 border-t border-dashed border-line pt-6"
                    : "border-t-2 border-fg pt-6"
                }
              >
                <p className="mb-4 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted">
                  Departments Awaiting VCP ({directDepts.length})
                </p>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {directDepts.map((dept) => (
                    <div key={dept.id} className="border-l-2 border-fg">
                      {renderDeptBranch(dept)}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {vcps.length === 0 && directDepts.length === 0 ? (
              <p className="border-t-2 border-fg py-8 text-center font-mono text-xs text-muted">
                No nodes match the current filter ({filter}). Switch to &ldquo;All Depts&rdquo; to
                see the full committee map.
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Node Inspector Strip */}
      {selected !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-4 border-2 border-fg bg-surface p-5 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <UserRound className="h-4 w-4 text-accent" strokeWidth="{1.75}"/>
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
                <Mail className="h-3.5 w-3.5 text-fg"/>
                {selected.email}
              </span>
              <span className="inline-flex items-center gap-1">
                <Hash className="h-3.5 w-3.5 text-fg"/>
                {selected.roll_number ?? "Roll pending"}
              </span>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-stamp"/>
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
            <X className="h-4 w-4"/>
          </button>
        </div>
      ) : null}
    </div>
  );
}