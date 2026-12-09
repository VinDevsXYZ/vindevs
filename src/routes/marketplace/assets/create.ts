import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadAssetCreate } from "@/views/marketplace/assets/create";
import { respondMarketplaceNonView } from "../_gate";
import { escapeHtml, renderPage } from "@utils/render";
import {
    getAllowedAssetFileExtensions,
    getAllowedAssetPreviewExtensions,
    getAssetPreviewLimitBytes,
} from "@/services/AssetMarketplaceService/storage";
import { UI_ICONS } from "@/utils/streamlineIcons";
import { ASSET_MARKET_VERSION } from "./_cards";

const safeJson = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

const toMegabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

export async function GET(req: Request, res: Response) {
    // Reads, the gate order and the owner-scoped listing lookup live in
    // src/views/marketplace/assets/create.ts.
    const result = await loadAssetCreate(buildViewContext(req));
    if (
        respondMarketplaceNonView(
            result,
            req,
            res,
            "/marketplace/assets/create",
        )
    ) {
        return;
    }
    if (result.kind !== "view") return;
    const {
        state,
        mute,
        premiumActive,
        sellerFeePercent,
        baseSizeBytes: baseBytes,
        allowedFileExtensions,
        ownedDecorations,
        previewDecoration,
        selectedDecorationId,
        editableListing: editableListingModel,
    } = result.envelope.data;
    const { shell } = result.envelope;
    const sessionUser = shell.sessionUser;
    const showStaffNav = Boolean(shell.showStaffNav);

    if (state === "verify-roblox") {
        const body = `
            <section class="hero">
                <div>
                    <div class="subtle">Marketplace Assets</div>
                    <h1>Verify first</h1>
                    <p>Link your Roblox account before selling assets.</p>
                    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:20px;">
                        <a class="apply-button" href="/verify">Open verification</a>
                        <a class="ghost-button" href="/verify" target="_blank" rel="noopener">Open onboarding guide</a>
                    </div>
                </div>
            </section>
        `;

        return res.send(
            renderPage({
                title: "Create Asset Listing",
                body,
                navActive: "/marketplace",
                sessionUser,
                showStaffNav,
            })
        );
    }

    if (state === "muted") {
        const body = `
            <section class="hero">
                <div>
                    <div class="subtle">Marketplace Assets</div>
                    <h1>Marketplace publishing muted</h1>
                    <p>
                        Your marketplace access is paused until ${escapeHtml(
                            mute?.until
                                ? new Date(mute.until).toLocaleString()
                                : "further notice"
                        )}.
                        ${mute?.reason ? `Reason: ${escapeHtml(mute.reason)}` : ""}
                    </p>
                    <div style="margin-top:20px;">
                        <a class="ghost-button" href="/marketplace">Back to marketplace</a>
                    </div>
                </div>
            </section>
        `;

        return res.send(
            renderPage({
                title: "Create Asset Listing",
                body,
                navActive: "/marketplace",
                sessionUser,
                showStaffNav,
            })
        );
    }

    if (state === "accept-terms") {
        const body = `
            <link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
            <section class="hero">
                <div>
                    <div class="subtle">Marketplace Assets</div>
                    <h1>Agree to the rules</h1>
                    <p>Review the marketplace rules before publishing assets.</p>
                    <div class="builder-card" style="margin-top:24px;">
                        <header class="builder-card-header">
                            <h2>Quick checklist</h2>
                            <p>Keep the asset marketplace safe and trusted.</p>
                        </header>
                        <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:10px;font-size:0.95rem;color:var(--text-primary);">
                            <li>Only upload assets you own or have explicit permission to sell.</li>
                            <li>Include preview images or a model preview for staff review.</li>
                            <li>All collaborators must consent to the sale.</li>
                            <li>Payouts are held for 7 days to protect buyers.</li>
                        </ul>
                    </div>
                    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:24px;">
                        <a class="ghost-button" href="/legal/terms#marketplace" target="_blank" rel="noopener">Read full terms</a>
                        <button type="button" class="apply-button" id="marketplace-accept-button">I agree & Continue</button>
                    </div>
                    <p id="marketplace-accept-status" class="form-status" style="display:none;margin-top:12px;"></p>
                </div>
            </section>
            <script>
                document.addEventListener("DOMContentLoaded", () => {
                    const button = document.getElementById("marketplace-accept-button");
                    const status = document.getElementById("marketplace-accept-status");
                    if (!button) return;

                    button.addEventListener("click", async () => {
                        const originalLabel = button.textContent;
                        button.disabled = true;
                        button.textContent = "Saving...";
                        if (status) {
                            status.style.display = "none";
                        }

                        try {
                            const response = await fetch("/api/marketplace/terms", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                            });

                            if (!response.ok) {
                                const payload = await response.json().catch(() => null);
                                throw new Error(payload?.error ?? "Failed to record acceptance.");
                            }

                            window.location.reload();
                        } catch (error) {
                            if (status) {
                                status.textContent = error?.message ?? "Failed to record acceptance. Please try again.";
                                status.style.display = "block";
                                status.setAttribute("data-state", "error");
                            }
                            button.disabled = false;
                            button.textContent = originalLabel ?? "I agree & Continue";
                        }
                    });
                });
            </script>
        `;

        return res.send(
            renderPage({
                title: "Create Asset Listing",
                body,
                navActive: "/marketplace",
                sessionUser,
                showStaffNav,
            })
        );
    }

    if (state === "listing-not-found") {
        return res.status(404).send(
            renderPage({
                ...shell,
                body: `
                    <section class="panel">
                        <h2>Asset listing not found</h2>
                        <p class="subtle">This listing is unavailable or you do not own it.</p>
                        <a class="ghost-button" href="/marketplace/assets">Return to assets</a>
                    </section>
                `,
            })
        );
    }

    const baseSizeLabel = `${toMegabytes(baseBytes)} MB`;
    const allowedFileAccept = allowedFileExtensions.join(",");
    const allowedFileLabel = allowedFileExtensions.join(", ");
    const previewDecorationStyle = previewDecoration
        ? ` style="--decoration-accent:${escapeHtml(
              previewDecoration.accent,
          )};--decoration-bg:${escapeHtml(previewDecoration.background)}"`
        : "";
    const ownedDecorationsPayload = safeJson(ownedDecorations);
    const editableListingPayload = editableListingModel
        ? safeJson(editableListingModel)
        : "null";
    // Payload the client uses to mount the *real* animated decoration shader
    // (the same effect rendered in the currency shop and the site-wide Theme
    // Mode background), so the live preview never lies about what the listing
    // will actually look like.
    const previewDecorationPayload = previewDecoration
        ? safeJson(previewDecoration)
        : "null";

    const kindOptions = [
        { value: "models", label: "Models" },
        { value: "scripts", label: "Scripts" },
        { value: "ui", label: "UI kit" },
        { value: "builds", label: "Build" },
        { value: "audio", label: "Audio" },
        { value: "other", label: "Other" },
    ];
    const kindChips = kindOptions
        .map(
            (opt, index) =>
                `<button type="button" class="wiz-chip${
                    index === 0 ? " is-on" : ""
                }" data-kind-chip="${opt.value}" role="radio" aria-checked="${
                    index === 0 ? "true" : "false"
                }">${opt.label}</button>`
        )
        .join("");

    const body = `
        <link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
        <div class="wizx-layout">
        <section class="sell-wizard-shell">
            <form id="asset-create-form" class="sell-wizard" novalidate>
                <input type="hidden" name="listingId" value="${escapeHtml(
                    String(editableListingModel?.listingId ?? "")
                )}" />
                ${
                    editableListingModel?.status === "APPROVED"
                        ? `
                <div class="draft-banner" style="display:flex;">
                    <div>
                        <strong>Approved asset edit</strong>
                        <p class="subtle">Saving changes removes the current public version and returns this asset to the staff approval queue.</p>
                    </div>
                </div>
                `
                        : ""
                }
                <div class="sell-wizard-topbar">
                    <a class="vd-iconbtn sell-wizard-exit" href="/marketplace/assets" aria-label="Back to Assets" data-vd-tip="Back to Assets">${UI_ICONS.chevronLeft}</a>
                    <div class="sell-wizard-progress" aria-hidden="true">
                        <span class="sell-wizard-progress__fill" id="wizProgress"></span>
                    </div>
                    <span class="sell-wizard-count" id="wizCount">1 / 9</span>
                </div>

                <div class="sell-wizard-stage" id="wizStage">
                    <section class="wiz-step is-active" data-step="0" data-kind="text">
                        <span class="wiz-eyebrow">${editableListingModel ? "Edit asset" : "Sell an asset"}</span>
                        <h1 class="wiz-question">What&rsquo;s the title?</h1>
                        <p class="wiz-help">A short, clear name &mdash; the first thing buyers read.</p>
                        <input class="wiz-field" id="w-title" name="title" maxlength="80" autocomplete="off" placeholder="Stylized sci-fi hangar kit" data-min="4" />
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>Buyers scan titles in under a second. <strong>Lead with what it is:</strong> &ldquo;Sci-fi hangar kit&rdquo; beats &ldquo;Amazing detailed build&rdquo;.</span></p>
                        <p class="wiz-error" data-error hidden></p>
                    </section>

                    <section class="wiz-step" data-step="1" data-kind="text" hidden>
                        <span class="wiz-eyebrow">Step 2 of 9</span>
                        <h1 class="wiz-question">Give it a one-line pitch</h1>
                        <p class="wiz-help">Optional, but it sells the value at a glance.</p>
                        <input class="wiz-field" id="w-short" name="shortDescription" maxlength="120" autocomplete="off" placeholder="Modular, Roblox-ready, drag-and-drop" />
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>This line rides your card in search results. <strong>A pitch gives buyers a reason to click.</strong> Watch it land in the preview.</span></p>
                        <p class="wiz-error" data-error hidden></p>
                    </section>

                    <section class="wiz-step" data-step="2" data-kind="textarea" hidden>
                        <span class="wiz-eyebrow">Step 3 of 9</span>
                        <h1 class="wiz-question">Describe what you&rsquo;re selling</h1>
                        <p class="wiz-help">What it is, the intended use, why it&rsquo;s worth it. 20+ characters.</p>
                        <textarea class="wiz-field wiz-field--area" id="w-description" name="description" rows="5" data-min="20" placeholder="A modular sci-fi hangar kit with Roblox-ready doors, lighting presets, props, collision setup, and clear import instructions."></textarea>
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>Answer three questions: what is it, what&rsquo;s inside, why yours. <strong>Clear descriptions cut refund requests.</strong></span></p>
                        <p class="wiz-error" data-error hidden></p>
                    </section>

                    <section class="wiz-step" data-step="3" data-kind="textarea" hidden>
                        <span class="wiz-eyebrow">Step 4 of 9</span>
                        <h1 class="wiz-question">What&rsquo;s included?</h1>
                        <p class="wiz-help">List the files, variants, and extras the buyer receives.</p>
                        <textarea class="wiz-field wiz-field--area" id="w-included" name="includedItems" rows="4" data-min="10" placeholder="1 hangar .rbxm, 4 door variants, lighting preset, 12 props"></textarea>
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>An exact contents list is <strong>your best defense in a dispute</strong>: buyers see precisely what they paid for.</span></p>
                        <p class="wiz-error" data-error hidden></p>
                    </section>

                    <section class="wiz-step" data-step="4" data-kind="textarea" hidden>
                        <span class="wiz-eyebrow">Step 5 of 9</span>
                        <h1 class="wiz-question">How do buyers set it up?</h1>
                        <p class="wiz-help">Clear import and installation instructions.</p>
                        <textarea class="wiz-field wiz-field--area" id="w-import" name="importInstructions" rows="4" data-min="10" placeholder="Import the .rbxm into Roblox Studio, drag the model into Workspace, then run the included setup script."></textarea>
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>Painless setup earns good reviews. <strong>Clear setup steps prevent the most common review complaints.</strong></span></p>
                        <p class="wiz-error" data-error hidden></p>
                    </section>

                    <section class="wiz-step" data-step="5" data-kind="price" hidden>
                        <span class="wiz-eyebrow">Step 6 of 9</span>
                        <h1 class="wiz-question">Set your price</h1>
                        <p class="wiz-help">USD. Funds are held 7 days; your seller fee is ${sellerFeePercent}%${
                            premiumActive ? " (Premium)" : ""
                        }.</p>
                        <div class="wiz-price-row">
                            <label class="wiz-money u-stack-6"><span>Price (USD)</span><input id="w-price" name="priceUsd" inputmode="decimal" autocomplete="off" placeholder="24.00" /></label>
                            <label class="wiz-money u-stack-6"><span>Compare at &middot; optional</span><input id="w-compare" name="compareAtUsd" inputmode="decimal" autocomplete="off" placeholder="35.00" /></label>
                        </div>
                        <div class="wiz-kind">
                            <span class="wiz-kind__label">Kind</span>
                            <div class="wiz-chipset u-row-8" id="w-kind-set" role="radiogroup" aria-label="Asset kind">
                                ${kindChips}
                            </div>
                            <input type="hidden" id="w-category" name="category" value="models" />
                        </div>
                        <p class="wiz-payout">Estimated payout <strong id="w-payout">$0.00</strong></p>
                        <p class="wizx-price-hint" id="wizx-price-hint" hidden></p>
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>A compare-at price shows buyers the deal on your card. <strong>Your payout updates live</strong> as you type.</span></p>
                        <p class="wiz-error" data-error hidden></p>
                    </section>

                    <section class="wiz-step" data-step="6" data-kind="upload" hidden>
                        <span class="wiz-eyebrow">Step 7 of 9</span>
                        <h1 class="wiz-question">Upload your files</h1>
                        <p class="wiz-help">Buyers download these. Add at least one preview image too.</p>
                        <div class="wiz-drops">
                            <button type="button" class="wiz-drop" id="w-files-drop">
                                <span class="wiz-drop__icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 16V5m0 0 4.5 4.5M12 5 7.5 9.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 19h14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>
                                <strong>Asset files</strong>
                                <span class="wiz-drop__count" id="w-files-count">No files yet</span>
                                <em>${escapeHtml(allowedFileLabel)} &middot; base ${escapeHtml(baseSizeLabel)}</em>
                            </button>
                            <button type="button" class="wiz-drop" id="w-previews-drop">
                                <span class="wiz-drop__icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="10.2" r="1.5" stroke="currentColor" stroke-width="1.7"/><path d="m5 17 4.5-4.5 3 3L16 12l3 3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
                                <strong>Preview images</strong>
                                <span class="wiz-drop__count" id="w-previews-count">No previews yet</span>
                                <em>PNG / JPG / WEBP / GIF</em>
                            </button>
                        </div>
                        <div class="wiz-uploadlists">
                            <div id="w-file-list" class="wiz-uploadlist"></div>
                            <div id="w-preview-list" class="wiz-uploadlist"></div>
                        </div>
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>Your first preview becomes the thumbnail: <strong>it sells the click</strong>. Three or more previews build the trust to buy.</span></p>
                        <div class="wiz-upload-status" id="w-upload-status"></div>
                        <input id="asset-file-input" class="asset-hidden-file-input" type="file" multiple accept="${escapeHtml(
                            allowedFileAccept
                        )}" />
                        <input id="asset-preview-file" class="asset-hidden-file-input" type="file" accept="image/*" multiple />
                        <p class="wiz-error" data-error hidden></p>
                    </section>

                    <section class="wiz-step" data-step="7" data-kind="style" hidden>
                        <span class="wiz-eyebrow">Step 8 of 9</span>
                        <h1 class="wiz-question">Pick a style</h1>
                        <p class="wiz-help">Give your listing a live animated look. Optional &mdash; styles you own appear here.</p>
                        <p class="wiz-why"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>A styled listing stands out on the shelves. <strong>Subtle motion draws the eye</strong> without shouting.</span></p>
                        <div class="wiz-styles" id="w-styles"></div>
                        <input type="hidden" id="w-decoration" name="listingDecoration" value="${escapeHtml(
                            selectedDecorationId
                        )}" />
                    </section>

                    <section class="wiz-step" data-step="8" data-kind="review" hidden>
                        <span class="wiz-eyebrow">Almost done</span>
                        <h1 class="wiz-question">Here&rsquo;s how it&rsquo;ll look</h1>
                        <p class="wiz-help">Review your listing, tweak the optional details, then submit for staff review.</p>
                        <div class="wiz-review">
                            <div class="wiz-review__preview">
                                <div class="asset-preview-card decorated" id="asset-preview-card" data-pv-card data-preview="" style="--decoration-accent:${escapeHtml(
                                    previewDecoration ? previewDecoration.accent : "#5fe3c5"
                                )}">
                                    <div class="asset-preview-media">
                                        <div class="asset-deco-layer" id="asset-deco-layer" data-pv-deco aria-hidden="true"></div>
                                        <div class="asset-preview-thumb" id="asset-preview-thumb" data-pv-thumb><span>Add a preview</span></div>
                                        <span class="asset-preview-live" id="asset-preview-live" data-pv-live>Preview</span>
                                    </div>
                                    <div class="asset-preview-body">
                                        <span class="asset-preview-kicker">Marketplace listing</span>
                                        <h3 id="asset-preview-title" data-pv-title>Asset title</h3>
                                        <div class="asset-preview-meta">
                                            <span class="asset-preview-price" id="asset-preview-price" data-pv-price>Price</span>
                                            <span class="asset-preview-seller">By you</span>
                                        </div>
                                        <p class="asset-preview-summary" id="asset-preview-summary" data-pv-summary>Summary</p>
                                    </div>
                                </div>
                            </div>
                            <div class="wiz-review__facts u-stack-8">
                                <div class="wiz-fact"><span>Seller fee</span><strong>${sellerFeePercent}%${
                                    premiumActive ? " Premium" : " standard"
                                }</strong></div>
                                <div class="wiz-fact"><span>Estimated payout</span><strong id="w-review-payout">$0.00</strong></div>
                                <div class="wiz-fact"><span>Hold release</span><strong id="w-review-hold">7 days after purchase</strong></div>
                                <div class="wiz-fact"><span>Files &amp; previews</span><strong id="w-review-uploads">0 files &middot; 0 previews</strong></div>
                                <div class="wizx-launch" id="wizx-launch">
                                    <h3>Launch checklist</h3>
                                    <ul id="wizx-launch-list"></ul>
                                </div>
                            </div>
                        </div>
                        <div class="wiz-facts">
                            <div class="wiz-facts__head">
                                <span>Buyer facts</span>
                                <small>These render on the product page for every buyer.</small>
                            </div>
                            <div class="wiz-advanced__grid">
                                <label class="wiz-mini"><span>Version</span><input name="version" placeholder="1.0.0" /></label>
                                <label class="wiz-mini"><span>Compatibility</span><input name="compatibility" placeholder="Supported platforms or engine versions" /></label>
                                <label class="wiz-mini wiz-mini--wide"><span>Usage license</span><input name="licenseTerms" placeholder="Usage rights, redistribution policy, restrictions" /></label>
                            </div>
                        </div>
                        <details class="wiz-advanced">
                            <summary>
                                <span>Optional details</span>
                                <small>Tags, SKU, requirements, watermark, contributors.</small>
                            </summary>
                            <div class="wiz-advanced__grid">
                                <label class="wiz-mini"><span>Tags</span><input name="tags" placeholder="sci-fi, modular, lighting" /></label>
                                <label class="wiz-mini"><span>Asset type</span>
                                    <select name="assetType" data-select-panel>
                                        <option value="">Select type</option>
                                        <option value="rbxm">RBXM</option>
                                        <option value="rbxl">RBXL</option>
                                        <option value="model">3D Model</option>
                                        <option value="pack">Asset Pack</option>
                                    </select>
                                </label>
                                <label class="wiz-mini"><span>SKU</span><input name="sku" placeholder="SKY-HANGAR-01" /></label>
                                <label class="wiz-mini wiz-mini--wide"><span>Requirements</span><input name="requirements" placeholder="Plugins or dependencies" /></label>
                                <label class="wiz-mini"><span>Thumbnail URL</span><input name="thumbnailUrl" placeholder="https://" /></label>
                                <label class="wiz-mini"><span>Preview model URL</span><input name="previewModelUrl" placeholder="https:// (GLB/GLTF)" /></label>
                                <label class="wiz-mini"><span>Watermark text</span><input name="watermarkText" placeholder="Your studio name" /></label>
                                <label class="wiz-mini"><span>Watermark image URL</span><input name="watermarkUrl" placeholder="https://" /></label>
                                <label class="wiz-mini wiz-mini--wide"><span>Contributors</span><input name="contributors" placeholder="partner1, partner2" /></label>
                                <label class="wiz-mini wiz-mini--wide"><span>Contributor consent</span><input name="consentStatement" placeholder="Confirm all collaborators consent to this sale." /></label>
                            </div>
                        </details>
                    </section>
                </div>

                <footer class="sell-wizard-nav">
                    <button type="button" class="wiz-nav-btn wiz-nav-btn--ghost" id="wizBack" hidden>Back</button>
                    <div class="sell-wizard-dots" id="wizDots" aria-hidden="true"></div>
                    <button type="button" class="wiz-nav-btn wiz-nav-btn--primary" id="wizNext">Continue</button>
                    <button type="submit" class="wiz-nav-btn wiz-nav-btn--primary" id="wizSubmit" hidden>${editableListingModel ? "Save & resubmit" : "Submit for review"}</button>
                </footer>
                <p class="form-status" id="asset-create-status" hidden></p>
            </form>
        </section>

        <aside class="wizx-showcase">
            <span class="wizx-showcase__label"><span class="wizx-live">Live preview</span></span>
            <div class="asset-preview-card" data-pv-card${previewDecorationStyle}>
                <div class="asset-preview-media">
                    <div class="asset-deco-layer" data-pv-deco aria-hidden="true"></div>
                    <div class="asset-preview-thumb" data-pv-thumb><span>Add a preview</span></div>
                    <span class="asset-preview-live" data-pv-live>Preview</span>
                </div>
                <div class="asset-preview-body">
                    <span class="asset-preview-kicker">Marketplace listing</span>
                    <h3 data-pv-title>Asset title</h3>
                    <div class="asset-preview-meta">
                        <span class="asset-preview-price" data-pv-price>Price</span>
                        <span class="asset-preview-seller">By you</span>
                    </div>
                    <p class="asset-preview-summary" data-pv-summary>Your one-line pitch shows here.</p>
                </div>
            </div>
            <div class="wizx-quality">
                <div class="wizx-quality__head">
                    <span>Listing strength</span>
                    <strong id="wizx-quality-label">0%</strong>
                </div>
                <div class="wizx-quality__track"><span class="wizx-quality__fill" id="wizx-quality-fill"></span></div>
                <p class="wizx-quality__hint" id="wizx-quality-hint">Start with a clear title. This card is exactly what buyers will see.</p>
            </div>
        </aside>
        </div>

        <script>
            (() => {
                const ALLOWED_ASSET_EXTENSIONS = ${safeJson(getAllowedAssetFileExtensions())};
                const ALLOWED_PREVIEW_EXTENSIONS = ${safeJson(getAllowedAssetPreviewExtensions())};
                const MAX_PREVIEW_BYTES = ${getAssetPreviewLimitBytes()};
                const OWNED_DECORATIONS = ${ownedDecorationsPayload};
                const DEFAULT_DECORATION = ${previewDecorationPayload};
                const EDITABLE_LISTING = ${editableListingPayload};
                const FEE_PERCENT = ${sellerFeePercent};
                const TOTAL_STEPS = 9;

                const getVinFX = () =>
                    window.VinDecoFX || {
                        mountIn: function () {},
                        disposeIn: function () {},
                        buildLayers: function () { return ""; },
                    };

                const form = document.getElementById("asset-create-form");
                const stage = document.getElementById("wizStage");
                const steps = Array.from(stage.querySelectorAll(".wiz-step"));
                const progress = document.getElementById("wizProgress");
                const countEl = document.getElementById("wizCount");
                const dotsEl = document.getElementById("wizDots");
                const backBtn = document.getElementById("wizBack");
                const nextBtn = document.getElementById("wizNext");
                const submitBtn = document.getElementById("wizSubmit");
                const statusEl = document.getElementById("asset-create-status");

                const fileInput = document.getElementById("asset-file-input");
                const previewInput = document.getElementById("asset-preview-file");
                const filesDrop = document.getElementById("w-files-drop");
                const previewsDrop = document.getElementById("w-previews-drop");
                const filesCount = document.getElementById("w-files-count");
                const previewsCount = document.getElementById("w-previews-count");
                const fileListEl = document.getElementById("w-file-list");
                const previewListEl = document.getElementById("w-preview-list");
                const uploadStatus = document.getElementById("w-upload-status");

                const priceInput = document.getElementById("w-price");
                const payoutEl = document.getElementById("w-payout");
                const categoryInput = document.getElementById("w-category");
                const decorationInput = document.getElementById("w-decoration");
                const stylesEl = document.getElementById("w-styles");

                const escapeHtml = (value) =>
                    String(value == null ? "" : value)
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");
                const formatBytes = (bytes) => {
                    if (!Number.isFinite(bytes) || bytes <= 0) return "Unknown size";
                    const mb = bytes / 1024 / 1024;
                    if (mb < 1024) return mb.toFixed(1) + " MB";
                    return (mb / 1024).toFixed(2) + " GB";
                };

                const state = {
                    media: EDITABLE_LISTING && Array.isArray(EDITABLE_LISTING.media) ? EDITABLE_LISTING.media : [],
                    files: EDITABLE_LISTING && Array.isArray(EDITABLE_LISTING.files) ? EDITABLE_LISTING.files : [],
                    step: 0,
                };

                // ---------- decoration helpers ----------
                const decoById = (id) =>
                    OWNED_DECORATIONS.find((d) => d.id === id) || null;
                const mountDeco = (layer, pack) => {
                    if (!layer) return;
                    const VinFX = getVinFX();
                    VinFX.disposeIn(layer);
                    layer.innerHTML = "";
                    layer.style.background = pack && pack.background ? pack.background : "";
                    if (pack && pack.preview) {
                        const markup = VinFX.buildLayers(pack);
                        if (markup) {
                            layer.innerHTML = markup;
                            VinFX.mountIn(layer);
                        }
                    }
                };

                let stylesBuilt = false;
                const buildStyles = () => {
                    if (stylesBuilt) return;
                    stylesBuilt = true;
                    const opts = [{ id: "", label: "No style", preview: null }].concat(
                        OWNED_DECORATIONS
                    );
                    stylesEl.innerHTML = opts
                        .map((d) => {
                            const sel = (decorationInput.value || "") === d.id;
                            return (
                                '<button type="button" class="wiz-style' +
                                (sel ? " is-on" : "") +
                                '" data-style-id="' +
                                escapeHtml(d.id) +
                                '" style="--decoration-accent:' +
                                escapeHtml(d.accent || "#5fe3c5") +
                                '">' +
                                '<span class="wiz-style__stage" data-style-stage="' +
                                escapeHtml(d.id) +
                                '"></span>' +
                                '<span class="wiz-style__name">' +
                                escapeHtml(d.label) +
                                "</span>" +
                                "</button>"
                            );
                        })
                        .join("");
                    OWNED_DECORATIONS.forEach((d) => {
                        const stageEl = stylesEl.querySelector(
                            '[data-style-stage="' + (window.CSS && CSS.escape ? CSS.escape(d.id) : d.id) + '"]'
                        );
                        mountDeco(stageEl, d);
                    });
                };

                stylesEl.addEventListener("click", (event) => {
                    const btn = event.target.closest("[data-style-id]");
                    if (!btn) return;
                    const id = btn.getAttribute("data-style-id") || "";
                    decorationInput.value = id;
                    stylesEl
                        .querySelectorAll(".wiz-style")
                        .forEach((el) => el.classList.toggle("is-on", el === btn));
                    renderPreviewCards();
                });

                // ---------- upload (reused, robust) ----------
                const normalizeExtension = (name) => {
                    if (!name) return "";
                    const parts = name.split(".");
                    if (parts.length < 2) return "";
                    return "." + parts.pop().toLowerCase();
                };
                // Status colors come from asset-market.css via data-state, so
                // the palette lives with the design tokens.
                const setUploadStatus = (message, tone) => {
                    if (!uploadStatus) return;
                    uploadStatus.textContent = message || "";
                    uploadStatus.style.display = message ? "block" : "none";
                    uploadStatus.setAttribute("data-state", tone || "info");
                };
                const renderUploads = () => {
                    if (filesCount)
                        filesCount.textContent = state.files.length
                            ? state.files.length + " file" + (state.files.length === 1 ? "" : "s") + " added"
                            : "No files yet";
                    if (previewsCount)
                        previewsCount.textContent = state.media.length
                            ? state.media.length + " preview" + (state.media.length === 1 ? "" : "s") + " added"
                            : "No previews yet";
                    if (filesDrop) filesDrop.classList.toggle("is-filled", state.files.length > 0);
                    if (previewsDrop) previewsDrop.classList.toggle("is-filled", state.media.length > 0);
                    if (fileListEl)
                        fileListEl.innerHTML = state.files
                            .map((item, index) => {
                                const oversize = Number(item.oversizeFeeUsd);
                                const tag = oversize ? "Oversize $" + oversize.toFixed(2) : formatBytes(Number(item.size));
                                return (
                                    '<div class="wiz-chiprow"><span>' +
                                    escapeHtml(item.originalName || "Asset file") +
                                    '</span><em>' + escapeHtml(tag) + '</em>' +
                                    '<button type="button" class="wiz-chiprow__x" data-file-remove="' +
                                    index + '" aria-label="Remove file" data-vd-tip="Remove">&times;</button></div>'
                                );
                            })
                            .join("");
                    if (previewListEl)
                        previewListEl.innerHTML = state.media
                            .map((item, index) =>
                                '<div class="wiz-chiprow"><span>' +
                                escapeHtml(item.originalName || "Preview") +
                                '</span>' +
                                '<button type="button" class="wiz-chiprow__x" data-preview-remove="' +
                                index + '" aria-label="Remove preview" data-vd-tip="Remove">&times;</button></div>'
                            )
                            .join("");
                    // Uploads change the preview card and the strength meter.
                    renderPreviewCards();
                    renderQuality();
                };
                const uploadBinary = ({ url, file, headers, onProgress }) =>
                    new Promise((resolve, reject) => {
                        const xhr = new XMLHttpRequest();
                        xhr.open("POST", url);
                        Object.entries(headers || {}).forEach(([key, value]) => {
                            if (value) xhr.setRequestHeader(key, value);
                        });
                        xhr.timeout = 120000;
                        xhr.upload.onprogress = (event) => {
                            if (event.lengthComputable && typeof onProgress === "function") {
                                onProgress(Math.round((event.loaded / event.total) * 100));
                            }
                        };
                        xhr.onload = () => {
                            try {
                                const payload = JSON.parse(xhr.responseText || "{}");
                                if (xhr.status >= 200 && xhr.status < 300) resolve(payload);
                                else reject(new Error(payload && payload.error ? payload.error : "Upload failed."));
                            } catch (err) {
                                reject(new Error("Upload failed."));
                            }
                        };
                        xhr.onerror = () => reject(new Error("Upload failed."));
                        xhr.ontimeout = () => reject(new Error("Upload timed out."));
                        xhr.send(file);
                    });
                const uploadPreview = async (file) => {
                    if (!file) return;
                    const ext = normalizeExtension(file.name);
                    if (!ALLOWED_PREVIEW_EXTENSIONS.includes(ext)) {
                        setUploadStatus("Unsupported preview format.", "error");
                        return;
                    }
                    if (file.size > MAX_PREVIEW_BYTES) {
                        setUploadStatus("Preview exceeds size limit.", "error");
                        return;
                    }
                    setUploadStatus("Uploading preview...", "info");
                    try {
                        const payload = await uploadBinary({
                            url: "/api/marketplace/assets/preview?filename=" + encodeURIComponent(file.name),
                            file,
                            headers: { "X-Asset-Preview-Name": file.name },
                            onProgress: (percent) => setUploadStatus("Uploading preview... " + percent + "%", "info"),
                        });
                        if (!payload || !payload.success || !payload.file || !payload.file.url) {
                            throw new Error(payload && payload.error ? payload.error : "Preview upload failed.");
                        }
                        state.media.push({
                            url: payload.file.path || payload.file.url,
                            displayUrl: payload.file.url,
                            path: payload.file.path || payload.file.url,
                            originalName: payload.file.originalName,
                        });
                        renderUploads();
                        setUploadStatus("Preview uploaded.", "success");
                    } catch (error) {
                        setUploadStatus(error && error.message ? error.message : "Preview upload failed.", "error");
                    }
                };
                const uploadAssetFile = async (file) => {
                    if (!file) return;
                    const ext = normalizeExtension(file.name);
                    if (!ALLOWED_ASSET_EXTENSIONS.includes(ext)) {
                        setUploadStatus("Unsupported file type.", "error");
                        return;
                    }
                    setUploadStatus("Uploading asset...", "info");
                    try {
                        const payload = await uploadBinary({
                            url: "/api/marketplace/assets/upload?filename=" + encodeURIComponent(file.name),
                            file,
                            headers: {
                                "X-Asset-Original-Name": file.name,
                                "X-Asset-Size": String(file.size || 0),
                            },
                            onProgress: (percent) => setUploadStatus("Uploading asset... " + percent + "%", "info"),
                        });
                        if (!payload || !payload.success || !payload.file || !payload.file.storagePath) {
                            throw new Error(payload && payload.error ? payload.error : "Asset upload failed.");
                        }
                        state.files.push(payload.file);
                        renderUploads();
                        const oversizeFee = payload.file.oversizeFeeUsd;
                        setUploadStatus(
                            oversizeFee ? "Uploaded (oversize fee $" + oversizeFee + ")." : "Asset uploaded.",
                            oversizeFee ? "info" : "success"
                        );
                    } catch (error) {
                        setUploadStatus(error && error.message ? error.message : "Asset upload failed.", "error");
                    }
                };

                filesDrop && filesDrop.addEventListener("click", () => fileInput && fileInput.click());
                previewsDrop && previewsDrop.addEventListener("click", () => previewInput && previewInput.click());
                fileInput && fileInput.addEventListener("change", (event) => {
                    Array.from(event.target.files || []).forEach(uploadAssetFile);
                    event.target.value = "";
                });
                previewInput && previewInput.addEventListener("change", (event) => {
                    Array.from(event.target.files || []).forEach(uploadPreview);
                    event.target.value = "";
                });
                fileListEl && fileListEl.addEventListener("click", (event) => {
                    const btn = event.target.closest("[data-file-remove]");
                    if (!btn) return;
                    const index = Number(btn.getAttribute("data-file-remove"));
                    if (Number.isFinite(index)) {
                        const removed = state.files.splice(index, 1)[0];
                        renderUploads();
                        if (removed?.storagePath) {
                            fetch("/api/marketplace/assets/upload", {
                                method: "DELETE",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ storagePath: removed.storagePath }),
                            }).catch(() => {});
                        }
                    }
                });
                previewListEl && previewListEl.addEventListener("click", (event) => {
                    const btn = event.target.closest("[data-preview-remove]");
                    if (!btn) return;
                    const index = Number(btn.getAttribute("data-preview-remove"));
                    if (Number.isFinite(index)) {
                        const removed = state.media.splice(index, 1)[0];
                        renderUploads();
                        if (removed?.path || removed?.url) {
                            fetch("/api/marketplace/assets/preview", {
                                method: "DELETE",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ path: removed.path || removed.url }),
                            }).catch(() => {});
                        }
                    }
                });

                // ---------- pricing ----------
                const computePayout = () => {
                    const price = Number((priceInput && priceInput.value || "").replace(/[^0-9.]/g, ""));
                    if (Number.isFinite(price) && price > 0) {
                        const payout = Math.max(0, price - (price * FEE_PERCENT) / 100);
                        return "$" + payout.toFixed(2);
                    }
                    return "$0.00";
                };
                const syncPayout = () => {
                    const value = computePayout();
                    if (payoutEl) payoutEl.textContent = value;
                };
                priceInput && priceInput.addEventListener("input", syncPayout);

                const kindSet = document.getElementById("w-kind-set");
                kindSet && kindSet.addEventListener("click", (event) => {
                    const chip = event.target.closest("[data-kind-chip]");
                    if (!chip) return;
                    kindSet.querySelectorAll(".wiz-chip").forEach((el) => {
                        const on = el === chip;
                        el.classList.toggle("is-on", on);
                        el.setAttribute("aria-checked", on ? "true" : "false");
                    });
                    if (categoryInput) categoryInput.value = chip.getAttribute("data-kind-chip") || "models";
                    fetchPriceContext();
                });

                // ---------- live preview: every card, every keystroke ----------
                const fieldValue = (name) => {
                    const el = form.querySelector("[name='" + name + "']");
                    return el ? el.value : "";
                };
                const pv = (attr) => Array.from(document.querySelectorAll("[data-pv-" + attr + "]"));
                const renderPreviewCards = () => {
                    const title = fieldValue("title").trim() || "Asset title";
                    const summary = fieldValue("shortDescription").trim() ||
                        fieldValue("description").trim().slice(0, 90) || "Your one-line pitch shows here.";
                    const priceRaw = fieldValue("priceUsd").replace(/[^0-9.]/g, "");
                    pv("title").forEach((el) => { el.textContent = title; });
                    pv("summary").forEach((el) => { el.textContent = summary; });
                    pv("price").forEach((el) => { el.textContent = priceRaw ? "$" + priceRaw : "Price"; });

                    const wmText = fieldValue("watermarkText");
                    const wmUrl = fieldValue("watermarkUrl");
                    const img = state.media.length
                        ? '<img src="' + escapeHtml(state.media[0].displayUrl || state.media[0].url) + '" alt="" />'
                        : "<span>Add a preview</span>";
                    const watermark = wmUrl
                        ? '<div class="asset-card-watermark asset-watermark-image"><img src="' + escapeHtml(wmUrl) + '" alt="" /></div>'
                        : wmText
                        ? '<div class="asset-card-watermark">' + escapeHtml(wmText) + "</div>"
                        : "";
                    pv("thumb").forEach((el) => { el.innerHTML = img + watermark; });

                    const pack = decoById(decorationInput.value);
                    pv("card").forEach((cardEl) => {
                        cardEl.classList.toggle("decorated", Boolean(pack));
                        cardEl.setAttribute("data-preview", pack && pack.preview ? pack.preview : "");
                        if (pack) {
                            cardEl.style.setProperty("--decoration-accent", pack.accent || "#5fe3c5");
                        }
                    });
                    pv("live").forEach((el) => { el.textContent = pack ? "Live \\u00b7 " + pack.label : "Preview"; });
                    pv("deco").forEach((layer) => mountDeco(layer, pack));
                };

                // ---------- listing strength: concrete factors, honest score ----
                const qualityFactors = () => [
                    { ok: fieldValue("title").trim().length >= 12, weight: 15, fix: "A fuller title (12+ characters) gives search more to match." },
                    { ok: fieldValue("shortDescription").trim().length >= 8, weight: 10, fix: "Add a one-line pitch. It rides your card in search." },
                    { ok: fieldValue("description").trim().length >= 120, weight: 15, fix: "Grow the description past 120 characters. Detail sells." },
                    { ok: state.media.length >= 1, weight: 15, fix: "Add a preview image. Your thumbnail sells the click." },
                    { ok: state.media.length >= 3, weight: 10, fix: "Add " + Math.max(0, 3 - state.media.length) + " more preview" + (3 - state.media.length === 1 ? "" : "s") + ". Three or more builds trust to buy." },
                    { ok: Number(fieldValue("priceUsd").replace(/[^0-9.]/g, "")) > 0, weight: 10, fix: "Set your price to see the payout." },
                    { ok: fieldValue("tags").split(",").map(function (t) { return t.trim(); }).filter(Boolean).length >= 2, weight: 10, fix: "Add 2+ tags so browsers find it from the shelves." },
                    { ok: Number(fieldValue("compareAtUsd").replace(/[^0-9.]/g, "")) > 0, weight: 5, fix: "A compare-at price shows buyers the deal." },
                    { ok: Boolean(fieldValue("version").trim()), weight: 5, fix: "A version number signals maintained work." },
                    { ok: Boolean(fieldValue("licenseTerms").trim()), weight: 5, fix: "Stating a license preempts the most common question." },
                ];
                const qualityFill = document.getElementById("wizx-quality-fill");
                const qualityLabel = document.getElementById("wizx-quality-label");
                const qualityHint = document.getElementById("wizx-quality-hint");
                const launchList = document.getElementById("wizx-launch-list");
                const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none"><path d="M5 12.5l4.2 4L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
                const renderQuality = () => {
                    const factors = qualityFactors();
                    const max = factors.reduce(function (sum, f) { return sum + f.weight; }, 0);
                    const score = factors.reduce(function (sum, f) { return sum + (f.ok ? f.weight : 0); }, 0);
                    const pct = Math.round((score / max) * 100);
                    if (qualityFill) {
                        qualityFill.style.width = pct + "%";
                        qualityFill.classList.toggle("is-strong", pct >= 70);
                    }
                    if (qualityLabel) qualityLabel.textContent = pct + "%";
                    if (qualityHint) {
                        const next = factors.find(function (f) { return !f.ok; });
                        qualityHint.innerHTML = next
                            ? "<strong>Next:</strong> " + escapeHtml(next.fix)
                            : "<strong>Strong listing.</strong> Everything buyers look for is here.";
                    }
                    if (launchList) {
                        launchList.innerHTML = factors
                            .map(function (f) {
                                return '<li class="' + (f.ok ? "is-done" : "") + '">' + CHECK_SVG + "<span>" + escapeHtml(f.fix.split(".")[0]) + "</span></li>";
                            })
                            .join("");
                    }
                };

                // ---------- price context: real medians from the live market ----
                const priceHint = document.getElementById("wizx-price-hint");
                const medianCache = {};
                const fetchPriceContext = async () => {
                    if (!priceHint) return;
                    const category = categoryInput.value || "models";
                    if (medianCache[category] !== undefined) {
                        paintPriceHint(category);
                        return;
                    }
                    medianCache[category] = null;
                    try {
                        const response = await fetch("/api/marketplace/assets?category=" + encodeURIComponent(category) + "&pageSize=48&sort=popular");
                        const payload = await response.json().catch(function () { return null; });
                        const listings = (payload && payload.result && payload.result.listings) || [];
                        const prices = listings
                            .map(function (l) { return l.priceUsd; })
                            .filter(function (p) { return typeof p === "number" && p > 0; })
                            .sort(function (a, b) { return a - b; });
                        if (prices.length >= 3) {
                            medianCache[category] = prices[Math.floor(prices.length / 2)];
                        }
                    } catch (error) { /* hint is optional */ }
                    paintPriceHint(category);
                };
                const paintPriceHint = (category) => {
                    if (!priceHint) return;
                    const median = medianCache[category];
                    if (typeof median === "number") {
                        priceHint.innerHTML = "Similar " + escapeHtml(category) + " listings sell around <strong>$" + median.toFixed(2) + "</strong>.";
                        priceHint.hidden = false;
                    } else {
                        priceHint.hidden = true;
                    }
                };

                const renderReview = () => {
                    const reviewPayout = document.getElementById("w-review-payout");
                    const reviewHold = document.getElementById("w-review-hold");
                    const reviewUploads = document.getElementById("w-review-uploads");
                    if (reviewPayout) reviewPayout.textContent = computePayout();
                    if (reviewHold) {
                        const hold = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
                        reviewHold.textContent = hold.toLocaleDateString(undefined, {
                            month: "short", day: "numeric", year: "numeric",
                        });
                    }
                    if (reviewUploads)
                        reviewUploads.textContent =
                            state.files.length + " file" + (state.files.length === 1 ? "" : "s") +
                            " \\u00b7 " + state.media.length + " preview" + (state.media.length === 1 ? "" : "s");
                    renderPreviewCards();
                    renderQuality();
                };

                // ---------- wizard navigation ----------
                const setError = (step, message) => {
                    const el = steps[step] && steps[step].querySelector("[data-error]");
                    if (!el) return;
                    el.textContent = message || "";
                    el.hidden = !message;
                };
                const validate = (step) => {
                    setError(step, "");
                    const panel = steps[step];
                    if (!panel) return true;
                    const field = panel.querySelector("[data-min]");
                    if (field) {
                        const min = Number(field.getAttribute("data-min")) || 0;
                        if (field.value.trim().length < min) {
                            setError(step, "Please enter at least " + min + " characters.");
                            field.focus();
                            return false;
                        }
                    }
                    if (panel.getAttribute("data-kind") === "price") {
                        const price = Number((priceInput.value || "").replace(/[^0-9.]/g, ""));
                        if (!Number.isFinite(price) || price <= 0) {
                            setError(step, "Enter a price greater than zero.");
                            priceInput.focus();
                            return false;
                        }
                    }
                    if (panel.getAttribute("data-kind") === "upload") {
                        if (!state.files.length) {
                            setError(step, "Upload at least one asset file.");
                            return false;
                        }
                        if (!state.media.length && !fieldValue("thumbnailUrl").trim()) {
                            setError(step, "Add at least one preview image (or a thumbnail URL in optional details).");
                            return false;
                        }
                    }
                    return true;
                };

                const renderDots = () => {
                    let html = "";
                    for (let i = 0; i < TOTAL_STEPS; i++) {
                        html += '<span class="sell-wizard-dot' + (i === state.step ? " is-on" : (i < state.step ? " is-done" : "")) + '"></span>';
                    }
                    dotsEl.innerHTML = html;
                };
                const showStep = (n) => {
                    state.step = Math.max(0, Math.min(TOTAL_STEPS - 1, n));
                    steps.forEach((panel, index) => {
                        const active = index === state.step;
                        panel.hidden = !active;
                        panel.classList.toggle("is-active", active);
                    });
                    const pct = Math.round(((state.step + 1) / TOTAL_STEPS) * 100);
                    progress.style.width = pct + "%";
                    countEl.textContent = (state.step + 1) + " / " + TOTAL_STEPS;
                    backBtn.hidden = state.step === 0;
                    const last = state.step === TOTAL_STEPS - 1;
                    nextBtn.hidden = last;
                    submitBtn.hidden = !last;
                    renderDots();
                    if (steps[state.step].getAttribute("data-kind") === "style") buildStyles();
                    if (steps[state.step].getAttribute("data-kind") === "review") renderReview();
                    if (steps[state.step].getAttribute("data-kind") === "price") fetchPriceContext();
                    const focusField = steps[state.step].querySelector(".wiz-field, .wiz-money input");
                    if (focusField) setTimeout(() => focusField.focus(), 60);
                    if (stage) stage.scrollTop = 0;
                };
                const goNext = () => { if (validate(state.step)) showStep(state.step + 1); };
                const goBack = () => showStep(state.step - 1);

                nextBtn.addEventListener("click", goNext);
                backBtn.addEventListener("click", goBack);
                stage.addEventListener("keydown", (event) => {
                    if (event.key !== "Enter") return;
                    const target = event.target;
                    if (target && target.tagName === "TEXTAREA") return;
                    if (target && target.closest(".wiz-advanced")) return;
                    if (!submitBtn.hidden) return;
                    event.preventDefault();
                    goNext();
                });

                const setStatus = (message, tone) => {
                    if (!statusEl) return;
                    statusEl.textContent = message || "";
                    statusEl.hidden = !message;
                    statusEl.setAttribute("data-state", tone || "info");
                };

                form.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    if (!validate(6)) { showStep(6); return; }
                    submitBtn.disabled = true;
                    setStatus("Submitting listing...", "info");
                    try {
                        const payload = Object.fromEntries(new FormData(form));
                        payload.media = state.media;
                        payload.files = state.files;
                        payload.listingDecoration = decorationInput.value || "";
                        const response = await fetch("/api/marketplace/assets", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result || !result.success) {
                            throw new Error(result && result.error ? result.error : "Failed to submit asset.");
                        }
                        setStatus(
                            EDITABLE_LISTING
                                ? "Asset updated and returned to staff review."
                                : "Asset submitted for review.",
                            "success"
                        );
                        window.location.href = "/marketplace/assets/" + encodeURIComponent(result.listingId);
                    } catch (error) {
                        setStatus(error && error.message ? error.message : "Failed to submit asset.", "error");
                        submitBtn.disabled = false;
                    }
                });

                if (EDITABLE_LISTING) {
                    const simpleFields = [
                        "title", "shortDescription", "description", "includedItems",
                        "importInstructions", "priceUsd", "compareAtUsd", "assetType",
                        "sku", "version", "requirements", "compatibility", "licenseTerms",
                        "thumbnailUrl", "previewModelUrl", "watermarkText", "watermarkUrl",
                        "consentStatement",
                    ];
                    simpleFields.forEach((name) => {
                        const field = form.elements.namedItem(name);
                        if (field && "value" in field) field.value = EDITABLE_LISTING[name] || "";
                    });
                    const tagsField = form.elements.namedItem("tags");
                    if (tagsField && "value" in tagsField) {
                        tagsField.value = (EDITABLE_LISTING.tags || []).join(", ");
                    }
                    const contributorsField = form.elements.namedItem("contributors");
                    if (contributorsField && "value" in contributorsField) {
                        contributorsField.value = (EDITABLE_LISTING.contributors || []).join(", ");
                    }
                    categoryInput.value = EDITABLE_LISTING.category || "models";
                    decorationInput.value = EDITABLE_LISTING.listingDecoration || "";
                    kindSet?.querySelectorAll("[data-kind-chip]").forEach((chip) => {
                        const active = chip.getAttribute("data-kind-chip") === categoryInput.value;
                        chip.classList.toggle("is-on", active);
                        chip.setAttribute("aria-checked", active ? "true" : "false");
                    });
                }
                // The showcase card reflects every keystroke: sellers watch
                // their listing materialize as they answer each question.
                let liveTimer = null;
                form.addEventListener("input", () => {
                    clearTimeout(liveTimer);
                    liveTimer = setTimeout(() => {
                        renderPreviewCards();
                        renderQuality();
                    }, 140);
                });

                renderUploads();
                syncPayout();
                showStep(0);
            })();
        </script>
    `;

    return res.send(
        renderPage({
            title: "Create Asset Listing",
            body,
            navActive: "/marketplace",
            sessionUser,
            showStaffNav,
        })
    );
}
