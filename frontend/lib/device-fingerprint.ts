/**
 * Stateless, LAN-safe browser device fingerprinting for booking fraud detection.
 *
 * Avoids localStorage (so Incognito / multi-account switching on the same device
 * resolves to the same fingerprint) and avoids crypto.subtle (so plain-HTTP local
 * Wi-Fi testing works without Secure Context restrictions).
 */

let cachedFingerprint: string | null = null;

function fnv1a32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function hashTo32Hex(input: string): string {
  const h1 = fnv1a32(input, 0x811c9dc5);
  const h2 = fnv1a32(`${input}|s2`, 0x9e3779b9);
  const h3 = fnv1a32(`s3|${input}`, 0x85ebca6b);
  const h4 = fnv1a32(`${input}|${input.length}|s4`, 0xc2b2ae35);
  return [h1, h2, h3, h4].map((n) => n.toString(16).padStart(8, "0")).join("");
}

function canvasSignal(): string {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 32;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "no-ctx";
    ctx.textBaseline = "top";
    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, 60, 24);
    ctx.fillStyle = "#f43f5e";
    ctx.fillText("UniTik-FP-v1", 4, 6);
    return hashTo32Hex(canvas.toDataURL()).slice(0, 12);
  } catch {
    return "no-canvas";
  }
}

export function getDeviceFingerprint(): string {
  if (cachedFingerprint !== null) {
    return cachedFingerprint;
  }
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return "fp_server000000000000000000000000";
  }

  let timezone = "unknown";
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown";
  } catch {
    timezone = "unknown";
  }

  const traits = [
    navigator.userAgent || "",
    navigator.language || "",
    Array.isArray(navigator.languages) ? navigator.languages.join(",") : "",
    navigator.platform || "",
    String(navigator.hardwareConcurrency ?? ""),
    String(navigator.maxTouchPoints ?? ""),
    typeof screen !== "undefined"
      ? `${screen.width}x${screen.height}x${screen.colorDepth}`
      : "",
    String(window.devicePixelRatio ?? 1),
    timezone,
    canvasSignal(),
  ].join("|");

  cachedFingerprint = `fp_${hashTo32Hex(traits)}`;
  return cachedFingerprint;
}