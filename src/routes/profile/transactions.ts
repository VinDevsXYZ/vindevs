import type { Request, Response } from "express";
import { renderButton, renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import {
    load as loadTransactionsView,
    MIN_PAYOUT_USD,
} from "@/views/profile/transactions";
import { renderProfileNavigation } from "@/utils/profileShell";

const escapeHtml = (value: string | number | null | undefined) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "-";
    const parsed = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "-";
    return parsed.toLocaleString("en-US");
};

const formatMoney = (value: number | null | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return "-";
    return `$${value.toFixed(2)}`;
};

const formatCount = (value: number | null | undefined) =>
    Number.isFinite(value as number) ? Number(value).toLocaleString("en-US") : "0";

const resolvePaymentType = (type: string | null | undefined) => {
    switch (type) {
        case "vintokens":
            return "VinTokens top-up";
        case "premium":
            return "Premium membership";
        case "promoted_game":
            return "Promoted game subscription";
        case "portfolio_importer_subscription":
            return "Portfolio importer subscription";
        case "asset_purchase":
            return "Asset purchase";
        case "middleman":
            return "Protected deal payment";
        case "robux_payout":
            return "Robux payout";
        default:
            return type ? type.replace(/_/g, " ") : "Payment";
    }
};

const resolvePaymentStatus = (status: string | null | undefined) => {
    if (!status) return "Pending";
    if (status === "completed") return "Completed";
    if (status === "processing") return "Processing";
    if (status === "pending_review") return "Pending staff review";
    if (status === "failed") return "Failed";
    return status.replace(/_/g, " ");
};

const resolveAssetStatus = (status: string | null | undefined) => {
    if (!status) return "Pending";
    switch (status) {
        case "HELD":
            return "Held";
        case "RELEASED":
            return "Released";
        case "REFUNDED":
            return "Refunded";
        case "DISPUTED":
            return "Disputed";
        case "CANCELLED":
            return "Cancelled";
        case "PENDING":
            return "Pending";
        default:
            return status.replace(/_/g, " ");
    }
};


