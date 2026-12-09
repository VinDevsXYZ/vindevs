import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadMarketplaceCreate } from "@/views/marketplace/create";
import { respondMarketplaceNonView } from "./_gate";
import {
    escapeHtml,
    renderInputField,
    renderPage,
    renderSelectField,
    renderTextareaField,
} from "@utils/render";
import { renderPremiumPrompt } from "@/utils/premium";
import { premiumTagLiteral } from "@/utils/premiumTag";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";

const safeJson = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

export async function GET(req: Request, res: Response) {
    // Reads, the four-state order and the owner-scoped post lookup all live in
    // src/views/marketplace/create.ts.
    const result = await loadMarketplaceCreate(buildViewContext(req));
    if (
        respondMarketplaceNonView(result, req, res, "/marketplace/create")
    ) {
        return;
    }
    if (result.kind !== "view") return;
    const {
        state,
        mute,
        premiumActive,
        premiumExpiresAt,
        editablePost: editablePostPayload,
        guildOptions: guildSelectOptions,
        categoryOptions: categorySelectOptions,
        roleOptions: roleSelectOptions,
        roleLabels: defaultRoleLabels,
        categoryPresets,
        decorationCatalog,
        activeOrg: activeOrgContext,
    } = result.envelope.data;
    const { shell } = result.envelope;
    const sessionUser = shell.sessionUser;
    const showStaffNav = Boolean(shell.showStaffNav);
    const defaultRoleKeys = Object.keys(defaultRoleLabels);
    const { defaultCategory } = result.envelope.data;
    const editablePost = editablePostPayload;
    const revisionDueAt = editablePostPayload?.revisionDueAt
        ? new Date(editablePostPayload.revisionDueAt)
        : null;
    const presetsScript = `<script type="application/json" id="marketplace-role-presets">${safeJson(
        categoryPresets,
    )}</script>`;
    const roleLabelsScript = `<script type="application/json" id="skill-role-labels">${safeJson(
        defaultRoleLabels,
    )}</script>`;
    const decorationCatalogScript = `<script type="application/json" id="decoration-catalog">${safeJson(
        decorationCatalog,
    )}</script>`;
    const editablePostScript = `<script type="application/json" id="marketplace-editable-post">${safeJson(
        editablePostPayload,
    )}</script>`;
    const activeOrgScript = `<script type="application/json" id="marketplace-active-org">${safeJson(
        activeOrgContext,
    )}</script>`;

    if (state === "verify-roblox") {
        const body = `
            <section class="hero">
                <div>
                    <div class="subtle">Marketplace</div>
                    <h1>Verify first</h1>
                    <p>
                        Link your Roblox account before posting. Buyers see the linked account on your listing, and you can't publish until it's linked.
                    </p>
                    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:20px;">
                        <a class="apply-button" href="/verify">Open verification</a>
                        <a class="ghost-button" href="/verify" target="_blank" rel="noopener">Open onboarding guide</a>
                    </div>
                </div>
            </section>
        `;
        return res.send(
            renderPage({
                ...shell,
                body,
            }),
        );
    }

    if (state === "muted") {
        const body = `
            <section class="hero">
                <div>
                    <div class="subtle">Marketplace</div>
                    <h1>Marketplace publishing muted</h1>
                    <p>
                        Your marketplace access is paused until ${escapeHtml(
                            mute?.until
                                ? new Date(mute.until).toLocaleString()
                                : "further notice",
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
                ...shell,
                body,
            }),
        );
    }

    if (state === "accept-terms") {
        const body = `
            <div class="section-group">
                <section class="hero">
                    <div>
                        <div class="subtle">Marketplace</div>
                        <h1>Agree to the rules</h1>
                        <p>Read these rules before you post a job or offer your services.</p>
                        <div class="builder-card" style="margin-top:24px;">
                            <header class="builder-card-header">
                                <h2>Quick checklist</h2>
                                <p>These keep the marketplace safe for everyone.</p>
                            </header>
                            <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:10px;font-size:0.95rem;color:var(--text-primary);">
                                <li>Only post work you own or can sell.</li>
                                <li>Be clear about payment, rates, and availability.</li>
                                <li>Staff review your listing before it appears on VinDevs and in Discord servers.</li>
                                <li>Answer staff questions quickly if they ask.</li>
                                <li>If you keep breaking the rules, you may lose the ability to post for a while.</li>
                                <li>Follow Roblox and Discord rules.</li>
                            </ul>
                        </div>
                        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:24px;">
                            <a class="ghost-button" href="/legal/terms#marketplace" target="_blank" rel="noopener">Read full terms</a>
                            <button type="button" class="apply-button" id="marketplace-accept-button">I agree & Continue</button>
                        </div>
                        <p id="marketplace-accept-status" class="form-status" style="display:none;margin-top:12px;"></p>
                    </div>
                </section>
            </div>
            <script>
                document.addEventListener("DOMContentLoaded", () => {
                    const button = document.getElementById("marketplace-accept-button");
                    const status = document.getElementById("marketplace-accept-status");
                    if (!button) return;

                    button.addEventListener("click", async () => {
                        if (!button) return;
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
                                status.style.color = "#ff5c5c";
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
                ...shell,
                body,
            }),
        );
    }


    const premiumAccentField = `
        <div class="form-field">
            <label for="premium-colour">Premium accent</label>
            <input type="color" id="premium-colour" name="premiumColor" value="#5fe3c5" ${
                premiumActive ? "" : "disabled"
            } />
            <small class="subtle">${
                premiumActive
                    ? "Premium listings stay pinned and can use this accent colour."
                    : 'Premium is required to pin listings and choose a custom accent. <a href="/premium#premium-compare">Preview the difference</a>.'
            }</small>
        </div>
    `;
    const premiumListingPrompt = premiumActive
        ? ""
        : renderPremiumPrompt({
              eyebrow: "Premium listing preview",
              title: "Give serious listings a stronger first impression",
              body: "Premium listings receive priority placement, a visible badge, custom accent styling, and private lead analytics after publishing.",
              features: [
                  "Priority placement in marketplace results",
                  "Custom accent and eligible premium overlays",
                  "Private lead and conversion analytics",
              ],
              compact: true,
          });

    const body = `
        <div class="section-group">
            <section class="hero">
                <div>
                    <div class="subtle">Marketplace</div>
                    <h1>${
                        editablePost
                            ? "Edit marketplace listing"
                            : defaultCategory === "for-hire"
                              ? "Get clients"
                              : defaultCategory === "hiring"
                                ? "Hire a developer"
                                : "Create a listing"
                    }</h1>
                    <p>
                        ${
                            defaultCategory === "for-hire"
                                ? "Post a focused offer in under 30 seconds. Show proof, price, and availability."
                                : defaultCategory === "hiring"
                                  ? "Post a clear need in under 30 seconds. Add budget, deadline, and deliverables."
                                  : "Tell people what you need or what you offer. Staff review it, then we share it."
                        }
                    </p>
                    <ol class="quick-steps">
                        <li>Write the details.</li>
                        <li>Pick where it goes.</li>
                        <li>Add payment info.</li>
                        <li>Review and submit.</li>
                    </ol>
                    <nav class="page-menu">
                        <a href="#listing-details">Details</a>
                        <a href="#listing-routing">Where it goes</a>
                        <a href="#listing-payments">Payment</a>
                    </nav>
                </div>
            </section>
            ${premiumListingPrompt}
            <section class="section-block" id="listing-details">
                <header>
                    <h2>Listing details</h2>
                    <p>Use simple words. Say what you need, when you need it, and how you pay.</p>
                </header>
                <div class="sell-wizard-shell marketplace-wizard-shell">
                    <form id="marketplace-create-form" class="sell-wizard" autocomplete="off">
                    <input type="hidden" id="listing-post-id" name="postId" value="${escapeHtml(
                        editablePostPayload?.postId ?? "",
                    )}" />
                    ${
                        editablePostPayload?.status === "RevisionsRequired"
                            ? `
                    <div class="draft-banner" id="marketplace-revision-banner" style="display:flex;">
                        <div>
                            <strong>Staff requested revisions</strong>
                            <p class="subtle">${
                                editablePostPayload.reviewFeedback
                                    ? escapeHtml(
                                          editablePostPayload.reviewFeedback,
                                      )
                                    : "Update the listing and resubmit it for review."
                            }</p>
                            ${
                                revisionDueAt
                                    ? `<p class="subtle" style="margin-top:6px;">Revision window ends ${escapeHtml(
                                          revisionDueAt.toLocaleString(),
                                      )}.</p>`
                                    : ""
                            }
                        </div>
                    </div>
                    `
                            : ""
                    }
                    ${
                        editablePostPayload?.status === "Approved"
                            ? `
                    <div class="draft-banner" style="display:flex;">
                        <div>
                            <strong>Approved listing edit</strong>
                            <p class="subtle">Saving changes will remove the current public version and return this listing to the staff approval queue.</p>
                        </div>
                    </div>
                    `
                            : ""
                    }
                    <div class="draft-banner" id="marketplace-draft-banner" style="display:none;">
                        <div>
                            <strong>Draft detected</strong>
                            <p class="subtle">We saved your last listing locally. Restore it?</p>
                        </div>
                        <div class="draft-actions">
                            <button type="button" class="ghost-button" id="marketplace-draft-restore">Restore draft</button>
                            <button type="button" class="ghost-button" id="marketplace-draft-discard">Discard</button>
                        </div>
                    </div>
                    <div class="sell-wizard-topbar">
                        <span class="wiz-eyebrow">Listing</span>
                        <div class="sell-wizard-progress" aria-hidden="true">
                            <span class="sell-wizard-progress__fill" id="mkProgress"></span>
                        </div>
                        <span class="sell-wizard-count" id="mkCount">1 / 5</span>
                    </div>
                    <div class="sell-wizard-stage" id="mkStage">
                    <section class="wiz-step is-active" data-step="0">
                        <span class="wiz-eyebrow">Listing details</span>
                        <h1 class="wiz-question">What are you posting?</h1>
                        <p class="wiz-help">Write a short title, then explain what you need or what you can do.</p>
                    ${renderInputField({
                        id: "listing-title",
                        name: "title",
                        label: "Title",
                        placeholder:
                            "Example: Hiring a scripter for an action RPG",
                        maxLength: 50,
                        required: true,
                        hint: "6–50 characters.",
                    })}
                    ${renderTextareaField({
                        id: "listing-description",
                        name: "description",
                        label: "Details",
                        rows: 10,
                        maxLength: 2048,
                        placeholder:
                            "Write like a simple checklist. What is needed? When? Any notes?",
                        required: true,
                        hint: "20–2048 characters. Discord-style formatting supported.",
                    })}
                    <div class="template-toolbar" id="listing-template-toolbar">
                        <span class="subtle">Templates:</span>
                        <div class="vd-toolbar">
                            <button type="button" class="vd-iconbtn" data-template="hiring" aria-label="Insert hiring template" data-vd-tip="Insert hiring template">${UI_ICONS.users}</button>
                            <button type="button" class="vd-iconbtn" data-template="forhire" aria-label="Insert for-hire template" data-vd-tip="Insert for-hire template">${UI_ICONS.user}</button>
                            <button type="button" class="vd-iconbtn" data-template="short" aria-label="Insert quick checklist" data-vd-tip="Insert quick checklist">${UI_ICONS.list}</button>
                        </div>
                    </div>
                    <div class="markdown-preview-card">
                        <div class="markdown-preview-header">
                            <strong>Formatting preview</strong>
                            <span class="subtle">Updates as you type.</span>
                        </div>
                        <div class="markdown-body markdown-preview" id="listing-description-preview">
                            <p class="subtle">Start typing above to see a live preview.</p>
                        </div>
                    </div>
                        <p class="wiz-error" data-error hidden></p>
                    </section>
                    <section class="wiz-step" data-step="1" hidden>
                        <span class="wiz-eyebrow">Step 2 of 5</span>
                        <h1 class="wiz-question">Add links</h1>
                        <p class="wiz-help">You can add a picture or a link to show your past work.</p>
                    <div class="marketplace-create-grid">
                        ${renderInputField({
                            id: "listing-image-url",
                            name: "imageUrl",
                            label: "Image",
                            type: "url",
                            placeholder:
                                "https://example.com/listing-preview.png",
                            hint: "Optional. Adds a clean preview image to the listing card.",
                        })}
                        ${renderInputField({
                            id: "listing-portfolio-url",
                            name: "portfolioUrl",
                            label: "Portfolio",
                            type: "url",
                            placeholder: "https://example.com/portfolio",
                            hint: "Optional. Keep portfolio links here instead of inside the post body.",
                        })}
                    </div>
                        <p class="wiz-error" data-error hidden></p>
                    </section>
                    <section class="wiz-step" data-step="2" hidden>
                        <span class="wiz-eyebrow">Step 3 of 5</span>
                        <h1 class="wiz-question">Who should see your listing?</h1>
                        <p class="wiz-help">Pick the category and role so the right people find it.</p>
                    <div class="marketplace-create-grid" id="listing-routing">
                        ${renderSelectField({
                            id: "create-audience",
                            name: "audience",
                            label: "Who is this for",
                            required: true,
                            dataSelectPanel: true,
                            options: [
                                {
                                    value: "c2c",
                                    label: "Community, peer-to-peer (individuals)",
                                },
                                {
                                    value: "b2c",
                                    label: "Talent, business hiring freelancers",
                                },
                                {
                                    value: "b2b",
                                    label: "Studios, business hiring studios",
                                },
                            ],
                            hint: "Community is for individuals. Talent & Studios must be posted as an organization.",
                        })}
                        ${renderSelectField({
                            id: "create-category",
                            name: "category",
                            label: "Category",
                            required: true,
                            dataSelectPanel: true,
                            options: categorySelectOptions,
                            hint: "Pick Hiring if you need help. Pick For Hire if you offer help.",
                        })}
                        ${renderSelectField({
                            id: "create-role",
                            name: "role",
                            label: "Role",
                            required: true,
                            dataSelectPanel: true,
                            options: roleSelectOptions,
                            hint: "Pick the role that matches the work.",
                        })}
                        ${renderSelectField({
                            id: "create-source-guild",
                            name: "sourceGuildId",
                            label: "From guild (optional)",
                            dataSelectPanel: true,
                            options: guildSelectOptions,
                        })}
                    </div>
                        <p class="wiz-note" data-audience-note hidden></p>
                        <p class="wiz-error" data-error hidden></p>
                    </section>
                    <section class="wiz-step" data-step="3" hidden>
                        <span class="wiz-eyebrow">Step 4 of 5</span>
                        <h1 class="wiz-question">What’s the pay or budget?</h1>
                        <p class="wiz-help">Choose a method and add at least one amount.</p>
                    <div class="marketplace-create-grid" id="listing-payments">
                        ${renderInputField({
                            id: "payment-method",
                            name: "paymentMethod",
                            label: "Payment method",
                            placeholder: "Example: PayPal, Robux, Percentage",
                            required: true,
                            maxLength: 80,
                            hint: "Required. Add at least one amount below.",
                        })}
                        ${renderInputField({
                            id: "payment-usd",
                            name: "paymentUsd",
                            label: "Payment (USD)",
                            placeholder: "Optional – e.g. $500",
                            inputMode: "decimal",
                        })}
                        ${renderInputField({
                            id: "payment-robux",
                            name: "paymentRobux",
                            label: "Payment (Robux)",
                            placeholder: "Optional – e.g. 100k R$",
                            inputMode: "numeric",
                        })}
                        ${renderInputField({
                            id: "payment-percentage",
                            name: "paymentPercentage",
                            label: "Payment (%)",
                            placeholder: "Optional – e.g. 20%",
                            inputMode: "decimal",
                        })}
                    </div>
                        <p class="wiz-error" data-error hidden></p>
                    </section>
                    <section class="wiz-step" data-step="4" hidden>
                        <span class="wiz-eyebrow">Almost done</span>
                        <h1 class="wiz-question">Check your listing</h1>
                        <p class="wiz-help">Read the preview before you send it to staff for review.</p>
                    <div class="form-field">
                        <label for="create-decoration">Style overlay</label>
                        <select id="create-decoration" name="decorationId" data-select-panel>
                            <option value="">Standard</option>
                        </select>
                        <small id="create-decoration-hint">Buy overlays with VinTokens in your profile.</small>
                    </div>
                    ${premiumAccentField}
                    <aside class="marketplace-preview" id="listing-preview">
                        <div class="subtle">Preview updates as you type</div>
                        <article class="card marketplace-card" id="listing-preview-card">
                            <div class="marketplace-card-top">
                                <div class="marketplace-card-title">
                                    <span class="marketplace-card-eyebrow" data-preview="headline">Category - Role</span>
                                    <h3 data-preview="title">Your listing title</h3>
                                    <p class="marketplace-card-meta" data-preview="meta">You - Draft</p>
                                </div>
                                <div class="marketplace-card-badges" data-preview="badges"></div>
                            </div>
                            <div class="marketplace-card-media" data-preview="media" style="display:none;"></div>
                            <div class="marketplace-card-body">
                                <div class="marketplace-card-summary markdown-body" data-preview="summary"><p>Add a short description to see the preview.</p></div>
                                <div class="marketplace-card-trust" data-preview="tags"></div>
                            </div>
                            <div class="marketplace-card-footer">
                                <div class="marketplace-card-facts" data-preview="details"></div>
                                <div class="marketplace-card-signals" data-preview="footer"></div>
                            </div>
                            <div class="marketplace-card-actions-shell">
                                <div class="marketplace-card-actions-primary">
                                    <div class="vd-toolbar marketplace-card-tools">
                                        <button type="button" class="vd-iconbtn" disabled aria-label="View details" data-vd-tip="View details">${STREAMLINE_ICONS.eye}</button>
                                        <button type="button" class="vd-iconbtn" disabled aria-label="Copy link" data-vd-tip="Copy link">${UI_ICONS.copy}</button>
                                    </div>
                                    <button type="button" class="apply-button" disabled><span class="button-icon" aria-hidden="true">${STREAMLINE_ICONS.check}</span><span>Apply</span></button>
                                </div>
                            </div>
                        </article>
                    </aside>
                    <details class="builder-details" open>
                        <summary>Submission requirements</summary>
                        <ul>
                            <li><strong>Title:</strong> 6–50 characters.</li>
                            <li><strong>Description:</strong> at least 20 characters.</li>
                            <li><strong>Category + Role:</strong> required.</li>
                            <li><strong>Payment:</strong> choose a method and add at least one amount.</li>
                        </ul>
                        <p class="subtext">Formatting: **bold**, *italic* or _italic_, &#96;inline code&#96;, &#96;&#96;&#96;code blocks&#96;&#96;&#96;, # H1, ## H2, ### H3.</p>
                    </details>
                        <div class="form-actions">
                        <button type="button" class="ghost-button" id="marketplace-draft-save">Save draft</button>
                        <button type="button" class="ghost-button" id="create-reset">Reset</button>
                        </div>
                        <p class="wiz-error" data-error hidden></p>
                    </section>
                    </div>
                    <footer class="sell-wizard-nav">
                        <button type="button" class="wiz-nav-btn wiz-nav-btn--ghost" id="mkBack" hidden>Back</button>
                        <div class="sell-wizard-dots" id="mkDots" aria-hidden="true"></div>
                        <button type="button" class="wiz-nav-btn wiz-nav-btn--primary" id="mkNext">Continue</button>
                        <button type="submit" class="wiz-nav-btn wiz-nav-btn--primary" id="mkSubmit" hidden>${
                            editablePostPayload
                                ? "Review & Resubmit"
                                : "Review & Submit"
                        }</button>
                    </footer>
                    <p id="marketplace-draft-status" class="form-status" style="display:none;margin:0;"></p>
                    <p id="create-status" style="display:none;margin:0;"></p>
                    </form>
                </div>
            </section>
        </div>
        <div id="listing-confirm-modal" class="modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content">
                <button class="modal-close" type="button">&times;</button>
                <h3>Review your listing</h3>
                <p class="subtle">Check the title and payment details, then send it.</p>
                <div id="listing-confirm-preview"></div>
                <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:16px;">
                    <button class="apply-button" type="button" id="listing-confirm-submit">Confirm & Submit</button>
                    <button class="ghost-button" type="button" id="listing-confirm-cancel">Go back</button>
                </div>
                <p id="listing-confirm-status" style="display:none;margin:0;"></p>
            </div>
        </div>
        ${presetsScript}
        ${roleLabelsScript}
        ${decorationCatalogScript}
        ${editablePostScript}
        ${activeOrgScript}
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                    window.VinDevsSelectPanel.refresh();
                }
                const form = document.getElementById("marketplace-create-form");
                const status = document.getElementById("create-status");
                const resetButton = document.getElementById("create-reset");
                const categorySelect = document.getElementById("create-category");
                const roleSelect = document.getElementById("create-role");
                const audienceSelect = document.getElementById("create-audience");
                const audienceNote = form?.querySelector("[data-audience-note]");
                let activeOrgContext = { activeOrgName: null, canPostAsOrg: false, hasAnyOrg: false };
                const activeOrgEl = document.getElementById("marketplace-active-org");
                if (activeOrgEl?.textContent) {
                    try { activeOrgContext = JSON.parse(activeOrgEl.textContent); } catch (e) {}
                }
                const audienceNeedsOrg = () => {
                    const a = audienceSelect?.value?.toString() || "";
                    return a === "b2c" || a === "b2b";
                };
                const updateAudienceNote = () => {
                    if (!audienceNote) return;
                    if (!audienceNeedsOrg()) { audienceNote.hidden = true; return; }
                    audienceNote.hidden = false;
                    if (activeOrgContext.canPostAsOrg) {
                        audienceNote.className = "wiz-note";
                        audienceNote.textContent = "Posting as " + (activeOrgContext.activeOrgName || "your organization") + ".";
                    } else {
                        audienceNote.className = "wiz-note wiz-note--warn";
                        audienceNote.innerHTML = "Talent and Studios listings must be posted as an organization. " +
                            '<a href="/organizations/new">Create an organization</a> or switch to one, then return here.';
                    }
                };
                audienceSelect?.addEventListener("change", updateAudienceNote);
                const presetsEl = document.getElementById("marketplace-role-presets");
                const roleLabelsEl = document.getElementById("skill-role-labels");
                const submitButton = form?.querySelector("button[type='submit']");
                const baseRoleLabels = ${safeJson(defaultRoleLabels)};
                const baseRoleKeys = ${safeJson(defaultRoleKeys)};
                const decorationSelect = document.getElementById("create-decoration");
                const decorationHint = document.getElementById("create-decoration-hint");
                const decorationCatalogEl = document.getElementById("decoration-catalog");
                const editablePostEl = document.getElementById("marketplace-editable-post");
                let decorationCatalog = [];
                if (decorationCatalogEl?.textContent) {
                    try {
                        decorationCatalog = JSON.parse(decorationCatalogEl.textContent);
                    } catch (error) {
                        console.warn("Failed to parse decoration catalog:", error);
                        decorationCatalog = [];
                    }
                }
                const previewCard = document.getElementById("listing-preview-card");
                const previewFields = previewCard
                    ? {
                          title: previewCard.querySelector("[data-preview='title']"),
                          headline: previewCard.querySelector("[data-preview='headline']"),
                          meta: previewCard.querySelector("[data-preview='meta']"),
                          summary: previewCard.querySelector("[data-preview='summary']"),
                          tags: previewCard.querySelector("[data-preview='tags']"),
                          details: previewCard.querySelector("[data-preview='details']"),
                          footer: previewCard.querySelector("[data-preview='footer']"),
                          badges: previewCard.querySelector("[data-preview='badges']"),
                          media: previewCard.querySelector("[data-preview='media']"),
                      }
                    : null;
                const portfolioIcon = ${JSON.stringify(STREAMLINE_ICONS.portfolios)};
                const confirmModal = document.getElementById("listing-confirm-modal");
                const confirmPreview = document.getElementById("listing-confirm-preview");
                const confirmSubmit = document.getElementById("listing-confirm-submit");
                const confirmCancel = document.getElementById("listing-confirm-cancel");
                const confirmClose = confirmModal?.querySelector(".modal-close");
                const confirmStatus = document.getElementById("listing-confirm-status");
                const paymentMethodInput = document.getElementById("payment-method");
                const paymentUsdInput = document.getElementById("payment-usd");
                const paymentRobuxInput = document.getElementById("payment-robux");
                const paymentPercentageInput = document.getElementById("payment-percentage");
                const titleInput = document.getElementById("listing-title");
                const descriptionInput = document.getElementById("listing-description");
                const imageUrlInput = document.getElementById("listing-image-url");
                const portfolioUrlInput = document.getElementById("listing-portfolio-url");
                const postIdInput = document.getElementById("listing-post-id");
                const sourceGuildInput = document.getElementById("create-source-guild");
                const premiumColorInput = document.getElementById("premium-colour");
                const premiumEnabled = ${premiumActive ? "true" : "false"};
                const descriptionPreview = document.getElementById("listing-description-preview");
                const templateToolbar = document.getElementById("listing-template-toolbar");
                const draftBanner = document.getElementById("marketplace-draft-banner");
                const revisionBanner = document.getElementById("marketplace-revision-banner");
                const draftRestoreButton = document.getElementById("marketplace-draft-restore");
                const draftDiscardButton = document.getElementById("marketplace-draft-discard");
                const draftSaveButton = document.getElementById("marketplace-draft-save");
                const draftStatus = document.getElementById("marketplace-draft-status");
                const defaultSubmitLabel = submitButton?.textContent || "Review & Submit";
                let editablePost = null;
                if (editablePostEl?.textContent) {
                    try {
                        editablePost = JSON.parse(editablePostEl.textContent);
                    } catch (error) {
                        console.warn("Failed to parse editable marketplace post:", error);
                    }
                }

                let rolePresets = {};
                if (presetsEl?.textContent) {
                    try {
                        rolePresets = JSON.parse(presetsEl.textContent);
                    } catch (error) {
                        console.warn("Failed to parse marketplace presets:", error);
                    }
                }

                let roleLabels = { ...baseRoleLabels };
                if (roleLabelsEl?.textContent) {
                    try {
                        const parsed = JSON.parse(roleLabelsEl.textContent);
                        roleLabels = { ...roleLabels, ...parsed };
                    } catch (error) {
                        console.warn("Failed to parse skill role labels:", error);
                    }
                }

                const escapeHtmlClient = (value) =>
                    String(value ?? "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");

                const formatCategoryLabel = (value) =>
                    value
                        ? value
                              .toString()
                              .replace(/-/g, " ")
                              .replace(/(^|\\s)\\S/g, (match) => match.toUpperCase())
                        : "";
                const normalizeUrl = (value) => {
                    const trimmed = String(value || "").trim();
                    if (!trimmed) return "";
                    try {
                        const parsed = new URL(trimmed);
                        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
                            return "";
                        }
                        return parsed.toString();
                    } catch {
                        return "";
                    }
                };

                const buildPaymentSummary = () => {
                    const method = paymentMethodInput?.value?.toString().trim() || "";
                    const usd = paymentUsdInput?.value?.toString().trim() || "";
                    const robux = paymentRobuxInput?.value?.toString().trim() || "";
                    const percent = paymentPercentageInput?.value?.toString().trim() || "";
                    const parts = [];
                    if (usd) parts.push("$" + usd.replace(/[^0-9.]/g, ""));
                    if (robux) parts.push(robux.replace(/[^0-9]/g, "") + " R$");
                    if (percent) parts.push(percent.replace(/[^0-9.]/g, "") + "%");
                    if (!method && !parts.length) return "Set later";
                    if (method && parts.length) return method + " - " + parts.join(" / ");
                    return method || parts.join(" / ");
                };

                const setStatusMessage = (target, message, tone = "info") => {
                    if (!target) return;
                    if (!message) {
                        target.style.display = "none";
                        return;
                    }
                    target.textContent = message;
                    target.style.display = "block";
                    target.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#5fe3c5" : "#c5c7ce";
                    target.style.whiteSpace = "pre-line";
                };

                const BACKTICK = String.fromCharCode(96);
                const CODE_FENCE = BACKTICK + BACKTICK + BACKTICK;
                const stripMarkdown = (value) => {
                    const fenceRegex = new RegExp(CODE_FENCE + "[\\\\s\\\\S]*?" + CODE_FENCE, "g");
                    const inlineRegex = new RegExp(BACKTICK + "([^" + BACKTICK + "]+)" + BACKTICK, "g");
                    return value
                        .replace(fenceRegex, " ")
                        .replace(inlineRegex, "$1")
                        .replace(/^#{1,6}\\s+/gm, "")
                        .replace(/^\\s*[-*+]\\s+/gm, "")
                        .replace(/^\\s*\\d+\\.\\s+/gm, "")
                        .replace(/!\\[.*?\\]\\(.*?\\)/g, "")
                        .replace(/\\[(.*?)\\]\\(.*?\\)/g, "$1")
                        .replace(/[*_~]/g, "")
                        .replace(/\\s+/g, " ")
                        .trim();
                };

                const renderMarkdown = (value) => {
                    if (!value || !value.trim()) return "";
                    const normalized = value.trim().replace(/([^\\n])\\s+(#{1,3}\\s+\\S)/g, "$1\\n\\n$2");
                    const escaped = escapeHtmlClient(normalized);
                    const codeBlocks = [];
                    let working = escaped.replace(/\\x60\\x60\\x60([\\s\\S]*?)\\x60\\x60\\x60/g, (_match, code) => {
                        const token = "@@CODEBLOCK" + codeBlocks.length + "@@";
                        codeBlocks.push(code);
                        return token;
                    });
                    const inlineCodes = [];
                    working = working.replace(/\\x60([^\\x60\\n]+)\\x60/g, (_match, code) => {
                        const token = "@@INLINECODE" + inlineCodes.length + "@@";
                        inlineCodes.push(code);
                        return token;
                    });
                    const urlRegex = new RegExp("https?:\\\\/\\\\/[^\\\\s<]+", "g");
                    const linkify = (text) =>
                        text.replace(urlRegex, (match) => {
                            const trimmed = match.replace(/[),.?!]+$/, "");
                            const suffix = match.slice(trimmed.length);
                            return '<a href="' + trimmed + '" target="_blank" rel="noopener">' + trimmed + "</a>" + suffix;
                        });
                    const applyInline = (text) =>
                        linkify(
                            text
                                .replace(/\\*\\*(.+?)\\*\\*/g, "<strong>$1</strong>")
                                .replace(/__(.+?)__/g, "<strong>$1</strong>")
                                .replace(/\\*(.+?)\\*/g, "<em>$1</em>")
                                .replace(/_(.+?)_/g, "<em>$1</em>")
                        );
                    const lines = working.split(/\\r?\\n/);
                    const html = [];
                    let listType = null;
                    const closeList = () => {
                        if (!listType) return;
                        html.push("</" + listType + ">");
                        listType = null;
                    };
                    for (const rawLine of lines) {
                        const line = rawLine.trim();
                        if (!line) {
                            closeList();
                            continue;
                        }
                        const codeTokenMatch = line.match(/^@@CODEBLOCK(\\d+)@@$/);
                        if (codeTokenMatch) {
                            closeList();
                            const idx = parseInt(codeTokenMatch[1] || "", 10);
                            html.push("<pre><code>" + (codeBlocks[idx] || "") + "</code></pre>");
                            continue;
                        }
                        if (line.startsWith("### ")) {
                            closeList();
                            html.push("<h3>" + applyInline(line.slice(4).trim()) + "</h3>");
                        } else if (line.startsWith("## ")) {
                            closeList();
                            html.push("<h2>" + applyInline(line.slice(3).trim()) + "</h2>");
                        } else if (line.startsWith("# ")) {
                            closeList();
                            html.push("<h1>" + applyInline(line.slice(2).trim()) + "</h1>");
                        } else if (line.startsWith("> ")) {
                            closeList();
                            html.push("<blockquote>" + applyInline(line.slice(2).trim()) + "</blockquote>");
                        } else if (/^[-*+]\\s+/.test(line)) {
                            if (listType !== "ul") {
                                closeList();
                                html.push("<ul>");
                                listType = "ul";
                            }
                            html.push("<li>" + applyInline(line.replace(/^[-*+]\\s+/, "")) + "</li>");
                        } else if (/^\\d+\\.\\s+/.test(line)) {
                            if (listType !== "ol") {
                                closeList();
                                html.push("<ol>");
                                listType = "ol";
                            }
                            html.push("<li>" + applyInline(line.replace(/^\\d+\\.\\s+/, "")) + "</li>");
                        } else {
                            closeList();
                            html.push("<p>" + applyInline(line) + "</p>");
                        }
                    }
                    closeList();
                    let output = html.join("");
                    inlineCodes.forEach((code, idx) => {
                        const token = "@@INLINECODE" + idx + "@@";
                        output = output.split(token).join("<code>" + code + "</code>");
                    });
                    return output;
                };

                const updateMarkdownPreview = () => {
                    if (!descriptionPreview) return;
                    const raw = descriptionInput?.value?.toString() || "";
                    const trimmed = raw.trim();
                    descriptionPreview.innerHTML = trimmed
                        ? renderMarkdown(trimmed)
                        : "<p class='subtle'>Start typing above to see a live preview.</p>";
                };

                const updatePreview = () => {
                    if (!previewFields || !previewCard) return;
                    const title = titleInput?.value?.toString().trim() || "Your listing title";
                    const description = descriptionInput?.value?.toString().trim() || "";
                    const summary = description
                        ? renderMarkdown(description)
                        : "<p>Add a short description to see the preview.</p>";
                    const categoryValue = categorySelect?.value?.toString().trim() || "";
                    const roleValue = roleSelect?.value?.toString().trim() || "";
                    const categoryLabel = formatCategoryLabel(categoryValue) || "Category";
                    const roleLabel = roleLabels?.[roleValue] || roleValue || "Role";
                    const sourceLabel = sourceGuildInput instanceof HTMLSelectElement
                        ? (sourceGuildInput.options[sourceGuildInput.selectedIndex]?.textContent || "").trim()
                        : "";
                    const fromLabel = sourceGuildInput?.value ? sourceLabel || "One guild" : "All servers";
                    const paymentSummary = buildPaymentSummary();
                    const normalizedPortfolioUrl = normalizeUrl(
                        portfolioUrlInput?.value || ""
                    );

                    if (previewFields.title) previewFields.title.textContent = title;
                    if (previewFields.headline) {
                        previewFields.headline.textContent =
                            categoryLabel && roleLabel
                                ? categoryLabel + " - " + roleLabel
                                : categoryLabel || roleLabel || "Category - Role";
                    }
                    if (previewFields.meta) {
                        previewFields.meta.textContent = "You - Draft";
                    }
                    if (previewFields.summary) previewFields.summary.innerHTML = summary;
                    if (previewFields.tags) {
                        const trust = [
                            '<span class="marketplace-card-verification unverified">Verification pending</span>',
                            normalizedPortfolioUrl
                                ? '<a class="marketplace-card-portfolio-link" href="' +
                                  escapeHtmlClient(normalizedPortfolioUrl) +
                                  '" target="_blank" rel="noopener"><span aria-hidden="true">' +
                                  portfolioIcon +
                                  '</span><span>Portfolio</span><strong>External showcase</strong></a>'
                                : "",
                        ]
                            .filter(Boolean)
                            .join("");
                        previewFields.tags.innerHTML = trust;
                    }
                    if (previewFields.details) {
                        const detailMarkup = [
                            '<span class="marketplace-card-fact"><span>Budget</span><strong>' +
                            escapeHtmlClient(paymentSummary) +
                            "</strong></span>",
                            '<span class="marketplace-card-fact"><span>Availability</span><strong>' +
                            escapeHtmlClient(fromLabel) +
                            "</strong></span>",
                        ].join("");
                        previewFields.details.innerHTML = detailMarkup;
                    }
                    if (previewFields.footer) {
                        previewFields.footer.textContent = "Draft preview - Web";
                    }
                    if (previewFields.badges) {
                        const premiumColor = premiumEnabled && premiumColorInput?.value ? premiumColorInput.value : "";
                        const premiumBadge = premiumColor ? ${premiumTagLiteral()} : "";
                        previewFields.badges.innerHTML = premiumBadge;
                    }
                    if (previewFields.media) {
                        const normalizedImageUrl = normalizeUrl(imageUrlInput?.value || "");
                        if (normalizedImageUrl) {
                            previewFields.media.innerHTML =
                                '<img src="' +
                                escapeHtmlClient(normalizedImageUrl) +
                                '" alt="Listing preview image" loading="lazy" />';
                            previewFields.media.style.display = "block";
                        } else {
                            previewFields.media.innerHTML = "";
                            previewFields.media.style.display = "none";
                        }
                    }
                    const premiumColor = premiumEnabled && premiumColorInput?.value ? premiumColorInput.value : "";
                    previewCard.classList.toggle("premium", Boolean(premiumColor));
                    if (premiumColor) {
                        previewCard.style.setProperty("--premium-accent", premiumColor);
                    } else {
                        previewCard.style.removeProperty("--premium-accent");
                    }
                    const decorationId = decorationSelect?.value || "";
                    const decoration = decorationId
                        ? decorationCatalog.find((item) => item.id === decorationId)
                        : null;
                    if (decoration) {
                        previewCard.classList.add("decorated");
                        previewCard.style.setProperty("--decoration-accent", decoration.accent);
                        previewCard.style.setProperty("--decoration-bg", decoration.background);
                    } else {
                        previewCard.classList.remove("decorated");
                        previewCard.style.removeProperty("--decoration-accent");
                        previewCard.style.removeProperty("--decoration-bg");
                    }
                };

                const DRAFT_KEY = "vindevs-marketplace-draft";
                let draftTimer = null;
                const setDraftStatus = (message, tone = "info") => {
                    if (!draftStatus) return;
                    draftStatus.textContent = message || "";
                    draftStatus.style.display = message ? "block" : "none";
                    draftStatus.style.color = tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };
                const buildDraft = () => ({
                    postId: postIdInput?.value?.toString() || "",
                    title: titleInput?.value?.toString() || "",
                    description: descriptionInput?.value?.toString() || "",
                    imageUrl: imageUrlInput?.value?.toString() || "",
                    portfolioUrl: portfolioUrlInput?.value?.toString() || "",
                    category: categorySelect?.value?.toString() || "",
                    role: roleSelect?.value?.toString() || "",
                    audience: audienceSelect?.value?.toString() || "",
                    sourceGuildId: sourceGuildInput?.value?.toString() || "",
                    paymentMethod: paymentMethodInput?.value?.toString() || "",
                    paymentUsd: paymentUsdInput?.value?.toString() || "",
                    paymentRobux: paymentRobuxInput?.value?.toString() || "",
                    paymentPercentage: paymentPercentageInput?.value?.toString() || "",
                    decorationId: decorationSelect?.value?.toString() || "",
                    premiumColor: premiumColorInput?.value?.toString() || "",
                    savedAt: new Date().toISOString(),
                });
                const isDraftEmpty = (draft) =>
                    ![
                        "title",
                        "description",
                        "imageUrl",
                        "portfolioUrl",
                        "category",
                        "role",
                        "audience",
                        "sourceGuildId",
                        "paymentMethod",
                        "paymentUsd",
                        "paymentRobux",
                        "paymentPercentage",
                        "decorationId",
                        "premiumColor",
                    ].some(
                        (key) =>
                            typeof draft?.[key] === "string" &&
                            draft[key].trim().length
                    );
                const saveDraft = () => {
                    try {
                        const draft = buildDraft();
                        if (isDraftEmpty(draft)) {
                            localStorage.removeItem(DRAFT_KEY);
                            return;
                        }
                        localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
                        setDraftStatus("Draft saved locally.", "success");
                    } catch (error) {
                        setDraftStatus("Unable to save draft locally.", "error");
                    }
                };
                const scheduleDraftSave = () => {
                    if (!window.localStorage) return;
                    if (draftTimer) window.clearTimeout(draftTimer);
                    draftTimer = window.setTimeout(saveDraft, 800);
                };
                const loadDraft = () => {
                    try {
                        const raw = localStorage.getItem(DRAFT_KEY);
                        if (!raw) return null;
                        return JSON.parse(raw);
                    } catch {
                        return null;
                    }
                };
                const applyDraft = (draft) => {
                    if (!draft || typeof draft !== "object") return;
                    if (postIdInput) postIdInput.value = draft.postId || "";
                    if (titleInput) titleInput.value = draft.title || "";
                    if (descriptionInput) descriptionInput.value = draft.description || "";
                    if (imageUrlInput) imageUrlInput.value = draft.imageUrl || "";
                    if (portfolioUrlInput) portfolioUrlInput.value = draft.portfolioUrl || "";
                    if (categorySelect) categorySelect.value = draft.category || "";
                    if (categorySelect) categorySelect.dispatchEvent(new Event("change"));
                    if (roleSelect) roleSelect.value = draft.role || "";
                    if (audienceSelect) {
                        audienceSelect.value = draft.audience || "";
                        audienceSelect.dispatchEvent(new Event("change"));
                    }
                    if (sourceGuildInput) sourceGuildInput.value = draft.sourceGuildId || "";
                    if (paymentMethodInput) paymentMethodInput.value = draft.paymentMethod || "";
                    if (paymentUsdInput) paymentUsdInput.value = draft.paymentUsd || "";
                    if (paymentRobuxInput) paymentRobuxInput.value = draft.paymentRobux || "";
                    if (paymentPercentageInput) paymentPercentageInput.value = draft.paymentPercentage || "";
                    if (decorationSelect) decorationSelect.value = draft.decorationId || "";
                    if (premiumColorInput) premiumColorInput.value = draft.premiumColor || "";
                    if (window.VinDevsSelectPanel?.refresh) {
                        window.VinDevsSelectPanel.refresh();
                    }
                    updatePreview();
                    updateMarkdownPreview();
                };
                const applyEditablePost = (payload) => {
                    if (!payload || typeof payload !== "object") return;
                    applyDraft(payload);
                    if (postIdInput) postIdInput.value = payload.postId || "";
                    if (submitButton) {
                        submitButton.textContent =
                            payload.postId ? "Review & Resubmit" : defaultSubmitLabel;
                    }
                    if (revisionBanner) {
                        revisionBanner.style.display =
                            payload.status === "RevisionsRequired" ? "flex" : "none";
                    }
                };
                const clearDraft = () => {
                    localStorage.removeItem(DRAFT_KEY);
                    if (draftBanner) draftBanner.style.display = "none";
                    setDraftStatus("", "info");
                };
                const isFormEmpty = () => {
                    const draft = buildDraft();
                    return isDraftEmpty(draft);
                };

                const onFormUpdate = () => {
                    updatePreview();
                    updateMarkdownPreview();
                    scheduleDraftSave();
                };

                const openConfirmModal = () => {
                    if (!confirmModal) return;
                    updatePreview();
                    updateMarkdownPreview();
                    if (confirmPreview && previewCard) {
                        confirmPreview.innerHTML = "";
                        const clone = previewCard.cloneNode(true);
                        if (clone instanceof HTMLElement) {
                            clone.removeAttribute("id");
                        }
                        confirmPreview.appendChild(clone);
                    }
                    confirmModal.classList.add("active");
                };

                const closeConfirmModal = () => {
                    confirmModal?.classList.remove("active");
                };

                const applyDecorationOptions = (exp) => {
                    if (!decorationSelect) return;
                    const inv = exp?.decorations?.inventory || [];
                    decorationSelect.innerHTML = '<option value="">Standard</option>';
                    inv.forEach((id) => {
                        const pack = decorationCatalog.find((item) => item.id === id);
                        if (!pack) {
                            const option = document.createElement("option");
                            option.value = id;
                            option.textContent = id.replace(/[-_]/g, " ");
                            decorationSelect.appendChild(option);
                            return;
                        }
                        const option = document.createElement("option");
                        option.value = pack.id;
                        option.textContent = pack.label;
                        decorationSelect.appendChild(option);
                    });
                    const active = exp?.decorations?.activeMarketplace || "";
                    if (active && inv.includes(active)) {
                        decorationSelect.value = active;
                    }
                    decorationSelect.disabled = !inv.length;
                    if (decorationHint) {
                        decorationHint.textContent = inv.length
                            ? "Only applied if you own the overlay."
                            : "You don't own any overlays yet. Buy them with VinTokens from your profile.";
                    }
                    if (window.VinDevsSelectPanel?.refresh) {
                        window.VinDevsSelectPanel.refresh();
                    }
                    updatePreview();
                };

                document.addEventListener("vindevs:experience", (event) => {
                    if (event?.detail) {
                        applyDecorationOptions(event.detail);
                    }
                });

                if (window.VinDevsExperience) {
                    applyDecorationOptions(window.VinDevsExperience);
                } else {
                    fetch("/api/experience")
                        .then((res) => res.json())
                        .then((payload) => applyDecorationOptions(payload?.experience || null))
                        .catch(() => {});
                }

                const getAllRoleKeys = () => {
                    const keys = new Set(baseRoleKeys);
                    Object.keys(roleLabels || {}).forEach((key) => keys.add(key));
                    return Array.from(keys);
                };

                const buildRoleOptions = (keys, placeholder) => {
                    const pool = Array.isArray(keys) ? keys : [];
                    const merged = [...pool, ...getAllRoleKeys()];
                    const uniqueKeys = Array.from(
                        new Set(
                            merged
                                .map((key) => (key || "").toString().trim())
                                .filter(Boolean)
                        )
                    ).sort((a, b) => {
                        const labelA = (roleLabels?.[a] || baseRoleLabels?.[a] || a)
                            .toString()
                            .toLowerCase();
                        const labelB = (roleLabels?.[b] || baseRoleLabels?.[b] || b)
                            .toString()
                            .toLowerCase();
                        return labelA.localeCompare(labelB);
                    });
                    const options = uniqueKeys
                        .map((roleKey) => {
                            const label = roleLabels?.[roleKey] ?? baseRoleLabels?.[roleKey] ?? roleKey;
                            return '<option value="' + escapeHtmlClient(roleKey) + '">' + escapeHtmlClient(label) + "</option>";
                        })
                        .join("");
                    return placeholder + options;
                };

                categorySelect?.addEventListener("change", (event) => {
                    if (!roleSelect) return;
                    const category = (event.target?.value || "").toLowerCase();
                    let roles = rolePresets?.[category] ?? [];
                    if (category === "hiring" || !roles.length) {
                        roles = getAllRoleKeys();
                    }
                    const placeholder =
                        category === "hiring"
                            ? '<option value="">Select role to hire</option>'
                            : '<option value="">Select role</option>';
                    roleSelect.innerHTML = buildRoleOptions(roles, placeholder);
                    roleSelect.setAttribute("required", "required");
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }
                    onFormUpdate();
                });


                if (categorySelect) {
                    categorySelect.dispatchEvent(new Event("change"));
                }

                resetButton?.addEventListener("click", () => {
                    if (editablePost) {
                        applyEditablePost(editablePost);
                    } else {
                        form?.reset();
                        if (postIdInput) postIdInput.value = "";
                    }
                    if (status) status.style.display = "none";
                    if (roleSelect) {
                        roleSelect.innerHTML =
                            roleSelect.innerHTML || '<option value="">Select role</option>';
                    }
                    updatePreview();
                    updateMarkdownPreview();
                    if (!editablePost) {
                        clearDraft();
                    }
                });

                form?.addEventListener("input", onFormUpdate);
                form?.addEventListener("change", onFormUpdate);
                if (editablePost) {
                    applyEditablePost(editablePost);
                } else {
                    updatePreview();
                    updateMarkdownPreview();
                }

                if (templateToolbar) {
                    templateToolbar.addEventListener("click", (event) => {
                        const button = event.target?.closest("[data-template]");
                        if (!button || !(button instanceof HTMLElement)) return;
                        const type = button.getAttribute("data-template") || "";
                        const templates = {
                            hiring:
                                "## Project summary\\n- What you need built\\n- Target deadline\\n- Scope (systems, features, assets)\\n\\n## Deliverables\\n- Deliverable 1\\n- Deliverable 2\\n\\n## Payment\\n- Method + budget range\\n\\n## Notes\\n- Timezone\\n- References or inspiration",
                            forhire:
                                "## What I do\\n- Primary specialties\\n- Platforms/tools\\n\\n## Recent wins\\n- Project 1 (what you shipped)\\n- Project 2 (impact)\\n\\n## Availability\\n- Hours per week\\n- Start date\\n\\n## Payment\\n- Preferred method\\n- Rate range",
                            short:
                                "- Goal and scope\\n- Deadline\\n- Payment method + amount\\n- Contact preference",
                        };
                        const snippet = templates[type];
                        if (!snippet || !descriptionInput) return;
                        const current = descriptionInput.value || "";
                        descriptionInput.value = current.trim()
                            ? current.trim() + "\\n\\n" + snippet
                            : snippet;
                        onFormUpdate();
                    });
                }

                if (draftSaveButton) {
                    draftSaveButton.addEventListener("click", (event) => {
                        event.preventDefault();
                        saveDraft();
                    });
                }

                if (draftRestoreButton || draftDiscardButton) {
                    const draft = loadDraft();
                    if (draft && !isDraftEmpty(draft) && !editablePost) {
                        if (isFormEmpty()) {
                            applyDraft(draft);
                            setDraftStatus("Draft restored.", "success");
                        } else if (draftBanner) {
                            draftBanner.style.display = "flex";
                        }
                    }
                }
                draftRestoreButton?.addEventListener("click", () => {
                    const draft = loadDraft();
                    if (draft) {
                        applyDraft(draft);
                        if (draftBanner) draftBanner.style.display = "none";
                        setDraftStatus("Draft restored.", "success");
                    }
                });
                draftDiscardButton?.addEventListener("click", () => {
                    clearDraft();
                });

                const buildPayload = () => {
                    if (!form) return {};
                    const formData = new FormData(form);
                    return Object.fromEntries(formData.entries());
                };

                let isSubmitting = false;
                const validatePayload = () => {
                    const errors = [];
                    const title = titleInput?.value?.toString().trim() || "";
                    const description = descriptionInput?.value?.toString().trim() || "";
                    const categoryValue = categorySelect?.value?.toString().trim() || "";
                    const roleValue = roleSelect?.value?.toString().trim() || "";
                    const paymentMethod = paymentMethodInput?.value?.toString().trim() || "";
                    const paymentUsd = paymentUsdInput?.value?.toString().trim() || "";
                    const paymentRobux = paymentRobuxInput?.value?.toString().trim() || "";
                    const paymentPercentage = paymentPercentageInput?.value?.toString().trim() || "";
                    const imageUrl = imageUrlInput?.value?.toString().trim() || "";
                    const portfolioUrl = portfolioUrlInput?.value?.toString().trim() || "";

                    if (title.length < 6 || title.length > 50) {
                        errors.push("Title must be 6–50 characters.");
                    }
                    if (description.length < 20 || description.length > 2048) {
                        errors.push("Description must be 20–2048 characters.");
                    }
                    if (!categoryValue) {
                        errors.push("Choose a category.");
                    }
                    if (!roleValue) {
                        errors.push("Choose a role.");
                    }
                    const audienceValue = audienceSelect?.value?.toString().trim() || "";
                    if (!audienceValue) {
                        errors.push("Choose who this listing is for.");
                    } else if (
                        (audienceValue === "b2c" || audienceValue === "b2b") &&
                        !activeOrgContext.canPostAsOrg
                    ) {
                        errors.push(
                            "Talent and Studios listings must be posted as an organization. Create or switch to one at /organizations/new.",
                        );
                    }
                    if (!paymentMethod) {
                        errors.push("Payment method is required.");
                    }
                    if (!paymentUsd && !paymentRobux && !paymentPercentage) {
                        errors.push("Add at least one payment amount.");
                    }
                    if (imageUrl && !normalizeUrl(imageUrl)) {
                        errors.push("Image must be a valid http or https URL.");
                    }
                    if (portfolioUrl && !normalizeUrl(portfolioUrl)) {
                        errors.push("Portfolio must be a valid http or https URL.");
                    }
                    return errors;
                };

                const submitListing = async () => {
                    if (!form || !status || !submitButton || isSubmitting) return;
                    const issues = validatePayload();
                    if (issues.length) {
                        const message = ["Please fix the following before submitting:", ...issues.map((item) => "- " + item)].join("\\n");
                        setStatusMessage(status, message, "error");
                        setStatusMessage(confirmStatus, message, "error");
                        return;
                    }
                    isSubmitting = true;
                    setStatusMessage(status, "", "info");
                    setStatusMessage(confirmStatus, "", "info");
                    submitButton.disabled = true;
                    submitButton.textContent = "Submitting...";
                    if (confirmSubmit) {
                        confirmSubmit.disabled = true;
                        confirmSubmit.textContent = "Submitting...";
                    }
                    try {
                        const response = await fetch("/api/marketplace", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(buildPayload()),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(result?.error ?? "Failed to create listing.");
                        }
                        setStatusMessage(
                            status,
                            postIdInput?.value
                                ? "Listing resubmitted for staff review. You'll be notified once staff finish the new pass."
                                : "Listing submitted for staff review. You'll be notified once it's approved.",
                            "success"
                        );
                        setStatusMessage(
                            confirmStatus,
                            "Listing sent. Staff review it next.",
                            "success"
                        );
                        form.reset();
                        if (postIdInput) postIdInput.value = "";
                        if (revisionBanner) revisionBanner.style.display = "none";
                        updatePreview();
                        updateMarkdownPreview();
                        clearDraft();
                        closeConfirmModal();
                    } catch (error) {
                        setStatusMessage(
                            status,
                            error?.message ?? "Failed to create listing. Please try again.",
                            "error"
                        );
                        setStatusMessage(
                            confirmStatus,
                            error?.message ?? "Failed to create listing.",
                            "error"
                        );
                    } finally {
                        isSubmitting = false;
                        submitButton.disabled = false;
                        submitButton.textContent = postIdInput?.value
                            ? "Review & Resubmit"
                            : "Review & Submit";
                        if (confirmSubmit) {
                            confirmSubmit.disabled = false;
                            confirmSubmit.textContent = "Confirm & Submit";
                        }
                    }
                };

                form?.addEventListener("submit", (event) => {
                    event.preventDefault();
                    const issues = validatePayload();
                    if (issues.length) {
                        const message = ["Please fix the following before submitting:", ...issues.map((item) => "- " + item)].join("\\n");
                        setStatusMessage(status, message, "error");
                        return;
                    }
                    openConfirmModal();
                });

                confirmSubmit?.addEventListener("click", submitListing);
                confirmCancel?.addEventListener("click", closeConfirmModal);
                confirmClose?.addEventListener("click", closeConfirmModal);
                confirmModal?.querySelector(".modal-backdrop")?.addEventListener("click", closeConfirmModal);

                // ---------- listing wizard navigation ----------
                (() => {
                    const stage = document.getElementById("mkStage");
                    if (!stage) return;
                    const steps = Array.from(stage.querySelectorAll(".wiz-step"));
                    if (!steps.length) return;
                    const progress = document.getElementById("mkProgress");
                    const countEl = document.getElementById("mkCount");
                    const dotsEl = document.getElementById("mkDots");
                    const backBtn = document.getElementById("mkBack");
                    const nextBtn = document.getElementById("mkNext");
                    const wizSubmit = document.getElementById("mkSubmit");
                    const TOTAL = steps.length;
                    let current = 0;
                    const setStepError = (index, message) => {
                        const el = steps[index] && steps[index].querySelector("[data-error]");
                        if (!el) return;
                        el.textContent = message || "";
                        el.hidden = !message;
                    };
                    const validateStep = (index) => {
                        setStepError(index, "");
                        if (index === 0) {
                            const t = (titleInput?.value || "").toString().trim();
                            const d = (descriptionInput?.value || "").toString().trim();
                            if (t.length < 6 || t.length > 50) { setStepError(index, "Title must be 6\\u201350 characters."); titleInput?.focus(); return false; }
                            if (d.length < 20 || d.length > 2048) { setStepError(index, "Description must be 20\\u20132048 characters."); descriptionInput?.focus(); return false; }
                        } else if (index === 1) {
                            const img = (imageUrlInput?.value || "").toString().trim();
                            const pf = (portfolioUrlInput?.value || "").toString().trim();
                            if (img && !normalizeUrl(img)) { setStepError(index, "Image must be a valid http or https URL."); imageUrlInput?.focus(); return false; }
                            if (pf && !normalizeUrl(pf)) { setStepError(index, "Portfolio must be a valid http or https URL."); portfolioUrlInput?.focus(); return false; }
                        } else if (index === 2) {
                            const aud = (audienceSelect?.value || "").toString().trim();
                            if (!aud) { setStepError(index, "Choose who this listing is for."); return false; }
                            if ((aud === "b2c" || aud === "b2b") && !activeOrgContext.canPostAsOrg) {
                                setStepError(index, "Talent and Studios listings must be posted as an organization. Create or switch to one at /organizations/new."); return false;
                            }
                            if (!(categorySelect?.value || "").toString().trim()) { setStepError(index, "Choose a category."); return false; }
                            if (!(roleSelect?.value || "").toString().trim()) { setStepError(index, "Choose a role."); return false; }
                        } else if (index === 3) {
                            if (!(paymentMethodInput?.value || "").toString().trim()) { setStepError(index, "Payment method is required."); paymentMethodInput?.focus(); return false; }
                            const hasAmount =
                                (paymentUsdInput?.value || "").toString().trim() ||
                                (paymentRobuxInput?.value || "").toString().trim() ||
                                (paymentPercentageInput?.value || "").toString().trim();
                            if (!hasAmount) { setStepError(index, "Add at least one payment amount."); return false; }
                        }
                        return true;
                    };
                    const renderDots = () => {
                        if (!dotsEl) return;
                        let html = "";
                        for (let i = 0; i < TOTAL; i++) {
                            html += '<span class="sell-wizard-dot' + (i === current ? " is-on" : (i < current ? " is-done" : "")) + '"></span>';
                        }
                        dotsEl.innerHTML = html;
                    };
                    const show = (n) => {
                        current = Math.max(0, Math.min(TOTAL - 1, n));
                        steps.forEach((panel, index) => {
                            const active = index === current;
                            panel.hidden = !active;
                            panel.classList.toggle("is-active", active);
                        });
                        const pct = Math.round(((current + 1) / TOTAL) * 100);
                        if (progress) progress.style.width = pct + "%";
                        if (countEl) countEl.textContent = (current + 1) + " / " + TOTAL;
                        if (backBtn) backBtn.hidden = current === 0;
                        const last = current === TOTAL - 1;
                        if (nextBtn) nextBtn.hidden = last;
                        if (wizSubmit) wizSubmit.hidden = !last;
                        renderDots();
                        if (last && typeof updatePreview === "function") updatePreview();
                        const field = steps[current].querySelector("input:not([type='hidden']), textarea, select");
                        if (field) setTimeout(() => field.focus(), 60);
                    };
                    nextBtn?.addEventListener("click", () => { if (validateStep(current)) show(current + 1); });
                    backBtn?.addEventListener("click", () => show(current - 1));
                    stage.addEventListener("keydown", (event) => {
                        if (event.key !== "Enter") return;
                        const target = event.target;
                        if (target && target.tagName === "TEXTAREA") return;
                        if (current === TOTAL - 1) return;
                        event.preventDefault();
                        if (validateStep(current)) show(current + 1);
                    });
                    show(0);
                })();
            });
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
            experienceFlags: {
                premiumActive,
                premiumExpiresAt,
            },
        }),
    );
}
