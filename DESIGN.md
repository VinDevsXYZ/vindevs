# DESIGN.md — VinDevs OS

**Read this file before every UI change.** Not once at the start of a project:
every time. That is the whole mechanism — new screens inherit the same
decisions because the rules are re-read, not remembered.

- Tokens and base styles: `apps/web/design/system.css`. Import it once in the
  root layout's global stylesheet, after Tailwind's defaults.
- Visual reference: `apps/web/design/preview.html`. Serve it with
  `design-system-preview` from `.claude/launch.json` and look at it. It also
  measures its own contrast and prints a pass/fail table — if you change a
  colour token, reload that page before you believe yourself.
- Legacy token language (pre-rebuild): `docs/design-system-legacy.md`. Historical.

Consume the custom properties. **Never restate a raw value in page or
component CSS.** A component that hardcodes `#0090ff`, or reaches past the
semantic roles for `--slate-7`, has made a decision the system should have
made.

---

## What this system is

Dark-only. Slight corners. One accent. Built on **Radix Colors 3.0.0** (MIT) for the
palette, the **SF system stack** for type, and an **8-point spacing language**.

It is a developer's operating environment first and a commercial surface
second. The UI recedes; the work is the hero. Nothing glows, nothing bounces,
nothing announces itself.

---

## Colour

### The twelve steps

Every family has twelve steps and every step has a job. **Pick a step by role,
never by eye.**

| Step | Job |
| ---: | --- |
| 1 | App background |
| 2 | Subtle background |
| 3 | Component background |
| 4 | Hovered component background |
| 5 | Active / selected background |
| 6 | Subtle border, separator |
| 7 | Component border, decorative edge |
| 8 | Hovered border, focus ring |
| 9 | Solid fill |
| 10 | Hovered solid fill |
| 11 | Low-contrast text |
| 12 | High-contrast text |

The `-a` variants are the same steps as alpha, for anything sitting over an
unknown background — overlays, chips on imagery, hover states on cards.

### The six families

| Family | Scale | Means |
| --- | --- | --- |
| neutral | slate | chrome, surfaces, text |
| accent | blue | the one accent: primary action, selection, focus, AI |
| success | jade | confirmed payment, active contract, passed check |
| warning | amber | pending approval, expiring proposal |
| danger | red | error, dispute, irreversible action |
| premium | gold | premium tier **only** |

Gold is never generic emphasis. It is quieter than amber on purpose, so the two
never read as the same signal — premium should feel considered, not loud.

### Three rules that are measured, not matters of taste

**1. Solid fills take dark ink.** `--vd-*-on-solid` is near-black, every
family. Radix step 9 is tuned to clear 3:1 as a *surface* — the bar for large
text and UI components, not the 4.5:1 a button label needs. Measured on the
composite: white on step 9 lands at 3.15–3.91 across all five hues and fails;
near-black ink lands at 4.82–11.57 and passes. One rule, no per-hue exceptions,
and the hover step only widens the margin.

**2. Control borders are a different role from decorative ones.** A boundary
that is the only thing identifying a control — an input, a ghost button, a
checkbox — needs 3:1 (WCAG 1.4.11). `--vd-border` (slate-7) does not reach that
against any of our surfaces (1.72–2.04:1). `--vd-control-border` (slate-9)
does (3.10–3.68:1). So `--vd-border` *separates* things and
`--vd-control-border` *identifies* them. Using the wrong one is an
accessibility defect, not a style choice.

**3. Exactly one solid fill per view, and it is the primary action.** Blue and
red at step 9 have near-identical luminance, so two filled buttons in one view
are indistinguishable in grayscale. Destructive actions are therefore
**outlined in context** and only take the solid fill inside the confirmation
step, where the destructive action *is* the primary action.

### Measuring

Measure the **rendered composite**, not the token string — read a 1×1 canvas,
the way `preview.html` does. Reading `getComputedStyle` output is how the
premium-badge sheen bug shipped: the sheen composites over the plate and the
computed value never showed it.

| Pair | Floor |
| --- | ---: |
| Body text on its background | 4.5:1 |
| Large text (≥24px, or ≥19px bold) | 3:1 |
| A cue that identifies a control, state or graphic | 3:1 |

Treat a ratio near a threshold as a candidate for more margin, not a pass.

### Colour is never the only cue

Every status carries a word, an icon or a shape as well. Review the screen in
grayscale before you ship it: if the primary action disappears, fix placement,
size, weight or grouping — do not reach for a louder colour.

