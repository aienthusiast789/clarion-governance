import { NextRequest, NextResponse } from "next/server";
import { SSO_COOKIE, beginSignIn, getOidcConfig } from "@/lib/oidc";

/** Redirects the browser to the identity provider. 404 unless SSO is fully configured. */
export async function GET(req: NextRequest) {
  const cfg = getOidcConfig();
  if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const { url, cookie } = await beginSignIn(cfg, new URL(req.url).searchParams.get("next"));
    const res = NextResponse.redirect(url);
    res.cookies.set(SSO_COOKIE, cookie, {
      httpOnly: true,
      sameSite: "lax", // must survive the redirect back from the provider
      secure: process.env.NODE_ENV === "production",
      path: "/api/auth/sso",
      maxAge: 600,
    });
    return res;
  } catch (err) {
    console.error("[sso] start failed:", err instanceof Error ? err.message : err);
    return NextResponse.redirect(`${cfg.appUrl}/login?error=sso_unavailable`);
  }
}
