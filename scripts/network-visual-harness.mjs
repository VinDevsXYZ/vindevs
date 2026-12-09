// Visual harness for the Guild & Partner Network surfaces.
//
// Lives in the repo so node_modules resolves (a script in a scratchpad cannot
// find playwright). Renders the real markup against the real four-layer shell
// cascade plus network.css, then screenshots it at three widths in both colour
// modes.
//
// This exists because the alternative, reading the CSS and declaring it good
//, has already failed once on this codebase: a design pass that only grepped
// stylesheets shipped a visibly broken grid. Look at the pixels.
//
//   node scripts/network-visual-harness.mjs <outDir>

import { chromium } from "playwright";
import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] ?? path.join(ROOT, ".network-visual");

const CSS = [
    "public/ux/shell/render.css",
    "public/ux/shell/design-system.css",
    "public/ux/shell/vd-console.css",
    "public/ux/shell/dev-os.css",
    // NOTE: light-mode.css lives under shell/, not directly under ux/.
    // Getting this path wrong silently renders "light" mode as dark and makes
    // the whole light-mode pass meaningless.
    "public/ux/shell/light-mode.css",
    "public/ux/network.css",
];

const chip = (label, tone) =>
    `<span class="vn-chip${tone ? ` vn-chip--${tone}` : ""}">${label}</span>`;

const section = ({ title, lede, actions, body }) => `
<section class="vn-section">
  <div class="vn-section__head">
    <div class="vn-section__heading">
      <h2 class="vn-section__title">${title}</h2>
      ${lede ? `<p class="vn-section__lede">${lede}</p>` : ""}
    </div>
    ${actions ? `<div class="vn-section__actions">${actions}</div>` : ""}
  </div>
  ${body}
</section>`;

const RULES = [
    ["Be a real, functioning community", "An active server with real members and real activity. Size is not a requirement."],
    ["Have identifiable leadership", "One named owner or leadership team that VinDevs can reach."],
    ["Be relevant to the field", "Roblox development, creation, hiring, assets, or an adjacent creator discipline."],
    ["Do not facilitate fraud", "No knowingly hosting, enabling or protecting scams, account theft or malicious files."],
];

const ENTRIES = [
    { name: "Northbridge Studios", tag: "A 400-member build and scripting collective shipping simulator and tycoon work.", chips: [chip("Verified", "verified"), chip("Partner", "partner")], meta: ["1.2k members", "Scripting", "UI/UX", "Joined 4 Mar 2026"] },
    { name: "Pixelforge", tag: "Small UI and GFX studio. Takes commissions through protected deals.", chips: [chip("Guild")], meta: ["380 members", "GFX", "Joined 19 Jun 2026"] },
    { name: "The Terminal", tag: "", chips: [chip("Guild")], meta: ["Joined 2 Aug 2026"] },
];

