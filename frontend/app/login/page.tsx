"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  ShieldAlert,
  Ticket,
} from "lucide-react";
import { ApiError, api, type AuthResponse } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { PasswordInput } from "../../components/PasswordInput";

type AuthMode = "login" | "forgot" | "reset";

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

export default function LoginPage() {
  const router = useRouter();
  const { status: authStatus, refresh } = useAuth();
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    document.title = mode === "login" ? "Sign in · UniTik" : "Reset password · UniTik";
  }, [mode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const prefill = new URLSearchParams(window.location.search).get("email");
    if (prefill && prefill.trim() !== "") {
      setEmail(prefill.trim().toLowerCase());
    }
  }, []);

  useEffect(() => {
    if (authStatus === "authenticated") {
      router.replace("/dashboard");
    }
  }, [authStatus, router]);

  async function onLoginSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    const trimmed = email.trim().toLowerCase();
    if (trimmed === "" || password === "") {
      setError("Email and password are required.");
      return;
    }
    setPending(true);
    try {
      await api<AuthResponse>("/login.php", {
        method: "POST",
        body: JSON.stringify({ email: trimmed, password }),
      });
      await refresh();
      router.push("/dashboard");
    } catch (err) {
      setError(failureMessage(err));
      setPending(false);
    }
  }

  async function onForgotSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    const trimmed = email.trim().toLowerCase();
    if (trimmed === "" || !trimmed.includes("@")) {
      setError("Enter a valid campus email address.");
      return;
    }

    setPending(true);
    try {
      const res = await api<{ ok: true; message: string }>("/forgot_password.php", {
        method: "POST",
        body: JSON.stringify({ email: trimmed }),
      });
      setNotice(res.message);
      setMode("reset");
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function onResetSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    const trimmed = email.trim().toLowerCase();
    if (!/^\d{6}$/.test(otp.trim())) {
      setError("Enter the 6-digit numeric reset code.");
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 72) {
      setError("New password must be 8–72 characters.");
      return;
    }

    setPending(true);
    try {
      const res = await api<{ ok: true; message: string }>("/reset_password.php", {
        method: "POST",
        body: JSON.stringify({
          email: trimmed,
          otp: otp.trim(),
          new_password: newPassword,
        }),
      });
      setPassword("");
      setOtp("");
      setNewPassword("");
      setNotice(res.message);
      setMode("login");
    } catch (err) {
      setError(failureMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-14 md:grid-cols-12 md:py-24">
      <div className="md:col-span-6">
        <p className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-muted">
          <Ticket className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
          {mode === "login" ? "Campus Pass · Sign In" : "Account Recovery · OTP Reset"}
        </p>

        <h1 className="mt-4 font-display text-4xl font-bold leading-[1.05] tracking-tight text-fg sm:text-5xl">
          {mode === "login" ? "Welcome back." : "Reset your password."}
        </h1>

        <p className="mt-5 max-w-md text-base leading-relaxed text-muted">
          {mode === "login"
            ? "Sign in with your campus email. UniTik keeps the session on this browser and protects accounts with CSRF tokens and lockout guards."
            : "Request a 6-digit one-time code to your registered email, then choose a new password to unlock and secure your account."}
        </p>

        <dl className="mt-8 max-w-md divide-y divide-line border-y border-line font-mono text-xs">
          <div className="flex items-center justify-between py-3">
            <dt className="uppercase tracking-[0.16em] text-muted">Auth Mode</dt>
            <dd className="font-semibold text-fg">HttpOnly + CSRF Token</dd>
          </div>
          <div className="flex items-center justify-between py-3">
            <dt className="uppercase tracking-[0.16em] text-muted">Lockout Guard</dt>
            <dd className="font-semibold text-fg">5 Attempts · 15m Cooldown</dd>
          </div>
          <div className="flex items-center justify-between py-3">
            <dt className="uppercase tracking-[0.16em] text-muted">Recovery</dt>
            <dd className="font-semibold text-fg">6-Digit SMTP OTP (10m TTL)</dd>
          </div>
        </dl>
      </div>

      <div className="md:col-span-6">
        <div className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
              {mode === "login"
                ? "Account Credentials"
                : mode === "forgot"
                  ? "Step 1 · Request Code"
                  : "Step 2 · Set New Password"}
            </span>
            <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
              Gate 01
            </span>
          </div>

          <div className="p-6 md:p-8">
            {notice !== "" ? (
              <div
                role="status"
                className="mb-5 flex items-start gap-2.5 rounded-card border border-stamp bg-bg px-3.5 py-3 text-sm text-fg"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-stamp" strokeWidth={1.75} />
                <span>{notice}</span>
              </div>
            ) : null}

            {mode === "login" ? (
              <form onSubmit={onLoginSubmit} noValidate>
                <div className="grid gap-5">
                  <div>
                    <label
                      htmlFor="email"
                      className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                    >
                      <Mail className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                      Campus Email
                    </label>
                    <input
                      id="email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      placeholder="name@campus.edu"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="mt-2 h-12 w-full rounded-card border border-line bg-bg px-4 text-base text-fg placeholder:text-muted/60 transition-colors focus:border-fg"
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="password"
                        className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        <Lock className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setError("");
                          setNotice("");
                          setMode("forgot");
                        }}
                        className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent underline underline-offset-4 hover:opacity-80"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="mt-2">
                      <PasswordInput
                        id="password"
                        name="password"
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        className="h-12 w-full rounded-card border border-line bg-bg px-4 text-base text-fg placeholder:text-muted/60 transition-colors focus:border-fg"
                        required
                      />
                    </div>
                  </div>
                </div>

                {error !== "" ? (
                  <div
                    role="alert"
                    className="mt-5 flex items-start gap-2.5 rounded-card border border-accent bg-bg px-3.5 py-3 text-sm text-fg"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
                    <span>{error}</span>
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={pending}
                  className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                >
                  {pending ? "Signing in…" : "Sign in"}
                  {!pending ? <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} /> : null}
                </button>

                <div className="mt-6 flex items-center justify-between gap-4 border-t border-dashed border-line pt-5 text-sm text-muted">
                  <span>New to UniTik?</span>
                  <Link
                    href="/signup"
                    className="inline-flex items-center gap-1 font-mono text-xs font-bold uppercase tracking-wider text-fg underline decoration-fg underline-offset-4 hover:text-accent hover:decoration-accent"
                  >
                    Create a pass
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </Link>
                </div>
              </form>
            ) : mode === "forgot" ? (
              <form onSubmit={onForgotSubmit} noValidate>
                <div>
                  <label
                    htmlFor="forgot-email"
                    className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    <Mail className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                    Registered Email
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@campus.edu"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    className="mt-2 h-12 w-full rounded-card border border-line bg-bg px-4 text-base text-fg placeholder:text-muted/60 focus:border-fg"
                    required
                  />
                </div>

                {error !== "" ? (
                  <div
                    role="alert"
                    className="mt-5 flex items-start gap-2.5 rounded-card border border-accent bg-bg px-3.5 py-3 text-sm text-fg"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
                    <span>{error}</span>
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={pending}
                  className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                >
                  <KeyRound className="h-4 w-4" strokeWidth={1.75} />
                  {pending ? "Sending code…" : "Send 6-digit reset code"}
                </button>

                <div className="mt-6 flex items-center justify-between gap-4 border-t border-dashed border-line pt-5">
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setNotice("");
                      setMode("login");
                    }}
                    className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-fg hover:text-accent"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Back to sign in
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setMode("reset");
                    }}
                    className="font-mono text-xs font-semibold uppercase tracking-wider text-muted underline underline-offset-4 hover:text-fg"
                  >
                    Already have a code?
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={onResetSubmit} noValidate>
                <div className="grid gap-5">
                  <div>
                    <label
                      htmlFor="reset-email"
                      className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                    >
                      <Mail className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                      Registered Email
                    </label>
                    <input
                      id="reset-email"
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-4 text-sm text-fg focus:border-fg"
                      required
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="reset-otp"
                      className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                      6-Digit Reset Code
                    </label>
                    <input
                      id="reset-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="000000"
                      value={otp}
                      onChange={(event) =>
                        setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))
                      }
                      className="mt-2 h-12 w-full rounded-card border border-line bg-bg px-4 font-mono text-lg font-bold tracking-[0.35em] text-fg focus:border-fg"
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="reset-new-password"
                        className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        <Lock className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                        New Password
                      </label>
                      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                        8–72 chars
                      </span>
                    </div>
                    <div className="mt-2">
                      <PasswordInput
                        id="reset-new-password"
                        autoComplete="new-password"
                        placeholder="Choose a new password"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        className="h-12 w-full rounded-card border border-line bg-bg px-4 text-base text-fg placeholder:text-muted/60 focus:border-fg"
                        required
                        minLength={8}
                        maxLength={72}
                      />
                    </div>
                  </div>
                </div>

                {error !== "" ? (
                  <div
                    role="alert"
                    className="mt-5 flex items-start gap-2.5 rounded-card border border-accent bg-bg px-3.5 py-3 text-sm text-fg"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
                    <span>{error}</span>
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={pending}
                  className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                >
                  {pending ? "Updating password…" : "Update password"}
                </button>

                <div className="mt-6 flex items-center justify-between gap-4 border-t border-dashed border-line pt-5">
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setMode("forgot");
                    }}
                    className="font-mono text-xs font-semibold uppercase tracking-wider text-muted underline underline-offset-4 hover:text-fg"
                  >
                    Resend code
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setNotice("");
                      setMode("login");
                    }}
                    className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-fg hover:text-accent"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Back to sign in
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}