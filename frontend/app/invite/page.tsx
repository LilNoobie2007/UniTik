"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Hash,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserRound,
} from "lucide-react";
import { ApiError, api, type AuthResponse } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { PasswordInput } from "../../components/PasswordInput";

type InviteDepartment = {
  id: string;
  name: string;
};

type InvitePreview = {
  committee_id: string;
  committee_name: string;
  academic_year: string;
  email: string;
  rank: string;
  position_title: string | null;
  display_role: string;
  departments: InviteDepartment[];
  expires_at: string;
  account_exists: boolean;
  existing_name: string | null;
  existing_roll_number: string | null;
  existing_rank: string | null;
  session_matches: boolean;
  signed_in_email: string | null;
};

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

function formatExpiry(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function InviteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = (searchParams.get("token") ?? "").trim();
  const { refresh } = useAuth();

  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [fullName, setFullName] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [password, setPassword] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = "Committee Invitation · UniTik";
  }, []);

  useEffect(() => {
    if (token === "") {
      setLoading(false);
      setLoadError("No invitation token was found in this link.");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError("");

    api<{ ok: true; invite: InvitePreview }>(
      `/committee/accept_invite.php?token=${encodeURIComponent(token)}`
    )
      .then((res) => {
        if (cancelled) return;
        setInvite(res.invite);
        if (res.invite.existing_roll_number) {
          setRollNumber(res.invite.existing_roll_number);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(failureMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invite) return;

    setSubmitError("");
    const payload: Record<string, string> = { token };

    if (!invite.account_exists) {
      const name = fullName.trim();
      const roll = rollNumber.trim().toUpperCase();
      if (name === "" || name.length > 100) {
        setSubmitError("Full name must be 1–100 characters.");
        return;
      }
      if (!/^[A-Z0-9][A-Z0-9/_-]{1,49}$/.test(roll)) {
        setSubmitError("Enter a valid campus roll number (2–50 letters/numbers).");
        return;
      }
      if (password.length < 8 || password.length > 72) {
        setSubmitError("Password must be 8–72 characters.");
        return;
      }
      payload.full_name = name;
      payload.roll_number = roll;
      payload.password = password;
    } else {
      if (!invite.session_matches) {
        if (password === "") {
          setSubmitError("Enter your existing UniTik account password to confirm.");
          return;
        }
        payload.password = password;
      }
      if (!invite.existing_roll_number && rollNumber.trim() !== "") {
        payload.roll_number = rollNumber.trim().toUpperCase();
      }
    }

    setSubmitting(true);
    try {
      await api<AuthResponse & { promoted: boolean; committee_id: string }>(
        "/committee/accept_invite.php",
        {
          method: "POST",
          body: JSON.stringify(payload),
        }
      );
      await refresh();
      router.push("/committee");
    } catch (err) {
      setSubmitError(failureMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <section className="mx-auto max-w-5xl px-5 py-14 md:py-24">
      <p className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-muted">
        <Building2 className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
        Committee OS · Invitation
      </p>

      {loading ? (
        <div className="mt-6 border-t border-line pt-8">
          <h1 className="font-display text-4xl font-bold tracking-tight text-fg">
            Validating invitation link…
          </h1>
          <p className="mt-3 font-mono text-xs uppercase tracking-wider text-muted">
            Checking cryptographic invite token
          </p>
        </div>
      ) : null}

      {!loading && loadError !== "" ? (
        <div className="mt-6 max-w-xl border border-accent bg-surface p-8 rounded-card shadow-[4px_4px_0px_var(--fg)]">
          <div className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-accent">
            <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
            Invitation Unavailable
          </div>
          <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-fg">
            This invite link cannot be used.
          </h1>
          <p role="alert" className="mt-3 text-sm leading-relaxed text-muted">
            {loadError}
          </p>
          <Link
            href="/login"
            className="mt-6 inline-flex h-11 items-center gap-2 rounded-card border border-fg bg-accent px-5 font-mono text-xs font-bold uppercase tracking-wider text-accent-fg shadow-[3px_3px_0px_var(--fg)]"
          >
            Go to Sign In
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
        </div>
      ) : null}

      {!loading && invite !== null ? (
        <div className="mt-6 grid items-start gap-10 md:grid-cols-12">
          {/* Left: Editorial Invitation Summary */}
          <div className="md:col-span-6">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-accent">
              {invite.academic_year} · {invite.committee_name}
            </p>
            <h1 className="mt-3 font-display text-4xl font-bold leading-[1.06] tracking-tight text-fg sm:text-5xl">
              {invite.existing_rank ? "Role upgrade ready." : "Join the committee."}
            </h1>
            <p className="mt-4 text-base leading-relaxed text-muted">
              {invite.account_exists
                ? invite.existing_rank
                  ? `Accepting upgrades your seat in ${invite.committee_name} from ${invite.existing_rank.toUpperCase()} to ${invite.display_role}.`
                  : "Your existing UniTik student pass will be linked to this committee role—one login for Wallet, Committee, and Gate Scanner."
                : "Complete your student profile below. Accepting automatically verifies your campus email and signs you into the Committee Desk."}
            </p>

            <dl className="mt-8 divide-y divide-line border-y border-line font-mono text-xs">
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="uppercase tracking-[0.16em] text-muted">Position</dt>
                <dd className="text-right font-bold text-fg">{invite.display_role}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="uppercase tracking-[0.16em] text-muted">Department Scope</dt>
                <dd className="text-right font-semibold text-fg">
                  {invite.departments.length > 0
                    ? invite.departments.map((d) => d.name).join(", ")
                    : "Committee-Wide"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="uppercase tracking-[0.16em] text-muted">Invited Email</dt>
                <dd className="truncate text-right font-semibold text-fg">{invite.email}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="uppercase tracking-[0.16em] text-muted">Link Valid Until</dt>
                <dd className="text-right tabular-nums text-muted">
                  {formatExpiry(invite.expires_at)}
                </dd>
              </div>
            </dl>
          </div>

          {/* Right: Accept Form */}
          <div className="md:col-span-6">
            <form
              onSubmit={onSubmit}
              className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
              noValidate
            >
              <div className="flex items-center justify-between border-b border-line px-6 py-4">
                <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
                  <UserCheck className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                  {invite.account_exists ? "Confirm Existing Pass" : "Create & Join Pass"}
                </span>
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-stamp">
                  {invite.rank}
                </span>
              </div>

              <div className="p-6 md:p-8 space-y-5">
                {invite.signed_in_email && !invite.session_matches ? (
                  <div className="rounded-card border border-line bg-bg px-4 py-3 text-xs text-muted">
                    Currently signed in as{" "}
                    <span className="font-mono font-semibold text-fg">
                      {invite.signed_in_email}
                    </span>
                    . Accepting below will switch this browser session to{" "}
                    <span className="font-mono font-semibold text-fg">{invite.email}</span>.
                  </div>
                ) : null}

                <div>
                  <label className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
                    <Mail className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                    Verified Invite Email
                  </label>
                  <input
                    type="email"
                    value={invite.email}
                    disabled
                    className="mt-2 h-11 w-full rounded-card border border-line bg-bg/60 px-4 font-mono text-sm text-muted"
                  />
                </div>

                {!invite.account_exists ? (
                  <>
                    <div>
                      <label
                        htmlFor="invite-name"
                        className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        <UserRound className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                        Full Name
                      </label>
                      <input
                        id="invite-name"
                        type="text"
                        maxLength={100}
                        placeholder="Your name as on campus ID"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-4 text-base text-fg focus:border-fg"
                        required
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="invite-roll"
                        className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                      >
                        <Hash className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                        Campus Roll Number
                      </label>
                      <input
                        id="invite-roll"
                        type="text"
                        maxLength={50}
                        placeholder="e.g. 26TBSCIT034"
                        value={rollNumber}
                        onChange={(e) => setRollNumber(e.target.value.toUpperCase())}
                        className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-4 font-mono text-sm uppercase tracking-wider text-fg focus:border-fg"
                        required
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="invite-password"
                          className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                        >
                          <Lock className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                          Set Password
                        </label>
                        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                          8–72 chars
                        </span>
                      </div>
                      <div className="mt-2">
                        <PasswordInput
                          id="invite-password"
                          autoComplete="new-password"
                          minLength={8}
                          maxLength={72}
                          placeholder="Choose a strong password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="h-11 w-full rounded-card border border-line bg-bg px-4 text-base text-fg focus:border-fg"
                          required
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2.5 rounded-card border border-stamp bg-bg px-4 py-3 text-xs text-fg">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-stamp" strokeWidth={1.75} />
                      <span>
                        Existing student pass found:{" "}
                        <strong className="font-semibold">{invite.existing_name}</strong>
                      </span>
                    </div>

                    {!invite.existing_roll_number ? (
                      <div>
                        <label
                          htmlFor="invite-roll-optional"
                          className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                        >
                          <Hash className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                          Campus Roll Number (Optional)
                        </label>
                        <input
                          id="invite-roll-optional"
                          type="text"
                          maxLength={50}
                          placeholder="e.g. 26TBSCIT034"
                          value={rollNumber}
                          onChange={(e) => setRollNumber(e.target.value.toUpperCase())}
                          className="mt-2 h-11 w-full rounded-card border border-line bg-bg px-4 font-mono text-sm uppercase tracking-wider text-fg focus:border-fg"
                        />
                      </div>
                    ) : null}

                    {!invite.session_matches ? (
                      <div>
                        <label
                          htmlFor="invite-existing-password"
                          className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                        >
                          <Lock className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                          Confirm Account Password
                        </label>
                        <div className="mt-2">
                          <PasswordInput
                            id="invite-existing-password"
                            autoComplete="current-password"
                            placeholder="Enter your UniTik password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="h-11 w-full rounded-card border border-line bg-bg px-4 text-base text-fg focus:border-fg"
                            required
                          />
                        </div>
                      </div>
                    ) : null}
                  </>
                )}

                {submitError !== "" ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-card border border-accent bg-bg px-3.5 py-3 text-sm text-fg"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
                    <span>{submitError}</span>
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-card border border-fg bg-accent px-6 font-mono text-xs font-bold uppercase tracking-[0.18em] text-accent-fg shadow-[3px_3px_0px_var(--fg)] transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                  {submitting
                    ? "Joining committee…"
                    : invite.existing_rank
                      ? "Accept & Upgrade Role"
                      : "Accept & Join Committee"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default function InvitePage() {
  return (
    <Suspense
      fallback={
        <section className="mx-auto max-w-5xl px-5 py-14 md:py-24">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-muted">
            Loading invitation…
          </p>
        </section>
      }
    >
      <InviteContent />
    </Suspense>
  );
}