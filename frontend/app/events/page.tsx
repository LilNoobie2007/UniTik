"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Layers,
  Plus,
  ScanLine,
  ShieldAlert,
  Tag,
  Ticket,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { EventAnalyticsPanel } from "../../components/EventAnalyticsPanel";
import {
  TicketEventCard,
  type EventKind,
  type TeamMode,
  type TicketEventCardEvent,
} from "../../components/TicketEventCard";
import { ApiError, api, type User } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";

type CampusEvent = TicketEventCardEvent & {
  can_manage: boolean;
  category_tags?: string[];
  page_views?: number;
};

type CommitteeOption = {
  id: string;
  name: string;
  academic_year: string;
};

type ScanResult = {
  already_scanned: boolean;
  ticket: {
    title: string;
    ticket_code: string;
    is_scanned: boolean;
    venue: string;
    tier_name?: string;
  };
};

type TierDraft = {
  id?: string;
  name: string;
  price: string;
  capacity: string;
  sold?: number;
};

type Draft = {
  title: string;
  description: string;
  event_date: string;
  venue: string;
  venue_url: string;
  image_url: string;
  committee_id: string;
  event_kind: EventKind;
  parent_event_id: string;
  team_mode: TeamMode;
  team_min_size: string;
  team_max_size: string;
  max_tickets_per_user: string;
  category_tags: string[];
  tiers: TierDraft[];
};

const PRESET_CATEGORY_TAGS = [
  "Tech",
  "Cultural",
  "Sports",
  "Music",
  "Gaming",
  "Workshop",
  "Dance",
  "Hackathon",
  "Talks",
  "Art",
];

function createEmptyDraft(): Draft {
  return {
    title: "",
    description: "",
    event_date: "",
    venue: "",
    venue_url: "",
    image_url: "",
    committee_id: "",
    event_kind: "standalone",
    parent_event_id: "",
    team_mode: "solo",
    team_min_size: "2",
    team_max_size: "5",
    max_tickets_per_user: "5",
    category_tags: [],
    tiers: [{ name: "General Admission", price: "0", capacity: "200" }],
  };
}

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

function toLocalInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function isPlanner(user: User): boolean {
  return user.role === "organizer" || user.role === "admin";
}

function sumDraftCapacity(tiers: TierDraft[]): number {
  return tiers.reduce((sum, t) => sum + (Number.parseInt(t.capacity, 10) || 0), 0);
}

