import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { getPool } from "@/lib/pgClient";
import { createUser } from "@/lib/users";
import { verifyAuditChain } from "@/lib/auditLog";
import { resetOidcCaches } from "@/lib/oidc";
import { GET as start } from "@/app/api/auth/sso/start/route";
import { GET as callback } from "@/app/api/auth/sso/callback/route";

const ISSUER = "https://idp.test";
const APP = "https://clarion.test";
const CLIENT = "client-123";

let privateKey: CryptoKey;
let otherKey: CryptoKey;
let jwk: object;

beforeAll(async () => {
  const a = await generateKeyPair("RS256", { extractable: true });
  const b = await generateKeyPair("RS256");
  privateKey = a.privateKey;
  otherKey = b.privateKey;
  jwk = { ...(await exportJWK(a.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});

function configure(extra: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    OIDC_ISSUER: ISSUER,
    OIDC_CLIENT_ID: CLIENT,
    OIDC_CLIENT_SECRET: "super-secret",
    APP_URL: APP,
    OIDC_ALLOWED_DOMAINS: "acme.test",
    OIDC_ORG_ID: "acme",
    ...extra,
  };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

let idToken: string;
async function mintToken(claims: Record<string, unknown>, opts: { key?: CryptoKey; aud?: string } = {}) {
  idToken = await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(ISSUER)
    .setAudience(opts.aud ?? CLIENT)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(opts.key ?? privateKey);
}

beforeEach(() => {
  resetOidcCaches();
  configure();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/.well-known/openid-configuration")) {
        return Response.json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `${ISSUER}/jwks`,
        });
      }
      if (url === `${ISSUER}/jwks`) return Response.json({ keys: [jwk] });
      if (url === `${ISSUER}/token`) return Response.json({ id_token: idToken });
      return new Response("not found", { status: 404 });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "APP_URL", "OIDC_ALLOWED_DOMAINS", "OIDC_ALLOWED_EMAILS", "OIDC_ORG_ID", "OIDC_DEFAULT_ROLE"]) {
    delete process.env[k];
  }
});

async function begin(next?: string) {
  const res = await start(new NextRequest(`${APP}/api/auth/sso/start${next ? `?next=${encodeURIComponent(next)}` : ""}`));
  const loc = new URL(res.headers.get("location")!);
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  return { res, loc, cookie, state: loc.searchParams.get("state")!, nonce: loc.searchParams.get("nonce")! };
}

async function finish(cookie: string, state: string, code = "abc") {
  return callback(new NextRequest(`${APP}/api/auth/sso/callback?code=${code}&state=${state}`, { headers: { cookie } }));
}

const sessionCount = async () => (await getPool().query("SELECT COUNT(*)::int n FROM sessions")).rows[0].n;
const userCount = async () => (await getPool().query("SELECT COUNT(*)::int n FROM users")).rows[0].n;

