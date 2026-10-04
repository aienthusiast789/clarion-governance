# Turning on single sign-on

Clarion supports any OpenID Connect provider. It stays **off** until every variable below is set, including an allowlist.

## Environment variables (Render, web service, Environment)

| Variable | Example | Meaning |
|---|---|---|
| `APP_URL` | `https://clarion-governance.onrender.com` | Public address of this app (no trailing slash) |
| `OIDC_ISSUER` | see below | The provider's issuer address |
| `OIDC_CLIENT_ID` | from the provider | |
| `OIDC_CLIENT_SECRET` | from the provider | keep secret |
| `OIDC_ALLOWED_DOMAINS` | `yourcompany.com` | comma-separated email domains that may sign in |
| `OIDC_ALLOWED_EMAILS` | `boss@yourcompany.com` | optional, specific people |
| `OIDC_DEFAULT_ROLE` | `viewer` | role for first-time sign-ins (never `admin`) |
| `OIDC_ORG_ID` | `northwind-demo` | organization new people join |
| `OIDC_BUTTON_LABEL` | `Sign in with Google` | text on the button |

At least one of `OIDC_ALLOWED_DOMAINS` or `OIDC_ALLOWED_EMAILS` is required.

## Redirect address to register with the provider
`<APP_URL>/api/auth/sso/callback`

## Google
1. Google Cloud Console, APIs & Services, Credentials, Create credentials, OAuth client ID, Web application.
2. Authorized redirect URI: the address above.
3. `OIDC_ISSUER` = `https://accounts.google.com`
4. Copy the client ID and secret into Render.

## Microsoft Entra ID
1. Entra admin center, App registrations, New registration. Redirect URI (Web): the address above.
2. Certificates & secrets: create a client secret.
3. `OIDC_ISSUER` = `https://login.microsoftonline.com/<TENANT-ID>/v2.0` (use your specific tenant id, not `common`).
4. Client ID is the Application (client) ID.

## After it is on
People sign in with the SSO button. The first time, an account is created with the default role. An administrator then sets their real role on the Users page.