export default function EventsPage() {
  const { user, status: authStatus, error: authError } = useAuth();
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [committees, setCommittees] = useState<CommitteeOption[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"schedule" | "analytics">("schedule");
  const [pageError, setPageError] = useState("");
  const [draft, setDraft] = useState<Draft>(createEmptyDraft);
  const [createTagInput, setCreateTagInput] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editDraft, setEditDraft] = useState<Draft>(createEmptyDraft);
  const [editTagInput, setEditTagInput] = useState("");
  const [pending, setPending] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [scanCode, setScanCode] = useState("");
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const createFormRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    document.title = "Events · UniTik";
  }, []);

  useEffect(() => {
    if (authStatus !== "authenticated" || user === null || !isPlanner(user)) return;

    let cancelled = false;
    setDataLoading(true);
    setPageError("");

    Promise.all([
      api<{ ok: true; events: CampusEvent[] }>("/events/list.php"),
      api<{ ok: true; committees: CommitteeOption[] }>("/committee/list.php").catch(() => ({
        ok: true as const,
        committees: [] as CommitteeOption[],
      })),
    ])
      .then(([eventRes, commRes]) => {
        if (cancelled) return;
        setEvents(eventRes.events);
        setCommittees(commRes.committees);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPageError(failureMessage(err));
      })
      .finally(() => {
        if (!cancelled) setDataLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authStatus, user]);

  const managedFests = useMemo(
    () => events.filter((e) => e.event_kind === "fest" && e.can_manage),
    [events]
  );

  const { festGroups, standaloneEvents, orphanSubEvents } = useMemo(() => {
    const fests = events.filter((e) => e.event_kind === "fest");
    const festIds = new Set(fests.map((f) => f.id));
    const subsByParent: Record<string, CampusEvent[]> = {};
    const orphans: CampusEvent[] = [];

    for (const ev of events) {
      if (ev.event_kind === "sub_event") {
        if (ev.parent_event_id && festIds.has(ev.parent_event_id)) {
          if (!subsByParent[ev.parent_event_id]) subsByParent[ev.parent_event_id] = [];
          subsByParent[ev.parent_event_id].push(ev);
        } else {
          orphans.push(ev);
        }
      }
    }

    return {
      festGroups: fests.map((fest) => ({
        fest,
        subEvents: subsByParent[fest.id] ?? [],
      })),
      standaloneEvents: events.filter((e) => !e.event_kind || e.event_kind === "standalone"),
      orphanSubEvents: orphans,
    };
  }, [events]);

  function toggleDraftTag(
    setter: React.Dispatch<React.SetStateAction<Draft>>,
    tag: string
  ) {
    setter((prev) => {
      const exists = prev.category_tags.some(
        (t) => t.toLowerCase() === tag.toLowerCase()
      );
      if (exists) {
        return {
          ...prev,
          category_tags: prev.category_tags.filter(
            (t) => t.toLowerCase() !== tag.toLowerCase()
          ),
        };
      }
      if (prev.category_tags.length >= 8) return prev;
      return {
        ...prev,
        category_tags: [...prev.category_tags, tag],
      };
    });
  }

  function addCustomDraftTag(
    setter: React.Dispatch<React.SetStateAction<Draft>>,
    rawValue: string,
    clearInput: () => void
  ) {
    const clean = rawValue.trim().replace(/\s+/g, " ");
    if (clean === "") return;
    if (clean.length > 32) {
      setPageError("Each category tag must be 32 characters or fewer.");
      return;
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9 &/+'-]{0,31}$/.test(clean)) {
      setPageError("Use letters, numbers, spaces, &, /, +, -, or apostrophes in tags.");
      return;
    }
    setPageError("");
    setter((prev) => {
      if (
        prev.category_tags.length >= 8 ||
        prev.category_tags.some((t) => t.toLowerCase() === clean.toLowerCase())
      ) {
        return prev;
      }
      return {
        ...prev,
        category_tags: [...prev.category_tags, clean],
      };
    });
    clearInput();
  }

  function renderTagSelector(
    currentTags: string[],
    setter: React.Dispatch<React.SetStateAction<Draft>>,
    customInput: string,
    setCustomInput: (v: string) => void,
    inputId: string
  ) {
    return (
      <div className="space-y-2.5 rounded-card border border-line bg-bg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor={inputId}
            className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-fg"
          >
            <Tag className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
            Category Tags ({currentTags.length}/8)
          </label>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
            Powers Student Discovery Filters
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {PRESET_CATEGORY_TAGS.map((tag) => {
            const active = currentTags.some((t) => t.toLowerCase() === tag.toLowerCase());
            return (
              <button
                key={tag}
                type="button"
                onClick={() => toggleDraftTag(setter, tag)}
                className={`h-8 rounded-sm border px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                  active
                    ? "border-fg bg-fg text-bg"
                    : "border-line bg-surface text-muted hover:border-fg hover:text-fg"
                }`}
              >
                #{tag}
              </button>
            );
          })}
        </div>

        <div className="flex gap-2">
          <input
            id={inputId}
            type="text"
            maxLength={32}
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustomDraftTag(setter, customInput, () => setCustomInput(""));
              }
            }}
            placeholder="Add custom tag (e.g. Valorant, Debate, AI)…"
            className="h-9 flex-1 rounded-card border border-line bg-surface px-3 text-xs text-fg focus:border-fg"
          />
          <button
            type="button"
            disabled={currentTags.length >= 8 || customInput.trim() === ""}
            onClick={() => addCustomDraftTag(setter, customInput, () => setCustomInput(""))}
            className="inline-flex h-9 items-center gap-1 rounded-card border border-fg bg-surface px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            Add Tag
          </button>
        </div>

        {currentTags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {currentTags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-sm border border-fg bg-accent/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-fg"
              >
                #{tag}
                <button
                  type="button"
                  onClick={() => toggleDraftTag(setter, tag)}
                  aria-label={`Remove tag ${tag}`}
                  className="text-muted hover:text-accent"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  function applyDraftKind(
    setter: React.Dispatch<React.SetStateAction<Draft>>,
    nextKind: EventKind
  ) {
    setter((prev) => {
      const nextTiers = prev.tiers.map((t, idx) => {
        if (idx !== 0) return t;
        if (nextKind === "fest" && t.name === "General Admission") {
          return { ...t, name: "Main Gate Pass" };
        }
        if (nextKind !== "fest" && t.name === "Main Gate Pass") {
          return { ...t, name: "General Admission" };
        }
        return t;
      });

      return {
        ...prev,
        event_kind: nextKind,
        parent_event_id:
          nextKind === "sub_event"
            ? prev.parent_event_id || managedFests[0]?.id || ""
            : "",
        team_mode: nextKind === "fest" ? "solo" : prev.team_mode,
        max_tickets_per_user: nextKind === "standalone" ? prev.max_tickets_per_user || "5" : "1",
        tiers: nextTiers,
      };
    });
  }

  function buildPayload(source: Draft) {
    const parsedDate = new Date(source.event_date);
    if (source.event_date.trim() === "" || Number.isNaN(parsedDate.getTime())) {
      throw new ApiError(400, "Please pick a valid event date and time.");
    }

    if (source.event_kind === "sub_event" && source.parent_event_id.trim() === "") {
      throw new ApiError(400, "Select a parent Umbrella Fest for this sub-event.");
    }

    const effectiveTeamMode: TeamMode =
      source.event_kind === "fest" ? "solo" : source.team_mode;

    const minSize =
      effectiveTeamMode === "team" ? Number.parseInt(source.team_min_size, 10) || 2 : 1;
    const maxSize =
      effectiveTeamMode === "team"
        ? Number.parseInt(source.team_max_size, 10) || minSize
        : 1;

    if (effectiveTeamMode === "team" && (minSize < 2 || maxSize < minSize || maxSize > 30)) {
      throw new ApiError(400, "Team size must be 2–30 players with max >= min.");
    }

    const tiers = source.tiers.map((tier) => ({
      ...(tier.id ? { id: tier.id } : {}),
      name: tier.name.trim(),
      price: Number.parseFloat(tier.price || "0") || 0,
      capacity: Number.parseInt(tier.capacity, 10) || 0,
    }));

    return {
      title: source.title.trim(),
      description: source.description.trim(),
      venue: source.venue.trim(),
      venue_url: source.venue_url.trim(),
      image_url: source.image_url.trim(),
      committee_id: source.event_kind === "sub_event" ? null : source.committee_id || null,
      event_kind: source.event_kind,
      parent_event_id:
        source.event_kind === "sub_event" ? source.parent_event_id || null : null,
      team_mode: effectiveTeamMode,
      team_min_size: minSize,
      team_max_size: maxSize,
      max_tickets_per_user:
        source.event_kind === "standalone"
          ? Number.parseInt(source.max_tickets_per_user, 10) || 5
          : 1,
      category_tags: source.category_tags,
      event_date: parsedDate.toISOString(),
      tiers,
    };
  }

  function updateDraftTier(
    setter: React.Dispatch<React.SetStateAction<Draft>>,
    index: number,
    patch: Partial<TierDraft>
  ) {
    setter((prev) => ({
      ...prev,
      tiers: prev.tiers.map((tier, idx) => (idx === index ? { ...tier, ...patch } : tier)),
    }));
  }

  function addDraftTier(setter: React.Dispatch<React.SetStateAction<Draft>>) {
    setter((prev) => {
      if (prev.tiers.length >= 10) return prev;
      return {
        ...prev,
        tiers: [
          ...prev.tiers,
          { name: `Tier ${prev.tiers.length + 1}`, price: "0", capacity: "50" },
        ],
      };
    });
  }

  function removeDraftTier(setter: React.Dispatch<React.SetStateAction<Draft>>, index: number) {
    setter((prev) => {
      if (prev.tiers.length <= 1) return prev;
      return {
        ...prev,
        tiers: prev.tiers.filter((_, idx) => idx !== index),
      };
    });
  }

  function startAddSubEvent(fest: CampusEvent) {
    setDraft({
      ...createEmptyDraft(),
      event_kind: "sub_event",
      parent_event_id: fest.id,
      event_date: toLocalInput(fest.event_date),
      max_tickets_per_user: "1",
      category_tags: fest.category_tags ?? [],
    });
    createFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function beginEdit(event: CampusEvent) {
    setEditingId(event.id);
    setConfirmDeleteId("");
    setEditTagInput("");
    const existingTiers =
      event.tiers && event.tiers.length > 0
        ? event.tiers.map((t) => ({
            id: t.id,
            name: t.name,
            price: t.price,
            capacity: String(t.capacity),
            sold: t.sold,
          }))
        : [
            {
              name: event.event_kind === "fest" ? "Main Gate Pass" : "General Admission",
              price: "0",
              capacity: String(event.capacity ?? 200),
              sold: event.sold_count ?? 0,
            },
          ];
    setEditDraft({
      title: event.title,
      venue: event.venue,
      venue_url: event.venue_url ?? "",
      image_url: event.image_url ?? "",
      committee_id: event.committee_id ?? "",
      event_kind: event.event_kind ?? "standalone",
      parent_event_id: event.parent_event_id ?? "",
      team_mode: event.team_mode ?? "solo",
      team_min_size: String(event.team_min_size && event.team_min_size >= 2 ? event.team_min_size : 2),
      team_max_size: String(event.team_max_size && event.team_max_size >= 2 ? event.team_max_size : 5),
      max_tickets_per_user: String(event.max_tickets_per_user ?? 5),
      category_tags: event.category_tags ?? [],
      description: event.description ?? "",
      event_date: toLocalInput(event.event_date),
      tiers: existingTiers,
    });
  }

  async function publish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("create");
    setPageError("");
    try {
      const body = buildPayload(draft);
      const data = await api<{ ok: true; event: CampusEvent }>("/events/create.php", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setEvents((current) =>
        [...current, data.event].sort((a, b) => a.event_date.localeCompare(b.event_date))
      );
      setDraft(createEmptyDraft());
      setCreateTagInput("");
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setPending("");
    }
  }

  async function saveEdit(id: string) {
    setPending(id);
    setPageError("");
    try {
      const body = buildPayload(editDraft);
      const data = await api<{ ok: true; event: CampusEvent }>("/events/update.php", {
        method: "POST",
        body: JSON.stringify({ id, ...body }),
      });

      if (data.event.event_kind === "fest") {
        const fresh = await api<{ ok: true; events: CampusEvent[] }>("/events/list.php");
        setEvents(fresh.events);
      } else {
        setEvents((current) =>
          current
            .map((item) => (item.id === id ? data.event : item))
            .sort((a, b) => a.event_date.localeCompare(b.event_date))
        );
      }
      setEditingId("");
      setEditTagInput("");
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setPending("");
    }
  }

  async function remove(id: string) {
    setPending(id);
    setPageError("");
    try {
      await api<{ ok: true }>("/events/delete.php", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      setEvents((current) =>
        current.filter((item) => item.id !== id && item.parent_event_id !== id)
      );
      setConfirmDeleteId("");
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setPending("");
    }
  }

  async function scan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("scan");
    setPageError("");
    setScanResult(null);
    try {
      const data = await api<ScanResult & { ok: true }>("/tickets/scan.php", {
        method: "POST",
        body: JSON.stringify({ ticket_code: scanCode.trim() }),
      });
      setScanResult(data);
      setScanCode("");
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setPending("");
    }
  }

  function renderEventItem(event: CampusEvent) {
    const selectedEditParent = managedFests.find((f) => f.id === editDraft.parent_event_id) ?? null;

    if (editingId === event.id) {
      return (
        <div className="border border-fg bg-surface p-6 rounded-card shadow-[4px_4px_0px_var(--fg)] space-y-5">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <span className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-fg">
              Editing · {event.title}
            </span>
            <span className="font-mono text-xs text-muted tabular-nums">
              Total Seats · {sumDraftCapacity(editDraft.tiers)}
            </span>
          </div>

          {/* Edit Event Structure */}
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                { value: "standalone", label: "Standalone Event" },
                { value: "fest", label: "Umbrella Fest" },
                { value: "sub_event", label: "Fest Sub-Event" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => applyDraftKind(setEditDraft, opt.value)}
                className={`h-10 rounded-card border font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
                  editDraft.event_kind === opt.value
                    ? "border-fg bg-fg text-bg"
                    : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {editDraft.event_kind === "sub_event" ? (
            <div className="rounded-card border border-line bg-bg p-4 space-y-2">
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Parent Umbrella Fest
              </label>
              <select
                value={editDraft.parent_event_id}
                onChange={(e) =>
                  setEditDraft({ ...editDraft, parent_event_id: e.target.value })
                }
                aria-label="Parent Umbrella Fest"
                className="h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-xs font-semibold text-fg focus:border-fg"
              >
                <option value="">Select parent fest…</option>
                {managedFests
                  .filter((f) => f.id !== event.id)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
              </select>
              <p className="font-mono text-[10px] text-muted">
                Committee inherited automatically:{" "}
                <strong className="text-fg">
                  {selectedEditParent?.committee_name ?? "None (Planner-only scanning)"}
                </strong>
              </p>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Title
              </label>
              <input
                value={editDraft.title}
                onChange={(input) => setEditDraft({ ...editDraft, title: input.target.value })}
                className="mt-1 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                aria-label="Title"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Date &amp; Time
              </label>
              <input
                type="datetime-local"
                value={editDraft.event_date}
                onChange={(input) =>
                  setEditDraft({ ...editDraft, event_date: input.target.value })
                }
                className="mt-1 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-sm text-fg focus:border-fg"
                aria-label="When"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Venue
              </label>
              <input
                value={editDraft.venue}
                onChange={(input) => setEditDraft({ ...editDraft, venue: input.target.value })}
                className="mt-1 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                aria-label="Venue"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Venue Map URL
              </label>
              <input
                type="url"
                value={editDraft.venue_url}
                onChange={(input) =>
                  setEditDraft({ ...editDraft, venue_url: input.target.value })
                }
                className="mt-1 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                aria-label="Venue Map URL"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Poster Image URL
              </label>
              <input
                type="url"
                value={editDraft.image_url}
                onChange={(input) =>
                  setEditDraft({ ...editDraft, image_url: input.target.value })
                }
                className="mt-1 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                aria-label="Poster Image URL"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Max / Student
              </label>
              <input
                type="number"
                min={1}
                max={10}
                disabled={editDraft.event_kind !== "standalone"}
                value={editDraft.event_kind === "standalone" ? editDraft.max_tickets_per_user : "1"}
                onChange={(input) =>
                  setEditDraft({
                    ...editDraft,
                    max_tickets_per_user: input.target.value,
                  })
                }
                className="mt-1 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-sm tabular-nums text-fg focus:border-fg disabled:opacity-60"
                aria-label="Max Tickets Per Student"
              />
            </div>
          </div>

          {renderTagSelector(
            editDraft.category_tags,
            setEditDraft,
            editTagInput,
            setEditTagInput,
            `edit-tags-${event.id}`
          )}

          {editDraft.event_kind !== "fest" ? (
            <div className="grid gap-4 rounded-card border border-line bg-bg p-4 sm:grid-cols-3">
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Registration Format
                </label>
                <select
                  value={editDraft.team_mode}
                  onChange={(e) =>
                    setEditDraft({ ...editDraft, team_mode: e.target.value as TeamMode })
                  }
                  aria-label="Registration Format"
                  className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-xs font-semibold text-fg"
                >
                  <option value="solo">Solo / Individual</option>
                  <option value="team">Team Event (Shared Team Name)</option>
                </select>
              </div>
              {editDraft.team_mode === "team" ? (
                <>
                  <div>
                    <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                      Min Players (2–30)
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={30}
                      value={editDraft.team_min_size}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, team_min_size: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                      Max Players (2–30)
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={30}
                      value={editDraft.team_max_size}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, team_max_size: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg"
                    />
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {committees.length > 0 && editDraft.event_kind !== "sub_event" ? (
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Linked Committee (Enables Committee Gate Scanning)
              </label>
              <select
                value={editDraft.committee_id}
                onChange={(input) =>
                  setEditDraft({ ...editDraft, committee_id: input.target.value })
                }
                aria-label="Linked Committee"
                className="mt-1 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs font-semibold text-fg focus:border-fg"
              >
                <option value="">Standalone Event (Planner-only scanning)</option>
                {committees.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.academic_year})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div>
            <label className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              Description
            </label>
            <textarea
              value={editDraft.description}
              onChange={(input) =>
                setEditDraft({ ...editDraft, description: input.target.value })
              }
              className="mt-1 min-h-20 w-full rounded-card border border-line bg-bg px-3.5 py-2.5 text-sm text-fg focus:border-fg"
              aria-label="Description"
            />
          </div>

          {/* Edit Event Tiers */}
          <div className="border-t border-dashed border-line pt-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-fg">
                Ticket Tiers ({editDraft.tiers.length}/10)
              </span>
              <button
                type="button"
                disabled={editDraft.tiers.length >= 10}
                onClick={() => addDraftTier(setEditDraft)}
                className="inline-flex h-8 items-center gap-1 rounded-card border border-fg bg-bg px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg disabled:opacity-40"
              >
                <Plus className="h-3 w-3" strokeWidth={1.75} />
                Add Tier
              </button>
            </div>

            {editDraft.tiers.map((tier, index) => {
              const booked = tier.sold ?? 0;
              return (
                <div
                  key={tier.id ?? `new-${index}`}
                  className="grid gap-2.5 rounded-card border border-line bg-bg p-3 sm:grid-cols-12 sm:items-end"
                >
                  <div className="sm:col-span-5">
                    <label className="block font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                      Tier Name
                    </label>
                    <input
                      value={tier.name}
                      onChange={(e) =>
                        updateDraftTier(setEditDraft, index, { name: e.target.value })
                      }
                      className="mt-1 h-9 w-full rounded-card border border-line bg-surface px-3 text-sm text-fg"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                      Price (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={tier.price}
                      onChange={(e) =>
                        updateDraftTier(setEditDraft, index, {
                          price: e.target.value,
                        })
                      }
                      className="mt-1 h-9 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                      Seats {booked > 0 ? `(min ${booked})` : ""}
                    </label>
                    <input
                      type="number"
                      min={Math.max(1, booked)}
                      max={10000}
                      value={tier.capacity}
                      onChange={(e) =>
                        updateDraftTier(setEditDraft, index, {
                          capacity: e.target.value,
                        })
                      }
                      className="mt-1 h-9 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg"
                    />
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      disabled={editDraft.tiers.length <= 1 || booked > 0}
                      title={
                        booked > 0
                          ? `${booked} ticket(s) already booked in this tier`
                          : "Remove tier"
                      }
                      onClick={() => removeDraftTier(setEditDraft, index)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-card border border-line bg-surface text-muted hover:border-accent hover:text-accent disabled:opacity-35"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              disabled={pending === event.id}
              onClick={() => saveEdit(event.id)}
              className="inline-flex h-10 items-center rounded-card border border-fg bg-accent px-5 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
            >
              {pending === event.id ? "Saving…" : "Save Changes"}
            </button>
            <button
              type="button"
              onClick={() => setEditingId("")}
              className="inline-flex h-10 items-center rounded-card border border-line bg-bg px-5 font-mono text-xs font-bold uppercase tracking-wider text-fg hover:border-fg"
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }

    return (
      <TicketEventCard
        event={event}
        actions={
          event.can_manage ? (
            <>
              {event.event_kind === "fest" ? (
                <button
                  type="button"
                  onClick={() => startAddSubEvent(event)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-card border border-fg bg-accent px-4 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Add Sub-Event
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => beginEdit(event)}
                className="inline-flex h-10 items-center rounded-card border border-fg bg-surface px-4 font-mono text-xs font-bold uppercase tracking-wider text-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
              >
                Edit
              </button>
              <button
                type="button"
                disabled={pending === event.id}
                onClick={() => {
                  if (confirmDeleteId === event.id) {
                    void remove(event.id);
                    return;
                  }
                  setConfirmDeleteId(event.id);
                }}
                className={`inline-flex h-10 items-center rounded-card border px-4 font-mono text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-60 ${
                  confirmDeleteId === event.id
                    ? "border-accent bg-accent text-accent-fg"
                    : "border-line bg-surface text-muted hover:border-accent hover:text-accent"
                }`}
              >
                {confirmDeleteId === event.id ? "Confirm Delete" : "Delete"}
              </button>
            </>
          ) : null
        }
      />
    );
  }

  const totalSeats = events.reduce((acc, ev) => acc + (ev.capacity ?? 0), 0);
  const totalSold = events.reduce((acc, ev) => acc + (ev.sold_count ?? 0), 0);
  const totalViews = events.reduce((acc, ev) => acc + (ev.page_views ?? 0), 0);
  const selectedCreateParent =
    managedFests.find((f) => f.id === draft.parent_event_id) ?? null;
  const isLoading =
    authStatus === "loading" ||
    (authStatus === "authenticated" && user !== null && isPlanner(user) && dataLoading);

  return (
    <section className="mx-auto max-w-6xl px-5 py-12 md:py-20">
      <p className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-muted">
        <Calendar className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
        Events Desk · Publisher Control
      </p>

      {isLoading ? (
        <div className="mt-6 border-t border-line pt-8">
          <h1 className="font-display text-4xl font-bold tracking-tight text-fg md:text-5xl">
            Loading campus schedule…
          </h1>
          <p className="mt-3 font-mono text-xs uppercase tracking-wider text-muted">
            Syncing published events, umbrella fests &amp; ticket tiers
          </p>
        </div>
      ) : null}

      {authStatus === "signed-out" ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            Sign in to publish.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Event management and tier configuration require an active planner session.
          </p>
          <Link
            href="/login"
            className="mt-7 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
          >
            Sign in
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
        </div>
      ) : null}

      {authStatus === "error" ? (
        <div className="mt-6 max-w-xl border border-accent bg-surface p-8 rounded-card">
          <div className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-accent">
            <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
            Connection Error
          </div>
          <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-fg">
            Events didn&apos;t load.
          </h1>
          <p role="alert" className="mt-3 text-sm text-muted">
            {authError}
          </p>
        </div>
      ) : null}

      {authStatus === "authenticated" && user !== null && !isPlanner(user) ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
            Role · {user.role}
          </p>
          <h1 className="mt-2 font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            Students book, they don&apos;t publish.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Your account can view events and hold tickets. Publishing stays with event planners.
          </p>
          <Link
            href="/wallet"
            className="mt-7 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
          >
            Open your wallet
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
        </div>
      ) : null}

      {!isLoading && authStatus === "authenticated" && user !== null && isPlanner(user) ? (
        <div className="mt-5 space-y-12">
          {/* Editorial Header + KPI Strip */}
          <div className="flex flex-col gap-6 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-fg md:text-5xl">
                Publish the night.
              </h1>
              <p className="mt-3 max-w-xl text-base leading-relaxed text-muted">
                Publish standalone nights or build Umbrella Fests with nested sub-events, discovery
                category tags, and team competitions powered by one Master QR.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="grid grid-cols-4 divide-x divide-line border border-line bg-surface rounded-card">
                <div className="px-4 py-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Events
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg">
                    {events.length}
                  </p>
                </div>
                <div className="px-4 py-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Booked
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-stamp">
                    {totalSold}
                  </p>
                </div>
                <div className="px-4 py-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Capacity
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg">
                    {totalSeats}
                  </p>
                </div>
                <div className="px-4 py-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    Views
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-accent">
                    {totalViews}
                  </p>
                </div>
              </div>

              <Link
                href="/scan"
                className="inline-flex h-12 items-center gap-2 rounded-card border border-fg bg-surface px-4 font-mono text-xs font-bold uppercase tracking-wider text-fg shadow-[3px_3px_0px_var(--fg)] transition-colors hover:bg-fg hover:text-bg"
              >
                <ScanLine className="h-4 w-4 text-accent" strokeWidth={1.75} />
                Door Scanner
              </Link>
            </div>
          </div>

          {/* Tab Switcher: Schedule Builder vs Live Analytics & Exports */}
          <div className="flex flex-wrap items-center gap-2 border-b border-line pb-4">
            <button
              type="button"
              onClick={() => setActiveTab("schedule")}
              className={`inline-flex h-10 items-center gap-1.5 rounded-card border px-4 font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
                activeTab === "schedule"
                  ? "border-fg bg-fg text-bg"
                  : "border-line bg-surface text-muted hover:border-fg hover:text-fg"
              }`}
            >
              <Calendar className="h-3.5 w-3.5" strokeWidth={1.75} />
              Schedule &amp; Builder
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("analytics")}
              className={`inline-flex h-10 items-center gap-1.5 rounded-card border px-4 font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
                activeTab === "analytics"
                  ? "border-fg bg-fg text-bg"
                  : "border-line bg-surface text-muted hover:border-fg hover:text-fg"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
              Live Analytics &amp; Exports
            </button>
          </div>

          {pageError !== "" ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-card border border-accent bg-surface px-4 py-3 text-sm text-fg"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
              <span>{pageError}</span>
            </div>
          ) : null}

          {activeTab === "analytics" ? (
            <EventAnalyticsPanel />
          ) : (
            <>
              {/* New Event / Fest / Sub-Event Builder Form */}
              <form
                ref={createFormRef}
                onSubmit={publish}
                className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
              >
                <div className="flex items-center justify-between border-b border-line px-6 py-4">
                  <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                    <Layers className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                    {draft.event_kind === "fest"
                      ? "New Umbrella Fest (Main Gate Pass)"
                      : draft.event_kind === "sub_event"
                        ? "New Fest Sub-Event"
                        : "New Standalone Campus Event"}
                  </span>
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted tabular-nums">
                    Total Seats · {sumDraftCapacity(draft.tiers)}
                  </span>
                </div>

                <div className="grid gap-5 p-6 md:p-8">
                  {/* Event Structure Switcher */}
                  <div>
                    <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
                      Event Structure
                    </p>
                    <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
                      {(
                        [
                          {
                            value: "standalone",
                            title: "Standalone Event",
                            hint: "Single event · 1 QR per ticket",
                          },
                          {
                            value: "fest",
                            title: "Umbrella Fest",
                            hint: "Parent fest + Main Gate Master QR",
                          },
                          {
                            value: "sub_event",
                            title: "Fest Sub-Event",
                            hint: "Stacks onto student's Master QR",
                          },
                        ] as const
                      ).map((opt) => {
                        const selected = draft.event_kind === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => applyDraftKind(setDraft, opt.value)}
                            className={`rounded-card border p-3.5 text-left transition-colors ${
                              selected
                                ? "border-fg bg-fg text-bg"
                                : "border-line bg-bg text-fg hover:border-fg"
                            }`}
                          >
                            <p className="font-mono text-xs font-bold uppercase tracking-wider">
                              {opt.title}
                            </p>
                            <p
                              className={`mt-1 text-xs ${
                                selected ? "text-bg/75" : "text-muted"
                              }`}
                            >
                              {opt.hint}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Parent Umbrella Fest Picker (Sub-Events Only) */}
                  {draft.event_kind === "sub_event" ? (
                    <div className="rounded-card border border-fg bg-bg p-4 space-y-2.5">
                      <label
                        htmlFor="parent-fest"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-fg"
                      >
                        Parent Umbrella Fest
                      </label>
                      {managedFests.length === 0 ? (
                        <p className="font-mono text-xs text-accent">
                          Publish an Umbrella Fest first (e.g. Systematic Chaos), then attach
                          sub-events to it here.
                        </p>
                      ) : (
                        <>
                          <select
                            id="parent-fest"
                            value={draft.parent_event_id}
                            onChange={(e) =>
                              setDraft({ ...draft, parent_event_id: e.target.value })
                            }
                            required
                            className="h-11 w-full rounded-card border border-line bg-surface px-3.5 font-mono text-xs font-semibold text-fg focus:border-fg"
                          >
                            <option value="">Select parent Umbrella Fest…</option>
                            {managedFests.map((fest) => (
                              <option key={fest.id} value={fest.id}>
                                {fest.title}
                                {fest.committee_name ? ` · ${fest.committee_name}` : ""}
                              </option>
                            ))}
                          </select>
                          <p className="font-mono text-[11px] text-muted">
                            Inherited Committee:{" "}
                            <strong className="text-fg">
                              {selectedCreateParent?.committee_name ??
                                "None (Planner-only scanning)"}
                            </strong>{" "}
                            · Students automatically receive a free Main Gate Pass on their Master
                            QR.
                          </p>
                        </>
                      )}
                    </div>
                  ) : null}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="title"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        {draft.event_kind === "fest"
                          ? "Fest Title"
                          : draft.event_kind === "sub_event"
                            ? "Sub-Event Title"
                            : "Event Title"}
                      </label>
                      <input
                        id="title"
                        value={draft.title}
                        onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                        placeholder={
                          draft.event_kind === "fest"
                            ? "e.g. Systematic Chaos 2027"
                            : draft.event_kind === "sub_event"
                              ? "e.g. Football, Track & Traverse, Neon Nexus"
                              : "e.g. Annual Tech Symposium"
                        }
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-base text-fg placeholder:text-muted/60 focus:border-fg"
                        required
                        maxLength={200}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="when"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        Date &amp; Time
                      </label>
                      <input
                        id="when"
                        type="datetime-local"
                        value={draft.event_date}
                        onChange={(event) => setDraft({ ...draft, event_date: event.target.value })}
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-sm text-fg focus:border-fg"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="venue"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        Venue Name
                      </label>
                      <input
                        id="venue"
                        value={draft.venue}
                        onChange={(event) => setDraft({ ...draft, venue: event.target.value })}
                        placeholder="e.g. Main Quadrangle, Turf Ground, Auditorium"
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-base text-fg placeholder:text-muted/60 focus:border-fg"
                        required
                        maxLength={200}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="venue_url"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        Venue Map URL (Optional)
                      </label>
                      <input
                        id="venue_url"
                        type="url"
                        value={draft.venue_url}
                        onChange={(event) => setDraft({ ...draft, venue_url: event.target.value })}
                        placeholder="https://maps.google.com/..."
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg placeholder:text-muted/60 focus:border-fg"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="image_url"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        Poster Image URL (Optional)
                      </label>
                      <input
                        id="image_url"
                        type="url"
                        value={draft.image_url}
                        onChange={(event) => setDraft({ ...draft, image_url: event.target.value })}
                        placeholder="https://images.unsplash.com/..."
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg placeholder:text-muted/60 focus:border-fg"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="max_tickets_per_user"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        {draft.event_kind === "standalone"
                          ? "Max / Student (1–10)"
                          : "Master QR Cap"}
                      </label>
                      <input
                        id="max_tickets_per_user"
                        type="number"
                        min={1}
                        max={10}
                        disabled={draft.event_kind !== "standalone"}
                        value={draft.event_kind === "standalone" ? draft.max_tickets_per_user : "1"}
                        onChange={(event) =>
                          setDraft({ ...draft, max_tickets_per_user: event.target.value })
                        }
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-sm tabular-nums text-fg focus:border-fg disabled:opacity-60"
                        required
                      />
                    </div>
                  </div>

                  {/* Discovery Category Tags */}
                  {renderTagSelector(
                    draft.category_tags,
                    setDraft,
                    createTagInput,
                    setCreateTagInput,
                    "create-category-tags"
                  )}

                  {/* Team Formation Settings (Standalone & Sub-Events) */}
                  {draft.event_kind !== "fest" ? (
                    <div className="rounded-card border border-line bg-bg p-4">
                      <div className="grid gap-4 sm:grid-cols-3 sm:items-end">
                        <div>
                          <label
                            htmlFor="team-mode"
                            className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                          >
                            <Users className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                            Participation Mode
                          </label>
                          <select
                            id="team-mode"
                            value={draft.team_mode}
                            onChange={(e) =>
                              setDraft({ ...draft, team_mode: e.target.value as TeamMode })
                            }
                            className="mt-1.5 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-xs font-semibold text-fg focus:border-fg"
                          >
                            <option value="solo">Solo / Individual</option>
                            <option value="team">Team Required (Players Enter Team Name)</option>
                          </select>
                        </div>

                        {draft.team_mode === "team" ? (
                          <>
                            <div>
                              <label
                                htmlFor="team-min"
                                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                              >
                                Min Players (2–30)
                              </label>
                              <input
                                id="team-min"
                                type="number"
                                min={2}
                                max={30}
                                value={draft.team_min_size}
                                onChange={(e) =>
                                  setDraft({ ...draft, team_min_size: e.target.value })
                                }
                                className="mt-1.5 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg focus:border-fg"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="team-max"
                                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                              >
                                Max Players (2–30)
                              </label>
                              <input
                                id="team-max"
                                type="number"
                                min={2}
                                max={30}
                                value={draft.team_max_size}
                                onChange={(e) =>
                                  setDraft({ ...draft, team_max_size: e.target.value })
                                }
                                className="mt-1.5 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg focus:border-fg"
                              />
                            </div>
                          </>
                        ) : (
                          <p className="text-xs text-muted sm:col-span-2">
                            Switch to Team Required for Football, Valorant, or Duo/Trio events so
                            each teammate enters their shared team name on booking.
                          </p>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {/* 3NF Ticket Tiers Editor */}
                  <div className="border-t border-dashed border-line pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-fg">
                          <Ticket className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                          Ticket Tiers ({draft.tiers.length}/10)
                        </p>
                        <p className="mt-0.5 text-xs text-muted">
                          {draft.event_kind === "fest"
                            ? "Keep a ₹0 Main Gate Pass tier so sub-event bookings auto-attach gate access."
                            : "Each tier has its own price and concurrency-locked seat pool."}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={draft.tiers.length >= 10}
                        onClick={() => addDraftTier(setDraft)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-card border border-fg bg-bg px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg transition-colors hover:bg-fg hover:text-bg disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Add Tier
                      </button>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      {draft.tiers.map((tier, index) => (
                        <div
                          key={index}
                          className="grid gap-3 rounded-card border border-line bg-bg p-3.5 sm:grid-cols-12 sm:items-end"
                        >
                          <div className="sm:col-span-5">
                            <label
                              htmlFor={`tier-name-${index}`}
                              className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted"
                            >
                              Tier Name
                            </label>
                            <input
                              id={`tier-name-${index}`}
                              value={tier.name}
                              onChange={(e) =>
                                updateDraftTier(setDraft, index, { name: e.target.value })
                              }
                              placeholder="e.g. Main Gate Pass, Early Bird, Player Entry"
                              maxLength={80}
                              required
                              className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 text-sm text-fg focus:border-fg"
                            />
                          </div>

                          <div className="sm:col-span-3">
                            <label
                              htmlFor={`tier-price-${index}`}
                              className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted"
                            >
                              Price (₹ · 0 = Free)
                            </label>
                            <input
                              id={`tier-price-${index}`}
                              type="number"
                              min={0}
                              max={100000}
                              step="0.01"
                              value={tier.price}
                              onChange={(e) =>
                                updateDraftTier(setDraft, index, { price: e.target.value })
                              }
                              required
                              className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg focus:border-fg"
                            />
                          </div>

                          <div className="sm:col-span-3">
                            <label
                              htmlFor={`tier-cap-${index}`}
                              className="block font-mono text-[10px] uppercase tracking-[0.16em] text-muted"
                            >
                              Seats
                            </label>
                            <input
                              id={`tier-cap-${index}`}
                              type="number"
                              min={1}
                              max={10000}
                              value={tier.capacity}
                              onChange={(e) =>
                                updateDraftTier(setDraft, index, { capacity: e.target.value })
                              }
                              required
                              className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-sm tabular-nums text-fg focus:border-fg"
                            />
                          </div>

                          <div className="flex justify-end sm:col-span-1">
                            <button
                              type="button"
                              disabled={draft.tiers.length <= 1}
                              onClick={() => removeDraftTier(setDraft, index)}
                              aria-label={`Remove ${tier.name || "tier"}`}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-card border border-line bg-surface text-muted transition-colors hover:border-accent hover:text-accent disabled:opacity-35"
                            >
                              <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {committees.length > 0 && draft.event_kind !== "sub_event" ? (
                    <div>
                      <label
                        htmlFor="event-committee"
                        className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        Linked Committee (Enables Committee Gate Scanning)
                      </label>
                      <select
                        id="event-committee"
                        value={draft.committee_id}
                        onChange={(event) =>
                          setDraft({ ...draft, committee_id: event.target.value })
                        }
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs font-semibold text-fg focus:border-fg"
                      >
                        <option value="">No Committee (Planner-only scanning)</option>
                        {committees.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.academic_year})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  <div>
                    <label
                      htmlFor="description"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                    >
                      Description
                    </label>
                    <textarea
                      id="description"
                      value={draft.description}
                      onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                      placeholder="Agenda, entry guidelines, or competition rules…"
                      className="mt-2 min-h-24 w-full rounded-card border border-line bg-bg px-3.5 py-3 text-sm text-fg placeholder:text-muted/60 focus:border-fg"
                      maxLength={4000}
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={
                        pending === "create" ||
                        (draft.event_kind === "sub_event" && managedFests.length === 0)
                      }
                      className="inline-flex h-12 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                    >
                      {pending === "create"
                        ? "Publishing…"
                        : draft.event_kind === "fest"
                          ? "Publish Umbrella Fest"
                          : draft.event_kind === "sub_event"
                            ? "Publish Sub-Event"
                            : "Publish Event"}
                      {pending !== "create" ? (
                        <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
                      ) : null}
                    </button>
                  </div>
                </div>
              </form>

              {/* Published Events Feed (Umbrella Fests with Nested Sub-Events + Standalone) */}
              <div className="space-y-10">
                <div className="flex items-baseline justify-between border-b border-line pb-3">
                  <h2 className="font-display text-2xl font-bold tracking-tight text-fg md:text-3xl">
                    Published schedule
                  </h2>
                  <span className="font-mono text-xs uppercase tracking-widest text-muted tabular-nums">
                    {events.length} {events.length === 1 ? "Event" : "Events"}
                  </span>
                </div>

                {events.length === 0 ? (
                  <div className="border border-dashed border-line bg-surface p-8 rounded-card text-sm text-muted">
                    Nothing published yet. Create your first campus event or Umbrella Fest above.
                  </div>
                ) : (
                  <div className="space-y-10">
                    {festGroups.length > 0 ? (
                      <div className="space-y-8">
                        {festGroups.map(({ fest, subEvents }) => (
                          <div key={fest.id} className="space-y-4">
                            {renderEventItem(fest)}

                            {subEvents.length > 0 ? (
                              <div className="ml-3 space-y-4 border-l-2 border-dashed border-fg pl-4 sm:ml-6 sm:pl-6">
                                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted">
                                  Sub-Events under {fest.title} ({subEvents.length})
                                </p>
                                <ul className="grid gap-4">
                                  {subEvents.map((sub) => (
                                    <li key={sub.id}>{renderEventItem(sub)}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : (
                              <p className="ml-4 border-l-2 border-dashed border-line pl-4 font-mono text-xs text-muted">
                                No sub-events attached yet. Click &quot;Add Sub-Event&quot; above
                                to add competitions under {fest.title}.
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {standaloneEvents.length > 0 ? (
                      <div className="space-y-4">
                        {festGroups.length > 0 ? (
                          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                            Standalone Events ({standaloneEvents.length})
                          </p>
                        ) : null}
                        <ul className="grid gap-5">
                          {standaloneEvents.map((ev) => (
                            <li key={ev.id}>{renderEventItem(ev)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {orphanSubEvents.length > 0 ? (
                      <ul className="grid gap-5">
                        {orphanSubEvents.map((ev) => (
                          <li key={ev.id}>{renderEventItem(ev)}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Quick Manual Code Check Desk */}
              <form
                onSubmit={scan}
                className="border border-fg bg-surface p-6 rounded-card shadow-[4px_4px_0px_var(--fg)] md:p-8"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
                  <div>
                    <h2 className="font-display text-2xl font-bold tracking-tight text-fg">
                      Quick code verify
                    </h2>
                    <p className="mt-1 text-sm text-muted">
                      Validate standalone codes here, or open the Checkpoint Door Scanner for
                      Umbrella Fest Master QRs and camera check-ins.
                    </p>
                  </div>
                  <Link
                    href="/scan"
                    className="inline-flex h-10 items-center gap-1.5 rounded-card border border-fg bg-bg px-4 font-mono text-xs font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
                  >
                    <ScanLine className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                    Checkpoint Scanner
                  </Link>
                </div>

                <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                  <input
                    id="code"
                    value={scanCode}
                    onChange={(event) => setScanCode(event.target.value.toUpperCase())}
                    placeholder="Enter standalone pass code…"
                    className="h-11 flex-1 rounded-card border border-line bg-bg px-4 font-mono text-sm uppercase tracking-widest text-fg placeholder:normal-case placeholder:tracking-normal placeholder:text-muted/60 focus:border-fg"
                    required
                    maxLength={64}
                    autoComplete="off"
                  />
                  <button
                    type="submit"
                    disabled={pending === "scan"}
                    className="inline-flex h-11 items-center justify-center rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                  >
                    {pending === "scan" ? "Checking…" : "Validate"}
                  </button>
                </div>

                {scanResult ? (
                  <div
                    role="status"
                    className={`mt-4 flex items-center gap-2.5 rounded-card border px-4 py-3 font-mono text-xs font-bold ${
                      scanResult.already_scanned
                        ? "border-accent text-accent"
                        : "border-stamp text-stamp"
                    }`}
                  >
                    {scanResult.already_scanned ? (
                      <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    )}
                    <span>
                      {scanResult.ticket.title}
                      {scanResult.ticket.tier_name ? ` (${scanResult.ticket.tier_name})` : ""} ·{" "}
                      {scanResult.ticket.ticket_code} ·{" "}
                      {scanResult.already_scanned ? "ALREADY SCANNED" : "ADMITTED"}
                    </span>
                  </div>
                ) : null}
              </form>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}