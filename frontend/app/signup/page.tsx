"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  GraduationCap,
  Hash,
  Lock,
  Mail,
  Search,
  ShieldAlert,
  Ticket,
  UserRound,
} from "lucide-react";
import { ApiError, api, type AuthResponse } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { PasswordInput } from "../../components/PasswordInput";

type CollegeOption = {
  id: string;
  name: string;
  short_code: string | null;
  city: string;
};

function failureMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "The campus server didn't answer.";
}

export default function SignupPage() {
  const router = useRouter();
  const { status: authStatus, refresh } = useAuth();
  const [fullName, setFullName] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [colleges, setColleges] = useState<CollegeOption[]>([]);
  const [collegesLoading, setCollegesLoading] = useState(true);
  const [collegeSearch, setCollegeSearch] = useState("");
  const [collegeId, setCollegeId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    document.title = "Create a pass · UniTik";
  }, []);

  useEffect(() => {
    if (authStatus === "authenticated") {
      router.replace("/dashboard");
    }
  }, [authStatus, router]);

  useEffect(() => {
    let active = true;
    async function fetchColleges() {
      try {
        const res = await api<{ ok: true; colleges: CollegeOption[] }>("/colleges/list.php");
        if (active) setColleges(res.colleges);
      } catch {
        // Handled cleanly if directory fails to load
      } finally {
        if (active) setCollegesLoading(false);
      }
    }
    void fetchColleges();
    return () => {
      active = false;
    };
  }, []);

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

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const name = fullName.trim();
    const roll = rollNumber.trim().toUpperCase();
    const trimmedEmail = email.trim().toLowerCase();

    if (name === "" || name.length > 100) {
      setError("Full name must be 1–100 characters.");
      return;
    }
    if (!/^[A-Z0-9][A-Z0-9/_-]{1,49}$/.test(roll)) {
      setError("Enter a valid campus roll number (2–50 letters/numbers).");
      return;
    }
    if (collegeId === "") {
      setError("Select your college from the canonical directory.");
      return;
    }
    if (trimmedEmail === "" || trimmedEmail.length > 255 || !trimmedEmail.includes("@")) {
      setError("A valid email is required.");
      return;
    }
    if (password.length < 8 || password.length > 72) {
      setError("Password must be 8–72 characters.");
      return;
    }

    setPending(true);
    try {
      await api<AuthResponse>("/signup.php", {
        method: "POST",
        body: JSON.stringify({
          full_name: name,
          roll_number: roll,
          college_id: collegeId,
          email: trimmedEmail,
          password,
        }),
      });
      await refresh();
      router.push("/dashboard");
    } catch (err) {
      setError(failureMessage(err));
      setPending(false);
    }
  }

  return (
    <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-14 md:grid-cols-12 md:py-24">
      <div className="md:col-span-6">
        <p className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-muted">
          <Ticket className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
          New Pass · Registration
        </p>

        <h1 className="mt-4 font-display text-4xl font-bold leading-[1.05] tracking-tight text-fg sm:text-5xl">
          Open a student account.
        </h1>

        <p className="mt-5 max-w-md text-base leading-relaxed text-muted">
          One pass for lectures and fests. Your canonical college and campus roll number are locked
          to your pass on registration so inter-collegiate eligibility stays verified.
        </p>

        <dl className="mt-8 max-w-md divide-y divide-line border-y border-line font-mono text-xs">
          <div className="flex items-center justify-between py-3">
            <dt className="uppercase tracking-[0.16em] text-muted">Default Role</dt>
            <dd className="font-semibold text-fg">Student Wallet</dd>
          </div>
          <div className="flex items-center justify-between py-3">
            <dt className="uppercase tracking-[0.16em] text-muted">College Identity</dt>
            <dd className="font-semibold text-fg">Canonical · Permanently Locked</dd>
          </div>
          <div className="flex items-center justify-between py-3">
            <dt className="uppercase tracking-[0.16em] text-muted">Verification</dt>
            <dd className="font-semibold text-fg">Roll No. + 6-Digit Email OTP</dd>
          </div>
        </dl>
      </div>

      <div className="md:col-span-6">
        <form
          onSubmit={onSubmit}
          className="border border-fg bg-surface rounded-card shadow-[4px_4px_0px_var(--fg)]"
          noValidate
        >
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-fg">
              Student Registration
            </span>
            <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
              Form 01
            </span>
          </div>

          <div className="p-6 md:p-8">
            <div className="grid gap-5">
              <div>
                <label
                  htmlFor="full-name"
                  className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                >
                  <UserRound className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                  Full Name
                </label>
                <input
                  id="full-name"
                  name="full_name"
                  type="text"
                  autoComplete="name"
                  placeholder="Your name as on campus ID"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  className="mt-2 h-12 w-full rounded-card border border-line bg-bg px-4 text-base text-fg placeholder:text-muted/60 transition-colors focus:border-fg"
                  required
                  maxLength={100}
                />
              </div>

              <div>
                <label
                  htmlFor="roll-number"
                  className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                >
                  <Hash className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                  Campus Roll Number
                </label>
                <input
                  id="roll-number"
                  name="roll_number"
                  type="text"
                  placeholder="e.g. 26TBSCIT034"
                  value={rollNumber}
                  onChange={(event) => setRollNumber(event.target.value.toUpperCase())}
                  className="mt-2 h-12 w-full rounded-card border border-line bg-bg px-4 font-mono text-sm uppercase tracking-wider text-fg placeholder:normal-case placeholder:tracking-normal placeholder:text-muted/60 transition-colors focus:border-fg"
                  required
                  maxLength={50}
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="college-id"
                    className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                  >
                    <GraduationCap className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                    Campus College
                  </label>
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-accent">
                    Locked Once Set
                  </span>
                </div>

                <div className="relative mt-2">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                    strokeWidth={1.75}
                  />
                  <input
                    type="text"
                    value={collegeSearch}
                    onChange={(event) => setCollegeSearch(event.target.value)}
                    placeholder="Filter colleges (e.g. KC, HR, Xavier, NM)…"
                    aria-label="Filter colleges"
                    className="h-10 w-full rounded-card border border-line bg-bg pl-9 pr-3.5 text-xs text-fg placeholder:text-muted/60 focus:border-fg"
                  />
                </div>

                <select
                  id="college-id"
                  name="college_id"
                  value={collegeId}
                  onChange={(event) => setCollegeId(event.target.value)}
                  disabled={collegesLoading}
                  required
                  className="mt-2 h-12 w-full rounded-card border border-line bg-bg px-3.5 font-mono text-xs font-semibold text-fg transition-colors focus:border-fg disabled:opacity-60"
                >
                  <option value="">
                    {collegesLoading
                      ? "Loading campus directory…"
                      : `Select your college (${filteredColleges.length} shown)`}
                  </option>
                  {filteredColleges.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.short_code ? ` (${c.short_code})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="email"
                  className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"
                >
                  <Mail className="h-3.5 w-3.5 text-fg" strokeWidth={1.75} />
                  Email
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
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted tabular-nums">
                    8–72 chars
                  </span>
                </div>
                <div className="mt-2">
                  <PasswordInput
                    id="password"
                    name="password"
                    autoComplete="new-password"
                    placeholder="Choose a strong password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="h-12 w-full rounded-card border border-line bg-bg px-4 text-base text-fg placeholder:text-muted/60 transition-colors focus:border-fg"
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
              {pending ? "Creating…" : "Create pass"}
              {!pending ? <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} /> : null}
            </button>

            <div className="mt-6 flex items-center justify-between gap-4 border-t border-dashed border-line pt-5 text-sm text-muted">
              <span>Already registered?</span>
              <Link
                href="/login"
                className="inline-flex items-center gap-1 font-mono text-xs font-bold uppercase tracking-wider text-fg underline decoration-fg underline-offset-4 hover:text-accent hover:decoration-accent"
              >
                Sign in
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
              </Link>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}