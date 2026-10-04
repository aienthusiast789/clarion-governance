# Microsoft sign-in, step by step

You need a Microsoft Entra ID directory (a "tenant"). A work or school account already has one. A personal @outlook.com or @hotmail.com account does not, but a free Azure account at https://azure.microsoft.com/free creates one for you.

## 1. Register the app
1. Go to https://entra.microsoft.com and sign in.
2. Entra ID, **App registrations**, **New registration**.
3. Name: `Clarion`.
4. Supported account types: **Accounts in this organizational directory only** (single tenant). Do not pick multi-tenant.
5. Redirect URI: platform **Web**, value `https://clarion-governance.onrender.com/api/auth/sso/callback`.
6. Click **Register**.

## 2. Copy three values
On the app's **Overview** page:
- **Application (client) ID** is `OIDC_CLIENT_ID`.
- **Directory (tenant) ID** goes into the issuer below.

## 3. Create a secret
**Certificates & secrets**, **New client secret**, copy the **Value** immediately (it is shown once). That is `OIDC_CLIENT_SECRET`. Do not paste it into chat.

## 4. Add to Render (web service, Environment)
| Variable | Value |
|---|---|
| `APP_URL` | `https://clarion-governance.onrender.com` |
| `OIDC_ISSUER` | `https://login.microsoftonline.com/<TENANT-ID>/v2.0` |
| `OIDC_CLIENT_ID` | the Application (client) ID |
| `OIDC_CLIENT_SECRET` | the secret value |
| `OIDC_ALLOWED_EMAILS` | the exact sign-in name(s) allowed, e.g. `you@yourtenant.onmicrosoft.com` |
| `OIDC_BUTTON_LABEL` | `Sign in with Microsoft` |
| `OIDC_ORG_ID` | `northwind-demo` (to see the demo data) |

Use `OIDC_ALLOWED_DOMAINS` instead of `OIDC_ALLOWED_EMAILS` to allow everyone in a domain.

## 5. Test
Open `/login`. A **Sign in with Microsoft** button should appear. First sign-in creates a Viewer account. Promote it from **Users** (sign in as your bootstrap admin) if you want more access.

If the button doesn't appear, one of the required variables is missing: the feature stays off on purpose.
