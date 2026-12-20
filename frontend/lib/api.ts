/**
 * UniTik API Client Utility
 *
 * Implements the Zero-Trust architecture by relying strictly on HttpOnly cookies
 * for session auth and in-memory synchronizer CSRF tokens for mutations.
 */

import { getDeviceFingerprint } from "./device-fingerprint";

const RAW_API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
export const API_BASE = (
  RAW_API_BASE && RAW_API_BASE !== "" ? RAW_API_BASE : "/api"
).replace(/\/+$/, "");

export type Role = "student" | "organizer" | "admin";

export type CommitteeMembershipSummary = {
  id: string;
  name: string;
  academic_year: string;
  rank: string;
  display_role: string;
};

export type User = {
  id: string;
  full_name: string;
  email: string;
  role: Role;
  roll_number?: string | null;
  is_verified?: boolean;
  last_password_change_at?: string | null;
  can_scan?: boolean;
  committees?: CommitteeMembershipSummary[];
  created_at: string;
  must_change_password?: boolean;
  last_seen_at?: string | null;
  is_online?: boolean;
};

export type AuthResponse = {
  ok: true;
  user: User;
  csrf_token?: string;
  otp_sent?: boolean;
  otp_error?: string | null;
};

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token !== null && token.trim() !== "" ? token.trim() : null;
}

export function clearCsrfToken(): void {
  csrfToken = null;
}

const PUBLIC_MUTATION_ROUTES = new Set([
  "/login.php",
  "/signup.php",
  "/forgot_password.php",
  "/reset_password.php",
]);

function normalizePath(path: string): string {
  return path.startsWith("/") ? path : `/${path}`;
}

function endpoint(path: string): string {
  return `${API_BASE}${normalizePath(path)}`;
}

async function hydrateCsrfFromSession(): Promise<void> {
  try {
    const res = await fetch(endpoint("/me.php"), {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "include",
    });
    const headerToken = res.headers.get("X-CSRF-Token");
    if (headerToken) {
      setCsrfToken(headerToken);
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as { csrf_token?: string };
      if (typeof data?.csrf_token === "string") {
        setCsrfToken(data.csrf_token);
      }
    }
  } catch {
    // Ignore transient hydration failures; server will return 401/403 if needed
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const normalized = normalizePath(path);
  const method = (init.method ?? "GET").toUpperCase();
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(method);

  if (isMutation && csrfToken === null && !PUBLIC_MUTATION_ROUTES.has(normalized)) {
    await hydrateCsrfFromSession();
  }

  const headers = new Headers(init.headers);

  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }

  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (init.body !== undefined && !isForm && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (isMutation && csrfToken !== null && !headers.has("X-CSRF-Token")) {
    headers.set("X-CSRF-Token", csrfToken);
  }

  if (normalized === "/tickets/book.php" && !headers.has("X-Device-Fingerprint")) {
    headers.set("X-Device-Fingerprint", getDeviceFingerprint());
  }

  const response = await fetch(endpoint(normalized), {
    ...init,
    headers,
    credentials: "include",
  });

  const headerCsrf = response.headers.get("X-CSRF-Token");
  if (headerCsrf) {
    setCsrfToken(headerCsrf);
  }

  let payload: unknown = null;
  const text = await response.text();

  if (text !== "") {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }

  if (
    payload !== null &&
    typeof payload === "object" &&
    "csrf_token" in payload &&
    typeof (payload as { csrf_token?: unknown }).csrf_token === "string"
  ) {
    setCsrfToken((payload as { csrf_token: string }).csrf_token);
  }

  if (!response.ok) {
    const message =
      payload !== null &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : "Request failed.";
    throw new ApiError(response.status, message);
  }

  return payload as T;
}