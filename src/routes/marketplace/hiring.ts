import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import { renderMarketplaceSignInPrompt } from "@/services/AuthService/marketplaceAccess";
import { buildViewContext } from "@/views/_context";
import { load as loadHiringView } from "@/views/marketplace/hiring";
import { renderMarketplaceRateLimit } from "./_publicRead";

const escapeHtml = (value: unknown) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const flowSteps = [
    ["Discovery", "Compare verified developers"],
    ["Offer", "Send one simple offer"],
    ["Agreement", "They accept, terms lock"],
    ["Working", "Budget secured, work starts"],
    ["Delivery", "Review against the agreement"],
    ["Protected release", "Auto-release after 7 days"],
    ["Completed", "Verified for both portfolios"],
];

export async function GET(req: Request, res: Response) {
    const result = await loadHiringView(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind === "error") return renderMarketplaceRateLimit(res, result);
    const { shell, data } = result.envelope;
    const { canInteract, signInRedirect, listingId, action } = data;
    const actionLabel = {
        protected_hire: "Start protected hire",
        protected_request: "Create protected request",
        direct_hire: "Start direct hire",
    }[action];
    const listingIdJson = JSON.stringify(listingId).replace(/</g, "\\u003c");
    const heroActions = canInteract
        ? `<button class="apply-button" type="button" data-hiring-open="offer">${escapeHtml(actionLabel)}</button>
                    ${listingId ? `<button class="ghost-button" type="button" data-hiring-start-middleman>Open deal room</button>` : `<a class="ghost-button" href="/portfolios">Browse creators</a>`}`
        : `<a class="apply-button" href="${escapeHtml(
              `/login/start?redirect=${encodeURIComponent(signInRedirect)}`
          )}">Sign in to send an offer</a>
                    <a class="ghost-button" href="/portfolios">Browse creators</a>`;
    const signInPanel = canInteract
        ? ""
        : renderMarketplaceSignInPrompt({
              redirectTo: signInRedirect,
              heading: "Sign in to send an offer",
              body: "Read the whole protected hiring flow without an account. A protected deal names both parties, so sending the offer needs a signed-in Discord account.",
              note: "Funds are only released after approval and the seven-day protection window.",
              actionLabel: "Sign in with Discord",
              secondaryHref: "/marketplace",
              secondaryLabel: "Back to discovery",
          });

    const body = /* html */ `
        <section class="hero marketplace-hiring-hero">
            <div class="hero-content">
                <span class="subtle">VinDevs protected hiring</span>
                <h1>Direct hiring, protected by the platform</h1>
                <p>Buyer and creator work directly. VinDevs protects the contract, funds, evidence, delivery, and seven-day withdrawal window. Dispute staff only enter when a dispute is opened.</p>
                <div class="marketplace-hiring-actions">
                    ${heroActions}
                </div>
                ${listingId ? `<p class="marketplace-hiring-context">Starting from listing <code>${escapeHtml(listingId)}</code></p>` : ""}
                ${listingId ? `<p class="marketplace-hiring-context case-form-note" id="marketplace-middleman-status" role="status" aria-live="polite"></p>` : ""}
            </div>
            <aside class="marketplace-protection-card">
                <span class="marketplace-trust-kicker">Protection status</span>
                <strong>Funds stay protected</strong>
                <p>No creator withdrawal until approval and the seven-day protection period finish without a dispute.</p>
                <div class="marketplace-protection-facts">
                    <span>Direct 2-party contract</span>
                    <span>Funds held by VinDevs</span>
                    <span>7-day protection window</span>
                </div>
            </aside>
        </section>

        <div class="marketplace-hiring-overview">
                    <div class="panel marketplace-hiring-panel mp-demo" data-mp-demo>
                        <div class="marketplace-hiring-panel-head">
                            <div>
                                <span class="subtle">One protected lifecycle</span>
                                <h2>See a protected hire, step by step</h2>
                                <p>Watch the flow play out, or click any step to jump in. The screens below are an illustration of the interface, not real listings, prices, or performance figures.</p>
                            </div>
                            <span class="preview-chip verification-chip verified">Platform protected</span>
                        </div>
                        <div class="mp-demo__body">
                            <ol class="mp-demo__steps" aria-label="Protected hiring steps">
                                ${flowSteps
                                    .map(
                                        ([name, caption], index) => `
                                        <li>
                                            <button type="button" class="mp-demo__step${index === 0 ? " is-active" : ""}" data-mp-step="${index}"${index === 0 ? ' aria-current="step"' : ""}>
                                                <span class="mp-demo__num">${index + 1}</span>
                                                <span class="mp-demo__step-copy"><strong>${name}</strong><small>${caption}</small></span>
                                            </button>
                                        </li>`
                                    )
                                    .join("")}
                            </ol>
                            <div class="mp-demo__stage">
                                <div class="mp-demo__window" role="img" aria-label="Illustration of a protected hire, step by step. Sample interface only, with no real listings or figures.">
                                    <div class="mp-demo__titlebar" aria-hidden="true">
                                        <span class="mp-demo__dot"></span><span class="mp-demo__dot"></span><span class="mp-demo__dot"></span>
                                        <span class="mp-demo__addr">vindevs.xyz / deal room</span>
                                    </div>
                                    <div class="mp-demo__screen" data-mp-screen aria-hidden="true">
                                        <div class="mp-scene is-active" data-mp-scene="0">
                                            <span class="mp-scene__label">Browsing verified creators</span>
                                            <div class="mp-mock-list">
                                                <div class="mp-mock-card" data-mp-target>
                                                    <span class="mp-mock-ava">A</span>
                                                    <span class="mp-mock-lines"><b>Sample listing - UI engineer</b><i>Skill verified</i></span>
                                                    <span class="mp-mock-pill">Hire</span>
                                                </div>
                                                <div class="mp-mock-card mp-mock-card--dim">
                                                    <span class="mp-mock-ava">B</span>
                                                    <span class="mp-mock-lines"><b>Sample listing - 3D modeller</b><i>New creator</i></span>
                                                </div>
                                            </div>
                                        </div>
                                        <div class="mp-scene" data-mp-scene="1">
                                            <span class="mp-scene__label">Trust is specific and auditable</span>
                                            <div class="mp-mock-profile" data-mp-target>
                                                <div class="mp-mock-phead"><span class="mp-mock-ava">A</span><b>Sample profile</b><span class="mp-mock-chip">Skill verified</span></div>
                                                <ul class="mp-mock-checks">
                                                    <li>Protected deals completed</li>
                                                    <li>On-time delivery record</li>
                                                    <li>Dispute history</li>
                                                </ul>
                                            </div>
                                        </div>
                                        <div class="mp-scene" data-mp-scene="2">
                                            <span class="mp-scene__label">One funded contract, agreed by both</span>
                                            <div class="mp-mock-contract">
                                                <div class="mp-mock-row"><span>Scope</span><b>Sample scope</b></div>
                                                <div class="mp-mock-row"><span>Total</span><b>Agreed amount, held in protection</b></div>
                                                <div class="mp-mock-row"><span>Revisions</span><b>Agreed per milestone</b></div>
                                                <button class="mp-mock-btn" data-mp-target type="button" tabindex="-1">Accept &amp; fund</button>
                                            </div>
                                        </div>
                                        <div class="mp-scene" data-mp-scene="3">
                                            <span class="mp-scene__label">Every decision logged in the deal room</span>
                                            <div class="mp-mock-chat" data-mp-target>
                                                <div class="mp-mock-msg">Starting milestone 1, wireframes first.</div>
                                                <div class="mp-mock-msg mp-mock-msg--me">Approved, go ahead ✦</div>
                                            </div>
                                        </div>
                                        <div class="mp-scene" data-mp-scene="4">
                                            <span class="mp-scene__label">Fund and build through milestones</span>
                                            <div class="mp-mock-milestone" data-mp-target>
                                                <div class="mp-mock-mrow"><b>First milestone</b><span class="mp-mock-badge">Funded</span></div>
                                                <div class="mp-mock-bar"><i></i></div>
                                                <span class="mp-mock-sub">In progress</span>
                                            </div>
                                        </div>
                                        <div class="mp-scene" data-mp-scene="5">
                                            <span class="mp-scene__label">Submit deliverables, use revisions</span>
                                            <div class="mp-mock-file">
                                                <span class="mp-mock-fileicon" aria-hidden="true"></span>
                                                <span class="mp-mock-lines"><b>Delivery file</b><i>Revisions remaining</i></span>
                                                <button class="mp-mock-btn" data-mp-target type="button" tabindex="-1">Submit</button>
                                            </div>
                                        </div>
                                        <div class="mp-scene" data-mp-scene="6">
                                            <span class="mp-scene__label">Approve, then a seven-day hold</span>
                                            <div class="mp-mock-complete">
                                                <button class="mp-mock-btn mp-mock-btn--ok" data-mp-target type="button" tabindex="-1">Approve &amp; release</button>
                                                <span class="mp-mock-hold">Seven-day protection active</span>
                                            </div>
                                        </div>
                                        <span class="mp-demo__cursor" data-mp-cursor aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none"><path d="M5 2.5 19 10l-6.4 1.9L10.6 18 5 2.5Z" fill="currentColor" stroke="rgba(0,0,0,0.55)" stroke-width="0.8" stroke-linejoin="round"/></svg></span>
                                    </div>
                                </div>
                                <div class="mp-demo__controls">
                                    <button type="button" class="mp-demo__toggle" data-mp-toggle aria-pressed="true">Pause</button>
                                    <span class="mp-demo__hint">Illustration - auto-playing, click a step to explore</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <section class="panel marketplace-hiring-panel">
                        <span class="subtle">Protection model</span>
                        <h2>Risk controls before payment</h2>
                        <ul class="marketplace-policy-list">
                            <li>Block off-platform payment requests and warn both parties.</li>
                            <li>Screen identity, linked accounts, prior scam reports, and payment risk.</li>
                            <li>Require accepted scope, milestone amount, due date, and revisions.</li>
                            <li>Lock funded terms; every change needs both parties' approval.</li>
                            <li>Preserve messages, files, versions, approvals, and timestamps.</li>
                        </ul>
                    </section>
        </div>

        ${signInPanel}

        ${
            canInteract
                ? /* html */ `
        <div class="modal" id="marketplace-offer-modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content marketplace-offer-modal">
                <button class="modal-close" type="button" aria-label="Close">&times;</button>
                <span class="subtle">${escapeHtml(actionLabel)}</span>
                <h2>Send an offer</h2>
                <p>Describe what you need once. They accept, VinDevs protects the deal end-to-end, no contracts, no paperwork.</p>
                <form id="marketplace-offer-form">
                    <label>
                        <span>Relationship</span>
                        <select name="relationship" required>
                            <option value="B2C">Business to creator</option>
                            <option value="C2C">Creator to creator</option>
                            <option value="B2B">Business to business</option>
                        </select>
                    </label>
                    <label><span>Who are you hiring?</span><input name="target" value="${listingId ? `Listing ${escapeHtml(listingId)}` : ""}" placeholder="Vin / vindevs / Discord ID / Roblox user / best match" /></label>
                    <input type="hidden" name="selectedPostId" />
                    <div class="marketplace-candidate-tools">
                        <button class="ghost-button" type="button" data-candidate-search>Find best option</button>
                        <span id="marketplace-candidate-status" role="status" aria-live="polite"></span>
                    </div>
                    <div class="marketplace-candidate-results" id="marketplace-candidate-results" hidden></div>
                    <label><span>Project title</span><input name="title" required placeholder="Name the project you want built" /></label>
                    <label><span>Description</span><textarea name="scope" required rows="4" placeholder="Describe what you need, deliverables, references, anything that matters."></textarea></label>
                    <div class="marketplace-offer-fields">
                        <label><span>Budget (USD)</span><input name="budget" type="number" min="1" placeholder="840" /></label>
                        <label><span>Preferred deadline</span><input name="targetDate" type="date" /></label>
                        <label><span>Included revisions</span><input name="revisions" type="number" min="0" value="2" /></label>
                    </div>
                    <label>
                        <span>Match preference</span>
                        <select name="matchMode" required>
                            <option value="best-match">Best match</option>
                            <option value="direct">Use selected creator/listing</option>
                            <option value="open-call">Open call</option>
                        </select>
                    </label>
                    <button class="apply-button" type="submit">Send Offer</button>
                </form>
            </div>
        </div>
        `
                : ""
        }

        <div class="marketplace-hiring-toast" id="marketplace-hiring-toast" role="status" aria-live="polite"></div>
        <script>
            (() => {
                const toast = document.getElementById("marketplace-hiring-toast");
                const offerModal = document.getElementById("marketplace-offer-modal");
                const setOfferModal = (open) => {
                    if (!offerModal) return;
                    offerModal.classList.toggle("active", open);
                    offerModal.setAttribute("aria-hidden", open ? "false" : "true");
                };
                const showToast = (message) => {
                    if (!toast) return;
                    toast.textContent = message;
                    toast.classList.add("is-visible");
                    window.setTimeout(() => toast.classList.remove("is-visible"), 4200);
                };
                const escapeText = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
                const candidateStatus = document.getElementById("marketplace-candidate-status");
                const candidateResults = document.getElementById("marketplace-candidate-results");
                const setCandidateStatus = (message, isError = false) => {
                    if (!candidateStatus) return;
                    candidateStatus.textContent = message || "";
                    candidateStatus.classList.toggle("is-error", isError);
                };
                const renderCandidates = (candidates) => {
                    if (!candidateResults) return;
                    candidateResults.hidden = false;
                    if (!candidates.length) {
                        candidateResults.innerHTML = '<div class="marketplace-candidate-empty">No strong matches yet. Try a broader role or scope.</div>';
                        return;
                    }
                    candidateResults.innerHTML = candidates.map((candidate) => {
                        const reasons = Array.isArray(candidate.reasons) && candidate.reasons.length
                            ? candidate.reasons.map((reason) => '<span>' + escapeText(reason) + '</span>').join("")
                            : '<span>profile match</span>';
                        // No numeric confidence score in the tile: the ranking
                        // is conveyed by order, reasons, and the deal count.
                        const initial = escapeText((candidate.label || "?").trim().charAt(0).toUpperCase() || "?");
                        return (
                            '<button class="marketplace-candidate-card" type="button" data-candidate-pick data-post-id="' + escapeText(candidate.postId) + '" data-label="' + escapeText(candidate.label) + '">' +
                                '<span class="marketplace-candidate-score" aria-hidden="true">' + initial + '</span>' +
                                '<span class="marketplace-candidate-copy">' +
                                    '<strong>' + escapeText(candidate.label) + '</strong>' +
                                    '<small>' + escapeText(candidate.title) + ' - ' + escapeText(candidate.role) + '</small>' +
                                    '<em>' + reasons + '</em>' +
                                '</span>' +
                                '<span class="marketplace-candidate-stats">' +
                                    '<b>' + escapeText(candidate.stats?.deals || 0) + '</b><small>deals</small>' +
                                '</span>' +
                            '</button>'
                        );
                    }).join("");
                };
                const findCandidates = async () => {
                    const form = document.getElementById("marketplace-offer-form");
                    if (!form) return;
                    const data = new FormData(form);
                    const params = new URLSearchParams({
                        target: String(data.get("target") || ""),
                        role: String(data.get("title") || ""),
                        scope: String(data.get("scope") || ""),
                        budget: String(data.get("budget") || ""),
                    });
                    setCandidateStatus("Searching approved creators...");
                    try {
                        const response = await fetch("/api/marketplace/hiring/candidates?" + params.toString(), {
                            credentials: "same-origin",
                        });
                        const payload = await response.json().catch(() => ({ success: false, error: "Search failed." }));
                        if (!response.ok || !payload.success) throw new Error(payload.error || "Search failed.");
                        renderCandidates(payload.candidates || []);
                        setCandidateStatus((payload.candidates || []).length ? "Best matches ranked." : "No matches found.", !(payload.candidates || []).length);
                    } catch (error) {
                        setCandidateStatus(error.message || "Search failed.", true);
                    }
                };
                document.querySelectorAll("[data-hiring-open='offer']").forEach((button) => {
                    button.addEventListener("click", () => setOfferModal(true));
                });
                document.querySelector("[data-candidate-search]")?.addEventListener("click", findCandidates);
                candidateResults?.addEventListener("click", (event) => {
                    const pick = event.target.closest("[data-candidate-pick]");
                    if (!pick) return;
                    const form = document.getElementById("marketplace-offer-form");
                    const targetInput = form?.querySelector("[name='target']");
                    const selectedPost = form?.querySelector("[name='selectedPostId']");
                    if (targetInput) targetInput.value = pick.getAttribute("data-label") || "";
                    if (selectedPost) selectedPost.value = pick.getAttribute("data-post-id") || "";
                    candidateResults.querySelectorAll(".marketplace-candidate-card").forEach((node) => node.classList.remove("is-selected"));
                    pick.classList.add("is-selected");
                    setCandidateStatus("Candidate selected.");
                });
                const listingId = ${listingIdJson};
                const middlemanStatus = document.getElementById("marketplace-middleman-status");
                // State via class + shared shell tokens (.case-form-note.is-error),
                // never element.style hex colors.
                const setMiddlemanStatus = (message, ok = true) => {
                    if (!middlemanStatus) return;
                    middlemanStatus.textContent = message || "";
                    middlemanStatus.classList.toggle("is-error", !ok);
                };
                document.querySelectorAll("[data-hiring-start-middleman]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        if (!listingId) {
                            setOfferModal(true);
                            return;
                        }
                        button.disabled = true;
                        const previousText = button.textContent;
                        button.textContent = "Creating room...";
                        setMiddlemanStatus("Creating protected deal room...");
                        try {
                            const response = await fetch("/api/marketplace/apply", {
                                method: "POST",
                                credentials: "same-origin",
                                headers: {
                                    "Content-Type": "application/json",
                                    ...(document.querySelector('meta[name="csrf-token"]')?.content
                                        ? { "x-csrf-token": document.querySelector('meta[name="csrf-token"]').content }
                                        : {}),
                                },
                                body: JSON.stringify({ postId: listingId }),
                            });
                            const result = await response.json().catch(() => null);
                            if (response.status === 401) {
                                window.location.href =
                                    "/login/start?redirect=" +
                                    encodeURIComponent(window.location.href);
                                return;
                            }
                            if (!response.ok || !result?.conversationUrl) {
                                throw new Error(result?.error || "Unable to create deal room.");
                            }
                            setMiddlemanStatus("Deal room ready. Redirecting...");
                            window.location.href = result.conversationUrl;
                        } catch (error) {
                            setMiddlemanStatus(error?.message || "Unable to create deal room.", false);
                            button.disabled = false;
                            button.textContent = previousText || "Open deal room";
                        }
                    });
                });
                offerModal?.querySelectorAll(".modal-close, .modal-backdrop").forEach((button) => {
                    button.addEventListener("click", () => setOfferModal(false));
                });
                document.getElementById("marketplace-offer-form")?.addEventListener("submit", (event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const data = new FormData(form);
                    const title = String(data.get("title") || "Protected request").trim();
                    const selectedPostId = String(data.get("selectedPostId") || "").trim();
                    const scope = String(data.get("scope") || "").trim();
                    const postId = selectedPostId || listingId;
                    if (!postId) {
                        setCandidateStatus("Pick a creator/listing first. Use Find best option, then select one.", true);
                        findCandidates();
                        return;
                    }
                    const submit = form.querySelector("[type='submit']");
                    const previous = submit?.textContent || "Send Offer";
                    if (submit) {
                        submit.disabled = true;
                        submit.textContent = "Sending offer...";
                    }
                    fetch("/api/marketplace/apply", {
                        method: "POST",
                        credentials: "same-origin",
                        headers: {
                            "Content-Type": "application/json",
                            ...(document.querySelector('meta[name="csrf-token"]')?.content
                                ? { "x-csrf-token": document.querySelector('meta[name="csrf-token"]').content }
                                : {}),
                        },
                        body: JSON.stringify({
                            postId,
                            projectTitle: title,
                            note: scope,
                            hiringRole: String(data.get("relationship") || ""),
                            budgetUsd: String(data.get("budget") || ""),
                            targetDate: String(data.get("targetDate") || ""),
                            revisions: String(data.get("revisions") || "").trim()
                                ? String(data.get("revisions")) + " included revision(s)"
                                : "",
                        }),
                    })
                        .then((response) =>
                            response.json().catch(() => ({ success: false, error: "Unable to create deal." })).then((payload) => {
                                if (!response.ok || !payload?.success) throw new Error(payload?.error || "Unable to create deal.");
                                return payload;
                            })
                        )
                        .then((payload) => {
                            showToast("Offer sent, taking you to the deal…");
                            window.location.href = payload.conversationUrl || "/cases/" + encodeURIComponent(payload.caseId);
                        })
                        .catch((error) => {
                            setCandidateStatus(error?.message || "Unable to create deal.", true);
                            showToast(error?.message || "Unable to create deal.");
                        })
                        .finally(() => {
                            if (submit) {
                                submit.disabled = false;
                                submit.textContent = previous;
                            }
                        });
                });

                // ---- Protected-hire walkthrough demo -----------------------
                (function initHiringDemo() {
                    const demo = document.querySelector("[data-mp-demo]");
                    if (!demo) return;
                    const screen = demo.querySelector("[data-mp-screen]");
                    const cursor = demo.querySelector("[data-mp-cursor]");
                    const scenes = Array.prototype.slice.call(demo.querySelectorAll("[data-mp-scene]"));
                    const stepButtons = Array.prototype.slice.call(demo.querySelectorAll("[data-mp-step]"));
                    const toggle = demo.querySelector("[data-mp-toggle]");
                    if (!screen || !scenes.length) return;
                    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                    const total = scenes.length;
                    let index = 0;
                    let timer = null;
                    let playing = !reduce;

                    const moveCursor = (target) => {
                        if (!cursor || !target || reduce) return;
                        const s = screen.getBoundingClientRect();
                        const t = target.getBoundingClientRect();
                        const x = (t.left - s.left) + t.width / 2;
                        const y = (t.top - s.top) + t.height / 2;
                        cursor.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)";
                    };
                    const poke = (target) => {
                        if (!target || reduce) return;
                        target.classList.add("is-poked");
                        window.setTimeout(() => target.classList.remove("is-poked"), 520);
                    };
                    const activate = (i, animate) => {
                        index = (i % total + total) % total;
                        scenes.forEach((sc, j) => sc.classList.toggle("is-active", j === index));
                        stepButtons.forEach((st, j) => {
                            const on = j === index;
                            st.classList.toggle("is-active", on);
                            if (on) st.setAttribute("aria-current", "step");
                            else st.removeAttribute("aria-current");
                        });
                        const target = scenes[index].querySelector("[data-mp-target]");
                        if (animate === false) {
                            moveCursor(target);
                        } else {
                            window.setTimeout(() => {
                                moveCursor(target);
                                window.setTimeout(() => poke(target), 640);
                            }, 140);
                        }
                    };
                    const stop = () => { if (timer) { window.clearInterval(timer); timer = null; } };
                    const start = () => { stop(); if (reduce) return; timer = window.setInterval(() => activate(index + 1, true), 3200); };
                    const setPlaying = (next) => {
                        playing = next;
                        if (toggle) {
                            toggle.textContent = next ? "Pause" : "Play";
                            toggle.setAttribute("aria-pressed", String(next));
                        }
                        if (next) start(); else stop();
                    };

                    stepButtons.forEach((st, j) => st.addEventListener("click", () => {
                        activate(j, true);
                        if (playing) start();
                    }));
                    if (toggle) toggle.addEventListener("click", () => setPlaying(!playing));

                    document.addEventListener("visibilitychange", () => {
                        if (document.hidden) stop();
                        else if (playing) start();
                    });
                    window.addEventListener("resize", () => {
                        const target = scenes[index].querySelector("[data-mp-target]");
                        moveCursor(target);
                    }, { passive: true });
                    if ("IntersectionObserver" in window) {
                        const io = new IntersectionObserver((entries) => {
                            entries.forEach((entry) => {
                                if (entry.isIntersecting) { if (playing) start(); }
                                else stop();
                            });
                        }, { threshold: 0.25 });
                        io.observe(demo);
                    }

                    activate(0, false);
                    if (toggle) {
                        toggle.textContent = playing ? "Pause" : "Play";
                        toggle.setAttribute("aria-pressed", String(playing));
                    }
                    if (playing) start();
                })();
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
