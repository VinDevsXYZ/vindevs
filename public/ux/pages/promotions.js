/**
 * Promotions page behaviour.
 *
 * Extracted from a ~165-line inline <script> string inside the route file,
 * where it was invisible to tsc, eslint and the bundler, re-serialised on every
 * request instead of being cached, and one of the blocks keeping
 * 'unsafe-inline' in the CSP.
 */
(() => {
    "use strict";

    const root = document.querySelector(".guild-setup-tabs");
    if (!root) return;

    const tabs = Array.from(document.querySelectorAll("[data-promo-tab]"));
    const panels = Array.from(document.querySelectorAll("[data-promo-panel]"));
    const statusEl = document.getElementById("promotion-checkout-status");
    const form = document.getElementById("promotion-checkout-form");
    const submitButton = form?.querySelector("[data-promo-submit]") ?? null;
    const urlHint = document.querySelector("[data-promo-url-hint]");
    const urlInput = document.getElementById("promotion-url-input");
    const paidPaused = form?.dataset.promoPaused === "true";

    /* ---------------------------------------------------------------- tabs */

    const setActive = (key, { focusTab = false, syncUrl = true } = {}) => {
        const known = tabs.some((tab) => tab.dataset.promoTab === key);
        const target = known ? key : tabs[0]?.dataset.promoTab;
        if (!target) return;

        tabs.forEach((tab) => {
            const on = tab.dataset.promoTab === target;
            tab.classList.toggle("is-active", on);
            tab.setAttribute("aria-selected", on ? "true" : "false");
            // Roving tabindex: one stop for the whole strip, arrows move within.
            tab.tabIndex = on ? 0 : -1;
            if (on && focusTab) tab.focus();
        });

        panels.forEach((panel) => {
            const on = panel.dataset.promoPanel === target;
            panel.classList.toggle("is-active", on);
            // `hidden` rather than an inline display write: the stylesheet
            // already owns .guild-setup-panel visibility, and an inline value
            // outranks every future media query while leaving the hidden panel
            // in the accessibility tree.
            panel.hidden = !on;
        });

        if (!syncUrl) return;
        const url = new URL(window.location.href);
        if (target === tabs[0]?.dataset.promoTab) url.searchParams.delete("tab");
        else url.searchParams.set("tab", target);
        history.replaceState({}, "", `${url.pathname}${url.search}`);
    };

    tabs.forEach((tab) => {
        tab.addEventListener("click", () => setActive(tab.dataset.promoTab));
        tab.addEventListener("keydown", (event) => {
            const index = tabs.indexOf(tab);
            let next = null;
            if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
            else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = tabs.length - 1;
            if (next === null) return;
            event.preventDefault();
            setActive(tabs[next].dataset.promoTab, { focusTab: true });
        });
    });

    document.querySelectorAll("[data-promo-tab-target]").forEach((trigger) => {
        trigger.addEventListener("click", () => {
            setActive(trigger.getAttribute("data-promo-tab-target"));
            const firstField = form?.querySelector("input, select, textarea");
            form?.scrollIntoView({ behavior: "smooth", block: "start" });
            if (firstField instanceof HTMLElement) {
                window.setTimeout(() => firstField.focus({ preventScroll: true }), 240);
            }
        });
    });

    /* -------------------------------------------------------------- status */

    const setStatus = (message, tone) => {
        if (!statusEl) return;
        statusEl.textContent = message || "";
        statusEl.hidden = !message;
        // The design system styles .form-status[data-tone=…] with !important,
        // which is why the old inline `style.color` writes rendered every tone
        // as the same muted grey, a failure looked exactly like a success.
        statusEl.dataset.tone = tone || "info";
        statusEl.setAttribute("role", tone === "error" ? "alert" : "status");
    };

    const setFieldError = (field, message) => {
        if (!field) return;
        field.setAttribute("aria-invalid", message ? "true" : "false");
        if (message) field.focus();
    };

    /* ------------------------------------------------------------ category */

    const currentCategory = () =>
        document.querySelector("input[name='category']:checked")?.value || "game";

    const syncCategoryCopy = () => {
        const category = currentCategory();
        const blocked = paidPaused && category === "game";
        if (submitButton) {
            submitButton.disabled = blocked;
            submitButton.textContent = blocked
                ? "Paid promotions are paused"
                : category === "game"
                  ? "Go to checkout"
                  : "Send request to staff";
        }
        if (urlHint) {
            urlHint.textContent =
                category === "game"
                    ? "Paste a Roblox game link. We read its stats before opening checkout."
                    : "Paste the website, server, product, or launch link. This opens a request for staff to review. It does not create a listing on this page.";
        }
    };

    document.querySelectorAll("input[name='category']").forEach((input) => {
        input.addEventListener("change", syncCategoryCopy);
    });
    syncCategoryCopy();

    /* ---------------------------------------------------------------- form */

    let inFlight = false;

    form?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (inFlight || !submitButton) return;

        const category = currentCategory();
        setFieldError(urlInput, null);
        if (urlInput instanceof HTMLInputElement && !urlInput.value.trim()) {
            setFieldError(urlInput, "required");
            setStatus("Add the link you want to promote.", "error");
            return;
        }

        inFlight = true;
        submitButton.disabled = true;
        submitButton.setAttribute("aria-busy", "true");
        setStatus(
            category === "game" ? "Opening checkout…" : "Sending your request…",
            "info",
        );

        try {
            const response = await fetch("/api/promoted-games/checkout", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify(Object.fromEntries(new FormData(form))),
            });
            const result = await response.json().catch(() => null);

            // A paused offer is the platform's own decision, not the buyer's
            // mistake. It used to be painted red as a failure they had caused.
            if (result?.paused) {
                setStatus(result.error, "info");
                return;
            }
            if (!response.ok || !result?.success) {
                if (response.status === 400) setFieldError(urlInput, "invalid");
                throw new Error(
                    result?.error ||
                        (category === "game"
                            ? "We could not start checkout. Try again shortly."
                            : "We could not send your request. Try again shortly."),
                );
            }
            if (result.ticketUrl) {
                window.location.href = result.ticketUrl;
                return;
            }
            if (result.url) {
                window.location.href = result.url;
                return;
            }
            throw new Error(
                "We could not open checkout. Nothing was charged. Try again shortly.",
            );
        } catch (error) {
            const offline =
                error instanceof TypeError ||
                /failed to fetch|networkerror/i.test(error?.message || "");
            setStatus(
                offline
                    ? "We could not reach VinDevs. Check your connection and try again."
                    : error?.message || "Something went wrong. Try again shortly.",
                "error",
            );
        } finally {
            inFlight = false;
            submitButton.removeAttribute("aria-busy");
            syncCategoryCopy();
        }
    });

    /* ------------------------------------------------------- stripe return */

    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get("payment");
    const stripeSessionId = params.get("session_id");
    const requestedTab = params.get("tab");

    // Strip the Stripe params immediately. Left in place they sit in a copyable
    // URL, and a refresh replays the banner and re-confirms a spent session.
    if (paymentStatus || stripeSessionId) {
        const cleaned = new URL(window.location.href);
        cleaned.searchParams.delete("payment");
        cleaned.searchParams.delete("session_id");
        history.replaceState({}, "", `${cleaned.pathname}${cleaned.search}`);
    }

    setActive(requestedTab || (paymentStatus ? "start" : tabs[0]?.dataset.promoTab), {
        syncUrl: false,
    });

    const confirmCheckout = async () => {
        if (!stripeSessionId) {
            // Reached only when session_id is missing, so nothing has been
            // checked against Stripe. The old copy asserted "Payment received"
            // on the strength of a query parameter anyone can type, which is
            // the shape of the documented double-charge incident.
            setStatus(
                "We could not confirm this payment automatically. Do not pay again. " +
                    "Open \u201cYour promotions\u201d and check the status there. If it still " +
                    "says \u201cPending payment\u201d in a few minutes, contact staff.",
                "error",
            );
            return;
        }
        setStatus("Confirming your payment…", "info");
        try {
            const response = await fetch("/api/payments/stripe/confirm", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ sessionId: stripeSessionId }),
            });
            const result = await response.json().catch(() => null);
            if (!response.ok || result?.status === "failed") {
                throw new Error(result?.error || "We could not confirm that payment.");
            }
            // The owner list below was server-rendered before this call, so it
            // still says "Pending payment". Announcing success over a
            // contradicting list is the shape of the documented double-charge
            // incident; reload so the page and the message agree.
            setStatus("Payment confirmed. Reloading your promotions…", "success");
            window.setTimeout(() => window.location.replace("/promoted-games?tab=start"), 700);
        } catch (error) {
            setStatus(
                `${error?.message || "We could not confirm this payment."} Do not pay again. If the promotion still says \u201cPending payment\u201d in a few minutes, contact staff with your Stripe receipt.`,
                "error",
            );
        }
    };

    if (paymentStatus === "success") void confirmCheckout();
    if (paymentStatus === "cancel") setStatus("Checkout cancelled. Nothing was charged.", "info");

    /* -------------------------------------------------------------- cancel */

    document.querySelectorAll("[data-promo-cancel]").forEach((button) => {
        button.addEventListener("click", async () => {
            const promoId = button.getAttribute("data-promo-id");
            if (!promoId) return;
            const confirmed = await window.VinDialog.confirm({
                title: "Cancel this promotion?",
                body:
                    "It keeps running until the end of the period you have already paid for, " +
                    "then stops. Nothing further is charged, and the current period is not refunded.",
                danger: true,
                confirmLabel: "Cancel promotion",
                cancelLabel: "Keep it running",
            });
            if (!confirmed) return;

            button.setAttribute("disabled", "true");
            button.setAttribute("aria-disabled", "true");
            const restore = button.textContent;
            button.textContent = "Cancelling…";
            try {
                const response = await fetch("/api/promoted-games/cancel", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({ promotionId: promoId }),
                });
                const result = await response.json().catch(() => null);
                if (!response.ok || !result?.success) {
                    throw new Error(
                        result?.error ||
                            "We could not cancel that promotion. It has not been cancelled and will be billed again.",
                    );
                }
                button.textContent = "Cancellation scheduled";
                const stopsOn = result.cancelAt
                    ? new Date(result.cancelAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                      })
                    : null;
                setStatus(
                    stopsOn
                        ? `Cancellation scheduled. This promotion stays listed until ${stopsOn}, then stops. Nothing further will be charged.`
                        : "Cancellation scheduled. This promotion stays listed until the end of the period you have already paid for, then stops. Nothing further will be charged.",
                    "success",
                );
            } catch (error) {
                button.removeAttribute("disabled");
                button.setAttribute("aria-disabled", "false");
                button.textContent = restore;
                setStatus(
                    error?.message ||
                        "We could not cancel that promotion. It has not been cancelled and will be billed again.",
                    "error",
                );
            }
        });
    });
})();
