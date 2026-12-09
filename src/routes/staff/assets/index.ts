import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderHero,
    renderPage,
} from "@utils/render";
import { sanitizeUserText } from "@/utils/textFilter";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffAssets } from "@/views/staff/assets";

export async function GET(req: Request, res: Response) {
    const result = await loadStaffAssets(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data } = result.envelope;

    if (data.state === "sign_in") {
        return res.status(401).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Assets",
                    title: "Staff access required",
                    description: "Sign in with a staffed Discord account to review assets.",
                    actions: [
                        renderButton({
                            label: "Sign in",
                            href: "/login/start",
                            tone: "primary",
                        }),
                    ],
                }),
            })
        );
    }

    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Assets",
                    title: "Staff access required",
                    description:
                        "Marketplace, Admissions (with Marketplace), or Scam Investigation access is required to review assets.",
                }),
            })
        );
    }

    const {
        canReviewListings, canReviewLicenses, canReviewDisputes, canReviewPayouts,
        canClaimMarketplace, canClaimScam, pendingListings, pendingLicenses, disputes, payoutRequests,
    } = data;

    const listingCards = pendingListings.length
        ? pendingListings
              .map((listing) => {
                  const { thumbnailUrl: thumbnail, fileCount, reviewCount } = listing;
                  const safeTitle = sanitizeUserText(listing.title ?? "Untitled Asset");
                  const priceLine = listing.priceUsd
                      ? `$${listing.priceUsd.toFixed(2)}`
                      : "Price on request";
                  const reviewGate = `${reviewCount}/${listing.requiredApprovals}`;
                  const metaBlocks = [
                      { label: "Price", value: priceLine },
                      { label: "Seller", value: listing.sellerId },
                      { label: "Files", value: String(fileCount) },
                      {
                          label: "Reviews",
                          value: `${reviewGate} approval${
                              listing.requiredApprovals === 1 ? "" : "s"
                          }`,
                      },
                  ];
                  const watermark = listing.watermarkUrl
                      ? `<div class="asset-card-watermark asset-watermark-image"><img src="${escapeHtml(
                            listing.watermarkUrl
                        )}" alt="" /></div>`
                      : listing.watermarkText
                      ? `<div class="asset-card-watermark">${escapeHtml(
                            listing.watermarkText
                        )}</div>`
                      : "";
                  const detailRows = [
                      { label: "Included", value: listing.includedItems },
                      { label: "Requirements", value: listing.requirements },
                      { label: "Compatibility", value: listing.compatibility },
                      { label: "Import", value: listing.importInstructions },
                      { label: "License", value: listing.licenseTerms },
                  ]
                      .filter((item) => item.value)
                      .map((item) => {
                          const safeValue = sanitizeUserText(item.value ?? "");
                          return `
                            <div class="asset-review-detail">
                                <strong>${escapeHtml(item.label)}:</strong>
                                <span>${escapeHtml(safeValue)}</span>
                            </div>
                          `;
                      })
                      .join("");
                  return `
                    <article class="asset-review-card">
                        <div class="asset-review-thumb">
                            ${
                                thumbnail
                                    ? `<img src="${escapeHtml(thumbnail)}" alt="" />`
                                    : `<div class="asset-thumb-fallback">No preview</div>`
                            }
                            ${watermark}
                        </div>
                        <div class="asset-review-body">
                            <header class="asset-review-card-head">
                                <div>
                                    <span class="asset-card-eyebrow">Asset review</span>
                                    <h3>${escapeHtml(safeTitle)}</h3>
                                </div>
                                <span class="badge neutral">Pending</span>
                            </header>
                            <div class="asset-review-meta-grid asset-review-meta-grid--compact">
                                ${metaBlocks
                                    .map(
                                        (item) => `
                                        <div class="asset-review-meta">
                                            <span class="asset-review-label">${escapeHtml(
                                                item.label
                                            )}</span>
                                            <span class="asset-review-value">${escapeHtml(
                                                item.value
                                            )}</span>
                                        </div>
                                    `
                                    )
                                    .join("")}
                            </div>
                            ${
                                detailRows
                                    ? `<div class="asset-review-details">${detailRows}</div>`
                                    : ""
                            }
                            ${
                                listing.previewModelUrl
                                    ? `<a href="${escapeHtml(
                                          listing.previewModelUrl
                                      )}" target="_blank" rel="noopener">Open preview model</a>`
                                    : ""
                            }
                            <textarea class="asset-review-notes" data-review-notes="${escapeHtml(
                                listing.id
                            )}" rows="3" placeholder="Notes for the seller"></textarea>
                            <div class="asset-review-actions">
                                <a class="ghost-button" href="/marketplace/assets/${encodeURIComponent(
                                    listing.id
                                )}" target="_blank" rel="noopener">View listing</a>
                                <button class="apply-button" data-asset-review data-id="${escapeHtml(
                                    listing.id
                                )}" data-decision="APPROVED">Approve</button>
                                <button class="ghost-button" data-asset-review data-id="${escapeHtml(
                                    listing.id
                                )}" data-decision="REQUIRES_CHANGES">Needs changes</button>
                                <button class="ghost-button" data-asset-review data-id="${escapeHtml(
                                    listing.id
                                )}" data-decision="REJECTED">Reject</button>
                                <button class="ghost-button danger" data-asset-remove data-id="${escapeHtml(
                                    listing.id
                                )}">Remove listing</button>
                            </div>
                        </div>
                    </article>
                  `;
              })
              .join("")
        : `<p class="subtle">No pending asset listings.</p>`;

    const licenseCards = pendingLicenses.length
        ? pendingLicenses
              .map((license) => {
                  const data = license.answers;
                  const documents = license.documents.map(({ url, label }) =>
                      '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener">' + escapeHtml(label) + '</a>',
                  );
                  const metaBlocks = [
                      {
                          label: "Skill role",
                          value: escapeHtml(license.skillRole ?? "—"),
                      },
                      {
                          label: "Portfolio",
                          value: license.portfolioUrl
                              ? `<a href="${escapeHtml(
                                    license.portfolioUrl
                                )}" target="_blank" rel="noopener">Open</a>`
                              : "—",
                      },
                      {
                          label: "Asset types",
                          value:
                              (license.assetTypes ?? []).length
                                  ? escapeHtml((license.assetTypes ?? []).join(", "))
                                  : "—",
                      },
                      {
                          label: "Collaborators",
                          value:
                              (license.collaborators ?? []).length
                                  ? escapeHtml((license.collaborators ?? []).join(", "))
                                  : "—",
                      },
                      {
                          label: "Display name",
                          value: data?.displayName
                              ? escapeHtml(data.displayName)
                              : "—",
                      },
                      {
                          label: "Time zone",
                          value: data?.timezone ? escapeHtml(data.timezone) : "—",
                      },
                      {
                          label: "Languages",
                          value: data?.languages ? escapeHtml(data.languages) : "—",
                      },
                  ];

                  const longBlocks = [
                      { label: "Summary", value: data?.summary },
                      { label: "Team overview", value: data?.teamOverview },
                      { label: "Ownership proof", value: data?.ownershipProof },
                      { label: "Pipeline", value: data?.pipelineSummary },
                      { label: "Support plan", value: data?.supportPlan },
                      { label: "Inclusion", value: data?.inclusionStatement },
                  ]
                      .filter((item) => item.value)
                      .map(
                          (item) => `
                            <div class="asset-review-block">
                                <span class="asset-review-label">${escapeHtml(item.label)}</span>
                                <p class="asset-review-text">${escapeHtml(
                                    item.value ?? ""
                                )}</p>
                            </div>
                          `
                      )
                      .join("");

                  const documentsBlock = documents.length
                      ? `
                        <div class="asset-review-block">
                            <span class="asset-review-label">Proof documents</span>
                            <div class="asset-review-docs u-row-8">${documents.join("")}</div>
                        </div>
                      `
                      : "";

                  return `
                    <article class="asset-review-card asset-review-card--license">
                        <header class="asset-review-header">
                            <div>
                                <h3>Verified Seller badge</h3>
                                <span class="asset-review-id">${escapeHtml(
                                    license.sellerId
                                )}</span>
                            </div>
                            <span class="badge neutral">Pending</span>
                        </header>
                        <div class="asset-review-meta-grid">
                            ${metaBlocks
                                .map(
                                    (item) => `
                                    <div class="asset-review-meta">
                                        <span class="asset-review-label">${escapeHtml(
                                            item.label
                                        )}</span>
                                        <span class="asset-review-value">${item.value}</span>
                                    </div>
                                `
                                )
                                .join("")}
                        </div>
                        ${
                            longBlocks || documentsBlock
                                ? `<div class="asset-review-answers u-stack-12">${longBlocks}${documentsBlock}</div>`
                                : ""
                        }
                        <div class="asset-license-actions u-stack-8">
                            <select data-license-tier="${escapeHtml(license.sellerId)}" data-select-panel>
                                <option value="BASE">Base</option>
                                <option value="SENIOR">Senior</option>
                            </select>
                            <textarea class="asset-review-notes" data-license-notes="${escapeHtml(
                                license.sellerId
                            )}" rows="2" placeholder="Staff notes"></textarea>
                            <div class="asset-review-actions">
                                <button class="apply-button" data-license-review data-id="${escapeHtml(
                                    license.sellerId
                                )}" data-status="APPROVED">Approve</button>
                                <button class="ghost-button" data-license-review data-id="${escapeHtml(
                                    license.sellerId
                                )}" data-status="REJECTED">Reject</button>
                                <button class="ghost-button" data-license-review data-id="${escapeHtml(
                                    license.sellerId
                                )}" data-status="REVOKED">Revoke</button>
                            </div>
                        </div>
                    </article>
                  `;
              })
              .join("")
        : `<p class="subtle">No pending Verified Seller badge requests.</p>`;

    const disputeCards = disputes.length
        ? disputes
              .map((purchase) => `
                    <article class="asset-review-card">
                        <div class="asset-review-body">
                            <h3>Dispute: ${escapeHtml(purchase.listing?.title ?? purchase.listingId)}</h3>
                            <p class="subtle">Buyer: ${escapeHtml(purchase.buyerId)}</p>
                            <p class="subtle">Seller: ${escapeHtml(purchase.sellerId)}</p>
                            <p class="subtle">Ticket: ${
                                purchase.disputeTicketId
                                    ? `<a href="/staff/tickets/${escapeHtml(
                                          purchase.disputeTicketId
                                      )}">Open ticket</a>`
                                    : "—"
                            }</p>
                            <p class="subtle">Claims: Marketplace ${purchase.marketplaceClaimed ? "✓" : "—"} - Scam ${purchase.scamClaimed ? "✓" : "—"}</p>
                            <div class="asset-review-actions">
                                ${
                                    canClaimMarketplace
                                        ? `<button class="apply-button" data-purchase-claim data-id="${escapeHtml(
                                              purchase.id
                                          )}" data-claim="marketplace">Claim (Marketplace)</button>`
                                        : ""
                                }
                                ${
                                    canClaimScam
                                        ? `<button class="ghost-button" data-purchase-claim data-id="${escapeHtml(
                                              purchase.id
                                          )}" data-claim="scam">Claim (Scam)</button>`
                                        : ""
                                }
                                <button class="apply-button" data-purchase-action data-id="${escapeHtml(
                                    purchase.id
                                )}" data-action="release" data-claimed-marketplace="${
                                    purchase.marketplaceClaimed ? "true" : "false"
                                }" data-claimed-scam="${
                                    purchase.scamClaimed ? "true" : "false"
                                }">Release payout</button>
                                <button class="ghost-button" data-purchase-action data-id="${escapeHtml(
                                    purchase.id
                                )}" data-action="refund" data-claimed-marketplace="${
                                    purchase.marketplaceClaimed ? "true" : "false"
                                }" data-claimed-scam="${
                                    purchase.scamClaimed ? "true" : "false"
                                }">Refund buyer</button>
                                <label class="toggle-field" style="margin-left:8px;">
                                    <input type="checkbox" data-revoke-license="${escapeHtml(
                                        purchase.id
                                    )}" />
                                    <span>Revoke badge</span>
                                </label>
                            </div>
                        </div>
                    </article>
              `)
              .join("")
        : `<p class="subtle">No active disputes.</p>`;

    const payoutCards = payoutRequests.length
        ? payoutRequests
              .map((request) => {
                  const sellerName = request.sellerId ?? "Seller";
                  const requestedAt = request.requestedAt
                      ? new Date(request.requestedAt).toLocaleString("en-US")
                      : "-";
                  const balance = request.seller?.assetBalanceUsd ?? 0;
                  const payoutMethod =
                      request.payoutMethod === "ROBUX" ? "Robux payout" : "USD payout";
                  const robuxLine =
                      request.payoutMethod === "ROBUX"
                          ? `<p class="subtle">Robux amount: ${
                                typeof request.robuxAmount === "number"
                                    ? `R$${request.robuxAmount.toLocaleString("en-US")}`
                                    : "Pending estimate"
                            }</p>`
                          : "";
                  const robloxLine =
                      request.payoutMethod === "ROBUX" && request.robloxId
                          ? `<p class="subtle">Roblox user: <a href="https://www.roblox.com/users/${escapeHtml(
                                request.robloxId
                            )}/profile" target="_blank" rel="noopener">${escapeHtml(
                                request.robloxId
                            )}</a></p>`
                          : "";
                  const groupLine =
                      request.payoutMethod === "ROBUX" && request.robloxGroupId
                          ? `<p class="subtle">Group: <a href="https://www.roblox.com/communities/${escapeHtml(
                                request.robloxGroupId
                            )}" target="_blank" rel="noopener">${escapeHtml(
                                request.robloxGroupId
                            )}</a>${
                                request.groupMembershipVerified
                                    ? " (membership verified)"
                                    : ""
                            }</p>`
                          : "";
                  return `
                    <article class="asset-review-card">
                        <div class="asset-review-body">
                            <h3>Payout request</h3>
                            <p class="subtle">Seller: ${escapeHtml(sellerName)}</p>
                            <p class="subtle">Method: ${escapeHtml(payoutMethod)}</p>
                            <p class="subtle">Amount: $${Number(request.amountUsd).toFixed(2)}</p>
                            ${robuxLine}
                            ${robloxLine}
                            ${groupLine}
                            <p class="subtle">Requested: ${escapeHtml(requestedAt)}</p>
                            <p class="subtle">Seller balance: $${Number(balance).toFixed(2)}</p>
                            <label class="form-field">
                                <span>Review note</span>
                                <input type="text" data-payout-note data-id="${escapeHtml(
                                    request.id
                                )}" placeholder="Required when rejecting" />
                            </label>
                            <div class="asset-review-actions">
                                <button class="apply-button" data-payout-action data-id="${escapeHtml(
                                    request.id
                                )}" data-action="approve">Approve</button>
                                <button class="ghost-button" data-payout-action data-id="${escapeHtml(
                                    request.id
                                )}" data-action="reject">Reject</button>
                            </div>
                        </div>
                    </article>
                  `;
              })
              .join("")
        : `<p class="subtle">No payout requests.</p>`;

    const listingTab = canReviewListings
        ? `<button class="ghost-button" type="button" data-review-tab="listings">Listings</button>`
        : "";
    const licenseTab = canReviewLicenses
        ? `<button class="ghost-button" type="button" data-review-tab="licenses">Badges</button>`
        : "";
    const disputeTab = canReviewDisputes
        ? `<button class="ghost-button" type="button" data-review-tab="disputes">Disputes</button>`
        : "";
    const payoutTab = canReviewPayouts
        ? `<button class="ghost-button" type="button" data-review-tab="payouts">Payouts</button>`
        : "";

    const listingSection = canReviewListings
        ? `
            <div class="asset-review-section" data-review-section="listings">
                <h3>Pending asset listings</h3>
                <div class="asset-review-grid">${listingCards}</div>
            </div>
        `
        : "";
    const licenseSection = canReviewLicenses
        ? `
            <div class="asset-review-section" data-review-section="licenses" style="display:none;">
                <h3>Verified Seller badge requests</h3>
                <div class="asset-review-grid">${licenseCards}</div>
            </div>
        `
        : "";
    const disputeSection = canReviewDisputes
        ? `
            <div class="asset-review-section" data-review-section="disputes" style="display:none;">
                <h3>Active disputes</h3>
                <div class="asset-review-grid">${disputeCards}</div>
            </div>
        `
        : "";
    const payoutSection = canReviewPayouts
        ? `
            <div class="asset-review-section" data-review-section="payouts" style="display:none;">
                <h3>Asset payout requests</h3>
                <div class="asset-review-grid">${payoutCards}</div>
            </div>
        `
        : "";

    const body = `
        <section class="hero">
            <div>
                <div class="subtle">Assets</div>
                <h1>Asset review console</h1>
                <p>Review listings, optional seller badges, and disputes with a clear approval flow.</p>
            </div>
        </section>

        <section class="panel asset-review-shell u-stack-18">
            <div class="asset-review-header">
                <h2>Review queue</h2>
                <p class="subtle">
                    Approval rules: asset listings require 1 marketplace staff review before publishing.
                </p>
            </div>
            <div class="asset-review-tabs u-row-10-2">
                ${listingTab}
                ${licenseTab}
                ${disputeTab}
                ${payoutTab}
            </div>
            ${listingSection}
            ${licenseSection}
            ${disputeSection}
            ${payoutSection}
        </section>

        <script>
            (() => {
                const csrfHeaders = () => {
                    const meta = document.querySelector('meta[name="csrf-token"]');
                    return meta && meta.content ? { "x-csrf-token": meta.content } : {};
                };
                const tabs = document.querySelectorAll("[data-review-tab]");
                const sections = document.querySelectorAll("[data-review-section]");
                const setActive = (key) => {
                    tabs.forEach((tab) => {
                        tab.classList.toggle("active", tab.dataset.reviewTab === key);
                    });
                    sections.forEach((section) => {
                        section.style.display =
                            section.dataset.reviewSection === key ? "block" : "none";
                    });
                };
                tabs.forEach((tab) => {
                    tab.addEventListener("click", () => setActive(tab.dataset.reviewTab));
                });
                if (tabs.length) setActive(tabs[0].dataset.reviewTab);

                const reviewButtons = document.querySelectorAll("[data-asset-review]");
                const removeButtons = document.querySelectorAll("[data-asset-remove]");
                const licenseButtons = document.querySelectorAll("[data-license-review]");
                const purchaseButtons = document.querySelectorAll("[data-purchase-action]");
                const claimButtons = document.querySelectorAll("[data-purchase-claim]");
                const payoutButtons = document.querySelectorAll("[data-payout-action]");

                const getNotes = (selector) => {
                    const el = document.querySelector(selector);
                    return el ? el.value : "";
                };

                reviewButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const listingId = button.getAttribute("data-id");
                        const decision = button.getAttribute("data-decision");
                        if (!listingId || !decision) return;
                        button.setAttribute("disabled", "true");
                        try {
                            const notes = getNotes('[data-review-notes="' + listingId + '"]');
                            const response = await fetch("/api/staff/assets/listings/" + encodeURIComponent(listingId), {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...csrfHeaders() },
                                credentials: "include",
                                body: JSON.stringify({ decision, notes }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Review failed.");
                            }
                            window.location.reload();
                        } catch (error) {
                            void window.VinDialog.alert({ title: "Review failed", body: error?.message || "Review failed.", tone: "danger" });
                            button.removeAttribute("disabled");
                        }
                    });
                });

                removeButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const listingId = button.getAttribute("data-id");
                        if (!listingId) return;
                        const reason = (await window.VinDialog.prompt({ title: "Remove listing", label: "Removal reason (required):", multiline: true, required: true })) || "";
                        if (!reason.trim().length) {
                            void window.VinDialog.alert({ title: "Removal reason required", body: "Removal reason is required.", tone: "warning" });
                            return;
                        }
                        button.setAttribute("disabled", "true");
                        try {
                            const response = await fetch("/api/staff/assets/listings/" + encodeURIComponent(listingId), {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...csrfHeaders() },
                                credentials: "include",
                                body: JSON.stringify({ action: "remove", reason: reason.trim() }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Removal failed.");
                            }
                            window.location.reload();
                        } catch (error) {
                            void window.VinDialog.alert({ title: "Removal failed", body: error?.message || "Removal failed.", tone: "danger" });
                            button.removeAttribute("disabled");
                        }
                    });
                });

                licenseButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const sellerId = button.getAttribute("data-id");
                        const status = button.getAttribute("data-status");
                        if (!sellerId || !status) return;
                        button.setAttribute("disabled", "true");
                        try {
                            const notes = getNotes('[data-license-notes="' + sellerId + '"]');
                            const tierEl = document.querySelector('[data-license-tier="' + sellerId + '"]');
                            const tier = tierEl ? tierEl.value : "BASE";
                            const response = await fetch("/api/staff/assets/licenses/" + encodeURIComponent(sellerId), {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...csrfHeaders() },
                                credentials: "include",
                                body: JSON.stringify({ status, tier, notes }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Update failed.");
                            }
                            window.location.reload();
                        } catch (error) {
                            void window.VinDialog.alert({ title: "Update failed", body: error?.message || "Update failed.", tone: "danger" });
                            button.removeAttribute("disabled");
                        }
                    });
                });

                purchaseButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const purchaseId = button.getAttribute("data-id");
                        const action = button.getAttribute("data-action");
                        if (!purchaseId || !action) return;
                        const claimedMarketplace =
                            button.getAttribute("data-claimed-marketplace") === "true";
                        const claimedScam =
                            button.getAttribute("data-claimed-scam") === "true";
                        if (!claimedMarketplace || !claimedScam) {
                            void window.VinDialog.alert({ title: "Claims required", body: "Both Marketplace and Scam Investigation must claim this dispute first.", tone: "warning" });
                            return;
                        }
                        button.setAttribute("disabled", "true");
                        try {
                            const revokeEl = document.querySelector('[data-revoke-license="' + purchaseId + '"]');
                            const revokeLicense = revokeEl ? revokeEl.checked : false;
                            const response = await fetch("/api/staff/assets/purchases/" + encodeURIComponent(purchaseId), {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...csrfHeaders() },
                                credentials: "include",
                                body: JSON.stringify({ action, revokeLicense }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Update failed.");
                            }
                            window.location.reload();
                        } catch (error) {
                            void window.VinDialog.alert({ title: "Update failed", body: error?.message || "Update failed.", tone: "danger" });
                            button.removeAttribute("disabled");
                        }
                    });
                });

                claimButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const purchaseId = button.getAttribute("data-id");
                        const claim = button.getAttribute("data-claim");
                        if (!purchaseId || !claim) return;
                        button.setAttribute("disabled", "true");
                        try {
                            const response = await fetch("/api/staff/assets/purchases/" + encodeURIComponent(purchaseId), {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...csrfHeaders() },
                                credentials: "include",
                                body: JSON.stringify({ action: "claim_" + claim }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Claim failed.");
                            }
                            window.location.reload();
                        } catch (error) {
                            void window.VinDialog.alert({ title: "Claim failed", body: error?.message || "Claim failed.", tone: "danger" });
                            button.removeAttribute("disabled");
                        }
                    });
                });

                payoutButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const requestId = button.getAttribute("data-id");
                        const action = button.getAttribute("data-action");
                        if (!requestId || !action) return;
                        const noteInput = document.querySelector(
                            '[data-payout-note][data-id="' + requestId + '"]'
                        );
                        const notes =
                            noteInput instanceof HTMLInputElement
                                ? noteInput.value.trim()
                                : "";
                        if (action === "reject" && notes.length < 4) {
                            void window.VinDialog.alert({ title: "Review note required", body: "Add a short review note before rejecting this payout request.", tone: "warning" });
                            if (noteInput instanceof HTMLElement) noteInput.focus();
                            return;
                        }
                        button.setAttribute("disabled", "true");
                        try {
                            const response = await fetch("/api/staff/assets/payouts/" + encodeURIComponent(requestId), {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...csrfHeaders() },
                                credentials: "include",
                                body: JSON.stringify({ action, notes }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Update failed.");
                            }
                            window.location.reload();
                        } catch (error) {
                            void window.VinDialog.alert({ title: "Update failed", body: error?.message || "Update failed.", tone: "danger" });
                            button.removeAttribute("disabled");
                        }
                    });
                });
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
            csrfToken: data.csrfToken,
        })
    );
}