---

## Type

One family. Weight and size carry hierarchy; colour does not.

| Token | Size / line | Use |
| --- | --- | --- |
| `--vd-text-xs` | 12 / 16 | dense table meta, timestamps |
| `--vd-text-sm` | 14 / 20 | labels, control text |
| `--vd-text-base` | 16 / 24 | body |
| `--vd-text-lg` | 20 / 28 | card titles |
| `--vd-text-xl` | 24 / 32 | section headings |
| `--vd-text-2xl` | 30 / 38 | page titles |
| `--vd-text-3xl` | 38 / 46 | hero — at most once per page |

Weights: 400 body, 500 labels and controls, 600 headings, 700 display. The
scale is calibrated for SF, which sets tighter than Sora — display weights stop
at 700 and tracking stays near-neutral. Do not reintroduce steep negative
letter-spacing; SF collides.

Prose measures 68ch. Numbers compared down a column are tabular
(`font-variant-numeric: tabular-nums`) so they do not jitter.

Mono (`--vd-font-mono`) is for data, code, IDs and bracketed labels — not for
decoration.

---

## Space

**4 / 8 / 12 / 16 / 24 / 32 / 48. Nothing in between.** Never invent `17px`.

| Token | px | Expresses |
| --- | ---: | --- |
| `--vd-space-micro` | 4 | badge interiors, icon-to-label gap |
| `--vd-space-tight` | 8 | related inputs, control padding |
| `--vd-space-snug` | 12 | list item separation |
| `--vd-space-base` | 16 | card padding, control separation |
| `--vd-space-section` | 24 | section groups inside a panel |
| `--vd-space-divider` | 32 | major content dividers |
| `--vd-space-macro` | 48 | viewport margins, macro layout |

