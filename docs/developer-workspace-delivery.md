# VinDevs delivery priorities

Target dates are planning estimates. Acceptance runs against the local preview with disposable data before deployment.

| Priority | Area | SMART goal | Status |
| --- | --- | --- | --- |
| P0 | Release blockers | By 8 Dec 2026, restore both TypeScript checks and resolve the view audit findings for staff setup, documents, and profile. Verify anonymous, member, and staff access in the local preview. | Verified locally with three account roles |
| P1 | Independent game projects | By 15 Dec 2026, let a signed-in developer create, reopen, and organize at least two game projects without a deal. Tasks and imported notes must stay scoped to their project. Verify isolation with two accounts. | Verified locally with two accounts |
| P1 | Vault import and AI briefs | By 15 Dec 2026, let a developer select Markdown notes across folders in their vault, choose which ones support a task, and copy a brief containing the goal, instructions, source notes, and checks. Verify that excluded files stay out of the brief. | Verified locally with two folders and a clipboard check |
| P1 | Game Ops to task | By 18 Dec 2026, let a developer turn one price, LiveOps, or SecOps finding into a project task from Game Ops. The task should retain the experience, metric or check, and observation date after reopening. | Verified locally with a game-pass price finding |
| P2 | Saved comparisons and history | By 22 Dec 2026, let a developer save and reopen a comparison with up to three competitors. Show at least two dated snapshots side by side and distinguish absent data from zero. | Verified with three competitors, two snapshots, absent and zero data, and reopening without another import |
| P2 | Analytics sync | By 8 Jan 2027, let a developer connect one authorized Roblox experience through a supported read-only source, retrieve a dated reading, and see the last successful sync or an actionable error. Verify repeat reads with a permitted test experience. | Pending |
| P2 | SecOps monitoring and alerts | By 8 Jan 2027, ingest defensive health or security events from an authorized experience and show a timestamped alert when a configured threshold is crossed. Verify rejection of unauthorized telemetry and deduplication on retry. | Pending |
| P3 | Feed discussions and moderation | By 15 Jan 2027, support replies, following, and post reports. Verify that an authorized moderator can review and resolve a report and that ordinary accounts cannot access the queue. | Verified locally with member, visitor, and staff accounts |
| P3 | Developer news and promotion | By 15 Jan 2027, publish a browseable news surface with dated, attributed Roblox developer updates and a clearly labeled promotion workflow. Verify a sample update and promotion can be opened and distinguished from member posts. | Drafts, attribution, publication, and the link to Promotions verified locally. Promotion purchases are paused. |
| P4 | Portfolio, publishing, and cart | By 22 Jan 2027, port the portfolio builder, listing and asset publishing, and cart to Next.js. Match create, edit, review, and checkout behavior on the existing routes using test data. | Pending |
| P4 | Documents and deals | By 29 Jan 2027, port the document editor and deal room to Next.js. Verify working edit, permission, chat, and deal actions for authorized and unauthorized users. | Pending |
| P4 | Account, organization, and staff | By 5 Feb 2027, port the remaining profile, organization, and staff surfaces. Run a route and permission parity check against the current Express pages before cutover. | Pending |

## Product and implementation references

The Obsidian notes **Developer OS & Workspaces** and **Community & Growth Engine** make private project work, useful repeat visits, and a clear route to promotion the first things to validate. Track whether a returning developer completes another project action after their first visit, opens a useful update, or makes progress on a promoted launch. Track those outcomes separately from impressions and page views.

The local Odoo 20.0 checkout informed three patterns. `addons/project/security/project_security.xml` scopes task access to the project. `addons/website_blog/models/website_blog.py` distinguishes publication from drafting and records the publisher and publication date. `addons/mail/models/mail_followers.py` stores a unique subscription for each follower and target. VinDevs uses those patterns through its existing session, data, and publishing services.