describe("SSO (OpenID Connect)", () => {
  it("is off unless fully configured, including an allowlist", async () => {
    configure({ OIDC_ALLOWED_DOMAINS: undefined });
    expect((await start(new NextRequest(`${APP}/api/auth/sso/start`))).status).toBe(404);
    configure({ OIDC_CLIENT_SECRET: undefined });
    expect((await start(new NextRequest(`${APP}/api/auth/sso/start`))).status).toBe(404);
  });

  it("refuses to default new users to admin", async () => {
    configure({ OIDC_DEFAULT_ROLE: "admin" });
    expect((await start(new NextRequest(`${APP}/api/auth/sso/start`))).status).toBe(404);
  });

  it("sends the browser to the provider with PKCE, state and nonce", async () => {
    const { loc } = await begin();
    expect(loc.origin + loc.pathname).toBe(`${ISSUER}/authorize`);
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    expect(loc.searchParams.get("code_challenge")).toBeTruthy();
    expect(loc.searchParams.get("redirect_uri")).toBe(`${APP}/api/auth/sso/callback`);
    expect(loc.searchParams.get("client_id")).toBe(CLIENT);
  });

  it("signs a new user in as a viewer, creates the account, and audits it", async () => {
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "Dana@Acme.test", email_verified: true, name: "Dana Whitaker", nonce });
    const res = await finish(cookie, state);
    expect(res.headers.get("location")).toBe(`${APP}/dashboard`);
    expect(res.headers.get("set-cookie")).toContain("clarion_session=");

    const u = (await getPool().query("SELECT email, name, role, client_id FROM users")).rows[0];
    expect(u).toEqual({ email: "dana@acme.test", name: "Dana Whitaker", role: "viewer", client_id: "acme" });
    const actions = (await getPool().query("SELECT action FROM audit_log ORDER BY seq")).rows.map((r) => r.action);
    expect(actions).toEqual(["user.sso_provision", "auth.login"]);
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("keeps an existing user's role instead of resetting it", async () => {
    await createUser({ email: "lead@acme.test", name: "Lead", password: "long-enough-pass", role: "approver", clientId: "acme" });
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "lead@acme.test", email_verified: true, nonce });
    await finish(cookie, state);
    expect((await getPool().query("SELECT role FROM users")).rows[0].role).toBe("approver");
    expect(await userCount()).toBe(1);
    expect(await sessionCount()).toBe(1);
  });

  it("allows a specific email even when its domain is not allowlisted", async () => {
    configure({ OIDC_ALLOWED_DOMAINS: undefined, OIDC_ALLOWED_EMAILS: "boss@other.test" });
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "boss@other.test", email_verified: true, nonce });
    const res = await finish(cookie, state);
    expect(res.headers.get("set-cookie")).toContain("clarion_session=");
  });

  const rejected = async (res: Response) => {
    expect(res.headers.get("location")).toContain("/login?error=");
    expect(res.headers.get("set-cookie") ?? "").not.toContain("clarion_session=ey");
    expect(await sessionCount()).toBe(0);
    expect(await userCount()).toBe(0);
  };

  it("rejects an email that is not on the allowlist", async () => {
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "intruder@evil.test", email_verified: true, nonce });
    await rejected(await finish(cookie, state));
  });

  it("rejects an unverified email", async () => {
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "dana@acme.test", email_verified: false, nonce });
    await rejected(await finish(cookie, state));
  });

  it("rejects a mismatched state (login CSRF)", async () => {
    const { cookie, nonce } = await begin();
    await mintToken({ email: "dana@acme.test", email_verified: true, nonce });
    await rejected(await finish(cookie, "attacker-chosen-state"));
  });

  it("rejects a wrong nonce (replayed token)", async () => {
    const { cookie, state } = await begin();
    await mintToken({ email: "dana@acme.test", email_verified: true, nonce: "some-other-nonce" });
    await rejected(await finish(cookie, state));
  });

  it("rejects a token meant for a different application", async () => {
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "dana@acme.test", email_verified: true, nonce }, { aud: "another-app" });
    await rejected(await finish(cookie, state));
  });

  it("rejects a token signed with a key the provider never published", async () => {
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "dana@acme.test", email_verified: true, nonce }, { key: otherKey });
    await rejected(await finish(cookie, state));
  });

  it("rejects a tampered state cookie", async () => {
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "dana@acme.test", email_verified: true, nonce });
    const [name, value] = cookie.split("=");
    const [payload, sig] = value.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), next: "/x" })).toString("base64url");
    await rejected(await finish(`${name}=${forged}.${sig}`, state));
  });

  it("rejects a deactivated user and records it", async () => {
    const u = await createUser({ email: "gone@acme.test", name: "Gone", password: "long-enough-pass", role: "viewer", clientId: "acme" });
    await getPool().query("UPDATE users SET active = false WHERE id = $1", [u.id]);
    const { cookie, state, nonce } = await begin();
    await mintToken({ email: "gone@acme.test", email_verified: true, nonce });
    const res = await finish(cookie, state);
    expect(res.headers.get("location")).toContain("/login?error=");
    expect(await sessionCount()).toBe(0);
    expect((await getPool().query("SELECT action FROM audit_log")).rows.map((r) => r.action)).toContain("auth.sso_denied");
  });

  it("never redirects to another site after sign-in", async () => {
    const { cookie, state, nonce } = await begin("//evil.test/phish");
    await mintToken({ email: "dana@acme.test", email_verified: true, nonce });
    const res = await finish(cookie, state);
    expect(res.headers.get("location")).toBe(`${APP}/dashboard`);
  });
});
