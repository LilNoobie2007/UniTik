"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  Expand,
  Eye,
  Hourglass,
  Layers,
  Lock,
  Mail,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  EventDiscoveryBar,
  type DiscoverySort,
  type DiscoveryWhen,
} from "../../components/EventDiscoveryBar";
import {
  formatTeamRange,
  formatTierPrice,
  type EventKind,
  type TeamMode,
  type TicketTier,
} from "../../components/TicketEventCard";
import {
  WalletWaitlistSection,
  type WaitlistItem,
} from "../../components/WalletWaitlistSection";
import { ApiError, api } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";

type CampusEvent = {
  id: string;
  title: string;
  description: string | null;
  event_date: string;
  venue: string;
  venue_url?: string | null;
  image_url?: string | null;
  committee_id?: string | null;
  committee_name?: string | null;
  event_kind?: EventKind;
  parent_event_id?: string | null;
  parent_event_title?: string | null;
  team_mode?: TeamMode;
  team_min_size?: number;
  team_max_size?: number;
  capacity?: number;
  sold_count?: number;
  remaining_seats?: number;
  max_tickets_per_user?: number;
  category_tags?: string[];
  page_views?: number;
  organizer_name: string;
  can_manage: boolean;
  tiers?: TicketTier[];
};

type EventsListResponse = {
  ok: true;
  events: CampusEvent[];
  available_tags?: string[];
};

type Entitlement = {
  id: string;
  event_id: string;
  title: string;
  event_kind: string;
  event_date: string;
  venue: string;
  tier_id: string | null;
  tier_name: string;
  tier_price: string;
  team_name: string | null;
  is_auto_gate: boolean;
  is_scanned: boolean;
  scanned_at: string | null;
  scanned_gate: string | null;
  granted_at: string | null;
};

type Pass = {
  event_id: string;
  title: string;
  description: string | null;
  event_date: string;
  venue: string;
  ticket_code: string;
  qr_token?: string;
  is_scanned: boolean;
  tier_id?: string | null;
  tier_name?: string;
  tier_price?: string;
  event_kind?: EventKind;
  is_master_pass?: boolean;
  team_name?: string | null;
  entitlements?: Entitlement[];
  issued_at?: string | null;
};

type TierSnapshot = {
  id: string;
  name: string;
  price: string;
  capacity: number;
  sold: number;
  remaining: number;
};

type BookResponse = {
  ok: true;
  ticket: Pass;
  pass_merged?: boolean;
  auto_gate_added?: boolean;
  booked_event_id?: string;
  email_sent?: boolean;
  email_error?: string | null;
  tier?: TierSnapshot;
  gate_tier?: (TierSnapshot & { event_id: string }) | null;
};

type CancelResponse = {
  ok: true;
  message: string;
  ticket_deleted: boolean;
  ticket_code: string;
  cancelled_event_id: string;
  ticket: Pass | null;
  tier: (TierSnapshot & { event_id: string }) | null;
  waitlist_promoted: boolean;
};

type WaitlistMutationResponse = {
  ok: true;
  message: string;
  waitlist: WaitlistItem[];
};

type NoticeBanner = {
  kind: "ok" | "warn";
  text: string;
};

const API_BASE = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost/UniTik/backend"
).replace(/\/+$/, "");

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getDateSpine(value: string): { month: string; day: string; time: string } {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return { month: "TBA", day: "--", time: "TBA" };
  }
  return {
    month: date.toLocaleDateString(undefined, { month: "short" }).toUpperCase(),
    day: date.toLocaleDateString(undefined, { day: "2-digit" }),
    time: date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
  };
}

function defaultTierId(event: CampusEvent): string {
  const tiers = event.tiers ?? [];
  const available = tiers.find((t) => t.remaining > 0);
  return available?.id ?? tiers[0]?.id ?? "";
}

function applyTierSnapshot(
  list: CampusEvent[],
  targetEventId: string,
  snapshot: TierSnapshot
): CampusEvent[] {
  return list.map((ev) => {
    if (ev.id !== targetEventId) return ev;
    const nextTiers = (ev.tiers ?? []).map((t) =>
      t.id === snapshot.id
        ? { ...t, sold: snapshot.sold, remaining: snapshot.remaining }
        : t
    );
    const totalCap = nextTiers.reduce((sum, t) => sum + t.capacity, 0);
    const totalSold = nextTiers.reduce((sum, t) => sum + t.sold, 0);
    return {
      ...ev,
      tiers: nextTiers,
      capacity: totalCap || ev.capacity,
      sold_count: totalSold,
      remaining_seats: Math.max(0, totalCap - totalSold),
    };
  });
}