const body = `
<div class="vn-page">

  <header class="vn-hero">
    <div>
      <p class="vn-eyebrow">Guild &amp; Partner Network</p>
      <h1 class="vn-hero__title">Independent Guilds. One connected developer economy.</h1>
      <p class="vn-hero__body">Independent Roblox development communities, connected through shared VinDevs infrastructure. Your community stays yours; it gains a directory, a marketplace, protected deals and network events.</p>
      <div class="vn-hero__actions">
        <a class="button button-primary button-md" role="button" href="#">Apply to join</a>
        <a href="#">Browse the directory</a>
      </div>
      <ul class="vn-hero__facts">
        <li>Guild membership is free.</li>
        <li>Partner status is reviewed before it is sold.</li>
        <li>No minimum member count.</li>
      </ul>
    </div>
    <aside class="vn-shape">
      <h2 class="vn-shape__title">What the network connects</h2>
      <ul class="vn-shape__grid">
        <li class="vn-shape__node vn-shape__node--hub">VinDevs infrastructure</li>
        <li class="vn-shape__node">Marketplace</li>
        <li class="vn-shape__node">Protected deals</li>
        <li class="vn-shape__node">Events</li>
        <li class="vn-shape__node">Staff network</li>
        <li class="vn-shape__node">Creator programs</li>
        <li class="vn-shape__node">Directory</li>
      </ul>
      <p class="vn-shape__note">No single community is indispensable to the network. If one leaves, the rest continue.</p>
    </aside>
  </header>

  ${section({
    title: "What money buys, and what it does not",
    lede: "The distinction the whole program rests on.",
    body: `
    <div class="vn-guardrail">
      <div class="vn-guardrail__col">
        <h3>Money can buy</h3>
        <ul>
          <li>Better tooling</li><li>Infrastructure access</li><li>Event programs</li>
          <li>Management features</li><li>Analytics</li><li>Staff resources</li>
          <li>Marketplace capabilities</li><li>Operational support</li>
        </ul>
      </div>
      <div class="vn-guardrail__col">
        <h3>Money cannot buy</h3>
        <ul>
          <li>Verification</li><li>Reputation</li><li>Safety claims</li>
          <li>Guaranteed recommendations</li><li>Immunity from moderation</li><li>Qualification</li>
        </ul>
      </div>
    </div>`,
  })}

  ${section({
    title: "Guild and Partner",
    body: `
    <div class="vn-tiers">
      <article class="vn-tier vn-tier--free">
        <h3 class="vn-tier__name">Guild</h3>
        <p class="vn-tier__price">Free</p>
        <p class="vn-tier__claim">A recognised community participating in the VinDevs network.</p>
        <ul class="vn-tier__list">
          <li>Directory listing and public profile</li>
          <li>Marketplace participation for your members</li>
          <li>Protected deals</li>
          <li>Public network events</li>
        </ul>
        <div class="vn-tier__foot"><a class="button button-secondary button-sm" role="button" href="#">Apply as a Guild</a></div>
      </article>
      <article class="vn-tier vn-tier--paid">
        <h3 class="vn-tier__name">Partner</h3>
        <p class="vn-tier__price">Priced per community after review</p>
        <p class="vn-tier__claim">Qualified for, and subscribing to, VinDevs Partner infrastructure.</p>
        <ul class="vn-tier__list">
          <li>Everything in Guild</li>
          <li>Partner dashboard and analytics</li>
          <li>A named VinDevs contact</li>
          <li>Event support and cross-Guild programs</li>
          <li>Top Creator programme eligibility</li>
          <li>Contribution reward pool</li>
        </ul>
        <div class="vn-tier__foot"><a class="button button-primary button-sm" role="button" href="#">Apply for Partner status</a></div>
      </article>
    </div>`,
  })}

  ${section({
    title: "The network today",
    body: `
    <div class="vn-metrics">
      <div class="vn-metric"><p class="vn-metric__value">18</p><p class="vn-metric__label">Guilds</p></div>
      <div class="vn-metric"><p class="vn-metric__value">4</p><p class="vn-metric__label">Partners</p></div>
      <div class="vn-metric"><p class="vn-metric__value">6</p><p class="vn-metric__label">Open applications</p></div>
    </div>`,
  })}

  ${section({
    title: "The network rules",
    lede: "Conditions of association. Your internal rules stay yours.",
    body: `<ol class="vn-rules">${RULES.map(
      ([t, d]) => `<li class="vn-rule"><span class="vn-rule__index" aria-hidden="true"></span><div><h3 class="vn-rule__title">${t}</h3><p class="vn-rule__detail">${d}</p></div></li>`,
    ).join("")}</ol>`,
  })}

  ${section({
    title: "Directory",
    lede: "Listing means a community participates in the network. It is not an endorsement of its work.",
    actions: '<a href="#">All communities</a>',
    body: `<div class="vn-directory">${ENTRIES.map(
      (e) => `
      <article class="vn-entry">
        <div class="vn-entry__head">
          <div class="vn-entry__mark"><span>${e.name.slice(0, 2).toUpperCase()}</span></div>
          <div>
            <h3 class="vn-entry__name"><a href="#">${e.name}</a></h3>
            <div class="vn-entry__chips">${e.chips.join("")}</div>
          </div>
        </div>
        ${e.tag ? `<p class="vn-entry__tagline">${e.tag}</p>` : ""}
        <ul class="vn-entry__meta">${e.meta.map((m) => `<li>${m}</li>`).join("")}</ul>
      </article>`,
    ).join("")}</div>`,
  })}

  ${section({
    title: "Application form",
    body: `
    <form class="vn-form">
      <fieldset class="vn-fieldset">
        <legend class="vn-fieldset__legend">Discord server invitation</legend>
        <p class="vn-fieldset__note">Required. It is how we confirm the community exists and what the directory links to.</p>
        <div class="vn-field">
          <label class="vn-field__label" for="h-invite">Invite link<span class="vn-field__required" aria-hidden="true">*</span></label>
          <p class="vn-field__help">A discord.gg link, or the invite code on its own.</p>
          <input id="h-invite" type="text" value="https://discord.gg/example" />
        </div>
        <div class="vn-invite-status" data-state="ok">
          <span>Invite resolved.</span>
          <ul class="vn-invite-status__facts"><li>Northbridge Studios</li><li>1,204 members</li><li>Discord verified</li></ul>
        </div>
        <div class="vn-field vn-field--invalid">
          <label class="vn-field__label" for="h-bad">Invite link<span class="vn-field__required" aria-hidden="true">*</span></label>
          <input id="h-bad" type="text" value="notaninvite" />
          <p class="vn-field__error">Discord did not recognise that invite. It may have expired or been revoked.</p>
        </div>
        <div class="vn-field">
          <label class="vn-field__label" for="h-rules">How is the community moderated?<span class="vn-field__required" aria-hidden="true">*</span></label>
          <textarea id="h-rules" rows="4">Six moderators across three timezones. Reports go to a ticket channel and are actioned within a day.</textarea>
        </div>
        <label class="vn-check">
          <input type="checkbox" checked />
          <span class="vn-check__text"><strong>I have read the network rules and accept them on behalf of this community.</strong> I can commit the community to them.</span>
        </label>
      </fieldset>
      <div class="vn-form__actions">
        <button class="button button-primary button-md" type="button">Submit application</button>
        <p class="vn-form__note">A person reads every application and replies in writing.</p>
      </div>
    </form>`,
  })}

  ${section({
    title: "Review queue (superuser)",
    actions: '<a href="#" aria-current="page">Open</a><a href="#">Unclaimed</a><a href="#">Everything</a>',
    body: `
    <div class="vn-queue">
      <article class="vn-queue__row" data-claimed="true">
        <div><h3 class="vn-queue__name"><a href="#">Northbridge Studios</a></h3><p class="vn-queue__meta">Partner qualification - Northbridge - 1,204 members - submitted 11 Aug, 22:14</p></div>
        <p class="vn-queue__meta">Invite resolved</p>
        ${chip("Under review", "pending")}
        <p class="vn-queue__meta">Claimed</p>
      </article>
      <article class="vn-queue__row" data-claimed="false">
        <div><h3 class="vn-queue__name"><a href="#">The Terminal</a></h3><p class="vn-queue__meta">Guild membership - server not resolved - submitted 12 Aug, 03:02</p></div>
        <p class="vn-queue__meta"><strong>Invite did not resolve</strong></p>
        ${chip("Submitted")}
        <p class="vn-queue__meta">Unclaimed</p>
      </article>
    </div>`,
  })}

  ${section({
    title: "Review detail",
    body: `
    <div class="vn-review">
      <div>
        <div class="vn-answer"><p class="vn-answer__q">What is this community?</p><p class="vn-answer__a">A 400-member collective formed in 2024 around simulator and tycoon work.</p></div>
        <div class="vn-answer"><p class="vn-answer__q">How is it moderated?</p><p class="vn-answer__a">Six moderators across three timezones.</p></div>
        <dl class="vn-facts">
          <dt>Invite</dt><dd>https://discord.gg/example</dd>
          <dt>Resolved</dt><dd>Yes, 11 Aug, 22:14</dd>
          <dt>Members</dt><dd>1,204</dd>
        </dl>
        <ul class="vn-timeline">
          <li class="vn-timeline__item"><span class="vn-timeline__when">11 Aug, 22:14</span><p class="vn-timeline__what"><strong>submitted</strong></p></li>
          <li class="vn-timeline__item"><span class="vn-timeline__when">12 Aug, 01:30</span><p class="vn-timeline__what"><strong>claimed</strong></p></li>
        </ul>
      </div>
      <div class="vn-decision">
        <h2 class="vn-card__title">Decision</h2>
        <div class="vn-field">
          <label class="vn-field__label" for="h-msg">Message to the applicant</label>
          <p class="vn-field__help">Required for a rejection or a change request.</p>
          <textarea id="h-msg" rows="5"></textarea>
        </div>
        <div class="vn-decision__actions">
          <button class="button button-ghost button-sm" type="button">Release claim</button>
          <button class="button button-secondary button-sm" type="button">Request changes</button>
          <button class="button button-primary button-sm" type="button">Approve as Partner</button>
          <button class="button button-danger button-sm" type="button">Do not accept</button>
        </div>
      </div>
    </div>`,
  })}

  ${section({
    title: "States",
    body: `
    <div class="vn-banner vn-banner--success"><p class="vn-banner__title">Application submitted</p><p class="vn-banner__body">A VinDevs superuser reads it and replies in writing.</p></div>
    <div class="vn-banner vn-banner--warning"><p class="vn-banner__title">Your join button is hidden</p><p class="vn-banner__body">This invite did not resolve the last time we checked it.</p></div>
    <div class="vn-banner vn-banner--error"><p class="vn-banner__title">This community is suspended</p><p class="vn-banner__body">It is hidden from the directory while a moderation decision stands.</p></div>
    <div class="vn-empty"><p class="vn-empty__title">Nothing here</p><p class="vn-empty__body">No applications match this filter.</p></div>`,
  })}

</div>`;

