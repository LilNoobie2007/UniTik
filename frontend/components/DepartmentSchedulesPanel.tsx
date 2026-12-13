"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Crosshair,
  KeyRound,
  ListTodo,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { ApiError, api } from "../lib/api";

export type ScheduleDepartment = {
  id: string;
  name: string;
};

export type ScheduleCommitteeMember = {
  id: string;
  student_id: string;
  full_name: string;
  email: string;
  roll_number: string | null;
  rank: "chairperson" | "director" | "vcp" | "head" | "member";
  display_role: string;
  department_ids: string[];
};

type AttendanceStatus = "present" | "late" | "excused" | "absent";
type SessionType = "meeting" | "task";

type AttendanceEntry = {
  id: string;
  student_id: string;
  full_name: string;
  roll_number: string | null;
  status: AttendanceStatus;
  method: "geofence" | "pin" | "manual" | "self";
  distance_m: number | null;
  accuracy_m: number | null;
  checked_in_at: string;
};

type ScheduleItem = {
  id: string;
  committee_id: string;
  department_id: string | null;
  department_name: string | null;
  session_type: SessionType;
  title: string;
  description: string | null;
  room_location: string;
  starts_at: string;
  ends_at: string;
  geofence_lat: number | null;
  geofence_lng: number | null;
  geofence_radius_m: number;
  has_geofence: boolean;
  has_pin: boolean;
  room_pin: string | null;
  status: "scheduled" | "cancelled" | "completed";
  window_state: "upcoming" | "open" | "ended" | "cancelled";
  can_manage: boolean;
  can_checkin: boolean;
  present_count: number;
  late_count: number;
  my_attendance: AttendanceEntry | null;
  attendance: AttendanceEntry[];
  created_at: string;
};

type SchedulePermissions = {
  can_create: boolean;
  can_schedule_all: boolean;
  schedulable_department_ids: string[];
};

type SchedulesResponse = {
  ok: true;
  message?: string;
  schedules: ScheduleItem[];
  permissions: SchedulePermissions;
};

type DepartmentSchedulesPanelProps = {
  committeeId: string;
  departments: ScheduleDepartment[];
  members: ScheduleCommitteeMember[];
  onActivity?: () => void;
};

type WindowFilter = "all" | "open" | "upcoming" | "ended";

const RADIUS_PRESETS = [50, 100, 150, 300, 500];

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function defaultWindowInputs(): { start: string; end: string } {
  const start = new Date();
  start.setSeconds(0, 0);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  return {
    start: toLocalDateTimeInput(start),
    end: toLocalDateTimeInput(end),
  };
}

