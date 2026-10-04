import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { Role, isRole } from "./rbac";

/**
 * Single sign-on via OpenID Connect (authorization-code flow + PKCE).
 * Works with any standards-compliant provider: Google, Microsoft Entra ID,
 * Okta, Auth0. Nothing here is provider-specific.
 *
 * Fail-closed by design: SSO stays OFF unless an issuer, client id/secret,
 * the public app URL AND an allowlist (domains and/or emails) are all set.
 * An open "anyone with a Google account" login is never possible.
 *
 * Security checks on every sign-in: unguessable `state` bound to the
 * browser by a signed cookie (blocks login CSRF), PKCE verifier (blocks code
 * interception), `nonce` bound to the ID token (blocks replay), ID token
 * signature verified against the provider's published keys, exact issuer
 * and audience match, expiry, and a verified email on the allowlist.
 */

export class OidcError extends Error {}

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  appUrl: string;
  allowedDomains: string[];
  allowedEmails: string[];
  defaultRole: Role;
  orgId: string;
  label: string;
}

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export function getOidcConfig(): OidcConfig | null {
  const issuer = process.env.OIDC_ISSUER?.trim();
  const clientId = process.env.OIDC_CLIENT_ID?.trim();
  const clientSecret = process.env.OIDC_CLIENT_SECRET;
  const appUrl = process.env.APP_URL?.trim().replace(/\/+$/, "");
  const allowedDomains = list(process.env.OIDC_ALLOWED_DOMAINS).map((d) => d.replace(/^@/, ""));
  const allowedEmails = list(process.env.OIDC_ALLOWED_EMAILS);
  if (!issuer || !clientId || !clientSecret || !appUrl) return null;
  if (allowedDomains.length === 0 && allowedEmails.length === 0) return null;

  const role = (process.env.OIDC_DEFAULT_ROLE || "viewer").trim();
  // New SSO users must never start with admin rights.
  if (!isRole(role) || role === "admin") return null;

  return {
    issuer: issuer.replace(/\/+$/, ""),
    clientId,
    clientSecret,
    appUrl,
    allowedDomains,
    allowedEmails,
    defaultRole: role,
    orgId: process.env.OIDC_ORG_ID?.trim() || process.env.BOOTSTRAP_ORG_ID?.trim() || "default-org",
    label: process.env.OIDC_BUTTON_LABEL?.trim() || "Sign in with SSO",
  };
}

export function redirectUri(cfg: OidcConfig): string {
  return `${cfg.appUrl}/api/auth/sso/callback`;
}

// ---------------- discovery ----------------
interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}
const discoveryCache = new Map<string, { at: number; doc: Discovery }>();
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function discover(cfg: OidcConfig): Promise<Discovery> {
  const hit = discoveryCache.get(cfg.issuer);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.doc;
  const res = await fetch(`${cfg.issuer}/.well-known/openid-configuration`, { cache: "no-store" });
  if (!res.ok) throw new OidcError("Could not reach the identity provider");
  const doc = (await res.json()) as Discovery;
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri || !doc.issuer) {
    throw new OidcError("Identity provider returned an incomplete configuration");
  }
  if (doc.issuer.replace(/\/+$/, "") !== cfg.issuer) {
    throw new OidcError("Identity provider issuer does not match configuration");
  }
  discoveryCache.set(cfg.issuer, { at: Date.now(), doc });
  return doc;
}

export function resetOidcCaches(): void {
  discoveryCache.clear();
  jwksCache.clear();
}

// ---------------- signed state cookie ----------------
export const SSO_COOKIE = "clarion_sso";
const STATE_TTL_MS = 10 * 60_000;

interface Pending {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  exp: number;
}

function sign(cfg: OidcConfig, payload: string): string {
  return createHmac("sha256", cfg.clientSecret).update(`clarion-sso:${payload}`).digest("base64url");
}

function packPending(cfg: OidcConfig, p: Pending): string {
  const payload = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${payload}.${sign(cfg, payload)}`;
}

function unpackPending(cfg: OidcConfig, value: string | undefined): Pending {
  if (!value) throw new OidcError("Missing sign-in state");
  const [payload, sig] = value.split(".");
  if (!payload || !sig) throw new OidcError("Malformed sign-in state");
  const expected = Buffer.from(sign(cfg, payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new OidcError("Sign-in state was tampered with");
  }
  const p = JSON.parse(Buffer.from(payload, "base64url").toString()) as Pending;
  if (Date.now() > p.exp) throw new OidcError("Sign-in took too long, please try again");
  return p;
}

export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/dashboard";
}

// ---------------- step 1: send the user to the provider ----------------
export async function beginSignIn(cfg: OidcConfig, next: string | null): Promise<{ url: string; cookie: string }> {
  const d = await discover(cfg);
  const state = randomBytes(24).toString("base64url");
  const nonce = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  const url = new URL(d.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", redirectUri(cfg));
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");

  const cookie = packPending(cfg, { state, nonce, verifier, next: safeNext(next), exp: Date.now() + STATE_TTL_MS });
  return { url: url.toString(), cookie };
}

// ---------------- step 2: provider sends the user back ----------------
export interface SsoIdentity {
  email: string;
  name: string;
  next: string;
}

export function emailAllowed(cfg: OidcConfig, email: string): boolean {
  const e = email.toLowerCase();
  const domain = e.split("@")[1] ?? "";
  return cfg.allowedEmails.includes(e) || cfg.allowedDomains.includes(domain);
}

export async function completeSignIn(
  cfg: OidcConfig,
  params: { code: string | null; state: string | null },
  cookieValue: string | undefined
): Promise<SsoIdentity> {
  const pending = unpackPending(cfg, cookieValue);
  if (!params.code || !params.state) throw new OidcError("Missing code or state");
  const a = Buffer.from(params.state);
  const b = Buffer.from(pending.state);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new OidcError("State mismatch");

  const d = await discover(cfg);
  const tokenRes = await fetch(d.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: redirectUri(cfg),
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code_verifier: pending.verifier,
    }),
    cache: "no-store",
  });
  if (!tokenRes.ok) throw new OidcError("Token exchange was rejected by the provider");
  const tokens = (await tokenRes.json()) as { id_token?: string };
  if (!tokens.id_token) throw new OidcError("Provider did not return an ID token");

  let jwks = jwksCache.get(d.jwks_uri);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(d.jwks_uri));
    jwksCache.set(d.jwks_uri, jwks);
  }
  let claims: Record<string, unknown>;
  try {
    const verified = await jwtVerify(tokens.id_token, jwks, {
      issuer: d.issuer,
      audience: cfg.clientId,
      algorithms: ["RS256", "ES256"],
    });
    claims = verified.payload as Record<string, unknown>;
  } catch {
    throw new OidcError("ID token failed verification");
  }

  if (claims.nonce !== pending.nonce) throw new OidcError("Nonce mismatch");

  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email || !email.includes("@")) throw new OidcError("Provider did not supply an email address");
  if (claims.email_verified === false || claims.email_verified === "false") {
    throw new OidcError("Email address is not verified with the provider");
  }
  if (!emailAllowed(cfg, email)) throw new OidcError("Email is not on the allowlist");

  const name =
    (typeof claims.name === "string" && claims.name.trim()) ||
    [claims.given_name, claims.family_name].filter((x) => typeof x === "string" && x).join(" ") ||
    email.split("@")[0];

  return { email, name: name.slice(0, 120), next: pending.next };
}
