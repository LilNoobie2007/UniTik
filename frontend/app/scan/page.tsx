"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flag,
  Hash,
  Layers,
  MapPin,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";
import { ApiError, api } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import jsQR from "jsqr";

type CheckpointEvent = {
  id: string;
  title: string;
  event_date: string;
  venue: string;
  event_kind?: "standalone" | "fest" | "sub_event";
  parent_event_id?: string | null;
  parent_event_title?: string | null;
  committee_id?: string | null;
  committee_name?: string | null;
  team_mode?: "solo" | "team";
  can_manage?: boolean;
};

type EntitlementItem = {
  id: string;
  event_id: string;
  title: string;
  event_kind: string;
  tier_name: string;
  team_name: string | null;
  is_auto_gate: boolean;
  is_scanned: boolean;
};

type ScannedTicket = {
  event_id: string;
  title: string;
  description: string | null;
  event_date: string;
  venue: string;
  ticket_code: string;
  is_scanned: boolean;
  is_master_pass?: boolean;
  entitlements?: EntitlementItem[];
};

type ScanResponse = {
  ok: true;
  already_scanned: boolean;
  signature_verified?: boolean;
  first_scanned_at: string | null;
  gate_identifier: string;
  checkpoint_event_id?: string;
  checkpoint_title?: string;
  checkpoint_kind?: string;
  checkpoint_tier_name?: string;
  team_name?: string | null;
  holder_name: string | null;
  holder_email: string | null;
  holder_roll_number?: string | null;
  ticket: ScannedTicket;
};

type ScanVerdict =
  | {
      kind: "admitted";
      code: string;
      signatureVerified: boolean;
      checkpointTitle: string;
      checkpointTier: string;
      teamName: string | null;
      holderName: string | null;
      holderEmail: string | null;
      holderRoll: string | null;
      ticket: ScannedTicket;
      gate: string;
      at: string;
    }
  | {
      kind: "duplicate";
      code: string;
      checkpointTitle: string;
      teamName: string | null;
      holderName: string | null;
      holderEmail: string | null;
      holderRoll: string | null;
      ticket: ScannedTicket;
      firstScannedAt: string | null;
      gate: string;
      at: string;
    }
  | {
      kind: "denied";
      code: string;
      checkpointTitle: string;
      reason: string;
      gate: string;
      at: string;
    };

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

function getBarcodeDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as Window & { BarcodeDetector?: BarcodeDetectorCtor })
    .BarcodeDetector;
  return typeof candidate === "function" ? candidate : null;
}

function formatTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatEventDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function ScanContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlCheckpointId = (searchParams.get("checkpoint") ?? "").trim();
  const urlMode = (searchParams.get("mode") ?? "").trim().toLowerCase();
  const isDeskOpen = urlCheckpointId !== "" || urlMode === "universal";

  const { user, status: authStatus, error: authError } = useAuth();
  const [checkpoints, setCheckpoints] = useState<CheckpointEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [copiedId, setCopiedId] = useState("");

  const [gateName, setGateName] = useState("Main Gate");
  const [manualCode, setManualCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verdict, setVerdict] = useState<ScanVerdict | null>(null);
  const [history, setHistory] = useState<ScanVerdict[]>([]);

  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [nativeScanSupported, setNativeScanSupported] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ code: string; ts: number }>({ code: "", ts: 0 });
  const verifyingRef = useRef(false);
  const gateNameRef = useRef(gateName);
  const checkpointIdRef = useRef(urlCheckpointId);

  useEffect(() => {
    gateNameRef.current = gateName;
  }, [gateName]);

  useEffect(() => {
    checkpointIdRef.current = urlCheckpointId;
  }, [urlCheckpointId]);

  useEffect(() => {
    document.title = "Gate Scanner · UniTik";
    setNativeScanSupported(getBarcodeDetectorCtor() !== null);
  }, []);

  const canScan =
    user?.role === "organizer" || user?.role === "admin" || Boolean(user?.can_scan);

  useEffect(() => {
    if (authStatus !== "authenticated" || !user || !canScan) return;

    let cancelled = false;
    setLoadingEvents(true);
    api<{ ok: true; events: CheckpointEvent[] }>("/events/list.php")
      .then((res) => {
        if (cancelled) return;
        const myCommitteeIds = new Set((user.committees ?? []).map((c) => c.id));
        const scannable = res.events.filter((ev) => {
          if (user.role === "admin") return true;
          if (ev.can_manage) return true;
          if (ev.committee_id && myCommitteeIds.has(ev.committee_id)) return true;
          return false;
        });
        setCheckpoints(scannable);
      })
      .catch(() => {
        // Still allow Universal Scanner if event list fails
      })
      .finally(() => {
        if (!cancelled) setLoadingEvents(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authStatus, user, canScan]);

  const { festsWithSubs, standaloneCheckpoints, activeCheckpoint } = useMemo(() => {
    const fests = checkpoints.filter((e) => e.event_kind === "fest");
    const subsByParent: Record<string, CheckpointEvent[]> = {};
    for (const ev of checkpoints) {
      if (ev.event_kind === "sub_event" && ev.parent_event_id) {
        if (!subsByParent[ev.parent_event_id]) subsByParent[ev.parent_event_id] = [];
        subsByParent[ev.parent_event_id].push(ev);
      }
    }
    const grouped = fests.map((fest) => ({
      fest,
      subs: subsByParent[fest.id] ?? [],
    }));
    const standalone = checkpoints.filter(
      (e) => !e.event_kind || e.event_kind === "standalone"
    );
    const active = checkpoints.find((e) => e.id === urlCheckpointId) ?? null;

    return {
      festsWithSubs: grouped,
      standaloneCheckpoints: standalone,
      activeCheckpoint: active,
    };
  }, [checkpoints, urlCheckpointId]);

  const activeCheckpointLabel = useMemo(() => {
    if (!activeCheckpoint) return "Universal · Standalone Auto";
    if (activeCheckpoint.event_kind === "fest") {
      return `${activeCheckpoint.title} · Main Gate`;
    }
    if (activeCheckpoint.event_kind === "sub_event" && activeCheckpoint.parent_event_title) {
      return `${activeCheckpoint.parent_event_title} → ${activeCheckpoint.title}`;
    }
    return activeCheckpoint.title;
  }, [activeCheckpoint]);

  const activeCheckpointLabelRef = useRef(activeCheckpointLabel);
  useEffect(() => {
    activeCheckpointLabelRef.current = activeCheckpointLabel;
  }, [activeCheckpointLabel]);

  // Auto-set Gate Label whenever locked checkpoint changes
  useEffect(() => {
    if (activeCheckpoint) {
      setGateName(
        activeCheckpoint.event_kind === "fest"
          ? `${activeCheckpoint.title} · Main Gate`
          : `${activeCheckpoint.title} (${activeCheckpoint.venue})`
      );
      document.title = `${activeCheckpoint.title} Scanner · UniTik`;
    } else if (urlMode === "universal") {
      setGateName("Main Gate");
      document.title = "Universal Scanner · UniTik";
    } else {
      document.title = "Scanner Hub · UniTik";
    }
    setVerdict(null);
  }, [activeCheckpoint, urlMode]);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current !== null) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current !== null) {
      videoRef.current.srcObject = null;
    }
    setCameraOn(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // Stop camera if navigating back to the Scanner Hub
  useEffect(() => {
    if (!isDeskOpen) {
      stopCamera();
    }
  }, [isDeskOpen, stopCamera]);

  function copyScannerLink(targetId: string) {
    if (typeof window === "undefined" || !navigator.clipboard) return;
    const url =
      targetId === "universal"
        ? `${window.location.origin}/scan?mode=universal`
        : `${window.location.origin}/scan?checkpoint=${encodeURIComponent(targetId)}`;
    void navigator.clipboard.writeText(url);
    setCopiedId(targetId);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === targetId ? "" : prev));
    }, 1800);
  }

  const verifyCode = useCallback(async (raw: string) => {
    const code = raw.trim().toUpperCase();
    if (code === "" || verifyingRef.current) return;

    verifyingRef.current = true;
    setVerifying(true);
    const activeGate = gateNameRef.current.trim() || "Main Gate";
    const selectedCheckpoint = checkpointIdRef.current;
    const cpLabel = activeCheckpointLabelRef.current;
    const nowIso = new Date().toISOString();

    try {
      const res = await api<ScanResponse>("/tickets/scan.php", {
        method: "POST",
        body: JSON.stringify({
          ticket_code: code,
          gate_identifier: activeGate,
          ...(selectedCheckpoint !== "" ? { checkpoint_event_id: selectedCheckpoint } : {}),
        }),
      });

      const resolvedTitle = res.checkpoint_title || res.ticket.title;
      const nextVerdict: ScanVerdict = res.already_scanned
        ? {
            kind: "duplicate",
            code: res.ticket.ticket_code,
            checkpointTitle: resolvedTitle,
            teamName: res.team_name ?? null,
            holderName: res.holder_name,
            holderEmail: res.holder_email,
            holderRoll: res.holder_roll_number ?? null,
            ticket: res.ticket,
            firstScannedAt: res.first_scanned_at,
            gate: res.gate_identifier,
            at: nowIso,
          }
        : {
            kind: "admitted",
            code: res.ticket.ticket_code,
            signatureVerified: Boolean(res.signature_verified),
            checkpointTitle: resolvedTitle,
            checkpointTier: res.checkpoint_tier_name || "General Admission",
            teamName: res.team_name ?? null,
            holderName: res.holder_name,
            holderEmail: res.holder_email,
            holderRoll: res.holder_roll_number ?? null,
            ticket: res.ticket,
            gate: res.gate_identifier,
            at: nowIso,
          };

      setVerdict(nextVerdict);
      setHistory((prev) => [nextVerdict, ...prev].slice(0, 25));
    } catch (err: unknown) {
      const reason =
        err instanceof ApiError ? err.message : "The campus server didn't answer.";
      const denied: ScanVerdict = {
        kind: "denied",
        code,
        checkpointTitle: cpLabel,
        reason,
        gate: activeGate,
        at: nowIso,
      };
      setVerdict(denied);
      setHistory((prev) => [denied, ...prev].slice(0, 25));
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is not available in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOn(true);

      const video = videoRef.current;
      if (video !== null) {
        video.srcObject = stream;
        await video.play();
      }

      if (canvasRef.current === null) {
        canvasRef.current = document.createElement("canvas");
      }
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });

      if (ctx === null) {
        setCameraError("Canvas 2D context is unavailable in this browser.");
        return;
      }

      let lastTick = 0;

      const tick = async (timestamp: number) => {
        if (streamRef.current === null) return;

        // Decode ~6–7 frames/sec to keep CPU low while staying instant
        if (timestamp - lastTick >= 150) {
          lastTick = timestamp;
          const v = videoRef.current;
          if (v !== null && v.readyState >= 2 && v.videoWidth > 0 && !verifyingRef.current) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);

            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: "attemptBoth",
            });

            const rawValue = decoded?.data?.trim().toUpperCase() ?? "";
            if (rawValue !== "") {
              const now = Date.now();
              const sameCode = lastScannedRef.current.code === rawValue;
              if (!sameCode || now - lastScannedRef.current.ts > 3500) {
                lastScannedRef.current = { code: rawValue, ts: now };
                await verifyCode(rawValue);
              }
            }
          }
        }

        if (streamRef.current !== null) {
          rafRef.current = requestAnimationFrame((ts) => {
            void tick(ts);
          });
        }
      };

      rafRef.current = requestAnimationFrame((ts) => {
        void tick(ts);
      });
    } catch {
      stopCamera();
      setCameraError("Camera permission denied or no camera detected on this device.");
    }
  }, [stopCamera, verifyCode]);

  function handleManualSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = manualCode.trim();
    if (trimmed === "") return;
    setManualCode("");
    void verifyCode(trimmed);
  }

  const admittedCount = history.filter((item) => item.kind === "admitted").length;
  const blockedCount = history.length - admittedCount;

  return (
    <section className="mx-auto max-w-6xl px-5 py-12 md:py-20">
      <p className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-muted">
        <ScanLine className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
        Gate Operations · {isDeskOpen ? "Live Checkpoint Scanner" : "Event-Wise Scanner Hub"}
      </p>

      {authStatus === "loading" ? (
        <div className="mt-6 border-t border-line pt-8">
          <h1 className="font-display text-4xl font-bold tracking-tight text-fg md:text-5xl">
            Checking gate access…
          </h1>
        </div>
      ) : null}

      {authStatus === "signed-out" ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            Sign in to scan passes.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Door check-in is locked to verified event planners, active committee members, and
            super-admins.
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
          <p role="alert" className="mt-3 text-sm text-muted">
            {authError}
          </p>
        </div>
      ) : null}

      {authStatus === "authenticated" && !canScan ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
            Restricted · {user?.role}
          </p>
          <h1 className="mt-2 font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            Only planners and committee members scan at the door.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Students present their pass from the wallet. Join an organizing committee or apply for
            planner access to validate passes at the gate.
          </p>
          <Link
            href="/wallet"
            className="mt-7 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)]"
          >
            Open Wallet
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* VIEW 1: EVENT-WISE SCANNER HUB (/scan with no checkpoint param)     */}
      {/* =================================================================== */}
      {authStatus === "authenticated" && canScan && !isDeskOpen ? (
        <div className="mt-5 space-y-10">
          <div className="flex flex-col gap-5 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-fg md:text-5xl">
                Choose a scanner.
              </h1>
              <p className="mt-3 max-w-xl text-base leading-relaxed text-muted">
                Open a dedicated, locked scanner for Main Gate, Football, or any sub-event—or copy
                its direct link to share with volunteers stationed at that desk.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/scan?mode=universal"
                className="inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-surface px-4 font-mono text-xs font-bold uppercase tracking-wider text-fg shadow-[3px_3px_0px_var(--fg)] transition-colors hover:bg-fg hover:text-bg"
              >
                <ScanLine className="h-4 w-4 text-accent" strokeWidth={1.75} />
                Universal Scanner
              </Link>
            </div>
          </div>

          {loadingEvents ? (
            <p className="font-mono text-xs uppercase tracking-wider text-muted">
              Loading your assigned event checkpoints…
            </p>
          ) : null}

          {/* Umbrella Fests & Sub-Event Scanners */}
          {festsWithSubs.map(({ fest, subs }) => (
            <div key={fest.id} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-accent" strokeWidth={2} />
                  <h2 className="font-display text-2xl font-bold tracking-tight text-fg">
                    {fest.title}
                  </h2>
                  {fest.committee_name ? (
                    <span className="font-mono text-[11px] uppercase tracking-wider text-muted">
                      · {fest.committee_name}
                    </span>
                  ) : null}
                </div>
                <span className="font-mono text-[11px] uppercase tracking-wider text-muted tabular-nums">
                  {subs.length + 1} Checkpoints
                </span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {/* Main Gate Scanner Card */}
                <div className="flex flex-col justify-between border-2 border-fg bg-fg p-5 rounded-card text-bg shadow-[4px_4px_0px_var(--accent)]">
                  <div>
                    <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-accent">
                      ★ Fest Main Gate
                    </p>
                    <h3 className="mt-1.5 font-display text-2xl font-bold">
                      Scanner for Main Gate
                    </h3>
                    <p className="mt-1 font-mono text-xs opacity-75">
                      {fest.venue} · {formatEventDate(fest.event_date)}
                    </p>
                  </div>

                  <div className="mt-5 flex items-center gap-2">
                    <Link
                      href={`/scan?checkpoint=${encodeURIComponent(fest.id)}`}
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-card border border-bg bg-accent px-3 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg"
                    >
                      Open Scanner
                      <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                    </Link>
                    <button
                      type="button"
                      onClick={() => copyScannerLink(fest.id)}
                      title="Copy direct Main Gate scanner link"
                      className="inline-flex h-10 items-center gap-1 rounded-card border border-bg/40 px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-bg hover:border-bg"
                    >
                      {copiedId === fest.id ? (
                        <Check className="h-3.5 w-3.5 text-accent" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === fest.id ? "Copied" : "Link"}
                    </button>
                  </div>
                </div>

                {/* Individual Sub-Event Scanner Cards */}
                {subs.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex flex-col justify-between border border-fg bg-surface p-5 rounded-card shadow-[4px_4px_0px_var(--fg)]"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted">
                          Sub-Event Scanner
                        </p>
                        {sub.team_mode === "team" ? (
                          <span className="border border-stamp px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-stamp">
                            Team
                          </span>
                        ) : null}
                      </div>
                      <h3 className="mt-1.5 font-display text-2xl font-bold text-fg">
                        Scanner for {sub.title}
                      </h3>
                      <p className="mt-1 font-mono text-xs text-muted">
                        {sub.venue} · {formatEventDate(sub.event_date)}
                      </p>
                    </div>

                    <div className="mt-5 flex items-center gap-2">
                      <Link
                        href={`/scan?checkpoint=${encodeURIComponent(sub.id)}`}
                        className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-card border border-fg bg-accent px-3 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[2px_2px_0px_var(--fg)] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none"
                      >
                        Open Scanner
                        <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </Link>
                      <button
                        type="button"
                        onClick={() => copyScannerLink(sub.id)}
                        title={`Copy direct scanner link for ${sub.title}`}
                        className="inline-flex h-10 items-center gap-1 rounded-card border border-line bg-bg px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:border-fg"
                      >
                        {copiedId === sub.id ? (
                          <Check className="h-3.5 w-3.5 text-stamp" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === sub.id ? "Copied" : "Link"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {/* Standalone Event Scanners */}
          {standaloneCheckpoints.length > 0 ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-line pb-2.5">
                <h2 className="font-display text-2xl font-bold tracking-tight text-fg">
                  Standalone Event Scanners
                </h2>
                <span className="font-mono text-[11px] uppercase tracking-wider text-muted tabular-nums">
                  {standaloneCheckpoints.length} Events
                </span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {standaloneCheckpoints.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-col justify-between border border-fg bg-surface p-5 rounded-card shadow-[4px_4px_0px_var(--fg)]"
                  >
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                        Standalone · {ev.committee_name ?? "Planner Gate"}
                      </p>
                      <h3 className="mt-1.5 font-display text-2xl font-bold text-fg">
                        Scanner for {ev.title}
                      </h3>
                      <p className="mt-1 font-mono text-xs text-muted">
                        {ev.venue} · {formatEventDate(ev.event_date)}
                      </p>
                    </div>

                    <div className="mt-5 flex items-center gap-2">
                      <Link
                        href={`/scan?checkpoint=${encodeURIComponent(ev.id)}`}
                        className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-card border border-fg bg-accent px-3 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[2px_2px_0px_var(--fg)]"
                      >
                        Open Scanner
                        <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </Link>
                      <button
                        type="button"
                        onClick={() => copyScannerLink(ev.id)}
                        className="inline-flex h-10 items-center gap-1 rounded-card border border-line bg-bg px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:border-fg"
                      >
                        {copiedId === ev.id ? (
                          <Check className="h-3.5 w-3.5 text-stamp" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === ev.id ? "Copied" : "Link"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {!loadingEvents && festsWithSubs.length === 0 && standaloneCheckpoints.length === 0 ? (
            <div className="border border-dashed border-line bg-surface p-8 rounded-card text-center">
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted">
                No Events Assigned to Your Account Yet
              </p>
              <p className="mt-2 text-sm text-muted">
                Publish an event on `/events` or ask your Teacher-in-Charge to link an event to
                your committee.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* VIEW 2: LOCKED EVENT SCANNER DESK (/scan?checkpoint=... or universal)*/}
      {/* =================================================================== */}
      {authStatus === "authenticated" && canScan && isDeskOpen ? (
        <div className="mt-5 space-y-8">
          {/* Header + Back to Hub + Shift KPIs */}
          <div className="flex flex-col gap-6 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    router.push("/scan");
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-card border border-line bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:border-fg"
                >
                  <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
                  All Scanners
                </button>

                <button
                  type="button"
                  onClick={() => copyScannerLink(urlCheckpointId || "universal")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-card border border-fg bg-bg px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg"
                >
                  {copiedId === (urlCheckpointId || "universal") ? (
                    <Check className="h-3.5 w-3.5 text-stamp" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedId === (urlCheckpointId || "universal")
                    ? "Link Copied"
                    : "Copy Desk Link"}
                </button>
              </div>

              <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-fg md:text-5xl">
                {activeCheckpoint
                  ? activeCheckpoint.event_kind === "fest"
                    ? `${activeCheckpoint.title} · Main Gate`
                    : `Scanner for ${activeCheckpoint.title}`
                  : "Universal Scanner."}
              </h1>
              <p className="max-w-xl font-mono text-xs uppercase tracking-[0.14em] text-muted">
                {activeCheckpoint
                  ? `Locked Checkpoint · ${activeCheckpoint.venue} · ${formatEventDate(
                      activeCheckpoint.event_date
                    )}`
                  : "Auto Mode · Validates any standalone pass you are authorized to scan"}
              </p>
            </div>

            <div className="grid grid-cols-2 divide-x divide-line border border-line bg-surface rounded-card">
              <div className="px-5 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Admitted (Shift)
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-stamp">
                  {admittedCount}
                </p>
              </div>
              <div className="px-5 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Blocked (Shift)
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-accent">
                  {blockedCount}
                </p>
              </div>
            </div>
          </div>

          <div className="grid items-start gap-8 lg:grid-cols-12">
            {/* Left: Camera & Manual Code Desk */}
            <div className="space-y-6 lg:col-span-6">
              <div className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]">
                <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                    <Flag className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                    Optical Scanner
                  </span>
                  <button
                    type="button"
                    onClick={cameraOn ? stopCamera : () => void startCamera()}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-card border px-3 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors ${
                      cameraOn
                        ? "border-accent bg-accent text-accent-fg"
                        : "border-fg bg-bg text-fg hover:bg-fg hover:text-bg"
                    }`}
                  >
                    {cameraOn ? (
                      <>
                        <CameraOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Stop Camera
                      </>
                    ) : (
                      <>
                        <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Start Camera
                      </>
                    )}
                  </button>
                </div>

                <div className="p-5 space-y-4">
                  {/* Gate Label Input */}
                  <div>
                    <label
                      htmlFor="gate-id"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-muted"
                    >
                      Gate / Desk Label (Logged on Audit)
                    </label>
                    <input
                      id="gate-id"
                      type="text"
                      maxLength={100}
                      value={gateName}
                      onChange={(e) => setGateName(e.target.value)}
                      placeholder="e.g. Main Gate · Football Turf Desk 1"
                      className="mt-1.5 h-10 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs text-fg focus:border-fg"
                    />
                  </div>

                  {/* Camera Viewport */}
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-card border border-fg bg-[#111111]">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className={`h-full w-full object-cover ${cameraOn ? "block" : "hidden"}`}
                    />

                    <div className="pointer-events-none absolute left-3 top-3 rounded-sm bg-black/75 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-[#f6f4ef]">
                      Armed: {activeCheckpointLabel}
                    </div>

                    {!cameraOn ? (
                      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-[#f6f4ef]">
                        <Camera className="h-8 w-8 opacity-75" strokeWidth={1.5} />
                        <p className="font-mono text-xs uppercase tracking-[0.16em]">
                          Camera Standing By
                        </p>
                        <p className="max-w-xs text-xs text-[#c8c2b6]">
                          {nativeScanSupported
                            ? "Click Start Camera to read QR codes automatically, or type/scan a pass code below."
                            : "Auto-QR decoding needs Chrome, Brave, or Edge. Manual code entry and USB scanners work in all browsers."}
                        </p>
                      </div>
                    ) : (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-10 border-2 border-dashed border-[#e63b19]"
                      />
                    )}
                  </div>

                  {cameraError !== "" ? (
                    <p
                      role="alert"
                      className="rounded-card border border-accent bg-bg px-3.5 py-2.5 text-xs text-fg"
                    >
                      {cameraError}
                    </p>
                  ) : null}

                  {/* Manual / USB Scanner Form */}
                  <form
                    onSubmit={handleManualSubmit}
                    className="border-t border-dashed border-line pt-5"
                  >
                    <label
                      htmlFor="manual-code"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-muted"
                    >
                      Manual Entry / USB Barcode Scanner
                    </label>
                    <div className="mt-2 flex gap-2">
                      <input
                        id="manual-code"
                        type="text"
                        value={manualCode}
                        onChange={(e) => setManualCode(e.target.value)}
                        placeholder="Enter pass code or UT1 token…"
                        autoComplete="off"
                        className="h-11 flex-1 rounded-card border border-line bg-bg px-4 font-mono text-sm uppercase tracking-widest text-fg placeholder:normal-case placeholder:tracking-normal placeholder:text-muted/60 focus:border-fg"
                      />
                      <button
                        type="submit"
                        disabled={verifying || manualCode.trim() === ""}
                        className="inline-flex h-11 items-center gap-1.5 rounded-card border border-fg bg-accent px-5 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-50"
                      >
                        {verifying ? "Checking…" : "Verify"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>

            {/* Right: Instant Gate Verdict + Shift Log */}
            <div className="space-y-6 lg:col-span-6">
              {verdict === null ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center border border-dashed border-line bg-surface p-8 text-center rounded-card">
                  <ScanLine className="h-8 w-8 text-muted" strokeWidth={1.5} />
                  <p className="mt-3 font-mono text-xs uppercase tracking-[0.18em] text-muted">
                    Awaiting First Scan
                  </p>
                  <p className="mt-2 max-w-xs text-sm text-muted">
                    Verified admissions for{" "}
                    <strong className="text-fg">{activeCheckpointLabel}</strong> stamp green.
                    Unregistered sub-events, duplicates, or forged signatures halt in vermilion.
                  </p>
                </div>
              ) : verdict.kind === "admitted" ? (
                <article
                  role="status"
                  className="border-2 border-stamp bg-surface rounded-card shadow-[5px_5px_0px_var(--stamp)]"
                >
                  <div className="flex items-center justify-between bg-stamp px-6 py-4 text-white">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.2em]">
                      <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                      Admit · Valid Pass
                    </span>
                    <span className="font-mono text-xs tabular-nums opacity-90">
                      {formatTime(verdict.at)}
                    </span>
                  </div>
                  <div className="p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                          Pass Code · {verdict.checkpointTier}
                        </p>
                        <p className="mt-0.5 font-mono text-xl font-bold tracking-[0.16em] text-fg">
                          {verdict.code}
                        </p>
                      </div>
                      {verdict.signatureVerified ? (
                        <span className="inline-flex items-center gap-1 border border-stamp px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-stamp">
                          <ShieldCheck className="h-3 w-3" strokeWidth={2} />
                          HMAC-SHA256 Verified
                        </span>
                      ) : null}
                    </div>

                    <div className="border-t border-dashed border-line pt-4 space-y-2 text-sm">
                      <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-stamp">
                        Checkpoint Admitted
                      </p>
                      <p className="font-display text-2xl font-bold text-fg">
                        {verdict.checkpointTitle}
                      </p>

                      {verdict.teamName ? (
                        <p className="inline-flex items-center gap-1.5 border border-fg bg-bg px-2.5 py-1 font-mono text-xs font-bold uppercase tracking-wider text-fg">
                          <Users className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                          Team: {verdict.teamName}
                        </p>
                      ) : null}

                      {verdict.holderName ? (
                        <p className="flex flex-wrap items-center gap-2 font-medium text-fg">
                          <UserRound className="h-4 w-4 text-stamp" strokeWidth={1.75} />
                          {verdict.holderName}
                          {verdict.holderRoll ? (
                            <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-fg">
                              <Hash className="h-3 w-3 text-muted" />
                              {verdict.holderRoll}
                            </span>
                          ) : null}
                          {verdict.holderEmail ? (
                            <span className="font-mono text-xs text-muted">
                              ({verdict.holderEmail})
                            </span>
                          ) : null}
                        </p>
                      ) : null}

                      <p className="flex items-center gap-2 text-xs text-muted">
                        <MapPin className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                        {verdict.ticket.venue} · {formatEventDate(verdict.ticket.event_date)}
                      </p>
                    </div>

                    {verdict.ticket.entitlements && verdict.ticket.entitlements.length > 0 ? (
                      <div className="border-t border-dashed border-line pt-4">
                        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                          Master Fest Pass Entitlements
                        </p>
                        <ul className="mt-2 flex flex-wrap gap-1.5">
                          {verdict.ticket.entitlements.map((ent) => (
                            <li
                              key={ent.id}
                              className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                                ent.is_scanned
                                  ? "border-stamp bg-stamp/10 text-stamp"
                                  : "border-line bg-bg text-muted"
                              }`}
                            >
                              {ent.is_scanned ? "✓" : "○"}{" "}
                              {ent.event_kind === "fest" ? "Main Gate" : ent.title}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                </article>
              ) : verdict.kind === "duplicate" ? (
                <article
                  role="alert"
                  className="border-2 border-accent bg-surface rounded-card shadow-[5px_5px_0px_var(--accent)]"
                >
                  <div className="flex items-center justify-between bg-accent px-6 py-4 text-accent-fg">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.2em]">
                      <ShieldAlert className="h-4 w-4" strokeWidth={2} />
                      Stop · Already Checked In
                    </span>
                    <span className="font-mono text-xs tabular-nums opacity-90">
                      {formatTime(verdict.at)}
                    </span>
                  </div>
                  <div className="p-6 space-y-4">
                    <p className="font-mono text-xl font-bold tracking-[0.16em] text-fg">
                      {verdict.code}
                    </p>
                    <p className="flex items-center gap-2 font-mono text-xs font-semibold text-accent">
                      <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                      First admitted at: {formatTime(verdict.firstScannedAt)}
                    </p>
                    <div className="border-t border-dashed border-line pt-4 space-y-1.5 text-sm">
                      <p className="font-display text-xl font-bold text-fg">
                        {verdict.checkpointTitle}
                      </p>
                      {verdict.teamName ? (
                        <p className="font-mono text-xs font-bold text-fg">
                          Team: {verdict.teamName}
                        </p>
                      ) : null}
                      {verdict.holderName ? (
                        <p className="text-xs text-muted">
                          Holder: <strong className="text-fg">{verdict.holderName}</strong>
                          {verdict.holderRoll ? ` · ${verdict.holderRoll}` : ""}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </article>
              ) : (
                <article
                  role="alert"
                  className="border-2 border-accent bg-surface rounded-card shadow-[5px_5px_0px_var(--accent)]"
                >
                  <div className="flex items-center justify-between bg-accent px-6 py-4 text-accent-fg">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.2em]">
                      <ShieldAlert className="h-4 w-4" strokeWidth={2} />
                      Entry Denied
                    </span>
                    <span className="font-mono text-xs tabular-nums opacity-90">
                      {formatTime(verdict.at)}
                    </span>
                  </div>
                  <div className="p-6 space-y-2">
                    <p className="break-all font-mono text-base font-bold tracking-widest text-fg">
                      {verdict.code}
                    </p>
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                      Checkpoint: {verdict.checkpointTitle}
                    </p>
                    <p className="text-sm text-fg">{verdict.reason}</p>
                  </div>
                </article>
              )}

              {/* Shift Audit Ledger */}
              <div className="border border-fg bg-surface rounded-card">
                <div className="flex items-center justify-between border-b border-line px-5 py-3">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                    Recent Scans ({history.length})
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    {gateName.trim() || "Main Gate"}
                  </span>
                </div>

                {history.length === 0 ? (
                  <p className="px-5 py-6 font-mono text-xs text-muted">
                    No scans recorded in this browser shift yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-line max-h-72 overflow-y-auto">
                    {history.map((item, idx) => (
                      <li
                        key={`${item.code}-${item.at}-${idx}`}
                        className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono font-bold text-fg">
                            {item.code} · {item.checkpointTitle}
                          </p>
                          <p className="truncate text-muted">
                            {item.kind === "denied"
                              ? item.reason
                              : `${item.holderName || item.ticket.title}${
                                  item.teamName ? ` [${item.teamName}]` : ""
                                }`}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <span
                            className={`inline-block border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                              item.kind === "admitted"
                                ? "border-stamp text-stamp"
                                : "border-accent text-accent"
                            }`}
                          >
                            {item.kind}
                          </span>
                          <p className="mt-1 font-mono text-[10px] tabular-nums text-muted">
                            {formatTime(item.at)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default function ScanPage() {
  return (
    <Suspense
      fallback={
        <section className="mx-auto max-w-6xl px-5 py-12 md:py-20">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-muted">
            Loading scanner hub…
          </p>
        </section>
      }
    >
      <ScanContent />
    </Suspense>
  );
}