const buildHtml = (css, mode) => `<!doctype html>
<html lang="en" data-color-mode="${mode}">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Network harness</title><style>${css}</style>
<style>body{margin:0}.app-shell{padding:0 24px}.container{max-width:1280px;margin:0 auto;padding-inline:24px}</style>
</head>
<body data-color-mode="${mode}" class="network-harness">
<div class="app-shell"><main class="container">${body}</main></div>
</body></html>`;

const run = async () => {
    await fs.mkdir(OUT, { recursive: true });

    const css = (
        await Promise.all(
            CSS.map(async (rel) => {
                try {
                    return `/* ==== ${rel} ==== */\n${await fs.readFile(path.join(ROOT, rel), "utf8")}`;
                } catch {
                    return `/* MISSING: ${rel} */`;
                }
            }),
        )
    ).join("\n\n");

    const browser = await chromium.launch();
    const findings = [];

    for (const mode of ["dark", "light"]) {
        const file = path.join(OUT, `harness-${mode}.html`);
        await fs.writeFile(file, buildHtml(css, mode), "utf8");

        for (const [label, width] of [
            ["desktop", 1440],
            ["tablet", 768],
            ["mobile", 375],
        ]) {
            const page = await browser.newPage({
                viewport: { width, height: 1000 },
                deviceScaleFactor: 2,
            });
            await page.goto(`file://${file}`);
            await page.waitForTimeout(250);

            // Horizontal overflow is the single most common responsive defect
            // and is invisible in a screenshot that gets clipped.
            const overflow = await page.evaluate(
                () =>
                    document.documentElement.scrollWidth -
                    document.documentElement.clientWidth,
            );
            if (overflow > 1) {
                findings.push(`${mode}/${label}: horizontal overflow ${overflow}px`);
            }

            // Contrast smoke test: any .vn-* element whose text colour is
            // within a hair of its own background is an invisible-text run.
            const invisible = await page.evaluate(() => {
                // This codebase's tokens are oklch(), and color-mix() results
                // serialize as oklab(). getComputedStyle hands those back
                // verbatim, and canvas fillStyle silently rejects both, which
                // reads as "black on black", i.e. a 1.00:1 ratio for every
                // element. Convert properly instead.
                const nums = (value) =>
                    (value.match(/-?[\d.]+(?:e-?\d+)?/gi) ?? []).map(Number);

                const gamma = (c) => {
                    const v =
                        c <= 0.0031308
                            ? 12.92 * c
                            : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
                    return Math.max(0, Math.min(255, Math.round(v * 255)));
                };

                const oklabToRgb = (L, a, b) => {
                    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
                    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
                    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
                    return [
                        gamma(
                            4.0767416621 * l -
                                3.3077115913 * m +
                                0.2309699292 * s,
                        ),
                        gamma(
                            -1.2684380046 * l +
                                2.6097574011 * m -
                                0.3413193965 * s,
                        ),
                        gamma(
                            -0.0041960863 * l -
                                0.7034186147 * m +
                                1.707614701 * s,
                        ),
                    ];
                };

                const toRgb = (value) => {
                    const raw = String(value).trim();
                    if (raw.startsWith("#")) {
                        const hex =
                            raw.length === 4
                                ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
                                : raw;
                        return [
                            parseInt(hex.slice(1, 3), 16),
                            parseInt(hex.slice(3, 5), 16),
                            parseInt(hex.slice(5, 7), 16),
                        ];
                    }
                    const n = nums(raw);
                    if (raw.startsWith("oklch")) {
                        // L may be given as a 0-1 number or a percentage.
                        const L = raw.includes("%") && n[0] > 1 ? n[0] / 100 : n[0];
                        const C = n[1] ?? 0;
                        const H = ((n[2] ?? 0) * Math.PI) / 180;
                        return oklabToRgb(L, C * Math.cos(H), C * Math.sin(H));
                    }
                    if (raw.startsWith("oklab")) {
                        const L = raw.includes("%") && n[0] > 1 ? n[0] / 100 : n[0];
                        return oklabToRgb(L, n[1] ?? 0, n[2] ?? 0);
                    }
                    return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0];
                };
                const channel = (c) => {
                    const s = c / 255;
                    return s <= 0.03928
                        ? s / 12.92
                        : Math.pow((s + 0.055) / 1.055, 2.4);
                };
                const lum = ([r, g, b]) =>
                    0.2126 * channel(r) +
                    0.7152 * channel(g) +
                    0.0722 * channel(b);
                const ratio = (a, b) => {
                    const la = lum(a);
                    const lb = lum(b);
                    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
                };
                const out = [];
                // Only elements that render their OWN text, so a wrapper is
                // not blamed for the colour of a child it merely contains.
                const ownsText = (el) =>
                    Array.from(el.childNodes).some(
                        (node) =>
                            node.nodeType === 3 && node.textContent.trim(),
                    );

                for (const el of document.querySelectorAll("[class*='vn-']")) {
                    if (!ownsText(el)) continue;
                    const style = getComputedStyle(el);
                    let bgEl = el;
                    let bg = style.backgroundColor;
                    while (
                        bgEl &&
                        (bg === "rgba(0, 0, 0, 0)" || bg === "transparent")
                    ) {
                        bgEl = bgEl.parentElement;
                        if (!bgEl) break;
                        bg = getComputedStyle(bgEl).backgroundColor;
                    }
                    if (!bg || bg === "rgba(0, 0, 0, 0)") continue;

                    const size = parseFloat(style.fontSize) || 16;
                    const bold = (parseInt(style.fontWeight, 10) || 400) >= 700;
                    // WCAG AA: 3:1 for large text (>=24px, or >=18.66px bold),
                    // 4.5:1 otherwise.
                    const floor =
                        size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
                    const measured = ratio(toRgb(style.color), toRgb(bg));

                    if (measured < floor) {
                        out.push(
                            `${el.className.toString().slice(0, 44)}, ${measured.toFixed(2)}:1 (needs ${floor}) ${style.color} on ${bg}`,
                        );
                    }
                }
                return Array.from(new Set(out)).slice(0, 25);
            });
            invisible.forEach((entry) =>
                findings.push(`${mode}/${label}: low contrast, ${entry}`),
            );

            await page.screenshot({
                path: path.join(OUT, `${mode}-${label}.png`),
                fullPage: true,
            });
            await page.close();
        }
    }

    await browser.close();

    if (findings.length) {
        console.log("FINDINGS:");
        findings.forEach((f) => console.log(" -", f));
    } else {
        console.log("No overflow or low-contrast findings.");
    }
    console.log(`Screenshots in ${OUT}`);
};

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
