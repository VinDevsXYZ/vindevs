/* VinDevs Assets, discovery runtime.
   Owns the homepage: instant search with grouped suggestions, chip filters
   with URL sync, browse↔results morphing, shelf rails, saves (device-local
   wishlist), and the cart drawer. Card DOM mirrors the server renderer in
   src/routes/marketplace/assets/_cards.ts, keep both in sync. */
(() => {
    "use strict";

    const BOOT = window.__AM_BOOT__ || {};
    /* A viewer without marketplace interaction access. The server redacts both
       the SSR page and the listings API for them, and this flag keeps the
       client repaint honest too: no Discord identity, no seller snowflake in
       the DOM, and none in the URL. Never a reason to show a different set of
       listings, only a different amount of identity. */
    const PUBLIC_VIEWER = BOOT.publicViewer === true;
    const CART_KEY = "vindevs.assetCart";
    const CART_META_KEY = "vindevs.assetCartMeta";
    const SAVES_KEY = "vindevs.assetSaves";
    const RECENTS_KEY = "vindevs.assetSearches";
    /* Stripe checkout session id stashed at checkout time so the return page
       can confirm with the server even if the redirect drops ?session_id=. */
    const PENDING_SESSION_KEY = "vindevs.assetCheckoutSession";
    const PAGE_SIZE = 24;
    const DEBOUNCE_MS = 220;

    const $ = (sel, root) => (root || document).querySelector(sel);
    const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

    const page = $(".am-page");
    if (!page) return;

    /* ---------------- storage ---------------- */
    const readJson = (key, fallback) => {
        try {
            const parsed = JSON.parse(localStorage.getItem(key));
            return parsed == null ? fallback : parsed;
        } catch (err) {
            return fallback;
        }
    };
    const writeJson = (key, value) => {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (err) {
            /* storage full/blocked, feature degrades quietly */
        }
    };

    const state = {
        query: BOOT.initial && BOOT.initial.search ? BOOT.initial.search : "",
        category: (BOOT.initial && BOOT.initial.category) || "",
        assetType: (BOOT.initial && BOOT.initial.assetType) || "",
        tag: (BOOT.initial && BOOT.initial.tag) || "",
        /* `sellerId` is a Discord snowflake. A public viewer is never handed
           one, so the filter is not available to them either. */
        sellerId: PUBLIC_VIEWER ? "" : (BOOT.initial && BOOT.initial.sellerId) || "",
        sort: (BOOT.initial && BOOT.initial.sort) || "popular",
        price: (BOOT.initial && BOOT.initial.price) || "",
        browseAll: Boolean(BOOT.initial && BOOT.initial.all),
        savedOnly: false,
        pageNo: 1,
        total: 0,
        listings: [],
        cart: (readJson(CART_KEY, []) || []).filter(Boolean),
        cartMeta: readJson(CART_META_KEY, {}) || {},
        saves: (readJson(SAVES_KEY, []) || []).filter(Boolean),
        recents: (readJson(RECENTS_KEY, []) || []).filter(Boolean),
        fetchSeq: 0,
        suggestSeq: 0,
    };

    const PRICE_PRESETS = {
        under10: { label: "Under $10", max: 10 },
        mid: { label: "$10–$25", min: 10, max: 25 },
        upper: { label: "$25–$75", min: 25, max: 75 },
        premium: { label: "$75+", min: 75 },
    };

    const CATEGORY_LABELS = {
        models: "Models",
        scripts: "Scripts",
        ui: "UI Kits",
        builds: "Builds",
        audio: "Audio",
        other: "Other",
    };

    const ICONS = {
        heart: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20s-7-4.35-9.33-8.53C1.2 8.8 2.6 5.5 5.87 5.06 7.83 4.8 9.5 5.7 12 8.09c2.5-2.39 4.17-3.29 6.13-3.03 3.27.44 4.67 3.74 3.2 6.41C19 15.65 12 20 12 20Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
        cartPlus: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5h2l2 11h9l2-7H7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10" cy="20" r="1.2" fill="currentColor"/><circle cx="17" cy="20" r="1.2" fill="currentColor"/><path d="M15 3.5v5M12.5 6h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        check: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12.5l4.2 4L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3.4l2.47 5.3 5.8.62-4.33 3.92 1.2 5.72L12 16.06 6.86 18.96l1.2-5.72L3.73 9.32l5.8-.62L12 3.4Z"/></svg>',
        search: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.4" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.4 4.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
        clock: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.7"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        spark: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
        close: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5.8 5.8 12.4 12.4M18.2 5.8 5.8 18.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    };

    const esc = (value) =>
        String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

    /* Seller label for painted results. Signed-in viewers see the tag the API
       returns. For a public viewer the API is already redacted server-side, so
       this is the second line of defence: anything still shaped like a Discord
       snowflake or a username#discriminator is replaced with the same neutral
       label the server uses, and it can never reach the DOM. */
    const NEUTRAL_SELLER = "VinDevs creator";
    const looksLikeDiscordIdentity = (value) =>
        /^\d{15,21}$/.test(value) || /#\d{1,5}$/.test(value);
    const sellerLabel = (seller) => {
        const tag = String((seller && seller.tag) || "");
        if (!PUBLIC_VIEWER) return tag || "Seller";
        if (!tag || looksLikeDiscordIdentity(tag)) return NEUTRAL_SELLER;
        return tag;
    };

    const formatPrice = (priceUsd) => {
        if (typeof priceUsd !== "number") return "On request";
        if (Number.isInteger(priceUsd)) return "$" + priceUsd;
        return "$" + priceUsd.toFixed(2);
    };

    /* ---------------- card renderer (mirror of _cards.ts) ------------- */
    const NEW_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

    const renderCard = (listing) => {
        const href = "/marketplace/assets/" + encodeURIComponent(listing.id);
        const title = esc(listing.title);
        const price = esc(formatPrice(listing.priceUsd));
        const stamp = listing.approvedAt || listing.createdAt;
        const fresh = stamp && Date.now() - new Date(stamp).getTime() < NEW_WINDOW_MS;
        const discount =
            typeof listing.priceUsd === "number" &&
            typeof listing.compareAtUsd === "number" &&
            listing.compareAtUsd > listing.priceUsd
                ? Math.round((1 - listing.priceUsd / listing.compareAtUsd) * 100)
                : null;

        const badges = [];
        if (listing.staffPick) badges.push('<span class="am-badge am-badge--pick">Staff pick</span>');
        else if (listing.featured) badges.push('<span class="am-badge am-badge--pick">Featured</span>');
        if (fresh) badges.push('<span class="am-badge am-badge--new">New</span>');
        if (discount && discount >= 5) badges.push('<span class="am-badge am-badge--deal">−' + discount + "%</span>");

        const media = listing.thumbnailUrl
            ? '<img src="' + esc(listing.thumbnailUrl) + '" alt="" loading="lazy" onerror="this.closest(\'.am-card__media\').classList.add(\'is-missing\');this.remove();" />'
            : "";
        const watermark = listing.watermarkUrl
            ? '<span class="am-card__wm am-card__wm--img"><img src="' + esc(listing.watermarkUrl) + '" alt="" loading="lazy" /></span>'
            : listing.watermarkText
              ? '<span class="am-card__wm">' + esc(listing.watermarkText) + "</span>"
              : "";

        /* No rating yet renders nothing (mirror of _cards.ts): a page of
           "Unrated" labels is zero-value noise on a young catalog. */
        const ratingAvg = listing.rating && listing.rating.count ? Number(listing.rating.average || 0).toFixed(1) : null;
        const rating = ratingAvg
            ? '<span class="am-card__rating" data-vd-tip="' + ratingAvg + ' out of 5 from ' + listing.rating.count + ' review' + (listing.rating.count === 1 ? "" : "s") + '">' + ICONS.star + ratingAvg + "<em>(" + listing.rating.count + ")</em></span>"
            : "";

        const sold = listing.purchaseCount > 0 ? '<span class="am-card__sold">' + listing.purchaseCount + " sold</span>" : "";
        const verified = listing.seller && listing.seller.verifiedBadge
            ? '<span class="am-verified" data-vd-tip="Verified seller">' + ICONS.check + "</span>"
            : "";
        const compare = discount && discount >= 5
            ? "<s>$" + (listing.compareAtUsd % 1 ? listing.compareAtUsd.toFixed(2) : listing.compareAtUsd) + "</s>"
            : "";
        const styled = listing.decoration
            ? ' am-card--styled" style="--decoration-accent:' + esc(listing.decoration.accent)
            : "";
        const purchasable = typeof listing.priceUsd === "number";

        return (
            '<article class="am-card' + styled + '" data-listing-id="' + esc(listing.id) + '">' +
            '<a class="am-card__media" href="' + href + '" tabindex="-1" aria-hidden="true">' +
            media +
            '<span class="am-card__noimg">' + ICONS.spark + "</span>" +
            watermark +
            (badges.length ? '<span class="am-card__badges">' + badges.join("") + "</span>" : "") +
            '<span class="am-card__price">' + price + compare + "</span>" +
            "</a>" +
            '<div class="am-card__actions">' +
            '<button type="button" class="am-iconbtn" data-save-toggle data-id="' + esc(listing.id) + '" aria-label="Save ' + title + '" aria-pressed="false" data-vd-tip="Save">' + ICONS.heart + "</button>" +
            (purchasable
                ? '<button type="button" class="am-iconbtn" data-cart-quick data-id="' + esc(listing.id) + '" aria-label="Add ' + title + ' to cart" data-vd-tip="Add to cart">' + ICONS.cartPlus + "</button>"
                : "") +
            "</div>" +
            '<div class="am-card__body">' +
            '<div class="am-card__scan"><span class="am-card__cat">' + esc(listing.category || "Asset") + "</span>" + rating + "</div>" +
            '<a class="am-card__title" href="' + href + '">' + title + "</a>" +
            '<div class="am-card__seller"><span class="am-card__by">by ' + esc(sellerLabel(listing.seller)) + "</span>" + verified + sold + "</div>" +
            "</div>" +
            "</article>"
        );
    };

    /* ---------------- elements ---------------- */
    const searchWrap = $("#am-searchbox");
    const searchInput = $("#am-search-input");
    const searchClear = $("#am-search-clear");
    const suggest = $("#am-suggest");
    const resultsGrid = $("#am-results-grid");
    const resultsCount = $("#am-results-count");
    const resultsEmpty = $("#am-results-empty");
    const loadMoreBtn = $("#am-load-more");
    const activebar = $("#am-activebar");
    const toastEl = $("#am-toast");
    const cartDrawer = $("#asset-cart");
    const cartBackdrop = $("#am-cart-backdrop");
    const cartItems = $("#asset-cart-items");
    const cartStatus = $("#asset-cart-status");
    const cartCheckout = $("#asset-cart-checkout");

    /* ---------------- toast ---------------- */
    let toastTimer = null;
    const toast = (message, action) => {
        if (!toastEl) return;
        toastEl.innerHTML =
            ICONS.check + "<span>" + esc(message) + "</span>" +
            (action ? '<button type="button" data-toast-action>' + esc(action.label) + "</button>" : "");
        if (action) {
            const btn = $("[data-toast-action]", toastEl);
            if (btn) btn.addEventListener("click", () => { hideToast(); action.run(); });
        }
        toastEl.classList.add("is-on");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(hideToast, 3200);
    };
    const hideToast = () => { if (toastEl) toastEl.classList.remove("is-on"); };

    /* ---------------- saves (wishlist) ---------------- */
    const isSaved = (id) => state.saves.indexOf(id) !== -1;
    const syncSaveButtons = () => {
        $$("[data-save-toggle]").forEach((btn) => {
            const on = isSaved(btn.getAttribute("data-id"));
            btn.classList.toggle("is-on", on);
            btn.setAttribute("aria-pressed", on ? "true" : "false");
            // Hover label follows state; never rewrite textContent over the icon.
            btn.setAttribute("data-vd-tip", on ? "Saved" : "Save");
        });
        const savedChip = $("#am-chip-saved");
        if (savedChip) {
            const count = $("[data-saved-count]", savedChip);
            if (count) count.textContent = String(state.saves.length);
            savedChip.disabled = !state.saves.length && !state.savedOnly;
        }
    };
    const toggleSave = (id, btn) => {
        if (!id) return;
        const index = state.saves.indexOf(id);
        if (index === -1) {
            state.saves.push(id);
            if (btn) btn.classList.add("just-saved");
            setTimeout(() => btn && btn.classList.remove("just-saved"), 360);
            toast("Saved on this device");
        } else {
            state.saves.splice(index, 1);
            if (state.savedOnly) fetchResults(true);
        }
        writeJson(SAVES_KEY, state.saves);
        syncSaveButtons();
    };

    /* ---------------- cart ---------------- */
    const rememberListingMeta = (listing) => {
        if (!listing) return;
        state.cartMeta[listing.id] = {
            title: listing.title,
            priceUsd: listing.priceUsd,
            thumbnailUrl: listing.thumbnailUrl || null,
            category: listing.category || "Asset",
            assetType: listing.assetType || "Download",
        };
        writeJson(CART_META_KEY, state.cartMeta);
    };

    const cartTotal = () =>
        state.cart.reduce((sum, id) => {
            const meta = state.cartMeta[id];
            return sum + (meta && typeof meta.priceUsd === "number" ? meta.priceUsd : 0);
        }, 0);

    const renderCart = () => {
        $$("[data-cart-count]").forEach((el) => { el.textContent = String(state.cart.length); });
        $$("[data-cart-total]").forEach((el) => { el.textContent = "$" + cartTotal().toFixed(2); });
        $$("[data-cart-quick]").forEach((btn) => {
            const inCart = state.cart.indexOf(btn.getAttribute("data-id")) !== -1;
            btn.classList.toggle("is-in", inCart);
            btn.setAttribute("data-vd-tip", inCart ? "View cart" : "Add to cart");
            btn.setAttribute("aria-label", inCart ? "View cart" : "Add to cart");
            btn.setAttribute("aria-pressed", inCart ? "true" : "false");
        });
        if (!cartItems) return;
        cartItems.innerHTML = state.cart.length
            ? state.cart
                  .map((id) => {
                      const meta = state.cartMeta[id] || {};
                      const thumb = meta.thumbnailUrl
                          ? '<img src="' + esc(meta.thumbnailUrl) + '" alt="" />'
                          : "";
                      return (
                          '<div class="asset-cart-item">' +
                          '<div class="asset-cart-thumb">' + thumb + "</div>" +
                          '<div class="asset-cart-meta">' +
                          '<strong class="asset-cart-title">' + esc(meta.title || "Asset") + "</strong>" +
                          '<span class="asset-cart-subtle">' + esc([meta.category || "Asset", meta.assetType || "Download"].join(" - ")) + "</span>" +
                          '<span class="asset-cart-price">' + esc(formatPrice(meta.priceUsd)) + "</span>" +
                          "</div>" +
                          '<button type="button" class="vd-iconbtn vd-iconbtn--sm vd-iconbtn--danger asset-cart-remove" data-cart-remove data-id="' + esc(id) + '" aria-label="Remove ' + esc(meta.title || "asset") + ' from cart" data-vd-tip="Remove">' + ICONS.close + "</button>" +
                          "</div>"
                      );
                  })
                  .join("")
            : '<p class="subtle">Your cart is empty. Browse the shelves, something will find you.</p>';
    };

    const persistCart = () => writeJson(CART_KEY, state.cart);

    const addToCart = (id) => {
        if (!id || state.cart.indexOf(id) !== -1) return;
        state.cart.push(id);
        const known = state.listings.find((l) => l.id === id);
        if (known) rememberListingMeta(known);
        persistCart();
        renderCart();
        toast("Added to cart", { label: "View cart", run: () => toggleCart(true) });
    };

    const removeFromCart = (id) => {
        state.cart = state.cart.filter((entry) => entry !== id);
        persistCart();
        renderCart();
    };

    const toggleCart = (open) => {
        if (!cartDrawer) return;
        const next = typeof open === "boolean" ? open : cartDrawer.getAttribute("aria-hidden") === "true";
        cartDrawer.setAttribute("aria-hidden", next ? "false" : "true");
        cartDrawer.classList.toggle("open", next);
        if (cartBackdrop) cartBackdrop.classList.toggle("open", next);
    };

    /* Colors come from asset-market.css via data-state (error / success /
       info / pending), so the palette lives with the design tokens. An
       optional action renders as an inline button after the message. */
    const setCartStatus = (message, tone, action) => {
        if (!cartStatus) return;
        cartStatus.textContent = message || "";
        cartStatus.style.display = message ? "block" : "none";
        cartStatus.setAttribute("data-state", tone || "info");
        if (message && action) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "am-status-action";
            btn.textContent = action.label;
            btn.addEventListener("click", action.run);
            cartStatus.appendChild(btn);
        }
    };

    /* Hydrate cart items whose snapshot we don't have (legacy carts). */
    const hydrateCartMeta = async () => {
        const missing = state.cart.filter((id) => !state.cartMeta[id]);
        if (!missing.length) return;
        try {
            const response = await fetch("/api/marketplace/assets?ids=" + encodeURIComponent(missing.join(",")) + "&pageSize=" + missing.length);
            const payload = await response.json().catch(() => null);
            const listings = (payload && payload.result && payload.result.listings) || [];
            listings.forEach(rememberListingMeta);
            const found = new Set(listings.map((l) => l.id));
            state.cart = state.cart.filter((id) => found.has(id) || state.cartMeta[id]);
            persistCart();
            renderCart();
        } catch (err) {
            /* offline, keep ids, server re-validates at checkout */
        }
    };

    const checkout = async () => {
        if (!state.cart.length) {
            setCartStatus("Add at least one asset before checkout.", "error");
            return;
        }
        if (cartCheckout) cartCheckout.disabled = true;
        setCartStatus("Processing checkout...", "info");
        try {
            const response = await fetch("/api/marketplace/assets/purchase", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ items: state.cart }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload || !payload.success) {
                throw new Error((payload && payload.error) || "Checkout failed.");
            }
            if (!payload.url) throw new Error("Checkout session missing URL.");
            /* Remembered so the return page can confirm with the server even
               when the redirect loses the ?session_id= parameter. */
            if (payload.sessionId) writeJson(PENDING_SESSION_KEY, payload.sessionId);
            window.location.href = payload.url;
        } catch (error) {
            setCartStatus((error && error.message) || "Checkout failed.", "error");
        } finally {
            if (cartCheckout) cartCheckout.disabled = false;
        }
    };

    /* A Stripe return URL never creates a green paid state by itself: the
       server re-retrieves the session from Stripe and only its verdict clears
       the cart and shows success. Until then the cart stays intact and the
       state reads as awaiting confirmation, with a manual re-check. */
    const showAwaitingConfirmation = (sessionId) => {
        setCartStatus(
            "Awaiting processor confirmation. Your cart is kept until payment is confirmed.",
            "pending",
            sessionId
                ? { label: "Refresh status", run: () => confirmStripe(sessionId) }
                : null
        );
    };

    const confirmStripe = async (sessionId) => {
        setCartStatus("Awaiting processor confirmation...", "pending");
        try {
            const response = await fetch("/api/payments/stripe/confirm", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ sessionId: sessionId }),
            });
            const payload = await response.json().catch(() => null);
            if (response.ok && payload && payload.success && payload.status === "completed") {
                const purchased = state.cart.slice();
                state.cart = [];
                persistCart();
                renderCart();
                writeJson(PENDING_SESSION_KEY, "");
                const single = purchased.length === 1 ? purchased[0] : null;
                setCartStatus(
                    "Payment received. Downloads are unlocked on each asset page.",
                    "success",
                    single
                        ? {
                              label: "Open downloads",
                              run: () => {
                                  window.location.href =
                                      "/marketplace/assets/" + encodeURIComponent(single) + "#am-downloads";
                              },
                          }
                        : null
                );
                return;
            }
            showAwaitingConfirmation(sessionId);
        } catch (error) {
            showAwaitingConfirmation(sessionId);
        }
    };

    /* ---------------- filters & url ---------------- */
    const priceBounds = () => {
        const preset = PRICE_PRESETS[state.price];
        return preset ? { min: preset.min, max: preset.max } : {};
    };

    const hasActiveIntent = () =>
        Boolean(
            state.query.trim().length ||
                state.category ||
                state.assetType ||
                state.tag ||
                state.sellerId ||
                state.price ||
                state.savedOnly ||
                state.browseAll
        );

    const buildParams = (pageNo, pageSize) => {
        const params = new URLSearchParams();
        if (state.query.trim()) params.set("search", state.query.trim());
        if (state.category) params.set("category", state.category);
        if (state.assetType) params.set("assetType", state.assetType);
        if (state.tag) params.set("tag", state.tag);
        if (state.sellerId && !PUBLIC_VIEWER) params.set("sellerId", state.sellerId);
        if (state.sort) params.set("sort", state.sort);
        const bounds = priceBounds();
        if (bounds.min != null) params.set("minPriceUsd", String(bounds.min));
        if (bounds.max != null) params.set("maxPriceUsd", String(bounds.max));
        if (state.savedOnly) params.set("ids", state.saves.join(","));
        params.set("page", String(pageNo || 1));
        params.set("pageSize", String(pageSize || PAGE_SIZE));
        return params;
    };

    const syncUrl = () => {
        const params = buildParams(1);
        params.delete("page");
        params.delete("pageSize");
        params.delete("ids");
        if (state.savedOnly) params.set("saved", "1");
        if (state.browseAll) params.set("all", "1");
        if (state.sort === "popular") params.delete("sort");
        const qs = params.toString();
        window.history.replaceState({}, "", "/marketplace/assets" + (qs ? "?" + qs : ""));
    };

    const setMode = () => {
        page.classList.toggle("is-searching", hasActiveIntent());
    };

    const renderActivePills = () => {
        if (!activebar) return;
        const pills = [];
        const pill = (label, key) =>
            '<span class="am-pill">' + esc(label) + '<button type="button" data-pill-clear="' + key + '" aria-label="Remove filter: ' + esc(label) + '">×</button></span>';
        if (state.category) pills.push(pill(CATEGORY_LABELS[state.category] || state.category, "category"));
        if (state.assetType) pills.push(pill(state.assetType.toUpperCase(), "assetType"));
        if (state.price && PRICE_PRESETS[state.price]) pills.push(pill(PRICE_PRESETS[state.price].label, "price"));
        if (state.tag) pills.push(pill("#" + state.tag, "tag"));
        if (state.sellerId) pills.push(pill("This creator", "sellerId"));
        if (state.savedOnly) pills.push(pill("Saved", "savedOnly"));
        if (state.browseAll && pills.length === 0 && !state.query.trim())
            pills.push(pill("All assets", "browseAll"));
        const has = pills.length > 0;
        activebar.classList.toggle("is-on", has);
        activebar.innerHTML = has
            ? pills.join("") + '<button type="button" class="am-activebar__clear" data-clear-all>Clear all</button>'
            : "";
    };

    const syncChips = () => {
        $$("[data-am-category]").forEach((chip) => {
            chip.setAttribute("aria-pressed", chip.getAttribute("data-am-category") === state.category ? "true" : "false");
        });
        $$("[data-am-type]").forEach((chip) => {
            chip.setAttribute("aria-pressed", chip.getAttribute("data-am-type") === state.assetType ? "true" : "false");
        });
        $$("[data-am-price]").forEach((chip) => {
            chip.setAttribute("aria-pressed", chip.getAttribute("data-am-price") === state.price ? "true" : "false");
        });
        $$("[data-am-sort]").forEach((btn) => {
            btn.setAttribute("aria-pressed", btn.getAttribute("data-am-sort") === state.sort ? "true" : "false");
        });
        const savedChip = $("#am-chip-saved");
        if (savedChip) savedChip.setAttribute("aria-pressed", state.savedOnly ? "true" : "false");
        renderActivePills();
    };

    /* ---------------- results ---------------- */
    const skeletons = () => {
        let html = "";
        for (let i = 0; i < 8; i++) html += '<div class="am-skel" aria-hidden="true"></div>';
        return html;
    };

    const animateCount = (el, target) => {
        const start = Number(el.getAttribute("data-count") || 0);
        el.setAttribute("data-count", String(target));
        if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            el.textContent = String(target);
            return;
        }
        const t0 = performance.now();
        const dur = 360;
        const tick = (now) => {
            const p = Math.min(1, (now - t0) / dur);
            const eased = 1 - Math.pow(1 - p, 3);
            el.textContent = String(Math.round(start + (target - start) * eased));
            if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        /* rAF stalls in hidden tabs; land the final value regardless. */
        setTimeout(() => { el.textContent = String(target); }, dur + 80);
    };

    const rememberRecent = (query) => {
        const q = query.trim();
        if (q.length < 2) return;
        state.recents = [q].concat(state.recents.filter((entry) => entry.toLowerCase() !== q.toLowerCase())).slice(0, 8);
        writeJson(RECENTS_KEY, state.recents);
    };

    const fetchResults = async (reset) => {
        if (!resultsGrid) return;
        if (reset) {
            state.pageNo = 1;
            state.listings = [];
            resultsGrid.setAttribute("aria-busy", "true");
            resultsGrid.innerHTML = skeletons();
            if (resultsEmpty) resultsEmpty.style.display = "none";
            if (loadMoreBtn) loadMoreBtn.style.display = "none";
        }
        const seq = ++state.fetchSeq;
        if (state.savedOnly && !state.saves.length) {
            state.total = 0;
            state.listings = [];
            paintResults();
            return;
        }
        try {
            const response = await fetch("/api/marketplace/assets?" + buildParams(state.pageNo).toString());
            const payload = await response.json().catch(() => null);
            if (seq !== state.fetchSeq) return;
            if (!response.ok || !payload || !payload.success) {
                throw new Error((payload && payload.error) || "Failed to load assets.");
            }
            const result = payload.result || {};
            const incoming = result.listings || [];
            state.listings = state.pageNo === 1 ? incoming : state.listings.concat(incoming);
            state.total = result.total || state.listings.length;
            state.hasNext = Boolean(result.hasNext);
            if (state.query.trim()) rememberRecent(state.query);
            paintResults();
        } catch (error) {
            if (seq !== state.fetchSeq) return;
            state.listings = [];
            state.total = 0;
            paintResults((error && error.message) || "Failed to load assets.");
        }
    };

    const paintResults = (errorMessage) => {
        if (!resultsGrid) return;
        resultsGrid.setAttribute("aria-busy", "false");
        if (!state.listings.length) {
            resultsGrid.innerHTML = "";
            if (resultsEmpty) {
                resultsEmpty.style.display = "flex";
                const headline = $("h3", resultsEmpty);
                const detail = $("p", resultsEmpty);
                if (headline) headline.textContent = errorMessage ? "Couldn’t load assets" : state.savedOnly ? "Nothing saved yet" : "No assets match";
                if (detail)
                    detail.textContent = errorMessage
                        ? errorMessage
                        : state.savedOnly
                          ? "Tap the heart on any asset and it will wait for you here."
                          : "Loosen a filter or try a shorter search.";
            }
        } else {
            if (resultsEmpty) resultsEmpty.style.display = "none";
            resultsGrid.innerHTML = state.listings.map(renderCard).join("");
        }
        if (resultsCount) {
            const strong = $("strong", resultsCount);
            if (strong) animateCount(strong, state.total);
            const word = $("#am-results-word", resultsCount);
            if (word) word.textContent = state.total === 1 ? "asset" : "assets";
        }
        if (loadMoreBtn) loadMoreBtn.style.display = state.hasNext ? "" : "none";
        syncSaveButtons();
        renderCart();
    };

    const refresh = (reset) => {
        setMode();
        syncChips();
        syncUrl();
        if (hasActiveIntent()) fetchResults(reset !== false);
    };

    /* ---------------- suggestions ---------------- */
    let suggestTimer = null;
    let suggestOpen = false;

    const closeSuggest = () => {
        suggestOpen = false;
        if (suggest) suggest.classList.remove("is-open");
    };

    const openSuggest = (html) => {
        if (!suggest) return;
        suggest.innerHTML = html;
        suggest.classList.add("is-open");
        suggestOpen = true;
    };

    const idleSuggestions = () => {
        const groups = [];
        if (state.recents.length) {
            groups.push(
                '<div class="am-suggest__group"><span class="am-suggest__label">Recent searches</span>' +
                    state.recents
                        .slice(0, 5)
                        .map((entry) => '<button type="button" class="am-suggest__item" data-suggest-query="' + esc(entry) + '">' + ICONS.clock + "<strong>" + esc(entry) + "</strong></button>")
                        .join("") +
                    "</div>"
            );
        }
        const chips = (BOOT.popular || []).map(
            (entry) => '<button type="button" class="am-chip" data-suggest-category="' + esc(entry.value) + '">' + esc(entry.label) + "</button>"
        );
        const tags = (BOOT.trendingTags || []).map(
            (tag) => '<button type="button" class="am-chip" data-suggest-tag="' + esc(tag) + '">#' + esc(tag) + "</button>"
        );
        if (chips.length || tags.length) {
            groups.push(
                '<div class="am-suggest__group"><span class="am-suggest__label">Browse</span><div class="am-suggest__chips">' +
                    chips.join("") + tags.join("") +
                    "</div></div>"
            );
        }
        return groups.join("");
    };

    const querySuggestions = async (query) => {
        const seq = ++state.suggestSeq;
        try {
            const params = new URLSearchParams({ search: query, pageSize: "5", sort: "popular" });
            const response = await fetch("/api/marketplace/assets?" + params.toString());
            const payload = await response.json().catch(() => null);
            if (seq !== state.suggestSeq) return;
            const listings = (payload && payload.result && payload.result.listings) || [];
            const total = (payload && payload.result && payload.result.total) || 0;
            const rows = listings
                .map((listing) => {
                    const thumb = listing.thumbnailUrl ? '<img src="' + esc(listing.thumbnailUrl) + '" alt="" loading="lazy" />' : "";
                    return (
                        '<a class="am-suggest__item" href="/marketplace/assets/' + encodeURIComponent(listing.id) + '">' +
                        '<span class="am-suggest__thumb">' + thumb + "</span>" +
                        "<span><strong>" + esc(listing.title) + "</strong><small>" + esc(listing.category || "Asset") + " - by " + esc(sellerLabel(listing.seller)) + "</small></span>" +
                        '<span class="am-suggest__price">' + esc(formatPrice(listing.priceUsd)) + "</span>" +
                        "</a>"
                    );
                })
                .join("");
            /* The Creators group keys every row on the seller snowflake
               (data-suggest-seller, then ?sellerId= in the URL). A public
               viewer has no snowflake to key on, so the whole group is
               skipped rather than rendered without its action. */
            const sellers = [];
            const seen = {};
            if (!PUBLIC_VIEWER) {
                listings.forEach((listing) => {
                    const s = listing.seller;
                    if (s && s.id && !seen[s.id]) {
                        seen[s.id] = true;
                        sellers.push(s);
                    }
                });
            }
            const sellerRows = sellers
                .slice(0, 3)
                .map(
                    (s) =>
                        '<button type="button" class="am-suggest__item" data-suggest-seller="' + esc(s.id) + '">' +
                        ICONS.search +
                        "<span><strong>" + esc(sellerLabel(s)) + "</strong><small>All assets by this creator</small></span>" +
                        (s.verifiedBadge ? '<span class="am-verified" data-vd-tip="Verified seller">' + ICONS.check + "</span>" : "") +
                        "</button>"
                )
                .join("");
            const all =
                '<div class="am-suggest__group">' +
                '<button type="button" class="am-suggest__item" data-suggest-run>' + ICONS.search +
                "<span><strong>See all " + total + " result" + (total === 1 ? "" : "s") + " for “" + esc(query) + "”</strong></span></button></div>";
            const body =
                (rows ? '<div class="am-suggest__group"><span class="am-suggest__label">Assets</span>' + rows + "</div>" : "") +
                (sellerRows ? '<div class="am-suggest__group"><span class="am-suggest__label">Creators</span>' + sellerRows + "</div>" : "") +
                (total ? all : '<div class="am-suggest__group"><span class="am-suggest__label">No direct hits, results update below as you type</span></div>');
            openSuggest(body);
        } catch (err) {
            /* suggestions are an enhancement, the grid still updates */
        }
    };

    const onSearchInput = () => {
        const value = searchInput.value;
        state.query = value;
        if (searchWrap) searchWrap.classList.toggle("has-value", Boolean(value.trim()));
        clearTimeout(suggestTimer);
        suggestTimer = setTimeout(() => {
            refresh(true);
            if (document.activeElement === searchInput) {
                if (value.trim().length >= 2) querySuggestions(value.trim());
                else {
                    const idle = idleSuggestions();
                    if (idle) openSuggest(idle);
                    else closeSuggest();
                }
            }
        }, DEBOUNCE_MS);
    };

    /* ---------------- rails ---------------- */
    const initRails = () => {
        $$(".am-shelf").forEach((shelf) => {
            const rail = $("[data-rail]", shelf);
            const prev = $("[data-rail-prev]", shelf);
            const next = $("[data-rail-next]", shelf);
            if (!rail || !prev || !next) return;
            const step = () => Math.max(rail.clientWidth * 0.85, 220);
            prev.setAttribute("data-vd-tip", "Scroll back");
            next.setAttribute("data-vd-tip", "Scroll forward");
            const syncPaddles = () => {
                prev.disabled = rail.scrollLeft <= 4;
                next.disabled = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4;
            };
            prev.addEventListener("click", () => rail.scrollBy({ left: -step(), behavior: "smooth" }));
            next.addEventListener("click", () => rail.scrollBy({ left: step(), behavior: "smooth" }));
            rail.addEventListener("scroll", syncPaddles, { passive: true });
            window.addEventListener("resize", syncPaddles);
            syncPaddles();
        });
    };

    /* ---------------- events ---------------- */
    document.addEventListener("click", (event) => {
        const target = event.target;

        const saveBtn = target.closest("[data-save-toggle]");
        if (saveBtn) {
            event.preventDefault();
            toggleSave(saveBtn.getAttribute("data-id"), saveBtn);
            return;
        }

        const quickBtn = target.closest("[data-cart-quick]");
        if (quickBtn) {
            event.preventDefault();
            const id = quickBtn.getAttribute("data-id");
            if (quickBtn.classList.contains("is-in")) toggleCart(true);
            else {
                const shelfCard = quickBtn.closest(".am-card");
                if (shelfCard && !state.listings.some((l) => l.id === id)) {
                    /* Card came from SSR shelves: snapshot from boot payload. */
                    const boot = (BOOT.shelfMeta || {})[id];
                    if (boot) { state.cartMeta[id] = boot; writeJson(CART_META_KEY, state.cartMeta); }
                }
                addToCart(id);
            }
            return;
        }

        const removeBtn = target.closest("[data-cart-remove]");
        if (removeBtn) { removeFromCart(removeBtn.getAttribute("data-id")); return; }

        const pillClear = target.closest("[data-pill-clear]");
        if (pillClear) {
            const key = pillClear.getAttribute("data-pill-clear");
            if (key === "savedOnly") state.savedOnly = false;
            else if (key === "browseAll") state.browseAll = false;
            else state[key] = "";
            refresh(true);
            return;
        }

        if (target.closest("[data-clear-all]")) {
            state.category = state.assetType = state.tag = state.sellerId = state.price = "";
            state.savedOnly = false;
            state.browseAll = false;
            refresh(true);
            return;
        }

        const catChip = target.closest("[data-am-category]");
        if (catChip) {
            const value = catChip.getAttribute("data-am-category");
            state.category = state.category === value ? "" : value;
            refresh(true);
            return;
        }

        const typeChip = target.closest("[data-am-type]");
        if (typeChip) {
            const value = typeChip.getAttribute("data-am-type");
            state.assetType = state.assetType === value ? "" : value;
            refresh(true);
            return;
        }

        const priceChip = target.closest("[data-am-price]");
        if (priceChip) {
            const value = priceChip.getAttribute("data-am-price");
            state.price = state.price === value ? "" : value;
            refresh(true);
            return;
        }

        const sortBtn = target.closest("[data-am-sort]");
        if (sortBtn) {
            state.sort = sortBtn.getAttribute("data-am-sort") || "popular";
            refresh(true);
            return;
        }

        if (target.closest("#am-chip-saved")) {
            state.savedOnly = !state.savedOnly;
            refresh(true);
            return;
        }

        const seeAll = target.closest("[data-see-all]");
        if (seeAll) {
            event.preventDefault();
            const params = new URLSearchParams(seeAll.getAttribute("data-see-all") || "");
            state.query = params.get("search") || "";
            state.category = params.get("category") || "";
            state.assetType = params.get("assetType") || "";
            state.tag = params.get("tag") || "";
            state.sort = params.get("sort") || "popular";
            state.price = params.get("price") || "";
            state.browseAll = params.get("all") === "1";
            if (searchInput) searchInput.value = state.query;
            refresh(true);
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }

        /* Suggestion actions */
        const sQuery = target.closest("[data-suggest-query]");
        if (sQuery) {
            state.query = sQuery.getAttribute("data-suggest-query") || "";
            if (searchInput) { searchInput.value = state.query; searchInput.focus(); }
            closeSuggest();
            refresh(true);
            return;
        }
        const sCat = target.closest("[data-suggest-category]");
        if (sCat) { state.category = sCat.getAttribute("data-suggest-category") || ""; closeSuggest(); refresh(true); return; }
        const sTag = target.closest("[data-suggest-tag]");
        if (sTag) { state.tag = sTag.getAttribute("data-suggest-tag") || ""; closeSuggest(); refresh(true); return; }
        const sSeller = target.closest("[data-suggest-seller]");
        if (sSeller) {
            /* Not rendered for public viewers; guarded anyway so a stale or
               injected node can never put a snowflake into the URL. */
            if (!PUBLIC_VIEWER) state.sellerId = sSeller.getAttribute("data-suggest-seller") || "";
            closeSuggest();
            refresh(true);
            return;
        }
        if (target.closest("[data-suggest-run]")) { closeSuggest(); refresh(true); return; }

        if (suggestOpen && !target.closest(".am-commandbar")) closeSuggest();
    });

    if (searchInput) {
        searchInput.addEventListener("input", onSearchInput);
        searchInput.addEventListener("focus", () => {
            if (searchInput.value.trim().length >= 2) querySuggestions(searchInput.value.trim());
            else {
                const idle = idleSuggestions();
                if (idle) openSuggest(idle);
            }
        });
        searchInput.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                if (suggestOpen) closeSuggest();
                else if (searchInput.value) { searchInput.value = ""; onSearchInput(); }
                return;
            }
            if (event.key === "Enter") {
                event.preventDefault();
                closeSuggest();
                clearTimeout(suggestTimer);
                state.query = searchInput.value;
                refresh(true);
                return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                if (!suggestOpen) return;
                event.preventDefault();
                const items = $$(".am-suggest__item", suggest);
                if (!items.length) return;
                const current = items.findIndex((item) => item.classList.contains("is-hot"));
                const next = event.key === "ArrowDown"
                    ? (current + 1) % items.length
                    : (current - 1 + items.length) % items.length;
                items.forEach((item, index) => item.classList.toggle("is-hot", index === next));
                items[next].scrollIntoView({ block: "nearest" });
            }
            if (event.key === "Tab") closeSuggest();
        });
        searchInput.addEventListener("keyup", (event) => {
            if (event.key === "Enter" && suggestOpen) {
                const hot = $(".am-suggest__item.is-hot", suggest);
                if (hot) hot.click();
            }
        });
    }

    if (searchClear) {
        searchClear.addEventListener("click", () => {
            searchInput.value = "";
            state.query = "";
            closeSuggest();
            refresh(true);
            searchInput.focus();
        });
    }

    document.addEventListener("keydown", (event) => {
        if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
        const active = document.activeElement;
        if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
        event.preventDefault();
        if (searchInput) { searchInput.focus(); searchInput.select(); }
    });

    if (loadMoreBtn) {
        loadMoreBtn.addEventListener("click", () => {
            state.pageNo += 1;
            fetchResults(false);
        });
    }

    $$("[data-cart-open]").forEach((btn) => btn.addEventListener("click", () => toggleCart(true)));
    const cartClose = $("#asset-cart-close");
    if (cartClose) cartClose.addEventListener("click", () => toggleCart(false));
    if (cartBackdrop) cartBackdrop.addEventListener("click", () => toggleCart(false));
    if (cartCheckout) cartCheckout.addEventListener("click", checkout);
    const cartClear = $("#asset-cart-clear");
    if (cartClear) {
        cartClear.addEventListener("click", () => {
            state.cart = [];
            persistCart();
            renderCart();
            setCartStatus("Cart cleared.", "success");
        });
    }

    /* ---------------- boot ---------------- */
    Object.keys(BOOT.shelfMeta || {}).forEach((id) => {
        if (state.cart.indexOf(id) !== -1 && !state.cartMeta[id]) {
            state.cartMeta[id] = BOOT.shelfMeta[id];
        }
    });
    writeJson(CART_META_KEY, state.cartMeta);

    initRails();
    renderCart();
    syncSaveButtons();
    setMode();
    syncChips();
    if (searchInput && state.query) {
        searchInput.value = state.query;
        if (searchWrap) searchWrap.classList.add("has-value");
    }
    if (hasActiveIntent()) fetchResults(true);
    hydrateCartMeta();

    const urlParams = new URLSearchParams(window.location.search);
    if (BOOT.paymentStatus === "success") {
        /* Never trust the redirect alone: no green state, no cart clearing,
           until the server confirms the session against Stripe. */
        toggleCart(true);
        const storedSession = readJson(PENDING_SESSION_KEY, "");
        const sessionId =
            urlParams.get("session_id") ||
            (typeof storedSession === "string" && /^cs_/.test(storedSession) ? storedSession : "");
        if (sessionId) confirmStripe(sessionId);
        else showAwaitingConfirmation("");
    } else if (BOOT.paymentStatus === "cancel") {
        toggleCart(true);
        setCartStatus("Checkout cancelled. Your cart is still saved.", "error");
    } else if (urlParams.get("cart") === "open") {
        toggleCart(true);
    }
})();
