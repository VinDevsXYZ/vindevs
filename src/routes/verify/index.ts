import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadVerifyView } from "@/views/verify";

// The reads, the onboarding defaults and the signed-in split live in
// src/views/verify/index.ts.

const serializeForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

export async function GET(req: Request, res: Response) {
    const view = await loadVerifyView(buildViewContext(req));
    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);
    if (view.kind !== "view")
        return res.status(view.status).send(view.message);

    const { shell, data } = view.envelope;

    if (!data.signedIn) {
        const body = `
            <section class="hero">
                <div>
                    <div class="subtle">Account</div>
                    <h1>Sign in to verify</h1>
                    <p>Link your Roblox account to unlock marketplace tools and portfolio publishing.</p>
                    <div style="margin-top:20px;">
                        <a class="apply-button" href="/login/start">Sign in with Discord</a>
                    </div>
                </div>
            </section>
        `;

        return res.send(renderPage({ ...shell, body }));
    }

    const { onboardingIntent, termsAccepted } = data;
    const onboardingConfig = data.onboarding;
    const onboardingConfigSerialized = serializeForScript(onboardingConfig);

    const body = `
        <div class="section-group verification-page">
            <section class="verification-hero">
                <div class="verification-hero__copy">
                    <div class="subtle">Account setup</div>
                    <h1>Choose your path!.</h1>
                    <p>Verification starts with onboarding. Pick why you'd use VinDevs, accept the marketplace terms, then connect Roblox from the same flow.</p>
                </div>
                <div class="verification-stepper" aria-label="Verification progress">
                    <div class="verification-step is-active">
                        <span>1</span>
                        <strong>Onboarding</strong>
                    </div>
                    <div class="verification-step" id="verification-oauth-step">
                        <span>2</span>
                        <strong>Roblox OAuth</strong>
                    </div>
                    <div class="verification-step" id="verification-sync-step">
                        <span>3</span>
                        <strong>Role sync</strong>
                    </div>
                </div>
            </section>

            <section class="verification-flow" aria-label="Verification onboarding">
                <article class="verification-card verification-card--primary" id="verification-onboarding-card">
                    <header class="verification-card__header">
                        <span class="verification-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" focusable="false">
                                <path d="M12 3 4.5 6.2v5.6c0 4.2 3.1 7.6 7.5 9.2 4.4-1.6 7.5-5 7.5-9.2V6.2L12 3Z" />
                                <path d="m8.8 12.2 2.1 2.1 4.6-5" />
                            </svg>
                        </span>
                        <div>
                            <p class="verification-kicker">Required</p>
                            <h2 id="verification-onboarding-title">Choose your path and complete onboarding</h2>
                        </div>
                    </header>
                    <p id="verification-onboarding-description" class="verification-muted">
                        Select the role flow you want VinDevs to prioritize.
                    </p>
                    <div class="verification-role-grid">
                        <button type="button" class="verification-role-card" data-onboarding-intent="creator">
                            <span class="verification-role-icon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" focusable="false"><path d="M4 18.5V5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v13A2.5 2.5 0 0 1 17.5 21h-11A2.5 2.5 0 0 1 4 18.5Z"/><path d="M8 8h8M8 12h5M8 16h7"/></svg>
                            </span>
                            <strong>Creator</strong>
                            <small>Sell, showcase, and publish work.</small>
                        </button>
                        <button type="button" class="verification-role-card" data-onboarding-intent="buyer">
                            <span class="verification-role-icon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" focusable="false"><path d="M6 7h15l-2 8H8L6 7Z"/><path d="M6 7 5.4 4H3"/><path d="M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"/></svg>
                            </span>
                            <strong>Buyer</strong>
                            <small>Hire safely and compare trust signals.</small>
                        </button>
                        <button type="button" class="verification-role-card" data-onboarding-intent="both">
                            <span class="verification-role-icon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" focusable="false"><path d="M7 8h10M7 16h10"/><path d="M8 4 4 8l4 4"/><path d="m16 12 4 4-4 4"/></svg>
                            </span>
                            <strong>Both</strong>
                            <small>Switch between client and creator workflows.</small>
                        </button>
                    </div>
                    <p id="verification-onboarding-path" class="verification-path"></p>
                    <div class="verification-guide-panel">
                        <p class="verification-kicker">Next setup</p>
                        <p id="verification-onboarding-guide"></p>
                    </div>
                    <label class="verification-terms">
                        <input type="checkbox" id="verification-onboarding-terms" ${
                            termsAccepted ? "checked" : ""
                        } />
                        <span>
                            <strong id="verification-onboarding-terms-label"></strong>
                            <a id="verification-onboarding-terms-link" class="ghost-link" href="#" target="_blank" rel="noopener">Read terms</a>
                        </span>
                    </label>
                    <p id="verification-onboarding-terms-status" class="verification-muted"></p>
                    <p id="verification-onboarding-context" class="verification-muted"></p>
                    <div id="verification-onboarding-actions" class="verification-actions"></div>
                    <button type="button" class="apply-button" id="verification-onboarding-save">Save required onboarding</button>
                    <p id="verification-onboarding-status" class="form-status" style="display:none;"></p>
                </article>

                <aside class="verification-card verification-card--oauth" id="verification-oauth-card" data-locked="true">
                    <header class="verification-card__header">
                        <span class="verification-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" focusable="false">
                                <path d="M12 3a9 9 0 1 0 9 9"/><path d="M13 3h8v8"/><path d="m21 3-9 9"/>
                            </svg>
                        </span>
                        <div>
                            <p class="verification-kicker">Roblox connection</p>
                            <h2>Connect once, unlock everywhere.</h2>
                        </div>
                    </header>
                    <div class="status-pill" id="verification-status" data-status="Loading">Checking status...</div>
                    <p class="status-caption" id="verification-status-description">Hold tight while we look up your current verification state.</p>
                    <div class="verification-oauth-actions">
                        <button type="button" class="apply-button" id="verification-open" disabled>Complete onboarding first</button>
                        <button type="button" class="ghost-button" id="verification-refresh">Refresh Status</button>
                    </div>
                    <p id="verification-message" class="form-status" style="display:none;"></p>
                    <article class="verification-summary-card" id="verification-summary-card" style="display:none;">
                        <h3>Linked Roblox account</h3>
                        <dl id="verification-summary"></dl>
                    </article>
                </aside>
            </section>
        </div>
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                const escapeHtml = (value) =>
                    String(value ?? "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");
                const statusBadge = document.getElementById("verification-status");
                const statusDescription = document.getElementById("verification-status-description");
                const openButton = document.getElementById("verification-open");
                const refreshButton = document.getElementById("verification-refresh");
                const messageEl = document.getElementById("verification-message");
                const summaryCard = document.getElementById("verification-summary-card");
                const summaryList = document.getElementById("verification-summary");
                const onboardingCard = document.getElementById("verification-onboarding-card");
                const oauthCard = document.getElementById("verification-oauth-card");
                const oauthStep = document.getElementById("verification-oauth-step");
                const syncStep = document.getElementById("verification-sync-step");
                const onboardingTitle = document.getElementById("verification-onboarding-title");
                const onboardingDescription = document.getElementById("verification-onboarding-description");
                const onboardingPath = document.getElementById("verification-onboarding-path");
                const onboardingContext = document.getElementById("verification-onboarding-context");
                const onboardingGuide = document.getElementById("verification-onboarding-guide");
                const onboardingActions = document.getElementById("verification-onboarding-actions");
                const onboardingStatus = document.getElementById("verification-onboarding-status");
                const onboardingTerms = document.getElementById("verification-onboarding-terms");
                const onboardingTermsLabel = document.getElementById("verification-onboarding-terms-label");
                const onboardingTermsLink = document.getElementById("verification-onboarding-terms-link");
                const onboardingTermsStatus = document.getElementById("verification-onboarding-terms-status");
                const onboardingSaveButton = document.getElementById("verification-onboarding-save");
                const onboardingButtons = Array.from(
                    document.querySelectorAll("[data-onboarding-intent]")
                );
                const onboardingConfig = ${onboardingConfigSerialized};
                const completionStatus = new URLSearchParams(window.location.search).get("status");

                let currentSession = null;
                let isLoading = false;
                let currentState = "unlinked";
                let onboardingState = {
                    onboardingIntent: ${JSON.stringify(onboardingIntent)},
                    termsAccepted: ${termsAccepted ? "true" : "false"},
                    termsAcceptedAt: null,
                };
                let selectedIntent = onboardingState.onboardingIntent || null;
                let termsChecked = onboardingState.termsAccepted === true;

                const updateStatusBadge = (label, statusKey) => {
                    if (!statusBadge) return;
                    statusBadge.textContent = label;
                    if (statusKey) {
                        statusBadge.setAttribute("data-status", statusKey);
                    }
                };

                const setStatusDescription = (text) => {
                    if (statusDescription) {
                        statusDescription.textContent = text;
                    }
                };

                const showMessage = (text, success = true) => {
                    if (!messageEl) return;
                    messageEl.textContent = text;
                    messageEl.style.display = text ? "block" : "none";
                    messageEl.style.color = success ? "#16f59b" : "#ff5c5c";
                };

                const setOnboardingStatus = (text, success = true) => {
                    if (!onboardingStatus) return;
                    onboardingStatus.textContent = text;
                    onboardingStatus.style.display = text ? "block" : "none";
                    onboardingStatus.style.color = success ? "#16f59b" : "#ff5c5c";
                };

                const getIntentLabel = (intent) => {
                    if (intent === "creator") return "Creator";
                    if (intent === "buyer") return "Buyer";
                    if (intent === "both") return "Both";
                    return "Not selected";
                };

                const resolvePath = (intent) => {
                    if (intent === "creator") return onboardingConfig?.paths?.creator || null;
                    if (intent === "buyer") return onboardingConfig?.paths?.buyer || null;
                    if (intent === "both") return onboardingConfig?.paths?.both || null;
                    return null;
                };

                const formatAcceptedAt = (value) => {
                    if (!value) return "";
                    try {
                        const parsed = new Date(value);
                        if (Number.isNaN(parsed.getTime())) return "";
                        return parsed.toLocaleString();
                    } catch {
                        return "";
                    }
                };

                const renderOnboarding = () => {
                    if (!onboardingCard) return;
                    onboardingCard.style.display = "block";
                    const path = resolvePath(selectedIntent);
                    if (onboardingState.termsAccepted === true) {
                        termsChecked = true;
                    }
                    if (onboardingTitle) {
                        onboardingTitle.textContent =
                            onboardingConfig?.title ||
                            "Choose your path and complete onboarding";
                    }
                    if (onboardingDescription) {
                        onboardingDescription.textContent =
                            onboardingConfig?.description ||
                            "Select your role path and save onboarding.";
                    }
                    if (onboardingPath) {
                        onboardingPath.textContent = path?.description
                            ? path.description
                            : "Pick Creator, Buyer, or Both to load your tailored setup guide.";
                    }
                    if (onboardingGuide) {
                        onboardingGuide.textContent = path?.quickGuide
                            ? path.quickGuide
                            : "Once you pick a path, your quick start guide appears here.";
                    }
                    if (onboardingContext) {
                        onboardingContext.textContent =
                            currentState === "linked"
                                ? "Verification linked. Saving onboarding updates your role path immediately."
                                : "You can save role/terms now. Link Roblox to activate automatic role sync.";
                    }
                    if (onboardingTermsLabel) {
                        onboardingTermsLabel.textContent =
                            onboardingConfig?.termsLabel ||
                            "I agree to the marketplace and escrow policy terms.";
                    }
                    if (onboardingTermsLink) {
                        onboardingTermsLink.href =
                            onboardingConfig?.termsUrl || "/legal/terms#marketplace";
                    }

                    onboardingButtons.forEach((button) => {
                        const buttonIntent = button.getAttribute("data-onboarding-intent");
                        if (!buttonIntent) return;
                        button.classList.toggle("is-active", buttonIntent === selectedIntent);
                        button.setAttribute(
                            "aria-pressed",
                            buttonIntent === selectedIntent ? "true" : "false"
                        );
                    });

                    if (onboardingTerms && "checked" in onboardingTerms) {
                        onboardingTerms.checked = termsChecked;
                    }
                    if (onboardingTermsStatus) {
                        const acceptedStamp = formatAcceptedAt(
                            onboardingState.termsAcceptedAt
                        );
                        onboardingTermsStatus.textContent = onboardingState.termsAccepted
                            ? acceptedStamp
                                ? "Terms accepted on " + acceptedStamp
                                : "Terms accepted."
                            : onboardingConfig?.termsRequired
                            ? "You must accept terms before saving onboarding."
                            : "Terms acceptance is optional.";
                    }

                    if (onboardingActions) {
                        onboardingActions.innerHTML = "";
                        const actions = Array.isArray(path?.actions) ? path.actions : [];
                        actions.forEach((action) => {
                            if (!action || !action.href || !action.label) return;
                            const link = document.createElement("a");
                            link.className = "verification-mini-link";
                            link.href = action.href;
                            link.textContent = action.label;
                            onboardingActions.appendChild(link);
                        });
                    }
                    updateVerificationStage();
                };

                const setOnboardingControlsDisabled = (disabled) => {
                    if (onboardingTerms && "disabled" in onboardingTerms) {
                        onboardingTerms.disabled = disabled;
                    }
                    if (onboardingSaveButton && "disabled" in onboardingSaveButton) {
                        onboardingSaveButton.disabled = disabled;
                    }
                    onboardingButtons.forEach((button) => {
                        button.disabled = disabled;
                    });
                };

                const saveOnboarding = async () => {
                    if (!selectedIntent) {
                        setOnboardingStatus(
                            "Select Creator, Buyer, or Both before saving onboarding.",
                            false
                        );
                        return;
                    }
                    if (
                        onboardingConfig?.termsRequired &&
                        !termsChecked &&
                        onboardingState.termsAccepted !== true
                    ) {
                        setOnboardingStatus(
                            "Accept terms before saving onboarding.",
                            false
                        );
                        return;
                    }

                    setOnboardingStatus("Saving onboarding...", true);
                    setOnboardingControlsDisabled(true);
                    try {
                        const response = await fetch("/api/profile/onboarding", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                intent: selectedIntent,
                                acceptTerms: termsChecked,
                            }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(
                                payload?.error || "Failed to save onboarding."
                            );
                        }
                        onboardingState = {
                            onboardingIntent: payload.onboardingIntent || null,
                            termsAccepted: payload.termsAccepted === true,
                            termsAcceptedAt: payload.termsAcceptedAt || null,
                        };
                        selectedIntent = onboardingState.onboardingIntent || selectedIntent;
                        termsChecked =
                            onboardingState.termsAccepted === true
                                ? true
                                : termsChecked;
                        renderOnboarding();
                        setLoadingState(false);
                        setOnboardingStatus(
                            "Onboarding updated: " +
                                getIntentLabel(selectedIntent) +
                                " path saved.",
                            true
                        );
                    } catch (error) {
                        setOnboardingStatus(
                            error && error.message
                                ? error.message
                                : "Failed to save onboarding.",
                            false
                        );
                    } finally {
                        setOnboardingControlsDisabled(false);
                    }
                };

                onboardingButtons.forEach((button) => {
                    button.addEventListener("click", () => {
                        const intent = button.getAttribute("data-onboarding-intent");
                        if (!intent) return;
                        selectedIntent = intent;
                        renderOnboarding();
                        setOnboardingStatus(
                            getIntentLabel(intent) + " path selected. Save to confirm.",
                            true
                        );
                    });
                });
                if (onboardingTerms && "addEventListener" in onboardingTerms) {
                    onboardingTerms.addEventListener("change", () => {
                        termsChecked =
                            onboardingState.termsAccepted === true
                                ? true
                                : Boolean(onboardingTerms.checked);
                        renderOnboarding();
                    });
                }
                onboardingSaveButton?.addEventListener("click", () => {
                    saveOnboarding();
                });

                const loadOnboardingState = async () => {
                    try {
                        const response = await fetch("/api/profile/onboarding", {
                            cache: "no-store",
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) return;
                        onboardingState = {
                            onboardingIntent: payload.onboardingIntent || null,
                            termsAccepted: payload.termsAccepted === true,
                            termsAcceptedAt: payload.termsAcceptedAt || null,
                        };
                        selectedIntent = onboardingState.onboardingIntent || selectedIntent;
                        termsChecked = onboardingState.termsAccepted === true;
                        renderOnboarding();
                    } catch {
                        // keep optimistic defaults from server render
                    }
                };

                const showCompletionMessage = () => {
                    if (!completionStatus) return;
                    const status = completionStatus.toLowerCase();
                    const messages = {
                        success: "Verification complete. Refreshing your status now.",
                        invalid: "That verification link is no longer valid. Start a new verification session.",
                        verify_failed: "Roblox verification failed. Try again in a new window.",
                        profile_update_failed:
                            "Verification succeeded, but we could not update your profile. Please refresh or try again.",
                    };
                    showMessage(messages[status] || "Verification update received. Refreshing status.", status === "success");
                };

                const renderSummary = (profile) => {
                    if (!summaryCard || !summaryList) return;
                    if (!profile) {
                        summaryCard.style.display = "none";
                        summaryList.innerHTML = "";
                        return;
                    }

                    const rows = [];
                    if (profile.displayName) {
                        rows.push(
                            '<div><dt>Display name</dt><dd>' +
                                escapeHtml(profile.displayName) +
                                "</dd></div>"
                        );
                    }
                    if (profile.username) {
                        rows.push(
                            '<div><dt>Username</dt><dd>' +
                                escapeHtml(profile.username) +
                                "</dd></div>"
                        );
                    }
                    rows.push(
                        '<div><dt>Roblox ID</dt><dd><code>' +
                            escapeHtml(profile.id) +
                            "</code></dd></div>"
                    );

                    summaryList.innerHTML = rows.join("");
                    summaryCard.style.display = "block";
                };

                const isOnboardingComplete = () => {
                    const hasIntent = Boolean(selectedIntent || onboardingState.onboardingIntent);
                    const hasTerms =
                        onboardingConfig?.termsRequired === false ||
                        termsChecked === true ||
                        onboardingState.termsAccepted === true;
                    return hasIntent && hasTerms;
                };

                const updateVerificationStage = () => {
                    const complete = isOnboardingComplete();
                    document.body?.setAttribute(
                        "data-verification-onboarding",
                        complete ? "complete" : "required"
                    );
                    oauthCard?.setAttribute("data-locked", complete ? "false" : "true");
                    oauthStep?.classList.toggle("is-active", complete);
                    syncStep?.classList.toggle("is-active", currentState === "linked");
                };

                const setLoadingState = (loading) => {
                    isLoading = loading;
                    updateVerificationStage();
                    if (openButton) {
                        openButton.disabled = loading || !isOnboardingComplete();
                        if (!loading && !isOnboardingComplete()) {
                            openButton.textContent = "Complete onboarding first";
                        }
                    }
                    if (refreshButton) refreshButton.disabled = loading;
                };

                const applyStatus = (payload) => {
                    currentSession = payload.session;
                    renderSummary(payload.profile);

                    switch (payload.status) {
                        case "linked":
                            currentState = "linked";
                            updateStatusBadge("Linked", "Linked");
                            setStatusDescription(
                                payload.profile
                                    ? "You are linked as " +
                                      (payload.profile.displayName || payload.profile.username || payload.profile.id) +
                                      ". You can re-link if you need to update the record."
                                    : "Your Discord account is verified. You can re-link anytime to update."
                            );
                            if (openButton) openButton.textContent = isOnboardingComplete()
                                ? "Re-link Account"
                                : "Complete onboarding first";
                            showMessage("");
                            break;
                        case "pending":
                            currentState = "pending";
                            updateStatusBadge("Awaiting verification", "Pending");
                            setStatusDescription(
                                "Open the Roblox prompt, complete authorization, then hit refresh once you return here."
                            );
                            if (openButton) openButton.textContent = isOnboardingComplete()
                                ? "Open Verification"
                                : "Complete onboarding first";
                            showMessage("");
                            break;
                        default:
                            currentState = "unlinked";
                            updateStatusBadge("Not Linked", "Draft");
                            setStatusDescription(
                                "Start a verification session to unlock VinDevs marketplace and portfolio tools."
                            );
                            if (openButton) openButton.textContent = isOnboardingComplete()
                                ? "Start Verification"
                                : "Complete onboarding first";
                            showMessage("");
                            break;
                    }
                    renderOnboarding();
                    setLoadingState(false);
                };

                const loadStatus = async (notifyError = false) => {
                    if (isLoading) return;
                    setLoadingState(true);
                    try {
                        const response = await fetch("/api/link/status", { cache: "no-store" });
                        if (!response.ok) {
                            throw new Error("Failed to fetch verification status.");
                        }
                        const payload = await response.json();
                        if (!payload || payload.success === false) {
                            const message =
                                payload?.error || "Failed to fetch verification status.";
                            throw new Error(message);
                        }
                        applyStatus(payload);
                    } catch (error) {
                        console.error(error);
                        if (notifyError) {
                            showMessage(error.message || "Failed to refresh status.", false);
                        }
                    } finally {
                        setLoadingState(false);
                    }
                };

                const openVerificationWindow = (authLink) => {
                    if (!authLink) return;
                    window.open(authLink, "_blank", "noopener");
                };

                const startVerification = async () => {
                    if (isLoading) return;
                    if (!isOnboardingComplete()) {
                        setOnboardingStatus(
                            "Onboarding is required before Roblox verification can start.",
                            false
                        );
                        onboardingCard?.scrollIntoView({ behavior: "smooth", block: "center" });
                        return;
                    }
                    setLoadingState(true);
                    showMessage("");
                    try {
                        const response = await fetch("/api/link/start", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(payload?.error || "Unable to start verification.");
                        }

                        currentSession = {
                            stateId: payload?.stateId ?? null,
                            authLink: payload?.authLink ?? null,
                        };

                        if (currentSession?.authLink) {
                            openVerificationWindow(currentSession.authLink);
                            showMessage("Verification window opened. Complete the Roblox prompt, then refresh your status.", true);
                        } else {
                            showMessage("Verification session created. Refresh your status to continue.", true);
                        }

                        await loadStatus(false);
                    } catch (error) {
                        console.error(error);
                        showMessage(error.message || "Failed to start verification.", false);
                    } finally {
                        setLoadingState(false);
                    }
                };

                openButton?.addEventListener("click", () => {
                    if (!isOnboardingComplete()) {
                        setOnboardingStatus(
                            "Save required onboarding before opening Roblox verification.",
                            false
                        );
                        onboardingCard?.scrollIntoView({ behavior: "smooth", block: "center" });
                        return;
                    }
                    if (currentSession?.authLink) {
                        openVerificationWindow(currentSession.authLink);
                        showMessage("If the Roblox window did not open, make sure pop-ups are allowed.", true);
                    } else {
                        startVerification();
                    }
                });

                refreshButton?.addEventListener("click", () => loadStatus(true));

                renderOnboarding();
                loadOnboardingState();
                loadStatus(false).then(showCompletionMessage);
            });
        </script>
    `;

    return res.send(renderPage({ ...shell, body }));
}
