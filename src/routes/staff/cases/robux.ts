import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffRobuxView } from "@/views/staff/cases/robux";
import { renderPage, escapeHtml } from "@/utils/render";

const formatDate = (value: Date | string | null | undefined) =>
    value ? new Date(value).toLocaleString("en-US") : "Not set";

export async function GET(req: Request, res: Response) {
    // Reads and the access predicate live in src/views/staff/cases/robux.ts.
    const result = await loadStaffRobuxView(buildViewContext(req));
    if (result.kind === "redirect") {
        return res.redirect(result.status ?? 302, result.location);
    }
    if (result.kind !== "view") {
        return res.status(500).send("Robux requests unavailable.");
    }
    const { shell, data: { canReview, requests } } = result.envelope;

    if (!canReview) {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: `<section class="panel"><h1>Access required</h1><p>Marketplace staff access is required to review Robux/Gamepass requests.</p></section>`,
            })
        );
    }

    const cards = requests
        .map((request) => {
            const { caseId, developerId, clientId } = request;
            return `
                <article class="case-card">
                    <div class="case-card-main">
                        <div>
                            <span class="case-eyebrow">Pending Robux Request</span>
                            <h2>${escapeHtml(caseId ? `Case ${caseId.slice(0, 8)}` : request.providerId)}</h2>
                        </div>
                        <span class="case-status">Pending Roblox Review</span>
                    </div>
                    <div class="case-card-grid">
                        <span><small>Developer</small><strong>${escapeHtml(developerId)}</strong></span>
                        <span><small>Client</small><strong>${escapeHtml(clientId || "Not set")}</strong></span>
                        <span><small>Amount</small><strong>$${Number(request.amountUsd ?? 0).toFixed(2)}</strong></span>
                        <span><small>Roblox user ID</small><strong>${escapeHtml(request.robloxUserId ?? "Not set")}</strong></span>
                        <span><small>Created gamepass</small><strong>${escapeHtml(request.gamepassId ?? "Pending automation")}</strong></span>
                        <span><small>Submitted</small><strong>${escapeHtml(formatDate(request.createdAt))}</strong></span>
                    </div>
                    <p>${escapeHtml(request.reason ?? "No reason provided.")}</p>
                    <div class="case-card-actions">
                        ${caseId ? `<a class="ghost-button" href="/cases/${escapeHtml(caseId)}">Open case</a>` : ""}
                        <form method="POST" action="/api/staff/payments/robux/${escapeHtml(request.id)}/review">
                            <input type="hidden" name="action" value="approve" />
                            <button class="apply-button" type="submit">Approve</button>
                        </form>
                        <form method="POST" action="/api/staff/payments/robux/${escapeHtml(request.id)}/review">
                            <input type="hidden" name="action" value="reject" />
                            <input name="note" placeholder="Rejection reason" required />
                            <button class="ghost-button" type="submit">Reject</button>
                        </form>
                    </div>
                </article>
            `;
        })
        .join("");

    return res.send(
        renderPage({
            ...shell,
            body: `
                <section class="cases-hero">
                    <div>
                        <span class="subtle">Roblox payout queue</span>
                        <h1>Pending Robux requests</h1>
                        <p>Marketplace staff only touches Robux/Gamepass payouts when Open Cloud automation cannot complete the gamepass step.</p>
                    </div>
                </section>
                <section class="case-dashboard-grid">
                    ${cards || '<div class="case-empty"><strong>No pending Robux requests</strong><span>New case requests will appear here for approval or rejection.</span></div>'}
                </section>
            `,
        })
    );
}
