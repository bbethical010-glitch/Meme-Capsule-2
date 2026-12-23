/**
 * Read-only Google Play Developer Publishing API (androidpublisher v3) client.
 * Uses Web Crypto RS256 service-account JWT exchange (matching fcmAuth.ts)
 * to inspect the live `production` track without modifying Play Console state.
 */
import type { Env } from "./d1r2";

export type PlayTrackReleaseStatus = "completed" | "inProgress" | "halted" | "draft" | string;

export interface PlayProductionRelease {
  versionCode: number;
  versionName: string;
  status: PlayTrackReleaseStatus;
  userFraction: number | null;
}

interface PlayServiceAccount {
  client_email: string;
  private_key: string;
}

interface PlayTrackApiRelease {
  name?: string;
  versionCodes?: Array<string | number>;
  status?: string;
  userFraction?: number;
}

interface PlayTrackApiResponse {
  track?: string;
  releases?: PlayTrackApiRelease[];
}

const ANDROID_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const ANDROID_PUBLISHER_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

let cachedPlayToken: { email: string; accessToken: string; expiresAt: number } | null = null;

const base64Url = (value: string | Uint8Array): string => {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const pemToBytes = (pem: string): Uint8Array => {
  const normalized = pem.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
  const encoded = normalized
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

function readPlayServiceAccount(env: Partial<Env>): PlayServiceAccount {
  const raw = env.GOOGLE_PLAY_SERVICE_ACCOUNT?.trim();
  if (!raw) {
    throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT is not configured.");
  }

  let parsed: Partial<PlayServiceAccount>;
  try {
    parsed = JSON.parse(raw) as Partial<PlayServiceAccount>;
  } catch {
    throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT is not valid JSON.");
  }

  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT is missing client_email or private_key.");
  }

  return {
    client_email: parsed.client_email,
    private_key: parsed.private_key,
  };
}

export async function getPlayPublisherAccessToken(env: Partial<Env>): Promise<string> {
  const account = readPlayServiceAccount(env);
  const now = Math.floor(Date.now() / 1000);
  if (cachedPlayToken && cachedPlayToken.email === account.client_email && cachedPlayToken.expiresAt > now + 60) {
    return cachedPlayToken.accessToken;
  }

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(account.private_key) as BufferSource,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: account.client_email,
      sub: account.client_email,
      aud: "https://oauth2.googleapis.com/token",
      scope: ANDROID_PUBLISHER_SCOPE,
      iat: now,
      exp: now + 3600,
    })
  );
  const unsignedJwt = `${header}.${claims}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsignedJwt)
  );
  const assertion = `${unsignedJwt}.${base64Url(new Uint8Array(signature))}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) {
    throw new Error(`Google Play OAuth token exchange failed (${response.status}).`);
  }

  const payload = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!payload.access_token) {
    throw new Error("Google Play OAuth response did not include an access_token.");
  }

  cachedPlayToken = {
    email: account.client_email,
    accessToken: payload.access_token,
    expiresAt: now + Math.min(payload.expires_in || 3600, 3000),
  };
  return payload.access_token;
}

function parseVersionName(releaseName: string | undefined, versionCode: number): string {
  const raw = (releaseName || "").trim();
  if (!raw) return String(versionCode);
  // Play Console default release names look like "32 (3.10)" or "3.10"
  const parenMatch = raw.match(/^\d+\s*\(([^)]+)\)$/);
  if (parenMatch && parenMatch[1].trim()) {
    return parenMatch[1].trim().slice(0, 32);
  }
  return raw.slice(0, 32);
}

export function selectLatestProductionRelease(
  releases: PlayTrackApiRelease[] | undefined
): PlayProductionRelease | null {
  if (!Array.isArray(releases) || releases.length === 0) return null;

  const statusPriority: Record<string, number> = {
    completed: 3,
    inProgress: 3,
    halted: 2,
    draft: 1,
  };

  let best: { release: PlayProductionRelease; priority: number } | null = null;
  for (const rel of releases) {
    const codes = (rel.versionCodes || [])
      .map((c) => Number(c))
      .filter((c) => Number.isInteger(c) && c >= 1);
    if (codes.length === 0) continue;

    const maxCode = Math.max(...codes);
    const status = String(rel.status || "unknown");
    const priority = statusPriority[status] ?? 0;
    const candidate: PlayProductionRelease = {
      versionCode: maxCode,
      versionName: parseVersionName(rel.name, maxCode),
      status,
      userFraction: typeof rel.userFraction === "number" ? rel.userFraction : null,
    };

    if (
      !best ||
      candidate.versionCode > best.release.versionCode ||
      (candidate.versionCode === best.release.versionCode && priority > best.priority)
    ) {
      best = { release: candidate, priority };
    }
  }

  return best?.release ?? null;
}

/**
 * Queries the Google Play Developer API `production` track using a transient,
 * uncommitted edit that is deleted immediately afterwards.
 */
export async function fetchPlayProductionRelease(
  env: Partial<Env>,
  packageName = "com.meme.capsule"
): Promise<PlayProductionRelease | null> {
  const pkg = packageName.trim();
  if (!pkg) throw new Error("packageName is required.");

  const accessToken = await getPlayPublisherAccessToken(env);
  const encodedPkg = encodeURIComponent(pkg);
  const authHeader = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };

  const editRes = await fetch(`${ANDROID_PUBLISHER_BASE}/${encodedPkg}/edits`, {
    method: "POST",
    headers: authHeader,
    body: JSON.stringify({}),
  });
  if (!editRes.ok) {
    throw new Error(`Play Developer API edits.insert failed (${editRes.status}).`);
  }

  const editPayload = (await editRes.json()) as { id?: string };
  const editId = editPayload.id;
  if (!editId) {
    throw new Error("Play Developer API edits.insert returned no edit id.");
  }

  try {
    const trackRes = await fetch(
      `${ANDROID_PUBLISHER_BASE}/${encodedPkg}/edits/${encodeURIComponent(editId)}/tracks/production`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (trackRes.status === 404) {
      return null;
    }
    if (!trackRes.ok) {
      throw new Error(`Play Developer API tracks.get failed (${trackRes.status}).`);
    }

    const trackPayload = (await trackRes.json()) as PlayTrackApiResponse;
    return selectLatestProductionRelease(trackPayload.releases);
  } finally {
    await fetch(
      `${ANDROID_PUBLISHER_BASE}/${encodedPkg}/edits/${encodeURIComponent(editId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    ).catch(() => undefined);
  }
}
