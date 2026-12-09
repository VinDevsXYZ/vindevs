import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadProfileSettingsView } from "@/views/profile/settings";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { sanitizeUserText } from "@/utils/textFilter";
import { renderProfileNavigation } from "@/utils/profileShell";

const escapeHtml = (value: string | number | null | undefined) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const truncateText = (value: string, max = 220) => {
    if (value.length <= max) return value;
    return value.slice(0, Math.max(0, max - 3)) + "...";
};

const formatPurchaseDate = (value: Date | string | null | undefined) => {
    if (!value) return "Unknown date";
    const parsed = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "Unknown date";
    return parsed.toLocaleDateString();
};

const formatAssetStatus = (value: string | null | undefined) => {
    if (!value) return "Pending";
    switch (value) {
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
            return value.replace(/_/g, " ");
    }
};

const signAssetPreview = (url?: string | null) => {
    if (!url) return null;
    if (url.startsWith("/api/media/assets/previews")) {
        return signMediaPath(url);
    }
    return url;
};

const renderInventoryCard = (purchase: {
    amountUsd?: number | null;
    amountVinTokens?: number | null;
    createdAt?: Date | string | null;
    status?: string | null;
    listing?: {
        id: string;
        title: string;
        thumbnailUrl?: string | null;
        licenseTerms?: string | null;
        media?: Array<{ url: string }>;
        watermarkText?: string | null;
        watermarkUrl?: string | null;
        files?: Array<{ id: string; originalName: string }>;
    } | null;
}) => {
    const listing = purchase.listing ?? null;
    const thumbnail = listing
        ? signAssetPreview(listing.thumbnailUrl ?? listing.media?.[0]?.url ?? null)
        : null;
    const priceLabel =
        typeof purchase.amountUsd === "number"
            ? `$${purchase.amountUsd.toFixed(2)}`
            : typeof purchase.amountVinTokens === "number"
            ? `${purchase.amountVinTokens} VinTokens`
            : "Owned";
    const watermark = listing
        ? listing.watermarkUrl
            ? `<div class="asset-card-watermark asset-watermark-image"><img src="${escapeHtml(
                  listing.watermarkUrl
              )}" alt="" /></div>`
            : listing.watermarkText
            ? `<div class="asset-card-watermark">${escapeHtml(listing.watermarkText)}</div>`
            : ""
        : "";
    const purchasedAt = formatPurchaseDate(purchase.createdAt);
    const statusLabel = formatAssetStatus(purchase.status);
    const files = listing?.files ?? [];
    const fileIds = listing ? files.map((file) => file.id).filter(Boolean) : [];
    const fileLinks = listing
        ? files.length
            ? `<ul class="ticket-attachment-list">
                    ${files
                        .map(
                            (file) =>
                                `<li><a href="/api/marketplace/assets/files/${escapeHtml(
                                    file.id
                                )}">${escapeHtml(file.originalName)}</a></li>`
                        )
                        .join("")}
               </ul>`
            : `<p class="subtle" style="margin:0;">No downloadable files listed.</p>`
        : `<p class="subtle" style="margin:0;">Listing removed or unavailable.</p>`;
    const licenseText = listing?.licenseTerms
        ? truncateText(sanitizeUserText(listing.licenseTerms), 240)
        : "No license terms provided.";
    const title = listing
        ? sanitizeUserText(listing.title)
        : "Listing unavailable";
    const downloadAllButton =
        listing && fileIds.length
            ? `<button type="button" class="ghost-button" data-download-all data-file-ids="${escapeHtml(
                  fileIds.join(",")
              )}">Download all</button>`
            : "";
    return `
        <article class="asset-card">
            <div class="asset-card-thumb">
                ${
                    thumbnail
                        ? `<img src="${escapeHtml(thumbnail)}" alt="" />`
                        : `<div class="asset-thumb-fallback">No preview</div>`
                }
                ${watermark}
            </div>
            <div class="asset-card-body">
                <span class="asset-card-eyebrow">Inventory</span>
                <h3>${escapeHtml(title)}</h3>
                <p class="asset-card-price">${escapeHtml(priceLabel)}</p>
                <p class="asset-card-summary">Purchased ${escapeHtml(purchasedAt)}</p>
                <p class="asset-card-summary">Status: ${escapeHtml(statusLabel)}</p>
                <details class="builder-details">
                    <summary>Downloads</summary>
                    ${fileLinks}
                </details>
                <details class="builder-details asset-license-summary">
                    <summary>License summary</summary>
                    <p>${escapeHtml(licenseText)}</p>
                </details>
                <div class="asset-card-actions">
                    ${downloadAllButton}
                    ${
                        listing
                            ? `<a class="ghost-button" href="/marketplace/assets/${encodeURIComponent(
                                  listing.id
                              )}">View asset</a>`
                            : `<span class="subtle">Listing unavailable.</span>`
                    }
                </div>
            </div>
        </article>
    `;
};

export async function GET(req: Request, res: Response) {
    // Reads and both fail-direction defaults live in
    // src/views/profile/settings.ts.
    const view = await loadProfileSettingsView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Profile settings are unavailable.");
    }
    const { shell } = view.envelope;
    const {
        superuser,
        experimentalEnabled,
        familyEnabled,
        inventoryPurchases,
    } = view.envelope.data;

    const inventoryPanel = `
        ${
            inventoryPurchases.length
                ? `<div class="asset-grid">
                        ${inventoryPurchases.map(renderInventoryCard).join("")}
                   </div>`
                : `<div class="asset-empty">No purchased assets yet.</div>`
        }
    `;

    const navSettingsPanel = `
        <article class="panel">
            <h2>Menu preferences</h2>
            <p class="subtle">Control when the menu hides and whether you can move or resize it.</p>
            <div class="toggle-field">
                <input type="checkbox" id="nav-autohide-toggle" />
                <span>Allow the menu to auto-hide when idle</span>
            </div>
            <div class="toggle-field">
                <input type="checkbox" id="nav-instant-toggle" />
                <span>Hide the menu immediately when you stop hovering</span>
            </div>
            <div class="toggle-field">
                <input type="checkbox" id="nav-move-toggle" />
                <span>Allow moving and resizing the menu</span>
            </div>
            <p class="form-status" id="nav-pref-status" style="display:none;"></p>
        </article>
    `;

    const experimentalPanel = `
        <article class="panel">
            <h2>Experimental and beta features</h2>
            <p class="subtle">
                <span class="status-pill" data-status="PendingReview">Beta features</span>
                Enable this to access Beta features onboarding, link-with-developer flows, and experimental marketplace surfaces.
            </p>
            <div class="toggle-field">
                <input type="checkbox" id="experimental-features-toggle" ${
                    experimentalEnabled ? "checked" : ""
                } />
                <span>Enable experimental or Beta features features</span>
            </div>
            <p class="form-status" id="experimental-features-status" style="display:none;"></p>
        </article>
    `;

    const familyTogglePanel = superuser
        ? `
        <article class="panel family-panel">
            <h2>Family module</h2>
            <p class="subtle" id="family-module-note">${
                familyEnabled
                    ? "Family trees are currently enabled for everyone."
                    : "Family trees are currently disabled for everyone."
            }</p>
            <div class="toggle-field">
                <input type="checkbox" id="family-module-toggle" ${
                    familyEnabled ? "checked" : ""
                } />
                <span>Enable family trees across VinDevs</span>
            </div>
            <p class="form-status" id="family-module-status" style="display:none;"></p>
        </article>
        `
        : "";

    const portfolioPanel = `
        <article class="panel">
            <h2>Portfolio and inventory</h2>
            <p class="subtle">Manage your portfolio showcase and download purchased assets.</p>
            <div class="meta-card">
                <span class="subtle">Portfolio builder</span>
                <strong>Update your showcase</strong>
            </div>
            <div style="margin-top:12px;display:flex;gap:12px;flex-wrap:wrap;">
                <a class="ghost-button" href="/portfolios/create">Open builder</a>
                <a class="ghost-button" href="/portfolios">View portfolios</a>
            </div>
            <div class="asset-review-section" style="margin-top:18px;">
                <h3>Inventory</h3>
                ${inventoryPanel}
            </div>
        </article>
    `;

    const verificationGuidePanel = `
        <article class="panel">
            <h2>Onboarding guide</h2>
            <p class="subtle">Need the onboarding DM again? Resend the latest role-based onboarding guide.</p>
            <button type="button" class="ghost-button" id="resend-verification-guide">Resend onboarding guide</button>
            <p class="form-status" id="resend-guide-status" style="display:none;"></p>
        </article>
    `;

    const body = `
        ${renderProfileNavigation("settings")}
        <div class="guild-setup-tabs profile-system-body">
            <div class="guild-panels">
                <div class="guild-setup-panel is-active">
                    ${navSettingsPanel}
                    ${experimentalPanel}
                    <div id="assets">${portfolioPanel}</div>
                    ${verificationGuidePanel}
                    ${familyTogglePanel}
                </div>
            </div>
        </div>
        <script>
            (() => {
                const setStatus = (element, message, tone = "info") => {
                    if (!element) return;
                    element.textContent = message;
                    element.style.display = message ? "block" : "none";
                    element.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                const navAutoToggle = document.getElementById("nav-autohide-toggle");
                const navInstantToggle = document.getElementById("nav-instant-toggle");
                const navMoveToggle = document.getElementById("nav-move-toggle");
                const navPrefStatus = document.getElementById("nav-pref-status");
                const NAV_PREF_KEY = "vindevs-nav-preferences";

                const readNavPrefs = () => {
                    try {
                        const parsed = JSON.parse(localStorage.getItem(NAV_PREF_KEY) || "{}");
                        return parsed && typeof parsed === "object" ? parsed : {};
                    } catch (error) {
                        return {};
                    }
                };
                const writeNavPrefs = (prefs) => {
                    try {
                        localStorage.setItem(NAV_PREF_KEY, JSON.stringify(prefs));
                        return true;
                    } catch (error) {
                        return false;
                    }
                };
                const applyNavPrefs = (prefs) => {
                    if (navAutoToggle) {
                        navAutoToggle.checked = prefs.autoHide !== false;
                    }
                    if (navInstantToggle) {
                        navInstantToggle.checked = prefs.instantHide === true;
                    }
                    if (navMoveToggle) {
                        navMoveToggle.checked = prefs.allowMoveResize !== false;
                    }
                };
                const saveNavPrefs = () => {
                    const prefs = {
                        autoHide: navAutoToggle ? navAutoToggle.checked : true,
                        instantHide: navInstantToggle ? navInstantToggle.checked : false,
                        allowMoveResize: navMoveToggle ? navMoveToggle.checked : true,
                    };
                    const saved = writeNavPrefs(prefs);
                    setStatus(
                        navPrefStatus,
                        saved ? "Menu settings saved." : "Unable to save menu settings.",
                        saved ? "success" : "error"
                    );
                    try {
                        const event = new CustomEvent("vindevs-nav-preferences", {
                            detail: prefs,
                        });
                        window.dispatchEvent(event);
                    } catch (error) {
                        // ignore event failures
                    }
                };

                applyNavPrefs(readNavPrefs());
                if (navAutoToggle) {
                    navAutoToggle.addEventListener("change", saveNavPrefs);
                }
                if (navInstantToggle) {
                    navInstantToggle.addEventListener("change", saveNavPrefs);
                }
                if (navMoveToggle) {
                    navMoveToggle.addEventListener("change", saveNavPrefs);
                }

                const experimentalToggle = document.getElementById(
                    "experimental-features-toggle"
                );
                const experimentalStatus = document.getElementById(
                    "experimental-features-status"
                );
                if (experimentalToggle) {
                    experimentalToggle.addEventListener("change", async () => {
                        const enabled = experimentalToggle.checked;
                        setStatus(
                            experimentalStatus,
                            enabled
                                ? "Enabling experimental features..."
                                : "Disabling experimental features...",
                            "info"
                        );
                        try {
                            const response = await fetch(
                                "/api/profile/experimental",
                                {
                                    method: "POST",
                                    headers: {
                                        "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({ enabled }),
                                }
                            );
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(
                                    payload?.error ||
                                        "Failed to update experimental preference."
                                );
                            }
                            const nextEnabled = payload?.enabled !== false;
                            experimentalToggle.checked = nextEnabled;
                            setStatus(
                                experimentalStatus,
                                nextEnabled
                                    ? "Beta features features enabled. Refresh to see Beta features experiences."
                                    : "Beta features features disabled. Refresh to hide Beta features experiences.",
                                "success"
                            );
                        } catch (error) {
                            experimentalToggle.checked = !enabled;
                            setStatus(
                                experimentalStatus,
                                error && error.message
                                    ? error.message
                                    : "Failed to update experimental preference.",
                                "error"
                            );
                        }
                    });
                }

                const familyToggle = document.getElementById("family-module-toggle");
                const familyStatus = document.getElementById("family-module-status");
                const familyNote = document.getElementById("family-module-note");

                const setFamilyNote = (enabled) => {
                    if (!familyNote) return;
                    familyNote.textContent = enabled
                        ? "Family trees are currently enabled for everyone."
                        : "Family trees are currently disabled for everyone.";
                };

                if (familyToggle) {
                    familyToggle.addEventListener("change", async () => {
                        const enable = familyToggle.checked;
                        setStatus(
                            familyStatus,
                            enable ? "Enabling family module..." : "Disabling family module...",
                            "info"
                        );
                        try {
                            const response = await fetch("/api/family/module", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ enable }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok) {
                                throw new Error(payload?.error || "Failed to update family module.");
                            }
                            familyToggle.checked = Boolean(payload?.enabled);
                            setFamilyNote(Boolean(payload?.enabled));
                            setStatus(
                                familyStatus,
                                payload?.enabled
                                    ? "Family module enabled."
                                    : "Family module disabled.",
                                "success"
                            );
                        } catch (error) {
                            familyToggle.checked = !enable;
                            setStatus(
                                familyStatus,
                                error && error.message
                                    ? error.message
                                    : "Unable to update family module.",
                                "error"
                            );
                        }
                    });
                }

                const resendButton = document.getElementById("resend-verification-guide");
                const resendStatus = document.getElementById("resend-guide-status");
                if (resendButton) {
                    resendButton.addEventListener("click", async () => {
                        setStatus(resendStatus, "Sending guide...", "info");
                        resendButton.disabled = true;
                        try {
                            const response = await fetch("/api/profile/verification-guide", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error || "Unable to send guide.");
                            }
                            setStatus(resendStatus, "Guide sent! Check your DMs.", "success");
                        } catch (error) {
                            setStatus(
                                resendStatus,
                                error && error.message ? error.message : "Unable to send guide.",
                                "error"
                            );
                        } finally {
                            resendButton.disabled = false;
                        }
                    });
                }

                document.querySelectorAll("[data-download-all]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        if (!(button instanceof HTMLButtonElement)) return;
                        const ids = button.getAttribute("data-file-ids") || "";
                        const fileIds = ids.split(",").map((value) => value.trim()).filter(Boolean);
                        if (!fileIds.length) return;
                        const original = button.textContent || "Download all";
                        button.textContent = "Downloading...";
                        button.disabled = true;
                        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                        for (const id of fileIds) {
                            const link = document.createElement("a");
                            link.href = "/api/marketplace/assets/files/" + encodeURIComponent(id);
                            link.download = "";
                            document.body.appendChild(link);
                            link.click();
                            link.remove();
                            await wait(350);
                        }
                        button.textContent = original;
                        button.disabled = false;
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
