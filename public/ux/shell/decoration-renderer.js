(function () {
    "use strict";

    const selector = "[data-decoration-fx]";
    const repeatedCardSelector = [
        ".marketplace-decoration-layer",
        ".marketplace-detail-decoration-layer",
        ".portfolio-card-decoration-layer",
    ].join(",");

    const mount = (layer) => {
        if (!(layer instanceof Element)) return;
        if (layer.matches(repeatedCardSelector)) {
            layer.setAttribute("data-fx-mounted", "skipped");
            layer.innerHTML = "";
            return;
        }
        if (layer.getAttribute("data-fx-mounted") === "true") return;
        const fx = window.VinDecoFX;
        if (!fx || typeof fx.buildLayers !== "function") return;

        const pack = {
            preview: layer.getAttribute("data-preview") || "",
            motion: layer.getAttribute("data-motion") || "drift",
            accent: layer.getAttribute("data-accent") || "",
            background: layer.getAttribute("data-background") || "",
        };
        if (pack.background) layer.style.background = pack.background;
        const markup = fx.buildLayers(pack);
        if (!markup) return;
        layer.innerHTML = markup;
        layer.setAttribute("data-fx-mounted", "true");
        if (typeof fx.mountIn === "function") fx.mountIn(layer);
    };

    const mountAll = (root) => {
        if (!root || typeof root.querySelectorAll !== "function") return;
        if (root.matches?.(selector)) mount(root);
        root.querySelectorAll(selector).forEach(mount);
    };

    const start = () => {
        mountAll(document);
        const observer = new MutationObserver((records) => {
            records.forEach((record) => {
                record.addedNodes.forEach((node) => {
                    if (node instanceof Element) mountAll(node);
                });
            });
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
        window.VinDecorationRenderer = { mount, mountAll };
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start, { once: true });
    } else {
        start();
    }
})();