function formatWindow(startsAt: string, endsAt: string): string {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return "—";
  const sameDay = s.toDateString() === e.toDateString();
  const datePart = s.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const startTime = s.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const endTime = e.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (sameDay) {
    return `${datePart} · ${startTime} – ${endTime}`;
  }
  const endDate = e.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${datePart} ${startTime} → ${endDate} ${endTime}`;
}

function formatTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function requestBrowserPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("GPS geolocation is not supported in this browser."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      (geoErr) => {
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          reject(new Error("Location permission denied. Allow GPS access or use the 4-digit Room PIN."));
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          reject(new Error("Location unavailable. Check GPS settings or use the 4-digit Room PIN."));
        } else if (geoErr.code === geoErr.TIMEOUT) {
          reject(new Error("GPS lock timed out. Try again or enter the 4-digit Room PIN."));
        } else {
          reject(new Error("Could not read GPS location."));
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });
}

function statusPillClasses(status: AttendanceStatus): string {
  switch (status) {
    case "present":
      return "border-stamp bg-stamp/10 text-stamp";
    case "late":
      return "border-accent bg-accent/10 text-accent";
    case "excused":
      return "border-fg bg-bg text-fg";
    case "absent":
      return "border-line bg-bg text-muted";
  }
}

export function DepartmentSchedulesPanel({
  committeeId,
  departments,
  members,
  onActivity,
}: DepartmentSchedulesPanelProps) {
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [permissions, setPermissions] = useState<SchedulePermissions>({
    can_create: false,
    can_schedule_all: false,
    schedulable_department_ids: [],
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<WindowFilter>("all");
  const [expandedRosterId, setExpandedRosterId] = useState<string | null>(null);
  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});

  // Create form state
  const [showForm, setShowForm] = useState(false);
  const initialWindow = useMemo(() => defaultWindowInputs(), []);
  const [sessionType, setSessionType] = useState<SessionType>("meeting");
  const [title, setTitle] = useState("");
  const [deptId, setDeptId] = useState("");
  const [roomLocation, setRoomLocation] = useState("");
  const [startsAt, setStartsAt] = useState(initialWindow.start);
  const [endsAt, setEndsAt] = useState(initialWindow.end);
  const [description, setDescription] = useState("");
  const [latInput, setLatInput] = useState("");
  const [lngInput, setLngInput] = useState("");
  const [radiusM, setRadiusM] = useState(150);
  const [enablePin, setEnablePin] = useState(true);
  const [customPin, setCustomPin] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [creating, setCreating] = useState(false);

  // Row-level busy keys
  const [checkinBusyId, setCheckinBusyId] = useState("");
  const [pinCheckinBusyId, setPinCheckinBusyId] = useState("");
  const [manageBusyId, setManageBusyId] = useState("");
  const [manualBusyKey, setManualBusyKey] = useState("");

  const inFlightRef = useRef(false);

  const schedulableDepartments = useMemo(() => {
    if (permissions.can_schedule_all) return departments;
    const allowed = new Set(permissions.schedulable_department_ids.map((id) => id.toLowerCase()));
    return departments.filter((d) => allowed.has(d.id.toLowerCase()));
  }, [departments, permissions]);

  useEffect(() => {
    if (!permissions.can_schedule_all && deptId === "" && schedulableDepartments.length > 0) {
      setDeptId(schedulableDepartments[0].id);
    }
  }, [permissions.can_schedule_all, deptId, schedulableDepartments]);

  const loadSchedules = useCallback(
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
        const res = await api<SchedulesResponse>(
          `/committee/schedules.php?committee_id=${encodeURIComponent(committeeId)}`
        );
        setSchedules(res.schedules);
        setPermissions(res.permissions);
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
    void loadSchedules(false);
  }, [loadSchedules]);

  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === "visible") {
        void loadSchedules(true);
      }
    };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    const id = window.setInterval(sync, 20000);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
      window.clearInterval(id);
    };
  }, [loadSchedules]);

  async function handlePinCurrentLocation() {
    setError("");
    setPinBusy(true);
    try {
      const pos = await requestBrowserPosition();
      setLatInput(pos.coords.latitude.toFixed(6));
      setLngInput(pos.coords.longitude.toFixed(6));
      setNotice(`GPS room pin captured (±${Math.round(pos.coords.accuracy)}m accuracy).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not capture GPS location.");
    } finally {
      setPinBusy(false);
    }
  }

  async function handleCreateSchedule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    const sDate = new Date(startsAt);
    const eDate = new Date(endsAt);
    if (Number.isNaN(sDate.getTime()) || Number.isNaN(eDate.getTime())) {
      setError("Enter valid start and end times.");
      return;
    }
    if (eDate <= sDate) {
      setError("End time must be after start time.");
      return;
    }

    const trimmedLat = latInput.trim();
    const trimmedLng = lngInput.trim();
    if ((trimmedLat !== "" && trimmedLng === "") || (trimmedLat === "" && trimmedLng !== "")) {
      setError("Provide both latitude and longitude, or clear both for non-geofenced check-in.");
      return;
    }

    const trimmedCustomPin = customPin.trim();
    if (enablePin && trimmedCustomPin !== "" && !/^\d{4}$/.test(trimmedCustomPin)) {
      setError("Custom Room PIN must be exactly 4 digits (or leave blank to auto-generate).");
      return;
    }

    setCreating(true);
    try {
      const res = await api<SchedulesResponse>("/committee/schedules.php", {
        method: "POST",
        body: JSON.stringify({
          action: "create",
          committee_id: committeeId,
          department_id: deptId,
          session_type: sessionType,
          title: title.trim(),
          description: description.trim(),
          room_location: roomLocation.trim(),
          starts_at: sDate.toISOString(),
          ends_at: eDate.toISOString(),
          geofence_lat: trimmedLat !== "" ? Number(trimmedLat) : null,
          geofence_lng: trimmedLng !== "" ? Number(trimmedLng) : null,
          geofence_radius_m: radiusM,
          enable_pin: enablePin,
          room_pin: enablePin ? trimmedCustomPin : "",
        }),
      });
      setSchedules(res.schedules);
      setPermissions(res.permissions);
      setTitle("");
      setRoomLocation("");
      setDescription("");
      setCustomPin("");
      const nextWin = defaultWindowInputs();
      setStartsAt(nextWin.start);
      setEndsAt(nextWin.end);
      setShowForm(false);
      setNotice(res.message ?? "Session scheduled.");
      onActivity?.();
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleScheduleAction(
    scheduleId: string,
    action: "cancel" | "restore" | "delete" | "rotate_pin"
  ) {
    if (
      action === "delete" &&
      !window.confirm("Delete this schedule and all of its attendance records?")
    ) {
      return;
    }
    setManageBusyId(scheduleId);
    setError("");
    setNotice("");
    try {
      const res = await api<SchedulesResponse>("/committee/schedules.php", {
        method: "POST",
        body: JSON.stringify({
          action,
          committee_id: committeeId,
          schedule_id: scheduleId,
        }),
      });
      setSchedules(res.schedules);
      setPermissions(res.permissions);
      setNotice(res.message ?? "Schedule updated.");
      onActivity?.();
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setManageBusyId("");
    }
  }

  async function handleGeofenceCheckIn(sched: ScheduleItem) {
    setError("");
    setNotice("");
    setCheckinBusyId(sched.id);
    try {
      const payload: Record<string, unknown> = {
        action: "geofence",
        schedule_id: sched.id,
      };

      if (sched.has_geofence) {
        const pos = await requestBrowserPosition();
        payload.lat = pos.coords.latitude;
        payload.lng = pos.coords.longitude;
        payload.accuracy_m = Math.round(pos.coords.accuracy);
      }

      const res = await api<{ ok: true; message: string; attendance: AttendanceEntry }>(
        "/committee/checkin.php",
        {
          method: "POST",
          body: JSON.stringify(payload),
        }
      );
      setNotice(res.message);
      await loadSchedules(true);
      onActivity?.();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Check-in failed."
      );
    } finally {
      setCheckinBusyId("");
    }
  }

  async function handlePinCheckIn(sched: ScheduleItem) {
    const code = (pinInputs[sched.id] ?? "").trim();
    if (!/^\d{4}$/.test(code)) {
      setError("Enter the 4-digit Room PIN announced by your session lead.");
      return;
    }

    setError("");
    setNotice("");
    setPinCheckinBusyId(sched.id);
    try {
      const res = await api<{ ok: true; message: string; attendance: AttendanceEntry }>(
        "/committee/checkin.php",
        {
          method: "POST",
          body: JSON.stringify({
            action: "pin",
            schedule_id: sched.id,
            pin: code,
          }),
        }
      );
      setPinInputs((prev) => ({ ...prev, [sched.id]: "" }));
      setNotice(res.message);
      await loadSchedules(true);
      onActivity?.();
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setPinCheckinBusyId("");
    }
  }

  async function handleManualAttendance(
    scheduleId: string,
    studentId: string,
    status: AttendanceStatus
  ) {
    const busyKey = `${scheduleId}:${studentId}`;
    setManualBusyKey(busyKey);
    setError("");
    setNotice("");
    try {
      const res = await api<{ ok: true; message: string; attendance: AttendanceEntry }>(
        "/committee/checkin.php",
        {
          method: "POST",
          body: JSON.stringify({
            action: "manual",
            schedule_id: scheduleId,
            student_id: studentId,
            status,
          }),
        }
      );
      setNotice(res.message);
      await loadSchedules(true);
      onActivity?.();
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setManualBusyKey("");
    }
  }

  const filteredSchedules = useMemo(() => {
    if (filter === "all") return schedules;
    return schedules.filter((s) => s.window_state === filter);
  }, [schedules, filter]);

  const openCount = schedules.filter((s) => s.window_state === "open").length;

  function eligibleMembersFor(sched: ScheduleItem): ScheduleCommitteeMember[] {
    if (!sched.department_id) return members;
    const targetDept = sched.department_id.toLowerCase();
    return members.filter(
      (m) =>
        m.rank === "chairperson" ||
        m.rank === "director" ||
        m.department_ids.some((id) => id.toLowerCase() === targetDept)
    );
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-fg bg-surface px-5 py-4 rounded-card shadow-[3px_3px_0px_var(--fg)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.16em] text-fg">
            <CalendarClock className="h-4 w-4 text-accent" strokeWidth={1.75} />
            Tasks, Meetings &amp; Hybrid Attendance
          </span>
          {openCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-sm border border-stamp bg-stamp/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-stamp tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-stamp" />
              {openCount} Open Now
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-sm border border-line bg-bg p-0.5 font-mono text-[10px] font-bold uppercase">
            {(["all", "open", "upcoming", "ended"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilter(mode)}
                className={`rounded-sm px-2.5 py-1 transition-colors ${
                  filter === mode ? "bg-fg text-bg" : "text-muted hover:text-fg"
                }`}
              >
                {mode === "all"
                  ? `All (${schedules.length})`
                  : mode === "open"
                    ? "Open"
                    : mode === "upcoming"
                      ? "Upcoming"
                      : "Ended"}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadSchedules(true)}
            aria-label="Refresh schedules"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-line bg-bg text-muted hover:border-fg hover:text-fg disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>

          {permissions.can_create ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-card border border-fg bg-accent px-3.5 font-mono text-[11px] font-bold uppercase tracking-wider text-accent-fg shadow-[2px_2px_0px_var(--fg)]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              {showForm ? "Close Form" : "New Session"}
            </button>
          ) : null}
        </div>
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

      {/* Create Schedule Form */}
      {showForm && permissions.can_create ? (
        <form
          onSubmit={handleCreateSchedule}
          className="border-2 border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg px-6 py-3.5">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-fg">
              <MapPin className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
              Schedule Department Meeting / Task
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              Hybrid GPS + 4-Digit Room PIN · Opens 30m Early
            </span>
          </div>

          <div className="grid gap-4 p-6 sm:grid-cols-12">
            {/* Session Type Toggle */}
            <div className="sm:col-span-3">
              <span className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
                Entry Type
              </span>
              <div className="mt-1.5 grid grid-cols-2 rounded-card border border-line bg-bg p-1">
                {(["meeting", "task"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setSessionType(t)}
                    className={`h-9 rounded-sm font-mono text-[11px] font-bold uppercase tracking-wider transition-colors ${
                      sessionType === t ? "bg-fg text-bg" : "text-muted hover:text-fg"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="sm:col-span-5">
              <label
                htmlFor="sched-title"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                {sessionType === "task" ? "Task Title" : "Meeting Title"}
              </label>
              <input
                id="sched-title"
                type="text"
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  sessionType === "task"
                    ? "e.g. Stage Rigging & Cable Setup"
                    : "e.g. Technicals Pre-Fest Sync"
                }
                required
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="sched-dept"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Department Scope
              </label>
              <select
                id="sched-dept"
                value={deptId}
                onChange={(e) => setDeptId(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3 font-mono text-xs font-semibold text-fg focus:border-fg"
              >
                {permissions.can_schedule_all ? (
                  <option value="">Committee-Wide (All Depts)</option>
                ) : null}
                {schedulableDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="sched-room"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Room / Campus Spot
              </label>
              <input
                id="sched-room"
                type="text"
                maxLength={120}
                value={roomLocation}
                onChange={(e) => setRoomLocation(e.target.value)}
                placeholder="e.g. Room 304 / Main Audi"
                required
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="sched-start"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Starts At
              </label>
              <input
                id="sched-start"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                required
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs text-fg focus:border-fg"
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="sched-end"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Ends At
              </label>
              <input
                id="sched-end"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                required
                className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs text-fg focus:border-fg"
              />
            </div>

            {/* GPS Geofence + 4-Digit Room PIN Block */}
            <div className="rounded-card border border-dashed border-fg bg-bg p-4 sm:col-span-12 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-fg">
                    1. Room GPS Geofence (Optional)
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    Pin the room&apos;s GPS coordinates to verify members are within the radius.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pinBusy}
                    onClick={() => void handlePinCurrentLocation()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-card border border-fg bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg disabled:opacity-50"
                  >
                    <Crosshair className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                    {pinBusy ? "Locking GPS…" : "Pin My Current GPS"}
                  </button>
                  {latInput !== "" || lngInput !== "" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setLatInput("");
                        setLngInput("");
                      }}
                      className="inline-flex h-9 items-center gap-1 rounded-card border border-line px-2.5 font-mono text-[10px] font-bold uppercase text-muted hover:border-accent hover:text-accent"
                    >
                      <X className="h-3 w-3" />
                      Clear Pin
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <label
                    htmlFor="sched-lat"
                    className="block font-mono text-[10px] uppercase tracking-[0.14em] text-muted"
                  >
                    Latitude
                  </label>
                  <input
                    id="sched-lat"
                    type="number"
                    step="any"
                    value={latInput}
                    onChange={(e) => setLatInput(e.target.value)}
                    placeholder="e.g. 19.076090"
                    className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-xs text-fg focus:border-fg"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label
                    htmlFor="sched-lng"
                    className="block font-mono text-[10px] uppercase tracking-[0.14em] text-muted"
                  >
                    Longitude
                  </label>
                  <input
                    id="sched-lng"
                    type="number"
                    step="any"
                    value={lngInput}
                    onChange={(e) => setLngInput(e.target.value)}
                    placeholder="e.g. 72.877426"
                    className="mt-1 h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-xs text-fg focus:border-fg"
                  />
                </div>
                <div className="sm:col-span-4">
                  <span className="block font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                    Allowed Radius
                  </span>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {RADIUS_PRESETS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRadiusM(r)}
                        className={`h-10 rounded-sm border px-2 font-mono text-[11px] font-bold tabular-nums ${
                          radiusM === r
                            ? "border-fg bg-fg text-bg"
                            : "border-line bg-surface text-muted hover:border-fg hover:text-fg"
                        }`}
                      >
                        {r}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 4-Digit Room PIN Fallback Config */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-line pt-4">
                <label className="inline-flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={enablePin}
                    onChange={(e) => setEnablePin(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span>
                    <span className="block font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-fg">
                      2. Enable 4-Digit Room PIN Fallback
                    </span>
                    <span className="block text-xs text-muted">
                      Auto-generates a 4-digit code to write on the board when indoor GPS drifts.
                    </span>
                  </span>
                </label>

                {enablePin ? (
                  <div className="w-full sm:w-48">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={customPin}
                      onChange={(e) => setCustomPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="Auto 4-digit PIN"
                      className="h-10 w-full rounded-card border border-line bg-surface px-3 font-mono text-xs tracking-[0.25em] text-fg placeholder:tracking-normal focus:border-fg"
                    />
                  </div>
                ) : null}
              </div>
            </div>

            <div className="sm:col-span-12">
              <label
                htmlFor="sched-desc"
                className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Agenda / Task Checklist (Optional)
              </label>
              <textarea
                id="sched-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What to bring, deliverables, or room prep tasks…"
                className="mt-1.5 min-h-20 w-full rounded-card border border-line bg-bg px-3.5 py-2.5 text-sm text-fg focus:border-fg"
              />
            </div>

            <div className="flex justify-end sm:col-span-12">
              <button
                type="submit"
                disabled={creating}
                className="inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-60"
              >
                <CalendarClock className="h-4 w-4" strokeWidth={1.75} />
                {creating
                  ? "Scheduling…"
                  : sessionType === "task"
                    ? "Create Task"
                    : "Create Meeting"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {/* Schedule Feed */}
      {loading ? (
        <div className="border border-line bg-surface p-8 rounded-card font-mono text-xs text-muted">
          Loading department schedules…
        </div>
      ) : filteredSchedules.length === 0 ? (
        <div className="border border-dashed border-line bg-surface p-10 rounded-card text-center">
          <CalendarClock className="mx-auto h-8 w-8 text-muted" strokeWidth={1.5} />
          <p className="mt-3 font-mono text-xs uppercase tracking-[0.18em] text-muted">
            No Sessions Found
          </p>
          <p className="mt-1.5 text-sm text-muted">
            {permissions.can_create
              ? 'Click "New Session" above to schedule a meeting or department task with hybrid GPS + Room PIN attendance.'
              : "Meetings and tasks scheduled by your Department Head, VCP, or Core leads will appear here."}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredSchedules.map((sched) => {
            const isOpen = sched.window_state === "open";
            const isCancelled = sched.window_state === "cancelled";
            const rosterExpanded = expandedRosterId === sched.id;
            const attendanceByStudent = new Map<string, AttendanceEntry>();
            for (const entry of sched.attendance) {
              attendanceByStudent.set(entry.student_id.toLowerCase(), entry);
            }
            const eligible = sched.can_manage ? eligibleMembersFor(sched) : [];
            const pinCodeInput = pinInputs[sched.id] ?? "";

            return (
              <article
                key={sched.id}
                className={`border-2 bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)] ${
                  isOpen
                    ? "border-stamp"
                    : isCancelled
                      ? "border-line opacity-75"
                      : "border-fg"
                }`}
              >
                <div className="p-5 sm:p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                            isOpen
                              ? "border-stamp bg-stamp/10 text-stamp"
                              : sched.window_state === "upcoming"
                                ? "border-fg bg-bg text-fg"
                                : isCancelled
                                  ? "border-accent text-accent"
                                  : "border-line bg-bg text-muted"
                          }`}
                        >
                          {isOpen ? <span className="h-1.5 w-1.5 rounded-full bg-stamp" /> : null}
                          {sched.window_state === "open"
                            ? "Check-In Open"
                            : sched.window_state.toUpperCase()}
                        </span>

                        <span className="inline-flex items-center gap-1 border border-fg bg-fg px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-bg">
                          {sched.session_type === "task" ? (
                            <ListTodo className="h-3 w-3 text-accent" strokeWidth={2} />
                          ) : (
                            <CalendarClock className="h-3 w-3 text-accent" strokeWidth={2} />
                          )}
                          {sched.session_type}
                        </span>

                        <span className="border border-line bg-bg px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-fg">
                          {sched.department_name ?? "Committee-Wide"}
                        </span>

                        <span className="inline-flex items-center gap-1 border border-line bg-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-muted">
                          <MapPin className="h-3 w-3 text-accent" strokeWidth={1.75} />
                          {sched.has_geofence
                            ? `GPS ${sched.geofence_radius_m}m`
                            : "Open Check-In"}
                          {sched.has_pin ? " · PIN Ready" : ""}
                        </span>
                      </div>

                      <h3 className="font-display text-2xl font-bold tracking-tight text-fg">
                        {sched.title}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-xs text-muted">
                        <span className="inline-flex items-center gap-1.5 text-fg">
                          <Clock className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                          {formatWindow(sched.starts_at, sched.ends_at)}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                          {sched.room_location}
                        </span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <Users className="h-3.5 w-3.5 text-stamp" strokeWidth={1.75} />
                          {sched.present_count} Present
                          {sched.late_count > 0 ? ` · ${sched.late_count} Late` : ""}
                        </span>
                      </div>

                      {sched.description ? (
                        <p className="max-w-2xl pt-1 text-sm text-muted">{sched.description}</p>
                      ) : null}

                      {/* Lead-Only Room PIN Display + Rotate */}
                      {sched.can_manage && sched.room_pin ? (
                        <div className="inline-flex flex-wrap items-center gap-2.5 pt-1">
                          <span className="inline-flex items-center gap-2 rounded-card border-2 border-fg bg-bg px-3 py-1 font-mono text-xs font-bold text-fg">
                            <KeyRound className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                            ROOM PIN:
                            <span className="tracking-[0.25em] text-accent">{sched.room_pin}</span>
                          </span>
                          <button
                            type="button"
                            disabled={manageBusyId === sched.id}
                            onClick={() => void handleScheduleAction(sched.id, "rotate_pin")}
                            className="inline-flex h-8 items-center gap-1 rounded-card border border-line bg-surface px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted hover:border-fg hover:text-fg disabled:opacity-50"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Rotate PIN
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {/* Right Action Column */}
                    <div className="flex flex-wrap items-center gap-2.5 lg:flex-col lg:items-end">
                      {/* Student Self Check-In (GPS + 4-Digit Room PIN Fallback) */}
                      {sched.my_attendance ? (
                        <div
                          className={`inline-flex items-center gap-2 rounded-card border px-3.5 py-2 font-mono text-xs font-bold uppercase ${statusPillClasses(
                            sched.my_attendance.status
                          )}`}
                        >
                          <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                          <span>
                            {sched.my_attendance.status}
                            {sched.my_attendance.method === "pin"
                              ? " · PIN"
                              : sched.my_attendance.distance_m !== null
                                ? ` · ${sched.my_attendance.distance_m}m`
                                : ""}{" "}
                            · {formatTime(sched.my_attendance.checked_in_at)}
                          </span>
                        </div>
                      ) : sched.can_checkin ? (
                        <div className="flex flex-col items-stretch gap-2 sm:items-end">
                          <button
                            type="button"
                            disabled={checkinBusyId === sched.id || pinCheckinBusyId === sched.id}
                            onClick={() => void handleGeofenceCheckIn(sched)}
                            className="inline-flex h-11 items-center justify-center gap-2 rounded-card border border-fg bg-accent px-5 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                          >
                            <Navigation className="h-3.5 w-3.5" strokeWidth={2} />
                            {checkinBusyId === sched.id
                              ? sched.has_geofence
                                ? "Verifying GPS…"
                                : "Checking In…"
                              : sched.has_geofence
                                ? "GPS Check In"
                                : "Check In Now"}
                          </button>

                          {sched.has_pin ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={4}
                                value={pinCodeInput}
                                onChange={(e) =>
                                  setPinInputs((prev) => ({
                                    ...prev,
                                    [sched.id]: e.target.value.replace(/\D/g, "").slice(0, 4),
                                  }))
                                }
                                placeholder="4-digit PIN"
                                aria-label={`4-digit Room PIN for ${sched.title}`}
                                className="h-9 w-28 rounded-card border border-fg bg-bg px-2.5 text-center font-mono text-xs font-bold tracking-[0.22em] text-fg placeholder:tracking-normal"
                              />
                              <button
                                type="button"
                                disabled={
                                  pinCheckinBusyId === sched.id ||
                                  checkinBusyId === sched.id ||
                                  pinCodeInput.length !== 4
                                }
                                onClick={() => void handlePinCheckIn(sched)}
                                className="inline-flex h-9 items-center gap-1 rounded-card border border-fg bg-surface px-3 font-mono text-[10px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg disabled:opacity-50"
                              >
                                <KeyRound className="h-3 w-3 text-accent" strokeWidth={2} />
                                {pinCheckinBusyId === sched.id ? "Checking…" : "PIN Check In"}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {/* Manager Controls */}
                      {sched.can_manage ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRosterId(rosterExpanded ? null : sched.id)
                            }
                            className={`inline-flex h-9 items-center gap-1.5 rounded-card border px-3 font-mono text-[11px] font-bold uppercase tracking-wider ${
                              rosterExpanded
                                ? "border-fg bg-fg text-bg"
                                : "border-fg bg-bg text-fg hover:bg-fg hover:text-bg"
                            }`}
                          >
                            <ClipboardCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Attendance ({sched.present_count + sched.late_count}/{eligible.length})
                          </button>

                          {isCancelled ? (
                            <button
                              type="button"
                              disabled={manageBusyId === sched.id}
                              onClick={() => void handleScheduleAction(sched.id, "restore")}
                              className="inline-flex h-9 items-center gap-1 rounded-card border border-stamp px-2.5 font-mono text-[10px] font-bold uppercase text-stamp hover:bg-stamp hover:text-bg disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Restore
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={manageBusyId === sched.id}
                              onClick={() => void handleScheduleAction(sched.id, "cancel")}
                              className="inline-flex h-9 items-center gap-1 rounded-card border border-line px-2.5 font-mono text-[10px] font-bold uppercase text-muted hover:border-accent hover:text-accent disabled:opacity-50"
                            >
                              <Ban className="h-3 w-3" />
                              Cancel
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={manageBusyId === sched.id}
                            onClick={() => void handleScheduleAction(sched.id, "delete")}
                            aria-label={`Delete ${sched.title}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-card border border-line text-muted hover:border-accent hover:text-accent disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Expandable Live Attendance & Manual Override Roster */}
                {sched.can_manage && rosterExpanded ? (
                  <div className="border-t-2 border-dashed border-line bg-bg px-5 py-4 sm:px-6">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-fg">
                        Attendance Sheet ({eligible.length} Eligible)
                      </p>
                      <p className="font-mono text-[10px] text-muted">
                        Click P / L / E / A for manual override
                      </p>
                    </div>

                    {eligible.length === 0 ? (
                      <p className="font-mono text-xs text-muted">
                        No members assigned to this department yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-line rounded-card border border-line bg-surface">
                        {eligible.map((member) => {
                          const entry = attendanceByStudent.get(member.student_id.toLowerCase());
                          const busyKey = `${sched.id}:${member.student_id}`;
                          const isRowBusy = manualBusyKey === busyKey;

                          return (
                            <li
                              key={member.id}
                              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-display text-sm font-bold text-fg">
                                  {member.full_name}{" "}
                                  <span className="font-mono text-[10px] font-semibold uppercase text-muted">
                                    · {member.display_role}
                                  </span>
                                </p>
                                <p className="font-mono text-[11px] text-muted">
                                  {member.roll_number ?? "Roll pending"}
                                  {entry ? (
                                    <>
                                      {" · "}
                                      {entry.method.toUpperCase()}
                                      {entry.distance_m !== null ? ` (${entry.distance_m}m)` : ""}
                                      {" · "}
                                      {formatTime(entry.checked_in_at)}
                                    </>
                                  ) : (
                                    " · Not checked in"
                                  )}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {entry ? (
                                  <span
                                    className={`mr-1 border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${statusPillClasses(
                                      entry.status
                                    )}`}
                                  >
                                    {entry.status}
                                  </span>
                                ) : null}

                                {(
                                  [
                                    ["present", "P"],
                                    ["late", "L"],
                                    ["excused", "E"],
                                    ["absent", "A"],
                                  ] as const
                                ).map(([st, shortLabel]) => {
                                  const active = entry?.status === st;
                                  return (
                                    <button
                                      key={st}
                                      type="button"
                                      disabled={isRowBusy}
                                      title={`Mark ${st}`}
                                      onClick={() =>
                                        void handleManualAttendance(sched.id, member.student_id, st)
                                      }
                                      className={`h-7 w-7 rounded-sm border font-mono text-[10px] font-bold uppercase transition-colors disabled:opacity-50 ${
                                        active
                                          ? "border-fg bg-fg text-bg"
                                          : "border-line bg-bg text-muted hover:border-fg hover:text-fg"
                                      }`}
                                    >
                                      {shortLabel}
                                    </button>
                                  );
                                })}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}