export async function GET(req: Request, res: Response) {
    // Reads and the payout gate live in src/views/profile/transactions.ts.
    // Only the sentences are composed here, because they need the formatters.
    const view = await loadTransactionsView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Your transactions are unavailable.");
    }
    const { shell } = view.envelope;
    const {
        payments,
        purchases,
        sales,
        totalPaymentsUsd,
        totalPurchaseUsd,
        totalSalesUsd,
        assetBalanceUsd,
        linkedRobloxId,
        pendingPayout,
        pendingPayoutMethod,
        disputeCount,
        payoutGroupId,
        payoutGroupUrl,
        payoutEligible,
        robuxPayoutEligible,
        payoutBlocker,
    } = view.envelope.data;

    // One sentence per blocker, chosen by the loader's verdict rather than by
    // re-testing the conditions here.
    const payoutStatus =
        payoutBlocker === "pending-request" && pendingPayout
            ? `Pending ${
                  pendingPayoutMethod === "ROBUX" ? "Robux payout" : "paycheck"
              } request submitted ${formatDate(
                  pendingPayout.requestedAt
              )} for ${formatMoney(pendingPayout.amountUsd)}.`
            : payoutBlocker === "open-dispute"
            ? "Payouts are locked while asset disputes are open."
            : payoutBlocker === "recent-dispute"
            ? "Payouts require 7 days with no disputes."
            : payoutBlocker === "below-minimum"
            ? `Minimum payout is ${formatMoney(MIN_PAYOUT_USD)}.`
            : "Ready to request.";
    const robuxPayoutStatus = pendingPayout
        ? pendingPayoutMethod === "ROBUX"
            ? payoutStatus
            : "A USD payout request is already pending."
        : payoutGroupId.length === 0
        ? "Robux payout group is not configured yet."
        : linkedRobloxId.length === 0
        ? "Link your Roblox account before requesting Robux payout."
        : payoutStatus;

    const paymentRows = payments.length
        ? payments
              .map((payment) => {
                  const typeLabel = resolvePaymentType(payment.type);
                  const statusLabel = resolvePaymentStatus(payment.status);
                  const metadata =
                      payment.metadata && typeof payment.metadata === "object"
                          ? (payment.metadata as Record<string, unknown>)
                          : {};
                  const packId =
                      typeof metadata.packId === "string" ? metadata.packId : null;
                  const caseId =
                      typeof metadata.caseId === "string" ? metadata.caseId : null;
                  const listingIds =
                      typeof metadata.listingIds === "string"
                          ? metadata.listingIds
                                .split(",")
                                .map((entry) => entry.trim())
                                .filter(Boolean)
                          : [];

                  const detailParts: string[] = [];
                  if (payment.vinTokens) {
                      detailParts.push(`+${formatCount(payment.vinTokens)} VinTokens`);
                  }
                  if (payment.premiumDays) {
                      detailParts.push(`${formatCount(payment.premiumDays)} days premium`);
                  }
                  if (listingIds.length) {
                      detailParts.push(`${listingIds.length} asset${listingIds.length === 1 ? "" : "s"}`);
                  }
                  if (packId) {
                      detailParts.push(`Pack: ${packId}`);
                  }
                  const details = detailParts.length ? detailParts.join(" - ") : "-";

                  const link = caseId
                      ? `<a href="/middleman/${escapeHtml(
                            caseId
                        )}">View protected deal</a>`
                      : "";

                  return `
                    <tr>
                        <td>${escapeHtml(typeLabel)}</td>
                        <td>${escapeHtml(formatMoney(payment.amountUsd))}</td>
                        <td>${escapeHtml(formatDate(payment.createdAt))}</td>
                        <td><span class="status-pill" data-status="${escapeHtml(
                            statusLabel
                        )}">${escapeHtml(statusLabel)}</span></td>
                        <td class="table-cell-wrap">
                            <div>${escapeHtml(details)}</div>
                            ${link ? `<div class="subtle" style="margin-top:6px;">${link}</div>` : ""}
                        </td>
                    </tr>
                `;
              })
              .join("")
        : `<tr><td colspan="5" class="table-cell-wrap">No payment records yet.</td></tr>`;

    const purchaseRows = purchases.length
        ? purchases
              .map((purchase) => {
                  const statusLabel = resolveAssetStatus(purchase.status);
                  const listingTitle = purchase.listing?.title ?? "Asset";
                  const sellerName = purchase.sellerId ?? "Seller";
                  const disputeTicket = purchase.disputeTicketId;
                  const disputeAction = disputeTicket
                      ? `<a class="ghost-button" href="/tickets/${escapeHtml(
                            disputeTicket
                        )}">View dispute</a>`
                      : purchase.status === "DISPUTED"
                      ? `<span class="subtle">Dispute open</span>`
                      : purchase.status === "REFUNDED" || purchase.status === "CANCELLED"
                      ? `<span class="subtle">Closed</span>`
                      : `<button class="ghost-button" data-dispute-button data-purchase-id="${escapeHtml(
                            purchase.id
                        )}" data-listing-title="${escapeHtml(
                            listingTitle
                        )}">Request dispute</button>`;

                  return `
                    <tr>
                        <td class="table-cell-wrap">
                            <a href="/marketplace/assets/${encodeURIComponent(
                                purchase.listingId
                            )}">${escapeHtml(listingTitle)}</a>
                            <div class="subtle">Seller: ${escapeHtml(sellerName)}</div>
                        </td>
                        <td>${escapeHtml(formatMoney(purchase.amountUsd))}</td>
                        <td>${escapeHtml(formatDate(purchase.createdAt))}</td>
                        <td><span class="status-pill" data-status="${escapeHtml(
                            statusLabel
                        )}">${escapeHtml(statusLabel)}</span></td>
                        <td class="table-cell-wrap">${disputeAction}</td>
                    </tr>
                `;
              })
              .join("")
        : `<tr><td colspan="5" class="table-cell-wrap">No asset purchases yet.</td></tr>`;

    const salesRows = sales.length
        ? sales
              .map((sale) => {
                  const statusLabel = resolveAssetStatus(sale.status);
                  const listingTitle = sale.listing?.title ?? "Asset";
                  const buyerName = sale.buyerId ?? "Buyer";
                  const disputeTicket = sale.disputeTicketId;

                  return `
                    <tr>
                        <td class="table-cell-wrap">
                            <a href="/marketplace/assets/${encodeURIComponent(
                                sale.listingId
                            )}">${escapeHtml(listingTitle)}</a>
                            <div class="subtle">Buyer: ${escapeHtml(buyerName)}</div>
                        </td>
                        <td>${escapeHtml(formatMoney(sale.amountUsd))}</td>
                        <td>${escapeHtml(formatDate(sale.createdAt))}</td>
                        <td><span class="status-pill" data-status="${escapeHtml(
                            statusLabel
                        )}">${escapeHtml(statusLabel)}</span></td>
                        <td class="table-cell-wrap">
                            ${
                                disputeTicket
                                    ? `<a class="ghost-button" href="/tickets/${escapeHtml(
                                          disputeTicket
                                      )}">Dispute ticket</a>`
                                    : "-"
                            }
                        </td>
                    </tr>
                `;
              })
              .join("")
        : `<tr><td colspan="5" class="table-cell-wrap">No sales recorded yet.</td></tr>`;


    const body = `
        ${renderProfileNavigation("transactions")}
        <section class="hero">
            <div>
                <div class="subtle">Profile</div>
                <h1>Past transactions</h1>
                <p>Track your payments, asset purchases, and marketplace sales in one place.</p>
                <div style="margin-top:12px;display:flex;gap:12px;flex-wrap:wrap;">
                    ${renderButton({ label: "Browse assets", href: "/marketplace/assets", size: "sm" })}
                </div>
            </div>
            <div class="stat-cards">
                <div class="stat-card decorated" style="--decoration-accent:var(--accent-primary);">
                    <strong>${escapeHtml(formatMoney(totalPaymentsUsd))}</strong>
                    <span>Total paid</span>
                </div>
                <div class="stat-card">
                    <strong>${escapeHtml(formatMoney(totalPurchaseUsd))}</strong>
                    <span>Assets purchased</span>
                </div>
                <div class="stat-card">
                    <strong>${escapeHtml(formatMoney(totalSalesUsd))}</strong>
                    <span>Assets sold</span>
                </div>
            </div>
        </section>

        <div class="guild-setup-tabs profile-system-body">
            <div class="guild-panels">
                <div class="guild-setup-panel is-active">
                    <article class="panel">
                        <h2>Payment history</h2>
                        <p class="subtle">Stripe and manual payments appear here after confirmation.</p>
                        <div class="table-wrapper">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Type</th>
                                        <th>Amount</th>
                                        <th>Date</th>
                                        <th>Status</th>
                                        <th>Details</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${paymentRows}
                                </tbody>
                            </table>
                        </div>
                    </article>

                    <article class="panel">
                        <h2>Asset purchases</h2>
                        <p class="subtle">Need help? File a dispute and staff will follow up in tickets.</p>
                        <div class="table-wrapper">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Asset</th>
                                        <th>Amount</th>
                                        <th>Date</th>
                                        <th>Status</th>
                                        <th>Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${purchaseRows}
                                </tbody>
                            </table>
                        </div>
                    </article>

                    <article class="panel">
                        <h2>Asset sales</h2>
                        <p class="subtle">Sales are held for seven days before release.</p>
                        <div class="table-wrapper">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Asset</th>
                                        <th>Amount</th>
                                        <th>Date</th>
                                        <th>Status</th>
                                        <th>Dispute</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${salesRows}
                                </tbody>
                            </table>
                        </div>
                    </article>

                    <article class="panel">
                        <h2>Request payout</h2>
                        <p class="subtle">
                            Payouts require at least $10 and no open disputes. Requests are reviewed by staff after the 7-day hold.
                        </p>
                        <div class="stat-cards">
                            <div class="stat-card">
                                <strong>${escapeHtml(formatMoney(assetBalanceUsd))}</strong>
                                <span>Available balance</span>
                            </div>
                            ${
                                pendingPayout
                                    ? `<div class="stat-card">
                                            <strong>Pending</strong>
                                            <span>Awaiting staff review</span>
                                       </div>`
                                    : ""
                            }
                        </div>
                        <div style="margin-top:12px;display:flex;gap:12px;flex-wrap:wrap;">
                            <button class="apply-button" id="asset-payout-request" ${
                                payoutEligible ? "" : "disabled"
                            }>
                                Request USD payout
                            </button>
                            <button class="ghost-button" id="asset-robux-payout-request" ${
                                robuxPayoutEligible ? "" : "disabled"
                            }>
                                Request Robux payout
                            </button>
                            ${
                                payoutGroupUrl
                                    ? `<a class="ghost-button" href="${escapeHtml(
                                          payoutGroupUrl
                                      )}" target="_blank" rel="noopener">Join Roblox payout group</a>`
                                    : ""
                            }
                        </div>
                        <p class="form-status" id="asset-payout-status" style="display:block;">
                            ${escapeHtml(payoutStatus)}
                        </p>
                        <p class="form-status" id="asset-robux-payout-status" style="display:block;">
                            ${escapeHtml(robuxPayoutStatus)}
                        </p>
                    </article>
                </div>
            </div>
        </div>

        <div class="modal" id="purchase-dispute-modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content">
                <button class="modal-close" type="button">&times;</button>
                <h3>Request a dispute</h3>
                <p class="subtle" id="purchase-dispute-title"></p>
                <form id="purchase-dispute-form">
                    <label class="form-field">
                        <span>Reason</span>
                        <textarea name="reason" rows="4" placeholder="Tell us what went wrong." required></textarea>
                    </label>
                    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
                        <button class="apply-button" type="submit">Send dispute</button>
                        <button class="ghost-button" type="button" id="purchase-dispute-cancel">Cancel</button>
                    </div>
                    <p class="form-status" id="purchase-dispute-status" style="display:none;"></p>
                </form>
            </div>
        </div>

        <script>
            (() => {
                const modal = document.getElementById("purchase-dispute-modal");
                const modalClose = modal?.querySelector(".modal-close");
                const modalBackdrop = modal?.querySelector(".modal-backdrop");
                const modalTitle = document.getElementById("purchase-dispute-title");
                const modalForm = document.getElementById("purchase-dispute-form");
                const modalStatus = document.getElementById("purchase-dispute-status");
                const cancelButton = document.getElementById("purchase-dispute-cancel");
                let activePurchaseId = "";

                const setStatus = (message, tone) => {
                    if (!modalStatus) return;
                    modalStatus.textContent = message || "";
                    modalStatus.style.display = message ? "block" : "none";
                    modalStatus.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                const openModal = (purchaseId, listingTitle) => {
                    activePurchaseId = purchaseId || "";
                    if (modalTitle) {
                        modalTitle.textContent = listingTitle ? "Asset: " + listingTitle : "";
                    }
                    if (modal) {
                        modal.classList.add("active");
                    }
                };

                const closeModal = () => {
                    if (modal) {
                        modal.classList.remove("active");
                    }
                    activePurchaseId = "";
                    if (modalForm) {
                        modalForm.reset();
                    }
                    setStatus("", "info");
                };

                document.querySelectorAll("[data-dispute-button]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        const purchaseId = btn.getAttribute("data-purchase-id") || "";
                        const listingTitle = btn.getAttribute("data-listing-title") || "";
                        if (!purchaseId) return;
                        openModal(purchaseId, listingTitle);
                    });
                });

                modalClose?.addEventListener("click", closeModal);
                cancelButton?.addEventListener("click", closeModal);
                modalBackdrop?.addEventListener("click", closeModal);

                modalForm?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    if (!activePurchaseId) return;
                    setStatus("Submitting dispute...", "info");
                    try {
                        const payload = Object.fromEntries(new FormData(modalForm));
                        payload.purchaseId = activePurchaseId;
                        const response = await fetch("/api/marketplace/assets/report", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result?.success) {
                            throw new Error(result?.error || "Failed to submit dispute.");
                        }
                        setStatus("Dispute sent. Redirecting to your ticket...", "success");
                        setTimeout(() => {
                            window.location.href = "/tickets/" + result.ticketId;
                        }, 1200);
                    } catch (error) {
                        setStatus(error?.message || "Failed to submit dispute.", "error");
                    }
                });

                const payoutButton = document.getElementById("asset-payout-request");
                const robuxPayoutButton = document.getElementById("asset-robux-payout-request");
                const payoutStatus = document.getElementById("asset-payout-status");
                const robuxPayoutStatus = document.getElementById("asset-robux-payout-status");
                const setPayoutStatus = (message, tone, target = payoutStatus) => {
                    if (!target) return;
                    target.textContent = message || "";
                    target.style.display = message ? "block" : "none";
                    target.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                const requestPayout = async ({ method, button, statusNode, pendingText, successText, errorText }) => {
                    if (!button || button.hasAttribute("disabled")) return;
                    button.setAttribute("disabled", "true");
                    setPayoutStatus(pendingText, "info", statusNode);
                    try {
                        const response = await fetch("/api/marketplace/assets/payout", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify({ method }),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result?.success) {
                            throw new Error(result?.error || errorText);
                        }
                        setPayoutStatus(
                            result?.message || successText,
                            "success",
                            statusNode
                        );
                        setTimeout(() => window.location.reload(), 1200);
                    } catch (error) {
                        setPayoutStatus(error?.message || errorText, "error", statusNode);
                        button.removeAttribute("disabled");
                    }
                };

                payoutButton?.addEventListener("click", async () => {
                    await requestPayout({
                        method: "usd",
                        button: payoutButton,
                        statusNode: payoutStatus,
                        pendingText: "Submitting USD payout request...",
                        successText:
                            "USD payout request submitted. Staff will review it soon.",
                        errorText: "Failed to request USD payout.",
                    });
                });

                robuxPayoutButton?.addEventListener("click", async () => {
                    await requestPayout({
                        method: "robux",
                        button: robuxPayoutButton,
                        statusNode: robuxPayoutStatus,
                        pendingText: "Submitting Robux payout request...",
                        successText:
                            "Robux payout request submitted. Staff will review it soon.",
                        errorText: "Failed to request Robux payout.",
                    });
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
