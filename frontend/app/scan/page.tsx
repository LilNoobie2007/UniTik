"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  Flag,
  Hash,
  MapPin,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";
import { ApiError, api } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";

type CheckpointEvent = {
  id: string;
  title: string;
  event_date: string;
  venue: string;
  event_kind?: "standalone" | "fest" | "sub_event";
  parent_event_id?: string | null;
  parent_event_title?: string | null;
  committee_id?: string | null;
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

export default function ScanPage() {
  const { user, status: authStatus, error: authError } = useAuth();
  const [checkpoints, setCheckpoints] = useState<CheckpointEvent[]>([]);
  const [checkpointId, setCheckpointId] = useState("");
  const [gateName, setGateName] = useState("Main Gate");
  const [manualCode, setManualCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verdict, setVerdict] = useState<ScanVerdict | null>(null);
  const [history, setHistory] = useState<ScanVerdict[]>([]);

  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [nativeScanSupported, setNativeScanSupported] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ code: string; ts: number }>({ code: "", ts: 0 });
  const verifyingRef = useRef(false);
  const gateNameRef = useRef(gateName);
  const checkpointIdRef = useRef(checkpointId);

  useEffect(() => {
    gateNameRef.current = gateName;
  }, [gateName]);

  useEffect(() => {
    checkpointIdRef.current = checkpointId;
  }, [checkpointId]);

  useEffect(() => {
    document.title = "Gate Scanner · UniTik";
    setNativeScanSupported(getBarcodeDetectorCtor() !== null);
  }, []);

  const canScan =
    user?.role === "organizer" || user?.role === "admin" || Boolean(user?.can_scan);

  // Load scannable checkpoints (standalone events, umbrella fests, and sub-events)
  useEffect(() => {
    if (authStatus !== "authenticated" || !user || !canScan) return;

    let cancelled = false;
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
        // Scanner still works in Auto / Standalone mode if event list fails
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
    const active = checkpoints.find((e) => e.id === checkpointId) ?? null;

    return {
      festsWithSubs: grouped,
      standaloneCheckpoints: standalone,
      activeCheckpoint: active,
    };
  }, [checkpoints, checkpointId]);

  const activeCheckpointLabel = useMemo(() => {
    if (!activeCheckpoint) return "Auto · Standalone Only";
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
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOn(true);

      if (videoRef.current !== null) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const DetectorCtor = getBarcodeDetectorCtor();
      if (DetectorCtor === null) {
        setCameraError(
          "Live camera preview is active, but automatic QR decoding requires Chromium (Chrome/Brave/Edge). Use manual entry below."
        );
        return;
      }

      const detector = new DetectorCtor({ formats: ["qr_code"] });

      const tick = async () => {
        if (streamRef.current === null) return;
        const video = videoRef.current;
        if (video !== null && video.readyState >= 2 && !verifyingRef.current) {
          try {
            const barcodes = await detector.detect(video);
            const rawValue = barcodes[0]?.rawValue?.trim().toUpperCase() ?? "";
            if (rawValue !== "") {
              const now = Date.now();
              const sameCode = lastScannedRef.current.code === rawValue;
              if (!sameCode || now - lastScannedRef.current.ts > 3500) {
                lastScannedRef.current = { code: rawValue, ts: now };
                await verifyCode(rawValue);
              }
            }
          } catch {
            // Ignore transient frame decode errors while camera focuses
          }
        }
        if (streamRef.current !== null) {
          rafRef.current = requestAnimationFrame(() => {
            void tick();
          });
        }
      };

      rafRef.current = requestAnimationFrame(() => {
        void tick();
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
        Gate Operations · Checkpoint Scanner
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

      {authStatus === "authenticated" && canScan ? (
        <div className="mt-5 space-y-10">
          {/* Header + Shift KPIs */}
          <div className="flex flex-col gap-6 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-fg md:text-5xl">
                Door scanner.
              </h1>
              <p className="mt-3 max-w-xl text-base leading-relaxed text-muted">
                Pick your Active Checkpoint for Umbrella Fest Main Gates and Sub-Events, or leave
                on Auto for standalone passes.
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
            {/* Left: Checkpoint Picker, Camera & Manual Code Desk */}
            <div className="space-y-6 lg:col-span-6">
              <div className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]">
                <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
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
                  {/* Active Checkpoint Picker */}
                  <div>
                    <label
                      htmlFor="checkpoint-select"
                      className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-muted"
                    >
                      <Flag className="h-3 w-3 text-accent" strokeWidth={2} />
                      Active Checkpoint (Required for Master Fest QRs)
                    </label>
                    <select
                      id="checkpoint-select"
                      value={checkpointId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setCheckpointId(nextId);
                        const found = checkpoints.find((c) => c.id === nextId);
                        if (found) {
                          setGateName(
                            found.event_kind === "fest"
                              ? `${found.title} · Main Gate`
                              : `${found.title} (${found.venue})`
                          );
                        } else {
                          setGateName("Main Gate");
                        }
                      }}
                      className="mt-1.5 h-11 w-full rounded-card border border-fg bg-bg px-3 font-mono text-xs font-semibold text-fg focus:border-accent"
                    >
                      <option value="">Auto · Standalone Events Only</option>

                      {festsWithSubs.map(({ fest, subs }) => (
                        <optgroup key={fest.id} label={`FEST · ${fest.title}`}>
                          <option value={fest.id}>
                            ★ {fest.title} — Main Gate Pass
                          </option>
                          {subs.map((sub) => (
                            <option key={sub.id} value={sub.id}>
                              ↳ {sub.title}
                              {sub.team_mode === "team" ? " [TEAM]" : ""} · {sub.venue}
                            </option>
                          ))}
                        </optgroup>
                      ))}

                      {standaloneCheckpoints.length > 0 ? (
                        <optgroup label="STANDALONE EVENTS">
                          {standaloneCheckpoints.map((ev) => (
                            <option key={ev.id} value={ev.id}>
                              {ev.title} · {ev.venue}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                    </select>
                  </div>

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
                    Verified checkpoint admissions stamp green. Unregistered sub-events, duplicates,
                    or forged signatures halt in vermilion.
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
                    <p className="font-mono text-base font-bold tracking-widest text-fg">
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