Tailwind's default spacing already lands on these, so `p-1 p-2 p-3 p-4 p-6 p-8
p-12` **are** the scale. `p-5`, `p-7` and `p-9` are invented values — don't.

Siblings are spaced by their container's `gap`, never by hardcoded offsets on
both elements. Nothing overlaps. Keep 16px (`--vd-gutter`) clear of every
viewport edge.

---

## Shape

**Slight.** Three steps and nothing between them.

| Token | px | Use |
| --- | ---: | --- |
| `--vd-radius-sm` | 3 | badges, chips, inline marks, rows nested in a panel |
| `--vd-radius` | 4 | controls — buttons, inputs, the select trigger. The default. |
| `--vd-radius-lg` | 6 | layers — cards, panels, overlays, dialogs |

The product went fully square on 2026-11-09; the corner came back on
2026-11-23, slight and not abused. These are the same 3/4/6 the sharp revamp
used before they were taken to zero.

The radius is never the thing doing the work — borders and spacing still
separate things. A corner this size softens an edge; it does not make a card
look like a pill. **Anything larger than 6px belongs to a different system.**

### Nesting is concentric

Two curves read as one shape only when they share a centre, which means

```
inner = max(0, outer − the gap between the two edges)
```

Taking "the step below" instead is a guess: it lands near the right answer at
some paddings and visibly wrong at others. The container sets `--vd-inset` to
the padding that separates it from its child, and the child reads
`--vd-radius-inner` — or takes `.vd-nest` on the container and `.vd-concentric`
on the child, which keeps the gap and the radius in one declaration because
they are the same measurement.

**Most nesting at this ladder is square, and that is correct.** The arithmetic
clamps at zero because the container's corner finishes straightening out long
before it reaches the child:

| Container | Outer | Gap | Inner |
| --- | ---: | ---: | ---: |
| Card, normal padding | 6 | 16 | **0** |
| Panel | 6 | 12 | **0** |
| Control interior | 4 | 8 | **0** |
| Image frame | 6 | 2 | **4** |
| Hairline inset | 6 | 1 | **5** |

So concentricity is only perceptible in the last two rows — a tight frame
around media. Do not reach for `.vd-concentric` to round a row inside a card;
there the honest answer is a square row, and the border and the spacing are
what separate it.

The default is applied once, globally, so no component has to remember it. The
only fully round elements are avatars and status dots (`--vd-radius-full`).

---

## Elevation

Layered surfaces plus a border that lightens one step. That step is what
actually reads as depth on a near-black canvas — not glow.

`--vd-shadow-contact` for a resting card, `--vd-shadow-raised` for something
lifted, `--vd-shadow-overlay` for dialogs and popovers. There is no fourth
shadow; if you want one, you want a different layout.

---

## Motion

150–250ms, ease-out (`--vd-ease`). Motion conveys state — selection, save,
reveal, drag. No page-load choreography, no bounce, no parallax. Respect
`prefers-reduced-motion`; the system already does globally, so do not re-enable
animation inside a media query.

Keep shared navigation mounted when moving between app views. For a change
inside a view, such as opening a project chat, keep the chooser in place and
load the destination pane. Show the wait on the activated control without
changing its size. A brief reveal can mark the arrival of new content.

**Do not add a `loading.tsx`.** In the App Router a loading boundary unmounts
the view the reader is looking at the instant they click and paints a skeleton
in its place, which is the opposite of the rule above: every click becomes a
small page load. With no boundary the router holds the current view, fetches,
and swaps once. The wait belongs on the control that was activated —
`useLinkStatus` inside `AppLink` already draws it. A skeleton is only correct
where there is genuinely nothing to hold, such as the first load of a pane that
has never had content, and it belongs in that pane, not at a route boundary.

Routes are warmed on hover and focus rather than on sight. `AppLink` sets
`prefetch={false}` and calls `router.prefetch` from `onPointerEnter`/`onFocus`,
so a nav of eleven links does not fire eleven server renders when it scrolls
into view, and the payload is usually there before the click lands.

---

## Imagery

This product is for people who ship on Roblox, and the surfaces that sell it
are full of their work: game captures, UI kits, model renders, portfolio
covers. Imagery is the content here, not decoration, so the system's job is to
frame it rather than compete with it.

Three layers, section 11 of `system.css`, and nothing else.

| Layer | Class | What it is |
| --- | --- | --- |
| Ambience | `.vd-stage` | Generated backdrop — baseplate lattice, horizon, grain |
| Frame | `.vd-frame` | Where a real photograph goes |
| Plate | `.vd-plate` | The only legal backdrop for text over an image |

### Ambience is generated, never a file

`.vd-stage` paints Studio's baseplate grid (24px — one stud — with the major
line every sixth), an accent horizon wash and a 3.5% grain pass, all out of
the palette. Zero bytes, re-tints with the tokens, cannot 404. Add
`.vd-stage--baseplate`, `--studs` or `--horizon`; pin `.vd-viewport` to the
bottom for the floor receding to a vanishing point.

That lattice is the one piece of Roblox iconography the system carries, and it
is a 1px line at 8% alpha: recognisable to anyone who has opened Studio,
invisible to anyone reading the page. The grain is there because near-black
flats band on OLED, not for texture.

**Never ship a decorative raster.** The last one in this repo was a 2.3MB SVG
on the critical path. If a backdrop can be drawn from the tokens, draw it.
Authored placeholder art lives in `apps/web/design/images/` and is regenerated
by its script in `scripts/design/` — hand-editing it is how the palette drifts.

### Text never sits directly on an image

Not over a photo, not over a video poster, not over a user upload. Either the
text sits on a `.vd-plate` over the image, or it sits on a real surface beside
or below the frame.

A gradient scrim is the usual answer and it cannot be made safe. Measured over
a pure-white photograph, a **flat** black scrim needs alpha 0.58 to carry
`--vd-text` at 4.5:1 and 0.73 to carry `--vd-text-muted` — at which point it
is covering the whole frame, which is to say it is already a plate, just one
with no border and no bounds. A **gradient** scrim reaches its alpha at one
end only: at the midpoint of a `transparent → black 0.73` ramp the effective
alpha is ~0.37 and muted text lands at 1.3:1. Whether the page passes then
depends on where the copy happens to wrap. That is not a guarantee.

`--vd-plate-opacity` is where the guarantee lives, and it is measured:

| Opacity | Muted text over a white photo | |
| ---: | ---: | --- |
| 0.76 | 4.25:1 | fails |
| 0.78 | 4.59:1 | the floor |
| 0.84 | 5.70:1 | shipped |

Below 0.78 is an accessibility regression, not a style choice. The
`backdrop-filter` blur on a plate is cosmetic and carries no guarantee — which
is why the opacity is on `background-color` and not on the filter.

### Frames

`.vd-frame` is 16:9 by default because that is what a game capture is;
`--square`, `--wide` and `--portrait` cover the rest. The frame owns the
corner, so media inside it must not round its own — two radii on one edge is
the artefact that makes a card look cheap.

`.vd-frame--empty` is for work that has not been uploaded yet: the stud
lattice, one `.vd-stud-mark`, and the reason in words. Never a grey box, and
never a stock photograph standing in for work that does not exist.

`.vd-frame__caption` and `.vd-frame__chip` are plates, so they inherit the
same measured guarantee rather than introducing a second mechanism to keep
honest.

---

## Components

### Page structure

Use `vd-shell-width` for the header, section navigation, and content gutters.
Use `PageHeading` for a page title and its actions, and `SectionTabs` for
siblings such as Marketplace sections or Workspace tools. A section keeps
its navigation in the same place as the reader moves between its pages.

Browse pages lead with search. Expose common categories as links and place
secondary filters behind a labeled disclosure. For asset and portfolio grids,
use the same preview frame and card edges, with the title and price or creator
details on the surface below. If a search has no results, explain how to retry
inside the results area. If a catalog is empty, explain how items get there.

### Every control ships six states

Default, hover, focus-visible, active, disabled, loading. A control missing one
is unfinished.

- **Focus:** one ring, everywhere, from the system. Removing an outline without
  replacing it is a defect. Closing a dialog returns focus to the control that
  opened it.
- **Loading:** the layout holds its place and the action cannot be submitted
  twice. **Skeletons over spinners.**
- **Disabled:** say why nearby, or use a blocked state with a reason instead.

### Hierarchy

One primary action per view, solid-filled. Secondary actions are ghosts
(transparent, `--vd-control-border`). Destructive actions are outlined in
context and solid only in their confirmation. Red is never Cancel or Close.

### Targets

44×44 CSS px for important touch controls. A compact 24px icon button keeps its
glyph and expands its hit area to `--vd-target` with an invisible wrapper.

### Icons

**One family.** Port the existing sprite set; never mix packs. Icons are
geometrically centred, then optically corrected — directional glyphs (play
arrows, chevrons) carry visual mass to one side and need 1–2px of compensation.
Inspect at the rendered size. Sizes: 16px inline, 20px control, 24px action.

### Dialogs, tooltips and selects

- **No native dialogs.** `alert`, `confirm` and `prompt` are banned. Use the
  dialog primitive.
- **No `title=` on icon controls.** Icon-only controls reveal their label on
  hover through the tooltip primitive. Nav rails reveal inline rather than in a
  floating tip. Never put text content inside an icon button.
- **No native `<select>` popup.** A native select can be styled down to its box
  and no further: the option list is drawn by the operating system, which on
  macOS means rounded corners, the system font, a translucent panel and a blue
  system check. The trigger then looks like the product and the panel looks like
  the OS, which is worse than either alone. Use the select primitive — section
  10 of `system.css` for the markup, `design/select.js` for the behaviour.

### Empty states teach

An empty state names what is missing, why, and the next action. It is not a
shrug.

---

## Writing

Write every state from its consequence. Only promise what the system actually
does.

| State | Example |
| --- | --- |
| Action | **Review delivery** |
| Empty | No delivery submitted. The developer can upload it from this milestone. |
| Waiting | Delivery submitted. Waiting for your review. |
| Blocked | Upload the playable build before submitting this milestone. |
| Retryable failure | Upload failed. The file is still selected. Try again. |
| Irreversible | **Release milestone payment** — name the amount, the recipient and the approved milestone, then **Release payment** / **Cancel**. |
| Success | Payment released. Show the receipt or status the user can verify. |

If a failed upload clears the file, say so. If an action queues a request, use
waiting copy until the recorded state changes.

No fabricated popularity ("Trending now!"). Badges reflect structural flags
from the data, nothing else.

---

## Before you call a UI change done

1. Walk the real route with data present, empty, loading, blocked and failed.
2. Reload `preview.html` if you touched a token — the contrast table must be
   all-pass. It measures text over imagery against a white photograph and a
   black one, because a photograph is not a token.
3. If the change puts text anywhere near an image, confirm it is on a plate or
   on a surface — never on the image.
4. Look at the screen in grayscale. The primary action must still be findable.
5. Check the narrowest supported width and the longest realistic label.
6. Tab the whole route. Every stop is visible; focus returns correctly after a
   dialog closes.
7. Confirm no raw values and no invented spacing entered the diff.
8. Count how many times the screen offers the same destination. Chrome names a
   place once. A rail that restates the header, or a sub-nav that repeats the
   section it already sits inside, reads as the product insisting rather than
   helping. `scripts/nav-duplication.mjs` lists these.

Name the reference and what changed in the handoff.
