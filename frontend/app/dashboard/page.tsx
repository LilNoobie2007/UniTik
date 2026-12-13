"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Building2,
  Calendar,
  CheckCircle2,
  GraduationCap,
  Hash,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  ScanLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  UserCheck,
} from "lucide-react";
import { PasswordInput } from "../../components/PasswordInput";
import { ApiError, api, type User } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";

type CollegeOption = {
  id: string;
  name: string;
  short_code: string | null;
  city: string;
};

type CollegeLockState = {
  college_id: string | null;
  college_name: string | null;
  college_short_code: string | null;
  college_locked_at: string | null;
};

const ROLE_LABEL: Record<User["role"], string> = {
  student: "Student",
  organizer: "Event planner",
  admin: "Super-admin",
};

function formatJoined(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export default function DashboardPage() {
  const router = useRouter();
  const { user, status: authStatus, error: authError, refresh, clearSession } = useAuth();
  const [signOutError, setSignOutError] = useState("");
  const [leaving, setLeaving] = useState(false);

  // First-Login Mandatory Strong Password + Roll Number Setup (Option A)
  const [setupRoll, setSetupRoll] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [setupNotice, setSetupNotice] = useState("");

  // Canonical College Lock (for existing/pre-seeded student accounts without college_id)
  const [collegeLoaded, setCollegeLoaded] = useState(false);
  const [collegeInfo, setCollegeInfo] = useState<CollegeLockState>({
    college_id: null,
    college_name: null,
    college_short_code: null,
    college_locked_at: null,
  });
  const [colleges, setColleges] = useState<CollegeOption[]>([]);
  const [collegeSearch, setCollegeSearch] = useState("");
  const [selectedCollegeId, setSelectedCollegeId] = useState("");
  const [collegeBusy, setCollegeBusy] = useState(false);
  const [collegeError, setCollegeError] = useState("");
  const [collegeNotice, setCollegeNotice] = useState("");

  // Optional Email OTP Verification
  const [rollInput, setRollInput] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [otpBusy, setOtpBusy] = useState<"send" | "verify" | "">("");
  const [otpError, setOtpError] = useState("");
  const [otpNotice, setOtpNotice] = useState("");

  useEffect(() => {
    document.title = "Your pass · UniTik";
  }, []);

  useEffect(() => {
    if (user?.roll_number) {
      setRollInput(user.roll_number);
      setSetupRoll(user.roll_number);
    }
  }, [user?.roll_number]);

  useEffect(() => {
    if (authStatus !== "authenticated" || user?.role !== "student") {
      setCollegeLoaded(false);
      return;
    }

    let active = true;
    async function loadCollegeStatus() {
      try {
        const res = await api<{ ok: true } & CollegeLockState>("/colleges/lock.php");
        if (!active) return;
        setCollegeInfo({
          college_id: res.college_id,
          college_name: res.college_name,
          college_short_code: res.college_short_code,
          college_locked_at: res.college_locked_at,
        });
        if (!res.college_id) {
          const listRes = await api<{ ok: true; colleges: CollegeOption[] }>("/colleges/list.php");
          if (active) setColleges(listRes.colleges);
        }
      } catch {
        // Non-blocking on dashboard
      } finally {
        if (active) setCollegeLoaded(true);
      }
    }

    void loadCollegeStatus();
    return () => {
      active = false;
    };
  }, [authStatus, user?.id, user?.role]);

  const filteredColleges = useMemo(() => {
    const q = collegeSearch.trim().toLowerCase();
    if (q === "") return colleges;
    return colleges.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.short_code ?? "").toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q)
    );
  }, [colleges, collegeSearch]);

  async function signOut() {
    setLeaving(true);
    setSignOutError("");
    try {
      await api<{ ok: true }>("/logout.php", { method: "POST" });
      clearSession();
      router.push("/login");
    } catch (err) {
      setSignOutError(err instanceof ApiError ? err.message : "The campus server didn't answer.");
      setLeaving(false);
    }
  }

  async function submitFirstLoginSetup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSetupError("");
    setSetupNotice("");

    const roll = setupRoll.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/_-]{1,49}$/.test(roll)) {
      setSetupError("Enter a valid campus roll number (2–50 letters/numbers).");
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 72) {
      setSetupError("New password must be 8–72 characters.");
      return;
    }
    if (
      !/[A-Za-z]/.test(newPassword) ||
      !(/[0-9]/.test(newPassword) || /[^A-Za-z0-9]/.test(newPassword))
    ) {
      setSetupError("Include at least one letter and one number or symbol.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setSetupError("Passwords do not match.");
      return;
    }

    setSetupBusy(true);
    try {
      const res = await api<{ ok: true; message: string }>("/change_password.php", {
        method: "POST",
        body: JSON.stringify({
          roll_number: roll,
          new_password: newPassword,
        }),
      });
      setNewPassword("");
      setConfirmPassword("");
      setSetupNotice(res.message);
      await refresh();
    } catch (err) {
      setSetupError(err instanceof ApiError ? err.message : "Could not complete account setup.");
    } finally {
      setSetupBusy(false);
    }
  }

  async function submitCollegeLock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCollegeError("");
    setCollegeNotice("");
    if (selectedCollegeId === "") {
      setCollegeError("Select your college from the directory first.");
      return;
    }

    setCollegeBusy(true);
    try {
      const res = await api<{ ok: true; message: string } & CollegeLockState>(
        "/colleges/lock.php",
        {
          method: "POST",
          body: JSON.stringify({ college_id: selectedCollegeId }),
        }
      );
      setCollegeInfo({
        college_id: res.college_id,
        college_name: res.college_name,
        college_short_code: res.college_short_code,
        college_locked_at: res.college_locked_at,
      });
      setCollegeNotice(res.message);
      setSelectedCollegeId("");
    } catch (err) {
      setCollegeError(err instanceof ApiError ? err.message : "Could not lock college.");
    } finally {
      setCollegeBusy(false);
    }
  }

  async function sendVerificationOtp() {
    setOtpBusy("send");
    setOtpError("");
    setOtpNotice("");
    try {
      const res = await api<{ ok: true; message: string }>("/verify_email.php", {
        method: "POST",
        body: JSON.stringify({
          action: "send",
          ...(rollInput.trim() !== "" ? { roll_number: rollInput.trim().toUpperCase() } : {}),
        }),
      });
      setOtpNotice(res.message);
    } catch (err) {
      setOtpError(err instanceof ApiError ? err.message : "Could not send verification code.");
    } finally {
      setOtpBusy("");
    }
  }

  async function verifyOtpSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOtpError("");
    setOtpNotice("");

    const roll = rollInput.trim().toUpperCase();
    const code = otpInput.trim();
    if (!/^[A-Z0-9][A-Z0-9/_-]{1,49}$/.test(roll)) {
      setOtpError("Enter a valid campus roll number (2–50 letters/numbers).");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setOtpError("Enter the 6-digit numeric code sent to your email.");
      return;
    }

    setOtpBusy("verify");
    try {
      const res = await api<{ ok: true; message: string }>("/verify_email.php", {
        method: "POST",
        body: JSON.stringify({
          action: "verify",
          roll_number: roll,
          otp: code,
        }),
      });
      setOtpInput("");
      setOtpNotice(res.message);
      await refresh();
    } catch (err) {
      setOtpError(err instanceof ApiError ? err.message : "Verification failed.");
    } finally {
      setOtpBusy("");
    }
  }

  const mustChangePassword = Boolean(user?.must_change_password);
  const needsCollegeLock =
    user?.role === "student" && !mustChangePassword && collegeLoaded && !collegeInfo.college_id;
  const needsVerification = user?.role === "student" && !user.is_verified && !mustChangePassword;

  return (
    <section className="mx-auto max-w-6xl px-5 py-12 md:py-20">
      <p className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-muted">
        <Ticket className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
        Your Pass · Account Desk
      </p>

      {authStatus === "loading" ? (
        <div className="mt-6 border-t border-line pt-8">
          <h1 className="font-display text-4xl font-bold tracking-tight text-fg md:text-5xl">
            Checking this browser…
          </h1>
          <p className="mt-3 font-mono text-xs uppercase tracking-wider text-muted">
            Reading active campus session
          </p>
        </div>
      ) : null}

      {authStatus === "signed-out" ? (
        <div className="mt-6 max-w-xl border border-fg bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-fg">
            This browser isn&apos;t signed in.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Your pass lives in the session, not in this page. Sign in to open it.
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
            The pass didn&apos;t load.
          </h1>
          <p role="alert" className="mt-3 text-sm leading-relaxed text-muted">
            {authError}
          </p>
        </div>
      ) : null}

      {authStatus === "authenticated" && user !== null ? (
        <div className="mt-5 space-y-10">
          <div className="flex flex-col gap-6 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-fg md:text-5xl">
                {user.full_name}
              </h1>
              <p className="mt-3 max-w-lg text-base leading-relaxed text-muted">
                This is the account on the current session. Nothing here is written into browser
                storage.
              </p>
            </div>

            <div className="grid grid-cols-3 divide-x divide-line border border-line bg-surface rounded-card sm:w-auto">
              <div className="px-4 py-3 sm:px-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Presence
                </p>
                <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-stamp">
                  <span className="h-2 w-2 rounded-full bg-stamp" />
                  Online
                </p>
              </div>
              <div className="px-4 py-3 sm:px-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Status
                </p>
                {mustChangePassword ? (
                  <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-accent">
                    <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Setup Needed
                  </p>
                ) : (
                  <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-stamp">
                    <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Onboarded
                  </p>
                )}
              </div>
              <div className="px-4 py-3 sm:px-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Account Tier
                </p>
                <p className="mt-1 font-mono text-xs font-bold uppercase tracking-wider text-fg">
                  {user.role}
                </p>
              </div>
            </div>
          </div>

          {setupNotice !== "" ? (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-card border border-stamp bg-surface px-4 py-3 text-sm text-fg"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-stamp" strokeWidth={1.75} />
              <span>{setupNotice}</span>
            </div>
          ) : null}

          {collegeNotice !== "" ? (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-card border border-stamp bg-surface px-4 py-3 text-sm text-fg"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-stamp" strokeWidth={1.75} />
              <span>{collegeNotice}</span>
            </div>
          ) : null}

          {/* OPTION A: Mandatory First-Login Strong Password + Roll Number Gate */}
          {mustChangePassword ? (
            <form
              onSubmit={submitFirstLoginSetup}
              className="border-2 border-accent bg-surface rounded-card shadow-[5px_5px_0px_var(--accent)]"
              noValidate
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-fg px-6 py-4 text-bg">
                <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.18em]">
                  <Lock className="h-4 w-4 text-accent" strokeWidth={2} />
                  First-Login Setup · Set Strong Password &amp; Roll Number
                </span>
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-accent">
                  Required to Unlock Desks
                </span>
              </div>

              <div className="p-6 space-y-5">
                <p className="text-sm text-muted">
                  Welcome to the committee! Replace your temporary password with a strong personal
                  password (8+ characters with a letter and number/symbol) and confirm your Campus
                  Roll Number to complete onboarding.
                </p>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="setup-roll"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                    >
                      Campus Roll Number
                    </label>
                    <input
                      id="setup-roll"
                      type="text"
                      maxLength={50}
                      value={setupRoll}
                      onChange={(e) => setSetupRoll(e.target.value.toUpperCase())}
                      placeholder="e.g. 26TBSCIT034"
                      required
                      className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-sm uppercase tracking-wider text-fg focus:border-fg"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="setup-new-pw"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                    >
                      New Strong Password
                    </label>
                    <div className="mt-1.5">
                      <PasswordInput
                        id="setup-new-pw"
                        autoComplete="new-password"
                        placeholder="Min 8 chars + number/symbol"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        required
                        minLength={8}
                        maxLength={72}
                        className="h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="setup-confirm-pw"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                    >
                      Confirm New Password
                    </label>
                    <div className="mt-1.5">
                      <PasswordInput
                        id="setup-confirm-pw"
                        autoComplete="new-password"
                        placeholder="Re-enter strong password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                        minLength={8}
                        maxLength={72}
                        className="h-11 w-full rounded-card border border-line bg-bg px-3.5 text-sm text-fg focus:border-fg"
                      />
                    </div>
                  </div>
                </div>

                {setupError !== "" ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-card border border-accent bg-bg px-3.5 py-2.5 text-xs font-semibold text-accent"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>{setupError}</span>
                  </div>
                ) : null}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={setupBusy}
                    className="inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                    {setupBusy ? "Saving & Unlocking…" : "Save Password & Complete Onboarding"}
                  </button>
                </div>
              </div>
            </form>
          ) : null}

          {/* One-Time Canonical College Lock Card for Existing / Pre-Seeded Students */}
          {needsCollegeLock ? (
            <form
              onSubmit={submitCollegeLock}
              className="border-2 border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
              noValidate
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg px-6 py-3.5">
                <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-fg">
                  <GraduationCap className="h-4 w-4 text-accent" strokeWidth={1.75} />
                  Confirm &amp; Lock Your Campus College
                </span>
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-accent">
                  One-Time Lock · Required for Inter-College Fests
                </span>
              </div>

              <div className="grid gap-4 p-6 sm:grid-cols-12">
                <p className="text-sm text-muted sm:col-span-12">
                  Select your college from the canonical campus directory. Once locked, it cannot be
                  changed by students.
                </p>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="dash-college-search"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    Filter Directory
                  </label>
                  <div className="relative mt-1.5">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                      strokeWidth={1.75}
                    />
                    <input
                      id="dash-college-search"
                      type="text"
                      value={collegeSearch}
                      onChange={(e) => setCollegeSearch(e.target.value)}
                      placeholder="Type KC, HR, Xavier…"
                      className="h-11 w-full rounded-card border border-line bg-bg pl-9 pr-3 text-sm text-fg focus:border-fg"
                    />
                  </div>
                </div>

                <div className="sm:col-span-5">
                  <label
                    htmlFor="dash-college-select"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    Campus College ({filteredColleges.length})
                  </label>
                  <select
                    id="dash-college-select"
                    value={selectedCollegeId}
                    onChange={(e) => setSelectedCollegeId(e.target.value)}
                    required
                    className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3 font-mono text-xs font-semibold text-fg focus:border-fg"
                  >
                    <option value="">Choose your college…</option>
                    {filteredColleges.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.short_code ? ` (${c.short_code})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end sm:col-span-3">
                  <button
                    type="submit"
                    disabled={collegeBusy || selectedCollegeId === ""}
                    className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-card border border-fg bg-accent px-4 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-50"
                  >
                    <Lock className="h-3.5 w-3.5" strokeWidth={2} />
                    {collegeBusy ? "Locking…" : "Lock College"}
                  </button>
                </div>

                {collegeError !== "" ? (
                  <p role="alert" className="font-mono text-xs font-semibold text-accent sm:col-span-12">
                    {collegeError}
                  </p>
                ) : null}
              </div>
            </form>
          ) : null}

          {/* Optional Email OTP verification banner for standard self-signup students */}
          {needsVerification ? (
            <form
              onSubmit={verifyOtpSubmit}
              className="border border-line bg-surface rounded-card"
              noValidate
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg px-6 py-3.5">
                <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-fg">
                  <Mail className="h-4 w-4 text-accent" strokeWidth={1.75} />
                  Optional · Verify Campus Email via OTP
                </span>
                <button
                  type="button"
                  disabled={otpBusy !== ""}
                  onClick={() => void sendVerificationOtp()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-card border border-fg bg-surface px-3 font-mono text-[11px] font-bold uppercase tracking-wider text-fg hover:bg-fg hover:text-bg disabled:opacity-50"
                >
                  <Mail className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                  {otpBusy === "send" ? "Sending…" : "Send OTP"}
                </button>
              </div>

              <div className="p-6">
                <p className="text-sm text-muted">
                  Confirm your roll number and enter the 6-digit OTP when SMTP is active for{" "}
                  <span className="font-mono font-semibold text-fg">{user.email}</span>.
                </p>

                <div className="mt-4 grid gap-4 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="verify-roll"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-muted"
                    >
                      Roll Number
                    </label>
                    <input
                      id="verify-roll"
                      type="text"
                      maxLength={50}
                      value={rollInput}
                      onChange={(e) => setRollInput(e.target.value.toUpperCase())}
                      placeholder="e.g. 26TBSCIT034"
                      className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-sm uppercase tracking-wider text-fg focus:border-fg"
                      required
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor="verify-otp"
                      className="block font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-muted"
                    >
                      6-Digit Email OTP
                    </label>
                    <input
                      id="verify-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      className="mt-1.5 h-11 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-base font-bold tracking-[0.35em] text-fg focus:border-fg"
                      required
                    />
                  </div>

                  <div className="flex items-end sm:col-span-3">
                    <button
                      type="submit"
                      disabled={otpBusy !== ""}
                      className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-card border border-fg bg-accent px-4 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)] disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                      {otpBusy === "verify" ? "Checking…" : "Verify"}
                    </button>
                  </div>
                </div>

                {otpNotice !== "" ? (
                  <p role="status" className="mt-4 font-mono text-xs font-semibold text-stamp">
                    {otpNotice}
                  </p>
                ) : null}

                {otpError !== "" ? (
                  <p role="alert" className="mt-4 font-mono text-xs font-semibold text-accent">
                    {otpError}
                  </p>
                ) : null}
              </div>
            </form>
          ) : otpNotice !== "" ? (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-card border border-stamp bg-surface px-4 py-3 text-sm text-fg"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-stamp" strokeWidth={1.75} />
              <span>{otpNotice}</span>
            </div>
          ) : null}

          <div className="grid items-start gap-8 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-6">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                Available Desks
              </p>

              {mustChangePassword ? (
                <div className="border border-dashed border-accent bg-surface p-6 rounded-card text-sm text-muted">
                  <p className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-accent">
                    <Lock className="h-4 w-4" strokeWidth={2} />
                    Workspaces Locked Until Setup Is Complete
                  </p>
                  <p className="mt-2">
                    Finish setting your strong password and Roll Number above to unlock your
                    Committee Desk, Event Door Scanner, and Student Wallet.
                  </p>
                </div>
              ) : (
                <div className="grid gap-4">
                  <Link
                    href={user.role === "student" ? "/wallet" : "/events"}
                    className="group flex items-center justify-between gap-4 border border-fg bg-accent p-5 rounded-card text-accent-fg shadow-[4px_4px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                  >
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.18em] opacity-85">
                        Primary Workspace
                      </p>
                      <p className="mt-1 font-display text-2xl font-bold tracking-tight">
                        {user.role === "student" ? "Open wallet" : "Manage events"}
                      </p>
                    </div>
                    <ArrowUpRight className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                  </Link>

                  {user.role === "organizer" ||
                  user.role === "admin" ||
                  (user.committees?.length ?? 0) > 0 ? (
                    <Link
                      href="/committee"
                      className="group flex items-center justify-between gap-4 border border-fg bg-surface p-5 rounded-card text-fg shadow-[3px_3px_0px_var(--fg)] transition-colors hover:bg-fg hover:text-bg"
                    >
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted group-hover:text-bg/70">
                          Committee OS
                          {user.committees && user.committees.length > 0
                            ? ` · ${user.committees[0].display_role}`
                            : ""}
                        </p>
                        <p className="mt-1 inline-flex items-center gap-2 font-display text-xl font-bold tracking-tight">
                          <Building2 className="h-5 w-5 text-accent" strokeWidth={1.75} />
                          {user.role === "student" ? "Open committee desk" : "Manage committees"}
                        </p>
                      </div>
                      <ArrowUpRight className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                    </Link>
                  ) : null}

                  {user.role === "organizer" || user.role === "admin" || user.can_scan ? (
                    <Link
                      href="/scan"
                      className="group flex items-center justify-between gap-4 border border-fg bg-surface p-5 rounded-card text-fg shadow-[3px_3px_0px_var(--fg)] transition-colors hover:bg-fg hover:text-bg"
                    >
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted group-hover:text-bg/70">
                          Gate Operations
                        </p>
                        <p className="mt-1 inline-flex items-center gap-2 font-display text-xl font-bold tracking-tight">
                          <ScanLine className="h-5 w-5 text-accent" strokeWidth={1.75} />
                          Open door scanner
                        </p>
                      </div>
                      <ArrowUpRight className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                    </Link>
                  ) : null}

                  {user.role === "student" ? (
                    <Link
                      href="/apply"
                      className="group flex items-center justify-between gap-4 border border-fg bg-surface p-5 rounded-card text-fg shadow-[3px_3px_0px_var(--fg)] transition-colors hover:bg-fg hover:text-bg"
                    >
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted group-hover:text-bg/70">
                          Role Upgrade
                        </p>
                        <p className="mt-1 font-display text-xl font-bold tracking-tight">
                          Apply to plan events
                        </p>
                      </div>
                      <ArrowUpRight className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                    </Link>
                  ) : null}

                  {user.role === "admin" ? (
                    <Link
                      href="/admin"
                      className="group flex items-center justify-between gap-4 border border-fg bg-surface p-5 rounded-card text-fg shadow-[3px_3px_0px_var(--fg)] transition-colors hover:bg-fg hover:text-bg"
                    >
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted group-hover:text-bg/70">
                          Super-Admin Queue
                        </p>
                        <p className="mt-1 font-display text-xl font-bold tracking-tight">
                          Review organizer requests
                        </p>
                      </div>
                      <ArrowUpRight className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                    </Link>
                  ) : null}
                </div>
              )}
            </div>

            <article className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)] lg:col-span-6">
              <div className="flex items-center justify-between bg-fg px-6 py-3.5 text-bg">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em]">
                  Campus Pass
                </span>
                <span className="inline-flex items-center gap-1.5 border border-bg/30 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em]">
                  <UserCheck className="h-3 w-3 text-accent" strokeWidth={1.75} />
                  {ROLE_LABEL[user.role] ?? user.role}
                </span>
              </div>

              <dl className="divide-y divide-line px-6 py-2">
                <div className="py-4">
                  <dt className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                    <Mail className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                    Email
                  </dt>
                  <dd className="mt-1.5 break-all font-mono text-sm font-semibold text-fg">
                    {user.email}
                  </dd>
                </div>

                {user.role === "student" ? (
                  <>
                    <div className="py-4">
                      <dt className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                        <Hash className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                        Campus Roll Number
                      </dt>
                      <dd className="mt-1.5 font-mono text-sm font-semibold tracking-wider text-fg">
                        {user.roll_number ?? "Not linked yet"}
                      </dd>
                    </div>

                    <div className="py-4">
                      <dt className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                        <GraduationCap className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                        Campus College
                      </dt>
                      <dd className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-sm font-semibold text-fg">
                        <span>
                          {collegeInfo.college_name
                            ? collegeInfo.college_name
                            : collegeLoaded
                              ? "Not locked yet"
                              : "Checking…"}
                        </span>
                        {collegeInfo.college_name ? (
                          <span className="inline-flex items-center gap-1 border border-stamp px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-stamp">
                            <Lock className="h-2.5 w-2.5" />
                            Locked
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  </>
                ) : null}

                <div className="py-4">
                  <dt className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                    <Calendar className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                    Member Since
                  </dt>
                  <dd className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-fg">
                    {formatJoined(user.created_at)}
                  </dd>
                </div>

                {user.last_password_change_at ? (
                  <div className="py-4">
                    <dt className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                      <KeyRound className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                      Last Password Update
                    </dt>
                    <dd className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-fg">
                      {formatJoined(user.last_password_change_at)}
                    </dd>
                  </div>
                ) : null}
              </dl>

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

              <div className="p-6">
                {signOutError !== "" ? (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2.5 rounded-card border border-accent bg-bg px-3.5 py-2.5 text-sm text-fg"
                  >
                    <ShieldAlert
                      className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                      strokeWidth={1.75}
                    />
                    <span>{signOutError}</span>
                  </div>
                ) : null}

                <div className="flex items-center justify-between gap-4">
                  <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                    End Browser Session
                  </span>
                  <button
                    type="button"
                    onClick={signOut}
                    disabled={leaving}
                    className="inline-flex h-10 items-center gap-2 rounded-card border border-fg bg-bg px-4 font-mono text-xs font-bold uppercase tracking-wider text-fg transition-colors hover:bg-fg hover:text-bg disabled:opacity-60"
                  >
                    <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                    {leaving ? "Signing out…" : "Sign out"}
                  </button>
                </div>
              </div>
            </article>
          </div>
        </div>
      ) : null}
    </section>
  );
}