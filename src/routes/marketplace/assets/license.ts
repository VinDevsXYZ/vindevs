import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadAssetLicenseView } from "@/views/marketplace/assets/license";
import { respondMarketplaceNonView } from "../_gate";
import {
    escapeHtml,
    renderInputField,
    renderPage,
    renderTextareaField,
} from "@utils/render";
import { ASSET_MARKET_VERSION } from "./_cards";

// Raw DB enum values never reach the page; every status renders as a plain
// human label.
const BADGE_STATUS_LABELS: Record<string, string> = {
    APPROVED: "Approved",
    PENDING: "Awaiting staff review",
    REJECTED: "Not approved",
};

const badgeStatusLabel = (status: string | null | undefined) =>
    BADGE_STATUS_LABELS[String(status ?? "").toUpperCase()] ??
    "Awaiting staff review";

export async function GET(req: Request, res: Response) {
    // The gate decision and the read live in
    // src/views/marketplace/assets/license.ts.
    const result = await loadAssetLicenseView(buildViewContext(req));
    if (
        respondMarketplaceNonView(
            result,
            req,
            res,
            "/marketplace/assets/license",
        )
    ) {
        return;
    }
    if (result.kind !== "view") return;
    const { existing } = result.envelope.data;
    const { shell } = result.envelope;
    const sessionUser = shell.sessionUser;
    const showStaffNav = Boolean(shell.showStaffNav);
    const statusBlock = existing
        ? `
            <div class="asset-create-notice">
                <strong>Current badge status: ${escapeHtml(badgeStatusLabel(existing.status))}</strong>
                <span>${escapeHtml(
                    existing.status === "APPROVED"
                        ? "Your approved badge can appear on asset listings as a buyer trust signal."
                        : "Submitting again will refresh your optional badge application."
                )}</span>
            </div>
        `
        : `
            <div class="asset-create-notice">
                <strong>Optional badge</strong>
                <span>This is not required to sell. It gives buyers extra confidence when staff can verify your ownership, support plan, and asset history.</span>
            </div>
        `;

    const body = `
        <link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
        <section class="hero asset-create-hero">
            <div>
                <div class="subtle">Marketplace Assets</div>
                <h1>Request a Verified Seller badge</h1>
                <p>Seller Licenses are no longer required. This badge is optional proof for buyers who want extra trust signals.</p>
            </div>
        </section>

        <section class="asset-builder">
            <form id="asset-badge-form" class="panel asset-form">
                ${statusBlock}
                <h2>Badge application</h2>
                ${renderInputField({
                    id: "badge-portfolio",
                    name: "portfolioUrl",
                    label: "Portfolio or storefront URL",
                    placeholder: "https://",
                })}
                ${renderInputField({
                    id: "badge-skill",
                    name: "skillRole",
                    label: "Primary skill",
                    placeholder: "Builder, scripter, UI designer",
                })}
                ${renderInputField({
                    id: "badge-types",
                    name: "assetTypes",
                    label: "Asset types",
                    placeholder: "Models, scripts, UI kits",
                })}
                ${renderTextareaField({
                    id: "badge-summary",
                    name: "summary",
                    label: "Seller summary",
                    placeholder: "What do you make and who is it for?",
                    rows: 4,
                    required: true,
                })}
                ${renderTextareaField({
                    id: "badge-ownership",
                    name: "ownershipProof",
                    label: "Ownership proof",
                    placeholder: "Explain how staff can verify your assets are original or properly licensed.",
                    rows: 4,
                    required: true,
                })}
                ${renderTextareaField({
                    id: "badge-support",
                    name: "supportPlan",
                    label: "Support plan",
                    placeholder: "How will buyers contact you for install issues, updates, or missing files?",
                    rows: 4,
                    required: true,
                })}
                <div class="asset-form-actions">
                    <button class="apply-button" type="submit">Submit badge request</button>
                    <a class="ghost-button" href="/marketplace/assets/create">Sell without badge</a>
                </div>
                <p class="form-status" id="asset-badge-status" style="display:none;"></p>
            </form>

            <aside class="panel asset-side">
                <h2>What this changes</h2>
                <ul class="asset-guidelines">
                    <li>No badge is needed to create or publish asset listings.</li>
                    <li>Approved badges appear as “Verified seller” on product cards.</li>
                    <li>Staff may reject or revoke badges without blocking normal selling.</li>
                </ul>
            </aside>
        </section>

        <script>
            (() => {
                const form = document.getElementById("asset-badge-form");
                const status = document.getElementById("asset-badge-status");
                // Status colors come from asset-market.css via data-state.
                const setStatus = (message, tone) => {
                    if (!status) return;
                    status.textContent = message || "";
                    status.style.display = message ? "block" : "none";
                    status.setAttribute("data-state", tone || "info");
                };
                form?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const submitButton = form.querySelector("button[type='submit']");
                    if (submitButton) submitButton.disabled = true;
                    setStatus("Submitting badge request...", "info");
                    try {
                        const payload = Object.fromEntries(new FormData(form));
                        const response = await fetch("/api/marketplace/assets/license", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result?.success) {
                            throw new Error(result?.error || "Failed to submit badge request.");
                        }
                        setStatus("Badge request submitted for staff review.", "success");
                    } catch (error) {
                        setStatus(error?.message || "Failed to submit badge request.", "error");
                    } finally {
                        if (submitButton) submitButton.disabled = false;
                    }
                });
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
