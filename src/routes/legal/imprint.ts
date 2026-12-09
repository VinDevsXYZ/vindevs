import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadImprintView } from "@/views/legal/imprint";
import { renderPage, escapeHtml } from "@utils/render";
import Configuration from "@/Configuration";

const section = (title: string, content: string) =>
    [`<section class="policy-section">`, `<h2>${title}</h2>`, content, `</section>`].join("");

const bulletList = (items: string[]) =>
    `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;

/** One identity field. Absent fields are dropped, never filled with a guess. */
const field = (label: string, value: string | null) =>
    value ? `<li><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</li>` : "";

// The only address verified to exist in this codebase (privacy.ts treats it as
// the canonical contact). A configured legal address supersedes it; inventing a
// `legal@` mailbox on an unverified domain would send formal notices nowhere.
const FALLBACK_CONTACT_EMAIL = "support@vindevs.xyz";

export async function GET(req: Request, res: Response) {
    // Reads and the three-state decision live in src/views/legal/imprint.ts.
    const result = await loadImprintView(buildViewContext(req));
    if (result.kind !== "view") {
        return res.status(500).send("Company details unavailable.");
    }
    const { shell } = result.envelope;
    const { state, entity, noticeEmail, planSellable } = result.envelope.data;
    const orgPlan = { sellable: planSellable };

    const identity = entity
        ? [
              `<ul>`,
              field("Registered legal name", entity.legalName),
              field("Trading name", entity.tradingName),
              field("Registered in", entity.jurisdiction),
              field("Company registration number", entity.companyNumber),
              field("VAT / sales-tax number", entity.vatNumber),
              entity.address.length
                  ? `<li><strong>Registered address:</strong> ${entity.address
                        .map((line) => escapeHtml(line))
                        .join(", ")}</li>`
                  : "",
              `</ul>`,
          ].join("")
        : "";

    const contactLine = (label: string, email: string | null) =>
        email
            ? `<li><strong>${escapeHtml(label)}:</strong> <a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></li>`
            : "";

    const contact = entity && (entity.contactEmail || entity.supportEmail)
        ? `<ul>${contactLine("Legal notices", entity.contactEmail)}${contactLine("Support", entity.supportEmail)}</ul>`
        : "";

    // The honest state. No placeholder name, number or address is rendered
    // here: a plausible-looking one would be worse than the gap it hides.
    const unpublished = [
        `<p>The company details behind VinDevs are not published on this site yet. Rather than show a name, registration number or address we cannot stand behind, this page says so plainly.</p>`,
        orgPlan.sellable
            ? ""
            : `<p>Paid Organization plans are not on sale while this page is incomplete. You can use VinDevs, including the free Workroom tier, without paying anything.</p>`,
        `<p>If you need the trader identity before you transact, for an invoice, a company check, or a formal notice, ask through a staff ticket in the VinDevs Discord server or by email to <a href="mailto:${escapeHtml(noticeEmail)}">${escapeHtml(noticeEmail)}</a>, and we will give you the details directly.</p>`,
    ]
        .filter(Boolean)
        .join("");

    // Present but incomplete: say which parts are missing in plain terms, so a
    // reader is not left assuming the gaps are somewhere else on the page.
    const partial =
        state === "partial"
            ? `<p>Some of the details a buyer is entitled to before paying are still missing above. Until they are published here, ask through a staff ticket or by email and we will supply them directly.</p>`
            : "";

    const body = [
        `<header class="policy-hero">` +
            `<p class="subtle">VinDevs Legal</p>` +
            `<h1>Company details</h1>` +
            `<p>Who you are dealing with when you buy something on VinDevs, and how to reach the people responsible for this site.</p>` +
        `</header>`,
        entity
            ? section("1. The trader", identity + partial)
            : section("1. The trader", unpublished),
        entity && contact
            ? section("2. Contact", contact)
            : section(
                  "2. Contact",
                  `<p>Reach us through a staff ticket in the VinDevs Discord server, or by email to <a href="mailto:${escapeHtml(noticeEmail)}">${escapeHtml(noticeEmail)}</a>.</p>`,
              ),
        section("3. What this site is", `<p>${escapeHtml(Configuration.webApp.baseUrl)} is a marketplace where clients hire Roblox and Discord developers, developers publish portfolios and assets, and work runs through protected deals. Buyers and sellers contract with each other; VinDevs operates the platform, reviews listings, and records the state of a deal so a payment is not treated as delivered until the work is approved.</p>`),
        section("4. Payments", bulletList([
            "Card payments are processed by Stripe. VinDevs never receives or stores your full card number.",
            // Deliberately does not say "escrow", "held", or "segregated": funds
            // settle into the platform's ordinary Stripe balance, there is no
            // trust account and no third party verifying custody. Describing it
            // otherwise would claim a protection that does not exist.
            "Money taken for a protected deal settles into the platform's Stripe account. It is not held in a separate or trust account, and no third party supervises it.",
            "Where a payment is taken for a paid plan or an asset, the receipt and the payment record are shown in the account that paid.",
            "Refunds are issued back to the original payment method by a member of staff. Nothing on this platform moves money out automatically.",
        ])),
        section("5. Related policies", `<p>The rules that govern use of the service are in the <a href="/legal/terms">Terms of Service</a>, and what we do with your data is in the <a href="/legal/privacy">Privacy Policy</a>.</p>`),
    ].join("\n");

    return res.send(renderPage({ ...shell, body }));
}
