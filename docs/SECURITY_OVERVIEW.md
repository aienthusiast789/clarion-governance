# Clarion security overview

A plain-language summary of how the application protects access and evidence, and what it does not yet cover.

## Who can do what
Four roles, enforced on the server for every request (the menus only reflect it):

| | Admin | Approver | Auditor | Viewer |
|---|---|---|---|---|
| See dashboard totals | yes | yes | yes | yes |
| Read prompts and responses | yes | no | yes | no |
| Create/change policies, tools, API keys, users | yes | no | no | no |
| Approve or reject held actions | **no** | yes | no | no |
| Read the audit log | yes | no | yes | no |

Separation of duties: administrators configure the rules but cannot approve what the rules flag, and nobody can approve a request they made themselves.

## Signing in
- Passwords are stored only as salted scrypt hashes.
- Sessions are server-side. Only a hash of the session token is stored, so a database leak does not expose usable sessions. Cookies are httpOnly, SameSite=Lax and Secure in production. Sessions last 8 hours and are revoked immediately when a user is deactivated or their role changes.
- An account locks for 15 minutes after 5 wrong passwords. Login attempts are also limited per network address.
- Login errors are generic, so they do not reveal whether an email exists.
- Single sign-on (OpenID Connect) is available for Google, Microsoft Entra, Okta and similar. It uses PKCE, a signed state value, a nonce and signature-verified ID tokens, accepts only allowlisted emails, and gives new people the lowest role.

## Evidence
Every administrative action (sign-ins, approvals, policy, user and key changes) is written to an append-only audit log. The database refuses edits and deletes, and each entry contains a hash of the one before it, so a change that bypasses the database rule is still detected by the **Verify integrity** check.

## Data handling
- Sensitive values (card numbers, SSNs, keys, emails, phone numbers) are detected in requests, and are masked when shown to approvers.
- Viewers and approvers see redacted event content.
- Data is scoped by organization.

## What this does not cover yet
- No independent security audit, penetration test or compliance certification (for example SOC 2).
- No multi-factor authentication of its own (use SSO and the identity provider's MFA).
- No self-service password reset.
- Login rate limits are held in memory on one server and reset on redeploy.
- Encryption at rest relies on the hosting provider's database; it is not separately verified here.
- Running many separate customer organizations side by side is designed for, not yet proven.
