// /partners/[slug], a tracked partner landing variant.
//
// A studio or community sends its audience here. Nothing on this page is a
// better deal than the marketplace, because a referral that has to be
// sweetened is not a referral: it is the same hiring surface, the same
// protected deal, and the same price, with an attribution key attached.
//
// Attribution chain, end to end:
//   1. the visitor lands here from a partner channel,
//   2. `rememberPartner` appends a `vd_partner` cookie (it APPENDS to
//      Set-Cookie, so the VinGrowth `vg_aid` / `vg_sid` cookies written by the
//      page-view middleware on this same response survive),
//   3. `recordPartnerVisit` writes one GrowthEvent for the visit,
//   4. the CTA carries `?partner=<key>&source=partner:<key>` into
//      /marketplace, so a later hire stays attributable.
//
// This page is deliberately `noindex, follow`. It is a link destination for
// partner channels, not a second copy of the marketplace competing with it in
// search results.
//
// It renders on the shell's own primitives (renderSection / renderCard /
// renderButton) and ships no stylesheet of its own. The bespoke `vt-*` sheet
// it used to load was deleted with the managed-projects layer.

import type { Request, Response } from "express";

import { buildViewContext } from "@/views/_context";
import { load as loadPartnerView } from "@/views/partners/[slug]";

import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { MIDDLEMAN_HOLD_DAYS } from "@/services/MiddlemanService/policy";
import {
    recordPartnerVisit,
    rememberPartner,
    type Partner,
} from "@/services/PartnerService";
import {
    escapeHtml,
    renderButton,
    renderCard,
    renderCardGrid,
    renderPage,
    renderSection,
} from "@utils/render";

const PARTNER_KIND_LABEL: Record<Partner["kind"], string> = {
    studio: "Studio partner",
    community: "Community partner",
    creator: "Creator partner",
};

/** The protection story, stated once. Identical to every other surface: a
 *  partner's audience is not offered different terms. */
const protectionPoints = [
    {
        title: "Agree the work first",
        body: "Nothing is charged until both sides have agreed what gets built and what it costs.",
    },
    {
        title: "Funds are held, not sent",
        body: "VinDevs holds the money. The developer can see the work is funded and starts, but cannot withdraw it.",
    },
    {
        title: "You review the delivery",
        body: "Work is delivered in a shared deal room. Approve it, ask for changes, or raise a dispute, and VinDevs staff can read the whole record.",
    },
    {
        title: "A window after approval",
        body: `Funds stay protected for ${MIDDLEMAN_HOLD_DAYS} days after you approve delivery, so a problem found later is still covered.`,
    },
];

const renderNotFound = (
    res: Response,
    shell: NonNullable<
        Extract<Awaited<ReturnType<typeof loadPartnerView>>, { kind: "error" }>["shell"]
    >,
) => {
    const body = renderSection({
        title: "This partner page is not available",
        subtitle:
            "Nothing else has changed. Browse the marketplace and hire directly; every project still runs as a protected deal.",
        body: "",
        actions: [
            renderButton({
                label: "Browse the marketplace",
                href: "/marketplace?source=partner-unknown",
            }),
        ],
    });

    return res.status(404).send(
        renderPage({
            ...shell,
            title: shell.title ?? "Partner page not found",
            body,
        }),
    );
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/partners/[slug].ts. The two writes below do not:
    // a loader may not touch `res`, and both of these are response effects.
    const view = await loadPartnerView(buildViewContext(req));
    if (view.kind === "error") {
        return renderNotFound(res, view.shell ?? {});
    }
    if (view.kind !== "view") {
        return res.status(500).send("This partner page is unavailable.");
    }
    const { shell } = view.envelope;
    const { partner, primaryHref } = view.envelope.data;
    const session = resolveSessionFromRequest(req);

    // Persist the identity, then record the visit. Both are safe on a response
    // the growth middleware also writes to.
    rememberPartner(res, partner);
    recordPartnerVisit(req, partner, {
        userId: session?.user?.id ?? null,
        metadata: { slug: partner.slug },
    });

    const description = shell.description ?? partner.intro.slice(0, 150);

    const hero = `
        <section class="hero" aria-labelledby="partner-hero-title">
            <div class="hero-content">
                <p class="hero-eyebrow">${escapeHtml(partner.eyebrow)}</p>
                <h1 id="partner-hero-title">${escapeHtml(partner.headline)}</h1>
                <p class="hero-description">${escapeHtml(partner.intro)}</p>
                <div class="hero-actions">
                    ${renderButton({
                        label: "Browse the marketplace",
                        href: primaryHref,
                    })}
                </div>
                <p class="subtle">${escapeHtml(partner.contextLine)}</p>
            </div>
        </section>
    `;

    const audienceSection = partner.audience.length
        ? renderSection({
              id: "audience",
              title: "Who this is for",
              body: renderCardGrid(
                  partner.audience.map((entry) =>
                      renderCard({ body: `<p>${escapeHtml(entry)}</p>` }),
                  ),
              ),
          })
        : "";

    const protectionSection = renderSection({
        id: "protection",
        title: "How your money is protected",
        subtitle:
            "Every hire runs through a protected deal, whichever route brought you here.",
        body: renderCardGrid(
            protectionPoints.map((point) =>
                renderCard({ title: point.title, body: `<p>${escapeHtml(point.body)}</p>` }),
            ),
        ),
        tone: "surface",
    });

    // The disclosure is not optional and is not decoration: the page asserts a
    // referral relationship exists, so it states the terms in the open.
    const disclosureSection = renderSection({
        id: "disclosure",
        title: "The referral relationship",
        body: `
            <p>${escapeHtml(PARTNER_KIND_LABEL[partner.kind])}: ${escapeHtml(partner.name)}.</p>
            <p>${escapeHtml(partner.revenueShare.disclosure)}</p>
            <p class="subtle">A referral never changes your price and never changes who you can hire.</p>
        `,
    });

    const closingSection = renderSection({
        id: "start",
        title: "Find someone to build it",
        subtitle:
            "Search the marketplace, read the work, and hire directly. Payment is held until you approve delivery.",
        body: "",
        actions: [
            renderButton({ label: "Browse the marketplace", href: primaryHref }),
        ],
        tone: "surface",
    });

    const body = `
        ${hero}
        ${audienceSection}
        ${protectionSection}
        ${disclosureSection}
        ${closingSection}
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
