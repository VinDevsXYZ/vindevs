# PRODUCT.md, VinDevs

register: product

## Product purpose

VinDevs is a developer-community SaaS: a Discord-native platform with a full web
"Developer OS", workspaces (projects, tasks, docs, chat, knowledge), a
marketplace (talent, studios, community), portfolios, staff operations, and
growth tooling. The web app is where clients, developers, and staff do real
work: plan projects, write documents, run deals, publish listings.

## Direction, 2026-11-24: developer tools, not a marketplace hub

**The product is pivoting from a hiring marketplace to developer tooling.** The
owner's words: "we're revamping towards devtools rather than marketplace hub."
The intended centre of gravity is AI-assisted work, news, and an information
network for people who ship on Roblox — with hiring as one surface among
several rather than the thing the product is.

What that changes, concretely:

* **Navigation order is a claim about what the product is for.** The tools
  lead; marketplace and portfolios follow. `apps/web/components/site-header.tsx`
  is the list that decides this.
* **Game ops & Studio Hub** (`/workspaces/game-ops`, `/workspaces/game-projects`)
  serve game founders and project managers as a central studio workspace:
  adding developers, tracking plans, embedding YouTube devlogs/playtests,
  connecting a custom AI MCP server with competitor and knowledge-base context,
  and comparing live Roblox metrics — backed by a paid **Game Performance &
  Monetization Consultation** service for studios diagnosing retention or
  revenue drops.
* **The marketplace is not deleted and is not demoted in quality.** It stays a
  first-class surface with its redaction and gate rules intact. "Not the hub"
  means it stops being the front door, not that it stops being maintained.
* **The three-lens model below still holds.** The pivot moves weight from the
  commercial lens to the operational one; it does not collapse them. A buyer
  still has to be able to understand the offer and send a brief.

Anything that reads as "VinDevs is where you hire Roblox developers" is now a
narrower claim than the product makes. Prefer framing that leads with what a
developer can DO here.

## Users

- **Developers** (primary): Discord-native builders, many young, fluent in
  Linear/Figma/Notion-class tools. They judge software fast and expect keyboard
  speed, dark UIs, and zero jank.
- **Clients**: commission work from developers; less technical, need clarity
  and trust cues.
- **Staff**: run disputes, admissions, quotas, growth ops; live in dense
  dashboards all day.

### Three primary users, three different surfaces

There is not one primary user. There are three, and confusing them is what
produced a product that developers loved and buyers could not enter. Every
surface must state which of the three it serves before it is designed.

| Lens | Primary user | Their surface | What "good" means |
|---|---|---|---|
| **Commercial** | the buyer: client, studio operator, community owner | `/`, `/services`, `/work`, `/marketplace` reads, `/start-project`, `/proposals/:token` | a stranger can understand the offer, see real proof, and send a brief without an account |
| **Operational** | the developer / team member | workspaces, docs, tasks, chat, knowledge, deal rooms, portfolios, assets | the OS gets out of the way of daily work |
| **Governance** | staff | `/staff/*`: triage, disputes, admissions, case studies, funnel | dense, honest, fast; every action audited |

**Developers remain the primary daily users of the operating system.** The
commercial lens does not outrank them; it owns a different, narrower set of
surfaces, the acquisition and conversion journey a buyer walks before they
ever touch the OS. A change that makes the OS worse for developers in order to
market to buyers is a bad change. A commercial page that reads like an internal
tool is also a bad change.

## Brand

"Developer OS": deep charcoal canvas, slate surfaces, one cool blue-gray
family (hue 252), a single electric-blue accent reserved for selection, focus,
primary actions, and AI. Emerald success, amber warning, soft red danger.
**Gold is reserved exclusively for premium surfaces.** Calm, precise motion.
The UI recedes; the work is the hero.

## Tone

Confident, quiet, technical. Short sentences. No hype words, no exclamation
marks, no emoji in UI chrome (emoji allowed as user-chosen document/page
icons). Buttons say what they do.

## Anti-references

- Generic SaaS dashboards: gradient hero metrics, identical card grids,
  purple-to-blue gradients, glassmorphism-everywhere.
- Notion/Google Docs clones: gray toolbars, chrome-heavy editors, template
  gallery modals.
- Crypto-neon "gamer" aesthetics: no neon green on black, no glitch effects.
- Enterprise beige: no timid, contrast-starved gray-on-gray either.

## Strategic principles

- Every surface must feel like one product. New web surfaces share the tokens
  in `apps/web/design/system.css` and the component rules in `DESIGN.md`.
- Keyboard-first: command palettes, slash menus, shortcuts on every serious
  surface.
- Depth over decoration: layered surfaces, soft shadows, restrained glass;
  motion conveys state.
- AI is a teammate inside the surface, never a popup chatbot bolted on.
- Premium (gold) upsells are present but never nag.

## Standing rules (VinDevs Teams cycle, 2026-07-29)

These are product law, not implementation detail. Breaking one is a defect even
when the code compiles.

1. **Public read-only discovery.** Browsing is public: the homepage, service
   pages, delivered work, marketplace listings, hiring explainer, asset browse
   and asset detail all render for an anonymous visitor. A wall in front of
   read content is a bug. Any gate page that does survive must carry a
   non-indexable robots directive and a non-200 status so crawlers never index
   a wall.
2. **Auth only at interaction.** Sign-in is requested at the moment of a write,
   never earlier: create a listing, apply, send an offer, message, buy or
   license, bookmark, boost, accept a proposal. A buyer can send a full project
   brief anonymously and is asked to sign in only when accepting a proposal,
   because a protected deal needs a real account on both sides.
3. **Anonymous viewers get redacted data.** No Discord snowflakes, tags, CDN
   avatars, guild/channel/message ids or contact details in HTML or embedded
   JSON for a viewer without an interaction session. Trust and safety signals
   are kept; identity is not.
4. **Soft pricing, one source.** Every price, duration, team shape, package
   name and SLA number comes from `src/services/TeamsService/catalog.ts`. Copy
   never repeats a number. Public surfaces say "Projects typically begin around
   $X" (`formatStartingAround`) and never publish a hard range.
5. **The 24-hour proposal SLA is a promise with a timer behind it.** It is
   published from `TEAMS_PROPOSAL_SLA_HOURS`, stamped as a real `dueAt` on
   every brief, and visibly breaches in the staff queue. If the timer is not
   real, the promise is not made.
6. **DELIVERED vs CAPABILITY proof.** `DELIVERED` means a project VinDevs
   actually completed through protected delivery, published with the client's
   recorded consent. `CAPABILITY` means partner or prior team work. The two are
   labelled distinctly, never interleaved into one grid, and **capability work
   is never counted into any VinDevs delivery or transaction statistic.**
7. **The buyer journey owns the top of the navigation.** For a signed-out
   visitor the nav leads with the offer, the proof, the talent and the brief.
   Nothing is ever removed to make room, community, currency, claim, classes,
   staff tools and internal workspaces stay reachable, one level down or after
   sign-in. Signed-in members keep the navigation they already had.
8. **Managed work is disclosed, never dual-charged.** The managed project fee
   is a separate constant from the self-serve platform fee and is stated on the
   proposal the buyer reads.