function mergeTags(existing: string[], incoming: string[] | undefined): string[] {
  if (!incoming || incoming.length === 0) return existing;
  const map = new Map<string, string>();
  for (const t of existing) {
    map.set(t.toLowerCase(), t);
  }
  for (const t of incoming) {
    const clean = t.trim();
    if (clean !== "" && !map.has(clean.toLowerCase())) {
      map.set(clean.toLowerCase(), clean);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

function broadcastWalletSync() {
  if (typeof BroadcastChannel !== "undefined") {
    const ch = new BroadcastChannel("unitik-sync");
    ch.postMessage({ type: "wallet-updated", ts: Date.now() });
    ch.close();
  }
}

function buildEventsQuery(filters: {
  q: string;
  tag: string;
  when: DiscoveryWhen;
  sort: DiscoverySort;
}): string {
  const params = new URLSearchParams();
  if (filters.q.trim() !== "") params.set("q", filters.q.trim());
  if (filters.tag !== "") params.set("tag", filters.tag);
  if (filters.when !== "all") params.set("when", filters.when);
  if (filters.sort !== "date_asc") params.set("sort", filters.sort);
  const qs = params.toString();
  return qs !== "" ? `/events/list.php?${qs}` : "/events/list.php";
}

export default function WalletPage() {
  const { user, status: authStatus, error: authError } = useAuth();
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [tickets, setTickets] = useState<Pass[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistItem[]>([]);
  const [selectedTiers, setSelectedTiers] = useState<Record<string, string>>({});
  const [teamNames, setTeamNames] = useState<Record<string, string>>({});

  // Milestone 20 Discovery Filters
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [whenFilter, setWhenFilter] = useState<DiscoveryWhen>("all");
  const [sortBy, setSortBy] = useState<DiscoverySort>("date_asc");
  const [feedLoading, setFeedLoading] = useState(false);

  const [dataLoading, setDataLoading] = useState(false);
  const [pageError, setPageError] = useState("");
  const [notice, setNotice] = useState<NoticeBanner | null>(null);
  const [bookingId, setBookingId] = useState("");
  const [cancellingKey, setCancellingKey] = useState("");
  const [waitlistBusyId, setWaitlistBusyId] = useState("");
  const [leavingWaitlistId, setLeavingWaitlistId] = useState("");
  const [emailingCode, setEmailingCode] = useState("");
  const [downloadingCode, setDownloadingCode] = useState("");
  const [activePass, setActivePass] = useState<Pass | null>(null);

  const syncInFlightRef = useRef(false);
  const eventsSyncInFlightRef = useRef(false);
  const hasMountedFilterRef = useRef(false);
  const filterRef = useRef({
    q: "",
    tag: "",
    when: "all" as DiscoveryWhen,
    sort: "date_asc" as DiscoverySort,
  });

  // Debounced page_views tracking refs
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const sentViewIdsRef = useRef<Set<string>>(new Set());
  const pendingViewIdsRef = useRef<Set<string>>(new Set());
  const viewTimerRef = useRef<number | null>(null);

  const mustChangePassword = Boolean(user?.must_change_password);

  useEffect(() => {
    document.title = "Wallet · UniTik";
  }, []);

  // Debounce search input (280ms) before hitting /events/list.php
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    filterRef.current = {
      q: debouncedSearch,
      tag: selectedTag,
      when: whenFilter,
      sort: sortBy,
    };
  }, [debouncedSearch, selectedTag, whenFilter, sortBy]);

  const flushViewQueue = useCallback(async () => {
    const batch = Array.from(pendingViewIdsRef.current).slice(0, 12);
    if (batch.length === 0) return;

    for (const id of batch) {
      pendingViewIdsRef.current.delete(id);
      sentViewIdsRef.current.add(id);
    }

    try {
      const res = await api<{
        ok: true;
        incremented: string[];
        views: Record<string, number>;
      }>("/events/view.php", {
        method: "POST",
        body: JSON.stringify({ event_ids: batch }),
      });

      if (res.views && Object.keys(res.views).length > 0) {
        setEvents((prev) =>
          prev.map((ev) => {
            const updated = res.views[ev.id.toLowerCase()];
            return typeof updated === "number" ? { ...ev, page_views: updated } : ev;
          })
        );
      }
    } catch {
      // Analytics failures never interrupt booking or discovery
    }
  }, []);

  const queueEventView = useCallback(
    (eventId: string) => {
      const normalized = eventId.toLowerCase();
      if (
        sentViewIdsRef.current.has(normalized) ||
        pendingViewIdsRef.current.has(normalized)
      ) {
        return;
      }
      pendingViewIdsRef.current.add(normalized);
      if (viewTimerRef.current !== null) {
        window.clearTimeout(viewTimerRef.current);
      }
      viewTimerRef.current = window.setTimeout(() => {
        viewTimerRef.current = null;
        void flushViewQueue();
      }, 1200);
    },
    [flushViewQueue]
  );

  useEffect(() => {
    return () => {
      if (viewTimerRef.current !== null) {
        window.clearTimeout(viewTimerRef.current);
      }
    };
  }, []);

  const syncTickets = useCallback(async () => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    try {
      const ticketRes = await api<{
        ok: true;
        tickets: Pass[];
        waitlist?: WaitlistItem[];
      }>("/tickets/mine.php");
      setTickets(ticketRes.tickets);
      if (Array.isArray(ticketRes.waitlist)) {
        setWaitlist(ticketRes.waitlist);
      }
      setActivePass((current) => {
        if (current === null) return null;
        const fresh = ticketRes.tickets.find((t) => t.ticket_code === current.ticket_code);
        return fresh ?? null;
      });
    } catch {
      // Silent background sync
    } finally {
      syncInFlightRef.current = false;
    }
  }, []);

  const syncEvents = useCallback(async (showSpinner = false) => {
    if (eventsSyncInFlightRef.current) return;
    eventsSyncInFlightRef.current = true;
    if (showSpinner) setFeedLoading(true);
    try {
      const eventRes = await api<EventsListResponse>(buildEventsQuery(filterRef.current));
      setEvents(eventRes.events);
      setAllTags((prev) => mergeTags(prev, eventRes.available_tags));
      setSelectedTiers((prev) => {
        const next: Record<string, string> = { ...prev };
        for (const ev of eventRes.events) {
          if (!next[ev.id]) {
            next[ev.id] = defaultTierId(ev);
          }
        }
        return next;
      });
    } catch {
      // Silent background sync
    } finally {
      eventsSyncInFlightRef.current = false;
      if (showSpinner) setFeedLoading(false);
    }
  }, []);

  // Initial wallet & campus feed load
  useEffect(() => {
    if (authStatus !== "authenticated" || user?.role !== "student" || mustChangePassword) return;

    let cancelled = false;
    setDataLoading(true);
    setPageError("");

    Promise.all([
      api<EventsListResponse>("/events/list.php"),
      api<{ ok: true; tickets: Pass[]; waitlist?: WaitlistItem[] }>("/tickets/mine.php"),
    ])
      .then(([eventRes, ticketRes]) => {
        if (cancelled) return;
        setEvents(eventRes.events);
        setAllTags((prev) => mergeTags(prev, eventRes.available_tags));
        setTickets(ticketRes.tickets);
        setWaitlist(Array.isArray(ticketRes.waitlist) ? ticketRes.waitlist : []);
        setSelectedTiers((prev) => {
          const next: Record<string, string> = { ...prev };
          for (const ev of eventRes.events) {
            if (!next[ev.id]) {
              next[ev.id] = defaultTierId(ev);
            }
          }
          return next;
        });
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
  }, [authStatus, user?.role, mustChangePassword]);

  // Live server-side re-query whenever search/tag/date/sort changes
  useEffect(() => {
    if (authStatus !== "authenticated" || user?.role !== "student" || mustChangePassword) return;
    if (!hasMountedFilterRef.current) {
      hasMountedFilterRef.current = true;
      return;
    }

    let cancelled = false;
    setFeedLoading(true);
    api<EventsListResponse>(
      buildEventsQuery({
        q: debouncedSearch,
        tag: selectedTag,
        when: whenFilter,
        sort: sortBy,
      })
    )
      .then((eventRes) => {
        if (cancelled) return;
        setEvents(eventRes.events);
        setAllTags((prev) => mergeTags(prev, eventRes.available_tags));
        setSelectedTiers((prev) => {
          const next: Record<string, string> = { ...prev };
          for (const ev of eventRes.events) {
            if (!next[ev.id]) {
              next[ev.id] = defaultTierId(ev);
            }
          }
          return next;
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setPageError(failureMessage(err));
      })
      .finally(() => {
        if (!cancelled) setFeedLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, selectedTag, whenFilter, sortBy, authStatus, user?.role, mustChangePassword]);

  // Observe visible event cards and batch-track page_views with 1.2s dwell debounce
  useEffect(() => {
    if (
      authStatus !== "authenticated" ||
      user?.role !== "student" ||
      mustChangePassword ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }

    const container = feedContainerRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.eventViewId;
          if (id) {
            queueEventView(id);
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.45 }
    );

    const nodes = container.querySelectorAll<HTMLElement>("[data-event-view-id]");
    nodes.forEach((node) => {
      const id = node.dataset.eventViewId?.toLowerCase();
      if (id && !sentViewIdsRef.current.has(id)) {
        observer.observe(node);
      }
    });

    return () => observer.disconnect();
  }, [events, authStatus, user?.role, mustChangePassword, queueEventView]);

  const shouldPollWallet = useMemo(
    () =>
      waitlist.length > 0 ||
      tickets.some(
        (t) =>
          !t.is_scanned || (t.entitlements ?? []).some((ent) => !ent.is_scanned)
      ),
    [tickets, waitlist.length]
  );

  useEffect(() => {
    if (authStatus !== "authenticated" || user?.role !== "student" || mustChangePassword) return;

    const handleVisibleOrFocus = () => {
      if (document.visibilityState === "visible") {
        void syncTickets();
        void syncEvents(false);
      }
    };

    window.addEventListener("focus", handleVisibleOrFocus);
    document.addEventListener("visibilitychange", handleVisibleOrFocus);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("unitik-sync");
      channel.onmessage = () => {
        void syncTickets();
        void syncEvents(false);
      };
    }

    const intervalId = shouldPollWallet
      ? window.setInterval(() => {
          if (document.visibilityState === "visible") {
            void syncTickets();
          }
        }, 4000)
      : null;

    return () => {
      window.removeEventListener("focus", handleVisibleOrFocus);
      document.removeEventListener("visibilitychange", handleVisibleOrFocus);
      channel?.close();
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [authStatus, user?.role, mustChangePassword, shouldPollWallet, syncTickets, syncEvents]);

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

  const { entitledEventIds, masterPassByFestId, standaloneHeldCounts } = useMemo(() => {
    const unlocked = new Set<string>();
    const masterByFest: Record<string, Pass> = {};
    const standaloneCounts: Record<string, number> = {};

    for (const t of tickets) {
      const ents = t.entitlements ?? [];
      if (t.is_master_pass || t.event_kind === "fest" || ents.length > 0) {
        masterByFest[t.event_id] = t;
        for (const ent of ents) {
          unlocked.add(ent.event_id);
        }
      } else {
        standaloneCounts[t.event_id] = (standaloneCounts[t.event_id] || 0) + 1;
      }
    }

    return {
      entitledEventIds: unlocked,
      masterPassByFestId: masterByFest,
      standaloneHeldCounts: standaloneCounts,
    };
  }, [tickets]);

  const waitlistByTierId = useMemo(() => {
    const map: Record<string, WaitlistItem> = {};
    for (const item of waitlist) {
      map[item.tier_id] = item;
    }
    return map;
  }, [waitlist]);

  function resetDiscoveryFilters() {
    setSearchInput("");
    setDebouncedSearch("");
    setSelectedTag("");
    setWhenFilter("all");
    setSortBy("date_asc");
  }

  async function book(event: CampusEvent, tierId: string) {
    setPageError("");
    setNotice(null);

    const isTeamEvent = event.team_mode === "team";
    const trimmedTeam = (teamNames[event.id] ?? "").trim();
    if (isTeamEvent && (trimmedTeam.length < 2 || trimmedTeam.length > 100)) {
      setPageError(
        `Enter your team name (2–100 characters) before booking "${event.title}".`
      );
      return;
    }

    setBookingId(event.id);
    try {
      const data = await api<BookResponse>("/tickets/book.php", {
        method: "POST",
        body: JSON.stringify({
          event_id: event.id,
          ...(tierId !== "" ? { tier_id: tierId } : {}),
          ...(isTeamEvent ? { team_name: trimmedTeam } : {}),
        }),
      });

      setTickets((current) => {
        const exists = current.some((t) => t.ticket_code === data.ticket.ticket_code);
        if (exists) {
          return current.map((t) =>
            t.ticket_code === data.ticket.ticket_code ? data.ticket : t
          );
        }
        return [data.ticket, ...current];
      });

      setActivePass((current) =>
        current && current.ticket_code === data.ticket.ticket_code ? data.ticket : current
      );

      if (isTeamEvent) {
        setTeamNames((prev) => ({ ...prev, [event.id]: "" }));
      }

      const leadText = data.pass_merged
        ? `Added "${event.title}" to your existing Master Fest QR (${data.ticket.ticket_code})!`
        : data.auto_gate_added
          ? `Registered for "${event.title}" + complimentary Main Gate Pass on one Master Fest QR!`
          : `Seat booked for "${event.title}"!`;

      setNotice({
        kind: data.email_sent ? "ok" : "warn",
        text: data.email_sent
          ? `${leadText} Signed QR stub emailed to ${user?.email ?? "your inbox"}.`
          : data.email_error
            ? `${leadText} (${data.email_error})`
            : leadText,
      });

      setEvents((current) => {
        let next = current;
        if (data.tier) {
          next = applyTierSnapshot(next, event.id, data.tier);
        }
        if (data.gate_tier) {
          next = applyTierSnapshot(next, data.gate_tier.event_id, data.gate_tier);
        }
        return next;
      });
      broadcastWalletSync();
    } catch (err) {
      setPageError(failureMessage(err));
      if (err instanceof ApiError && (err.status === 409 || err.status === 403)) {
        void syncEvents(false);
      }
    } finally {
      setBookingId("");
    }
  }

  async function joinWaitlist(event: CampusEvent, tierId: string) {
    if (!tierId) return;
    setPageError("");
    setNotice(null);

    const isTeamEvent = event.team_mode === "team";
    const trimmedTeam = (teamNames[event.id] ?? "").trim();
    if (isTeamEvent && (trimmedTeam.length < 2 || trimmedTeam.length > 100)) {
      setPageError(
        `Enter your team name (2–100 characters) before joining the waitlist for "${event.title}".`
      );
      return;
    }

    setWaitlistBusyId(event.id);
    try {
      const res = await api<WaitlistMutationResponse>("/tickets/waitlist.php", {
        method: "POST",
        body: JSON.stringify({
          action: "join",
          event_id: event.id,
          tier_id: tierId,
          ...(isTeamEvent ? { team_name: trimmedTeam } : {}),
        }),
      });
      setWaitlist(res.waitlist);
      if (isTeamEvent) {
        setTeamNames((prev) => ({ ...prev, [event.id]: "" }));
      }
      setNotice({ kind: "ok", text: res.message });
      broadcastWalletSync();
    } catch (err) {
      setPageError(failureMessage(err));
      if (err instanceof ApiError && err.status === 409) {
        void syncEvents(false);
      }
    } finally {
      setWaitlistBusyId("");
    }
  }

  async function leaveWaitlist(item: WaitlistItem) {
    setPageError("");
    setNotice(null);
    setLeavingWaitlistId(item.id);
    try {
      const res = await api<WaitlistMutationResponse>("/tickets/waitlist.php", {
        method: "POST",
        body: JSON.stringify({
          action: "leave",
          waitlist_id: item.id,
        }),
      });
      setWaitlist(res.waitlist);
      setNotice({ kind: "ok", text: res.message });
      broadcastWalletSync();
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setLeavingWaitlistId("");
    }
  }

  async function cancelPass(
    ticketCode: string,
    label: string,
    entitlementId?: string
  ) {
    const promptText = entitlementId
      ? `Cancel "${label}" from your Master Fest QR? Your freed seat will immediately go to the next waitlisted student or campus pool.`
      : `Cancel your pass for "${label}" (${ticketCode})? This cannot be undone and immediately releases your seat.`;
    if (!window.confirm(promptText)) {
      return;
    }

    const busyKey = entitlementId ? `${ticketCode}:${entitlementId}` : ticketCode;
    setCancellingKey(busyKey);
    setPageError("");
    setNotice(null);
    try {
      const res = await api<CancelResponse>("/tickets/cancel.php", {
        method: "POST",
        body: JSON.stringify({
          ticket_code: ticketCode,
          ...(entitlementId ? { entitlement_id: entitlementId } : {}),
        }),
      });

      setTickets((current) => {
        if (res.ticket_deleted || res.ticket === null) {
          return current.filter((t) => t.ticket_code !== ticketCode);
        }
        return current.map((t) =>
          t.ticket_code === ticketCode ? res.ticket! : t
        );
      });

      setActivePass((current) => {
        if (!current || current.ticket_code !== ticketCode) return current;
        return res.ticket_deleted ? null : res.ticket;
      });

      if (res.tier) {
        setEvents((current) =>
          applyTierSnapshot(current, res.tier!.event_id, res.tier!)
        );
      } else {
        void syncEvents(false);
      }

      setNotice({ kind: "ok", text: res.message });
      broadcastWalletSync();
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setCancellingKey("");
    }
  }

  async function emailPass(ticketCode: string) {
    setEmailingCode(ticketCode);
    setPageError("");
    setNotice(null);
    try {
      const res = await api<{ ok: true; message: string }>("/tickets/resend_email.php", {
        method: "POST",
        body: JSON.stringify({ ticket_code: ticketCode }),
      });
      setNotice({ kind: "ok", text: res.message });
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setEmailingCode("");
    }
  }

  async function downloadStub(ticketCode: string) {
    setDownloadingCode(ticketCode);
    setPageError("");
    setNotice(null);
    try {
      const res = await fetch(
        `${API_BASE}/tickets/download_pass.php?ticket_code=${encodeURIComponent(ticketCode)}`,
        {
          method: "GET",
          credentials: "include",
        }
      );

      if (!res.ok) {
        let message = "Pass stub could not be downloaded.";
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson?.error) message = errJson.error;
        } catch {
          // Keep default error message
        }
        throw new ApiError(res.status, message);
      }

      const renderer = res.headers.get("X-Pass-Renderer");
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = `UniTik-Pass-${ticketCode}.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(blobUrl);

      setNotice({
        kind: "ok",
        text:
          renderer === "python-engine"
            ? `Downloaded high-DPI PNG pass stub (${ticketCode}) via Python Engine.`
            : `Downloaded PNG pass stub (${ticketCode}).`,
      });
    } catch (err) {
      setPageError(failureMessage(err));
    } finally {
      setDownloadingCode("");
    }
  }

  function renderBookingCard(event: CampusEvent, nested = false, showParentHint = false) {
    const kind: EventKind = event.event_kind ?? "standalone";
    const isFestFlow = kind === "fest" || kind === "sub_event";
    const isTeamEvent = event.team_mode === "team";
    const alreadyOnMaster = isFestFlow && entitledEventIds.has(event.id);
    const parentFestId = kind === "fest" ? event.id : event.parent_event_id ?? "";
    const existingMaster = parentFestId ? masterPassByFestId[parentFestId] ?? null : null;

    const heldCount = standaloneHeldCounts[event.id] || 0;
    const maxLimit = event.max_tickets_per_user ?? 5;
    const limitReached = !isFestFlow && heldCount >= maxLimit;

    const spine = getDateSpine(event.event_date);
    const tiers = event.tiers ?? [];
    const activeTierId = selectedTiers[event.id] || defaultTierId(event);
    const activeTier = tiers.find((t) => t.id === activeTierId) ?? tiers[0] ?? null;
    const tierSoldOut = activeTier !== null && activeTier.remaining <= 0;
    const waitEntry = activeTier ? waitlistByTierId[activeTier.id] ?? null : null;
    const tags = event.category_tags ?? [];
    const views = event.page_views ?? 0;

    const canJoinWaitlist =
      tierSoldOut &&
      activeTier !== null &&
      !alreadyOnMaster &&
      !limitReached &&
      waitEntry === null;

    const isBusy = bookingId === event.id || waitlistBusyId === event.id;
    const disabled =
      alreadyOnMaster || limitReached || waitEntry !== null || isBusy;

    let buttonLabel = "Book Seat";
    if (alreadyOnMaster) {
      buttonLabel = "On Master QR";
    } else if (waitEntry !== null) {
      buttonLabel = `Waitlisted #${waitEntry.position}`;
    } else if (limitReached) {
      buttonLabel = "Limit Reached";
    } else if (waitlistBusyId === event.id) {
      buttonLabel = "Joining Queue…";
    } else if (bookingId === event.id) {
      buttonLabel = "Booking…";
    } else if (canJoinWaitlist) {
      buttonLabel = "Join Waitlist";
    } else if (kind === "fest") {
      buttonLabel = "Get Gate Pass";
    } else if (kind === "sub_event" && existingMaster) {
      buttonLabel = "Add to Master QR";
    } else if (kind === "sub_event") {
      buttonLabel = "Register + Gate Pass";
    }

    return (
      <article
        data-event-view-id={event.id}
        className={`flex flex-col border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)] sm:flex-row ${
          nested ? "bg-surface" : ""
        }`}
      >
        <div className="flex shrink-0 items-center justify-between bg-fg px-5 py-3 text-bg sm:w-28 sm:flex-col sm:justify-center sm:py-6">
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] opacity-75">
            {spine.month}
          </span>
          <span className="font-display text-3xl font-bold leading-none tracking-tight sm:my-1 sm:text-4xl">
            {spine.day}
          </span>
          <span className="font-mono text-[11px] text-accent">{spine.time}</span>
        </div>

        <div className="flex flex-1 flex-col justify-between gap-4 p-5 sm:p-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
                Hosted by {event.organizer_name}
                {event.committee_name ? ` · ${event.committee_name}` : ""}
              </p>

              <div className="flex flex-wrap items-center gap-1.5">
                {kind === "fest" ? (
                  <span className="inline-flex items-center gap-1 border border-fg bg-fg px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-bg">
                    <Layers className="h-3 w-3 text-accent" strokeWidth={2} />
                    Umbrella Fest · Main Gate
                  </span>
                ) : null}
                {kind === "sub_event" ? (
                  <span className="inline-flex items-center gap-1 border border-fg bg-bg px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-fg">
                    <Layers className="h-3 w-3 text-accent" strokeWidth={2} />
                    {showParentHint && event.parent_event_title
                      ? `Sub-Event · ${event.parent_event_title}`
                      : "Sub-Event"}
                  </span>
                ) : null}
                {isTeamEvent ? (
                  <span className="inline-flex items-center gap-1 border border-stamp px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-stamp">
                    <Users className="h-3 w-3" strokeWidth={2} />
                    Team · {formatTeamRange(event.team_min_size, event.team_max_size)}
                  </span>
                ) : null}
                {alreadyOnMaster ? (
                  <span className="inline-flex items-center gap-1 border border-stamp bg-stamp/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-stamp">
                    <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
                    Unlocked
                  </span>
                ) : null}
              </div>
            </div>

            <h3 className="mt-1.5 font-display text-2xl font-bold leading-snug tracking-tight text-fg">
              {event.title}
            </h3>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                {event.venue}
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <Clock className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                {formatWhen(event.event_date)}
              </span>
              <span
                className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums"
                title="Unique debounced page views"
              >
                <Eye className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                {views.toLocaleString()} {views === 1 ? "view" : "views"}
              </span>
              {event.venue_url ? (
                <a
                  href={event.venue_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent underline underline-offset-4"
                >
                  Venue Map
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </a>
              ) : null}
            </div>

            {tags.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {tags.map((tag) => {
                  const active = selectedTag.toLowerCase() === tag.toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedTag(active ? "" : tag)}
                      className={`rounded-sm border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                        active
                          ? "border-fg bg-accent text-accent-fg"
                          : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                      }`}
                    >
                      #{tag}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {event.description ? (
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
                {event.description}
              </p>
            ) : null}

            {kind === "sub_event" && !alreadyOnMaster ? (
              <p className="mt-2.5 font-mono text-[11px] text-muted">
                {existingMaster
                  ? `Merges into your existing Master QR (${existingMaster.ticket_code}) — no duplicate QR created.`
                  : "Automatically unlocks a free Main Gate Pass on your unified Master Fest QR."}
              </p>
            ) : null}
          </div>

          {tiers.length > 0 ? (
            <div className="space-y-2 border-t border-dashed border-line pt-3.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
                Select Ticket Tier
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {tiers.map((tier) => {
                  const selected = activeTier?.id === tier.id;
                  const soldOut = tier.remaining <= 0;
                  const tierWait = waitlistByTierId[tier.id] ?? null;
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      disabled={alreadyOnMaster}
                      onClick={() => {
                        queueEventView(event.id);
                        setSelectedTiers((prev) => ({
                          ...prev,
                          [event.id]: tier.id,
                        }));
                      }}
                      className={`flex items-center justify-between gap-2 rounded-card border px-3 py-2 text-left transition-colors ${
                        selected
                          ? "border-fg bg-fg text-bg"
                          : "border-line bg-bg text-fg hover:border-fg"
                      } ${alreadyOnMaster ? "opacity-60" : ""}`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-bold">{tier.name}</p>
                        <p
                          className={`font-mono text-[10px] tabular-nums ${
                            selected ? "text-bg/75" : "text-muted"
                          }`}
                        >
                          {tierWait
                            ? `WAITLIST #${tierWait.position}`
                            : soldOut
                              ? "SOLD OUT · WAITLIST OPEN"
                              : `${tier.remaining} / ${tier.capacity} seats left`}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-xs font-bold tabular-nums ${
                          selected ? "text-accent" : "text-fg"
                        }`}
                      >
                        {formatTierPrice(tier.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {isTeamEvent && !alreadyOnMaster && !limitReached && waitEntry === null ? (
            <div className="border-t border-dashed border-line pt-3.5">
              <label
                htmlFor={`team-name-${event.id}`}
                className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-fg"
              >
                <Users className="h-3.5 w-3.5 text-stamp" strokeWidth={1.75} />
                Your Team Name (Required · {formatTeamRange(event.team_min_size, event.team_max_size)})
              </label>
              <input
                id={`team-name-${event.id}`}
                type="text"
                maxLength={100}
                value={teamNames[event.id] ?? ""}
                onChange={(e) =>
                  setTeamNames((prev) => ({ ...prev, [event.id]: e.target.value }))
                }
                placeholder="Enter exact shared team name (e.g. Striker FC)"
                className="mt-1.5 h-10 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg placeholder:text-muted/60 focus:border-fg"
              />
            </div>
          ) : null}
        </div>

        <div className="relative flex shrink-0 items-center justify-between gap-4 border-t border-dashed border-line p-5 sm:w-56 sm:flex-col sm:justify-center sm:border-l sm:border-t-0 sm:p-6">
          <span
            aria-hidden="true"
            className="hidden sm:block absolute -left-2.5 -top-[1px] h-2.5 w-5 rounded-b-full border-x border-b border-fg bg-bg"
          />
          <span
            aria-hidden="true"
            className="hidden sm:block absolute -bottom-[1px] -left-2.5 h-2.5 w-5 rounded-t-full border-x border-t border-fg bg-bg"
          />

          <div className="space-y-1 text-left sm:text-center">
            {activeTier ? (
              <>
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                  {activeTier.name}
                </p>
                <p className="font-mono text-xl font-bold tabular-nums text-fg">
                  {formatTierPrice(activeTier.price)}
                </p>
              </>
            ) : null}
            <p className="font-mono text-[11px] font-semibold tabular-nums text-muted">
              {waitEntry
                ? `FIFO Queue #${waitEntry.position}/${waitEntry.queue_total}`
                : tierSoldOut
                  ? "0 seats · FIFO queue"
                  : isFestFlow
                    ? alreadyOnMaster
                      ? "1 / 1 registered"
                      : "1 spot / student"
                    : `Quota: ${heldCount} / ${maxLimit} held`}
            </p>
          </div>

          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (canJoinWaitlist && activeTier) {
                void joinWaitlist(event, activeTier.id);
              } else {
                void book(event, activeTier?.id ?? "");
              }
            }}
            className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-card border border-fg px-4 font-mono text-xs font-bold uppercase tracking-wider transition-transform sm:w-full ${
              alreadyOnMaster
                ? "border-stamp bg-stamp/10 text-stamp cursor-default"
                : waitEntry !== null
                  ? "border-fg bg-bg text-fg cursor-default"
                  : limitReached
                    ? "bg-bg text-muted opacity-60 cursor-not-allowed"
                    : canJoinWaitlist
                      ? "bg-fg text-bg shadow-[3px_3px_0px_var(--accent)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                      : "bg-accent text-accent-fg shadow-[3px_3px_0px_var(--fg)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
            }`}
          >
            {alreadyOnMaster ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            ) : canJoinWaitlist || waitEntry !== null ? (
              <Hourglass className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
            ) : (
              <Ticket className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            )}
            <span className="truncate">{buttonLabel}</span>
          </button>
        </div>
      </article>
    );
  }

  const validCount = tickets.filter((t) => !t.is_scanned).length;
  const scannedCount = tickets.length - validCount;
  const hasFiltersActive =
    debouncedSearch !== "" || selectedTag !== "" || whenFilter !== "all" || sortBy !== "date_asc";
  const isLoading =
    authStatus === "loading" ||
    (authStatus === "authenticated" &&
      user?.role === "student" &&
      !mustChangePassword &&
      dataLoading);

  return (
    <section className="mx-auto max-w-6xl px-5 py-12 md:py-20">
      <p className="font-mono text-xs uppercase tracking-[0.2em] text-muted">Student Wallet</p>

      {isLoading ? (
        <div className="mt-6 border-t border-line pt-8">
          <h1 className="font-display text-4xl font-bold tracking-tight text-fg md:text-5xl">
            Checking this browser…
          </h1>
          <p className="mt-3 font-mono text-xs uppercase tracking-wider text-muted">
            Syncing session, Master Fest QRs &amp; campus discovery feed
          </p>
        </div>
      ) : null}

      {authStatus === "signed-out" ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            Sign in to hold a ticket.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Booking uses your campus session. This wallet never stores a user id locally.
          </p>
          <Link
            href="/login"
            className="mt-7 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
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
            The wallet didn&apos;t load.
          </h1>
          <p role="alert" className="mt-3 text-sm leading-relaxed text-muted">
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
            Secure your account to unlock Wallet.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            You signed in with a temporary committee password. Set your own strong password and
            confirm your Campus Roll Number on the Dashboard first.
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

      {authStatus === "authenticated" &&
      user !== null &&
      !mustChangePassword &&
      user.role !== "student" ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
            Role · {user.role}
          </p>
          <h1 className="mt-2 font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            Planners don&apos;t book from here.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Event planners publish, edit, and scan passes. Student accounts are the ones that hold
            tickets.
          </p>
          <Link
            href="/events"
            className="mt-7 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
          >
            Open the events desk
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
        </div>
      ) : null}

      {!isLoading &&
      authStatus === "authenticated" &&
      !mustChangePassword &&
      user?.role === "student" ? (
        <div className="mt-4 space-y-14">
          <div className="flex flex-col gap-8 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-fg md:text-5xl">
                Your tickets.
              </h1>
              <p className="mt-3 max-w-xl text-base leading-relaxed text-muted">
                Discover campus events by search or category tag, combine Umbrella Fest competitions
                onto one Master QR, or join FIFO waitlists for sold-out tiers.
              </p>
            </div>

            <div className="grid grid-cols-4 divide-x divide-line border border-line bg-surface rounded-card">
              <div className="px-4 py-3 sm:px-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Active
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg">
                  {validCount}
                </p>
              </div>
              <div className="px-4 py-3 sm:px-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Waitlist
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-accent">
                  {waitlist.length}
                </p>
              </div>
              <div className="px-4 py-3 sm:px-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Used
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg">
                  {scannedCount}
                </p>
              </div>
              <div className="px-4 py-3 sm:px-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Showing
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg">
                  {events.length}
                </p>
              </div>
            </div>
          </div>

          {notice !== null ? (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 border bg-surface px-4 py-3 rounded-card text-sm text-fg ${
                notice.kind === "ok" ? "border-stamp" : "border-fg"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2
                  className={`h-4 w-4 shrink-0 ${
                    notice.kind === "ok" ? "text-stamp" : "text-fg"
                  }`}
                  strokeWidth={1.75}
                />
                <span>{notice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notice"
                className="inline-flex h-6 w-6 items-center justify-center text-muted hover:text-fg"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>
          ) : null}

          {pageError !== "" ? (
            <div
              role="alert"
              className="flex items-start gap-3 border border-accent bg-surface px-4 py-3 rounded-card text-sm text-fg"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
              <span>{pageError}</span>
            </div>
          ) : null}

          {/* IN YOUR POCKET: Master Fest QRs & Standalone Passes */}
          <div>
            <div className="flex items-baseline justify-between border-b border-line pb-3">
              <h2 className="font-display text-2xl font-bold tracking-tight text-fg md:text-3xl">
                In your pocket
              </h2>
              <span className="font-mono text-xs uppercase tracking-widest text-muted tabular-nums">
                {tickets.length} {tickets.length === 1 ? "Pass" : "Passes"}
              </span>
            </div>

            {tickets.length === 0 ? (
              <div className="mt-6 flex items-center gap-3 border border-dashed border-line bg-surface p-8 rounded-card text-muted">
                <Ticket className="h-5 w-5 shrink-0 text-fg" strokeWidth={1.75} />
                <p className="text-sm">No passes yet. Book an upcoming campus event below.</p>
              </div>
            ) : (
              <ul className="mt-6 grid gap-6 md:grid-cols-2">
                {tickets.map((ticket) => {
                  const isEmailing = emailingCode === ticket.ticket_code;
                  const isDownloading = downloadingCode === ticket.ticket_code;
                  const isCancellingStandalone = cancellingKey === ticket.ticket_code;
                  const entitlements = ticket.entitlements ?? [];
                  const isMaster = Boolean(ticket.is_master_pass) || entitlements.length > 0;
                  const usedEntitlements = entitlements.filter((e) => e.is_scanned).length;
                  const hasSubEventEntitlements = entitlements.some(
                    (e) => e.event_kind === "sub_event"
                  );

                  return (
                    <li
                      key={ticket.ticket_code}
                      className={`flex flex-col justify-between border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)] ${
                        ticket.is_scanned ? "opacity-80" : ""
                      }`}
                    >
                      <div className="p-6">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {isMaster ? (
                            <span className="inline-flex items-center gap-1.5 border border-fg bg-fg px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-bg">
                              <Layers className="h-3 w-3 text-accent" strokeWidth={2} />
                              Master Fest QR · {entitlements.length} Unlocked
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
                              {ticket.tier_name ?? "General Admission"} ·{" "}
                              {formatTierPrice(ticket.tier_price ?? "0")}
                            </span>
                          )}

                          {ticket.is_scanned ? (
                            <span className="inline-flex items-center gap-1.5 border border-accent px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-accent">
                              <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
                              {isMaster ? "All Checked In" : "Checked In"}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 border border-stamp px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-stamp">
                              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                              {isMaster && usedEntitlements > 0
                                ? `${usedEntitlements}/${entitlements.length} Used`
                                : "Confirmed"}
                            </span>
                          )}
                        </div>

                        <h3 className="mt-4 font-display text-2xl font-bold leading-snug tracking-tight text-fg">
                          {ticket.title}
                        </h3>

                        {ticket.team_name && !isMaster ? (
                          <p className="mt-2 inline-flex items-center gap-1.5 border border-fg bg-bg px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-fg">
                            <Users className="h-3 w-3 text-accent" strokeWidth={2} />
                            Team: {ticket.team_name}
                          </p>
                        ) : null}

                        <div className="mt-3 space-y-1.5 text-xs text-muted">
                          <p className="flex items-center gap-2">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-fg" strokeWidth={1.75} />
                            <span>{ticket.venue}</span>
                          </p>
                          <p className="flex items-center gap-2 font-mono tabular-nums">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-fg" strokeWidth={1.75} />
                            <span>{formatWhen(ticket.event_date)}</span>
                          </p>
                        </div>

                        {isMaster && entitlements.length > 0 ? (
                          <div className="mt-4 border-t border-dashed border-line pt-3.5">
                            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
                              Unlocked Checkpoints on This QR
                            </p>
                            <ul className="mt-2 space-y-2">
                              {entitlements.map((ent) => {
                                const entBusy =
                                  cancellingKey === `${ticket.ticket_code}:${ent.id}`;
                                const blockedBySubEvents =
                                  ent.event_kind === "fest" && hasSubEventEntitlements;
                                const canCancelEnt = !ent.is_scanned && !blockedBySubEvents;

                                return (
                                  <li
                                    key={ent.id}
                                    className="flex items-center justify-between gap-2 rounded-card border border-line bg-bg px-3 py-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold text-fg">
                                        {ent.event_kind === "fest"
                                          ? "Main Gate Pass"
                                          : ent.title}
                                      </p>
                                      <p className="truncate font-mono text-[10px] text-muted">
                                        {ent.tier_name}
                                        {ent.team_name ? ` · Team: ${ent.team_name}` : ""}
                                      </p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      <span
                                        className={`border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                                          ent.is_scanned
                                            ? "border-accent text-accent"
                                            : "border-stamp text-stamp"
                                        }`}
                                      >
                                        {ent.is_scanned ? "Used" : "Ready"}
                                      </span>
                                      {canCancelEnt ? (
                                        <button
                                          type="button"
                                          disabled={entBusy}
                                          onClick={() =>
                                            void cancelPass(
                                              ticket.ticket_code,
                                              ent.event_kind === "fest"
                                                ? `${ticket.title} (Main Gate)`
                                                : ent.title,
                                              ent.id
                                            )
                                          }
                                          title="Cancel this checkpoint and release seat"
                                          className="inline-flex h-6 items-center gap-1 rounded-sm border border-line bg-surface px-2 font-mono text-[10px] font-bold uppercase text-muted hover:border-accent hover:text-accent disabled:opacity-50"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                          {entBusy ? "…" : "Drop"}
                                        </button>
                                      ) : null}
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        ) : null}
                      </div>

                      <div className="relative flex items-center">
                        <span
                          aria-hidden="true"
                          className="absolute -left-[1px] h-5 w-2.5 rounded-r-full border-y border-r border-fg bg-bg"
                        />
                        <div className="w-full border-t border-dashed border-line" />
                        <span
                          aria-hidden="true"
                          className="absolute -right-[1px] h-5 w-2.5 rounded-l-full border-y border-l border-fg bg-bg"
                        />
                      </div>

                      <div className="flex flex-col items-center justify-between gap-5 p-6 sm:flex-row">
                        <div className="rounded-sm border border-[#111111] bg-white p-3">
                          <QRCodeCanvas
                            value={ticket.qr_token ?? ticket.ticket_code}
                            size={128}
                            level="H"
                            includeMargin={true}
                            bgColor="#ffffff"
                            fgColor="#111111"
                            imageSettings={{
                              src: "/logo1.png",
                              height: 28,
                              width: 28,
                              excavate: true,
                            }}
                          />
                        </div>

                        <div className="flex flex-1 flex-col items-center text-center sm:items-start sm:text-left">
                          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-muted">
                            <span>Manual Code</span>
                            {ticket.qr_token ? (
                              <span className="inline-flex items-center gap-1 font-bold text-stamp">
                                <ShieldCheck className="h-3 w-3" strokeWidth={2} />
                                HMAC
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 break-all font-mono text-base font-bold tracking-[0.16em] text-fg tabular-nums">
                            {ticket.ticket_code}
                          </p>
                          <p className="mt-2 text-xs text-muted">
                            {ticket.is_scanned
                              ? isMaster
                                ? "All unlocked checkpoints on this Master Pass have been checked in."
                                : "This pass has already been redeemed at the door."
                              : isMaster
                                ? "Scan this single QR at the Main Gate and every registered sub-event."
                                : "QR payload is cryptographically signed for gate entry."}
                          </p>

                          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                            <button
                              type="button"
                              onClick={() => setActivePass(ticket)}
                              className="inline-flex h-9 items-center gap-1.5 rounded-card border border-fg bg-bg px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg transition-colors hover:bg-fg hover:text-bg"
                            >
                              <Expand className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Gate View
                            </button>

                            <button
                              type="button"
                              disabled={isDownloading}
                              onClick={() => void downloadStub(ticket.ticket_code)}
                              className="inline-flex h-9 items-center gap-1.5 rounded-card border border-line bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg transition-colors hover:border-fg disabled:opacity-50"
                            >
                              <Download className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                              {isDownloading ? "Rendering…" : "Download Stub"}
                            </button>

                            <button
                              type="button"
                              disabled={isEmailing}
                              onClick={() => void emailPass(ticket.ticket_code)}
                              className="inline-flex h-9 items-center gap-1.5 rounded-card border border-line bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg transition-colors hover:border-fg disabled:opacity-50"
                            >
                              <Mail className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                              {isEmailing ? "Sending…" : "Email Pass"}
                            </button>

                            {!isMaster && !ticket.is_scanned ? (
                              <button
                                type="button"
                                disabled={isCancellingStandalone}
                                onClick={() =>
                                  void cancelPass(ticket.ticket_code, ticket.title)
                                }
                                className="inline-flex h-9 items-center gap-1.5 rounded-card border border-line bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-muted transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                                {isCancellingStandalone ? "Cancelling…" : "Cancel Seat"}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* FIFO WAITLIST QUEUE */}
          <WalletWaitlistSection
            items={waitlist}
            leavingId={leavingWaitlistId}
            onLeave={(item) => void leaveWaitlist(item)}
            formatWhen={formatWhen}
          />

          {/* ON CAMPUS: Search, Tag Filters, Date/Popularity Sort + Feed */}
          <div ref={feedContainerRef} className="space-y-6">
            <div className="flex items-baseline justify-between border-b border-line pb-3">
              <h2 className="font-display text-2xl font-bold tracking-tight text-fg md:text-3xl">
                On campus
              </h2>
              <span className="font-mono text-xs uppercase tracking-widest text-muted tabular-nums">
                {events.length} {events.length === 1 ? "Event" : "Events"}
              </span>
            </div>

            <EventDiscoveryBar
              search={searchInput}
              onSearchChange={setSearchInput}
              selectedTag={selectedTag}
              onSelectTag={setSelectedTag}
              availableTags={allTags}
              whenFilter={whenFilter}
              onWhenChange={setWhenFilter}
              sortBy={sortBy}
              onSortChange={setSortBy}
              resultCount={events.length}
              loading={feedLoading}
              onReset={resetDiscoveryFilters}
            />

            {events.length === 0 ? (
              <div className="border border-dashed border-line bg-surface p-8 rounded-card text-center">
                <p className="text-sm text-muted">
                  {hasFiltersActive
                    ? "No campus events match your current search or filters."
                    : "No events posted yet."}
                </p>
                {hasFiltersActive ? (
                  <button
                    type="button"
                    onClick={resetDiscoveryFilters}
                    className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-card border border-fg bg-bg px-4 font-mono text-xs font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
                  >
                    Clear Filters
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="space-y-10">
                {festGroups.length > 0 ? (
                  <div className="space-y-8">
                    {festGroups.map(({ fest, subEvents }) => (
                      <div key={fest.id} className="space-y-4">
                        {renderBookingCard(fest)}

                        {subEvents.length > 0 ? (
                          <div className="ml-3 space-y-4 border-l-2 border-dashed border-fg pl-4 sm:ml-6 sm:pl-6">
                            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted">
                              {fest.title} Competitions &amp; Sub-Events ({subEvents.length}) ·
                              Combine onto 1 Master QR
                            </p>
                            <ul className="grid gap-4">
                              {subEvents.map((sub) => (
                                <li key={sub.id}>{renderBookingCard(sub, true)}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {standaloneEvents.length > 0 ? (
                  <div className="space-y-4">
                    {festGroups.length > 0 ? (
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                        Standalone Campus Events ({standaloneEvents.length})
                      </p>
                    ) : null}
                    <ul className="grid gap-5">
                      {standaloneEvents.map((ev) => (
                        <li key={ev.id}>{renderBookingCard(ev)}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {orphanSubEvents.length > 0 ? (
                  <div className="space-y-4">
                    {festGroups.length > 0 || standaloneEvents.length > 0 ? (
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                        Matching Fest Sub-Events ({orphanSubEvents.length})
                      </p>
                    ) : null}
                    <ul className="grid gap-5">
                      {orphanSubEvents.map((ev) => (
                        <li key={ev.id}>{renderBookingCard(ev, false, true)}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Fullscreen High-Contrast Gate QR Modal */}
      {activePass !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Gate QR Pass"
          onClick={() => setActivePass(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[92vh] w-full max-w-sm overflow-y-auto border-2 border-fg bg-surface p-6 rounded-card shadow-[6px_6px_0px_var(--fg)]"
          >
            <button
              type="button"
              onClick={() => setActivePass(null)}
              aria-label="Close gate view"
              className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center border border-line text-fg hover:border-fg"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted">
              {activePass.is_master_pass
                ? `Master Fest Pass · ${(activePass.entitlements ?? []).length} Unlocked`
                : `${activePass.tier_name ?? "General Admission"} · ${formatTierPrice(
                    activePass.tier_price ?? "0"
                  )}`}
            </p>
            <h3 className="mt-1.5 pr-8 font-display text-2xl font-bold leading-tight text-fg">
              {activePass.title}
            </h3>
            <p className="mt-1 font-mono text-xs text-muted">
              {activePass.venue} · {formatWhen(activePass.event_date)}
            </p>

            <div className="mt-5 flex flex-col items-center border border-[#111111] bg-white p-5 rounded-sm">
              <QRCodeCanvas
                value={activePass.qr_token ?? activePass.ticket_code}
                size={220}
                level="H"
                includeMargin={true}
                bgColor="#ffffff"
                fgColor="#111111"
                imageSettings={{
                  src: "/logo1.png",
                  height: 44,
                  width: 44,
                  excavate: true,
                }}
              />
              <p className="mt-3 font-mono text-base font-bold tracking-[0.2em] text-[#111111] tabular-nums">
                {activePass.ticket_code}
              </p>
            </div>

            {activePass.entitlements && activePass.entitlements.length > 0 ? (
              <div className="mt-4 space-y-1.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
                  Included Checkpoints
                </p>
                <ul className="flex flex-wrap gap-1.5">
                  {activePass.entitlements.map((ent) => (
                    <li
                      key={ent.id}
                      className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                        ent.is_scanned
                          ? "border-accent text-accent"
                          : "border-stamp text-stamp"
                      }`}
                    >
                      {ent.is_scanned ? "✓" : "○"}{" "}
                      {ent.event_kind === "fest" ? "Main Gate" : ent.title}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="mt-4 flex items-center justify-between gap-2 border-t border-dashed border-line pt-4">
              {activePass.is_scanned ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-accent">
                  <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
                  {activePass.is_master_pass ? "All Checked In" : "Already Scanned"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-stamp">
                  <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                  HMAC-SHA256 Signed
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={downloadingCode === activePass.ticket_code}
                  onClick={() => void downloadStub(activePass.ticket_code)}
                  className="inline-flex items-center gap-1 border border-fg bg-accent px-3 py-1.5 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                  PNG
                </button>
                <button
                  type="button"
                  onClick={() => setActivePass(null)}
                  className="border border-fg bg-bg px-3 py-1.5 font-mono text-xs font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}