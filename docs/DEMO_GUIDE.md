# Clarion demo guide (about 8 minutes)

## Before you start (10 minutes before)
1. Open https://clarion-governance.onrender.com/login once so the server is awake. If the page takes 30+ seconds the first time, the service is on a sleeping plan: upgrade it before the demo.
2. Sign in as **Priya Shah** and open **Demo guide**. Click **Reset demo data**. This puts every number back to the starting state.
3. Open a second browser window in a private/incognito window and sign in as **Marcus Lee**. Leave Marcus on the **Command center** page (not Approvals).
4. Sign out nothing else. Keep both windows side by side if you can.

## The story in one line
"AI agents are starting to act on their own: send emails, delete data, spend money. Clarion sits in front of them, enforces company rules, asks a human when it matters, and keeps proof of who decided what."

## Walkthrough

| # | Who | Do this | Say this |
|---|---|---|---|
| 1 | Login page | Show the four demo accounts | "Every action is tied to a named person with a role. These are made-up people at a made-up company." |
| 2 | **Priya (Admin)** | Command center | "One sentence tells a manager if anything needs attention, before they read a chart." |
| 3 | Priya | Policies, click a template | "Rules are in plain language. A template fills the form; she reviews before creating." |
| 4 | Priya | Users | "Four roles. Changing a role signs that person out instantly." |
| 5 | Priya | Approvals | "She configures everything, but the page is read-only for her. The person who writes the rules can't also sign off on what they flag." |
| 6 | Priya | Demo guide, **Run the scenario** | "An agent tries three things: update a ticket (allowed), email a card number (blocked), delete old exports (held for a human)." |
| 7 | **Marcus window** | Wait a few seconds: an alert appears. Click Review | "The approver is told right away." |
| 8 | Marcus | Open the delete request, **Show details** | "Exactly what the agent tried, which policy held it, who asked. Sensitive values are masked." |
| 9 | Marcus | **Approve** it | "Approved by Marcus, requested by Priya. Both names are recorded." |
| 10 | Marcus | Try the request marked *requested by marcus.lee* | "He can't approve his own request. The system refuses." |
| 11 | **Elena (Auditor)** | Audit log, **Verify integrity** | "Every step is in a record that can't be quietly edited. This button proves it." |
| 12 | Elena | Governance report, **Print / Save as PDF** | "A one-page report she can send to compliance." |
| 13 | **Sam (Viewer)** | Dashboard | "A business stakeholder sees totals only. No prompts, no admin menu." |

## Close (30 seconds)
"This is a working MVP. Next: single sign-on with your company's identity provider (built, waiting on your credentials), multiple organizations, and alerts to email or Slack."

## Questions you may get, and honest answers
- **Is this using real AI?** The demo data is synthetic and no model is called. The product supports live Claude calls when an API key is set.
- **Can it block an agent for real?** Agents call Clarion before acting and get allow / block / needs-approval. Clarion decides; the agent's code has to respect the answer.
- **Is it secure?** See SECURITY_OVERVIEW.md. Not yet independently audited or certified (no SOC 2, no penetration test).
- **Single sign-on?** Built for any OpenID Connect provider (Google, Microsoft Entra, Okta). Needs your IT team's credentials to switch on.
- **Multiple customers / teams?** Data is scoped by organization in the design, but running several organizations side by side hasn't been proven yet.
- **Password reset / email alerts?** Not built yet.

## If something goes wrong
- **Numbers look odd or a step was skipped:** Priya, Demo guide, **Reset demo data**.
- **No alert for Marcus:** it appears within about 10 seconds and only when he is not on the Approvals page. Otherwise just open Approvals.
- **Locked out of an account:** the demo personas use one-click sign-in, so this shouldn't happen. Reset and try again.
- **Site not loading:** check the Render dashboard for the deploy status.
