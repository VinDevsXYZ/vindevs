/**
 * The select primitive's behaviour.
 *
 * A native <select> popup is drawn by the operating system and cannot be
 * styled, so this system supplies its own (see section 10 of system.css for
 * the markup contract and the reasoning). This file is the behaviour half, and
 * it is deliberately framework-free: the React primitive in Phase 5 of
 * docs/frontend-rebuild-plan.md ports it rather than reinventing it, and the
 * design reference page drives its live example with the same code the product
 * will use.
 *
 * What a select has to do, beyond opening and closing:
 *
 *   - Up/Down move the active row, Home/End jump to the ends, Enter or Space
 *     commits, Escape closes without committing.
 *   - Typing jumps to the first row starting with what was typed, within a
 *     one-second window, because a long list is unusable otherwise.
 *   - Selection and Escape return focus to the trigger. Tab continues through
 *     the form, and clicking outside lets the clicked control receive focus.
 *   - The hidden input carries the value, so the control posts in a plain form
 *     with no JavaScript on the receiving end.
 *
 * Mount with `mountSelects()` or `mountSelect(root)`. Idempotent: a root that
 * is already mounted is skipped.
 */

const TYPEAHEAD_WINDOW_MS = 1000;
const MOUNTED = new WeakSet();

const optionsOf = (panel) =>
    [...panel.querySelectorAll('[role="option"]')].filter(
        (option) => option.getAttribute("aria-disabled") !== "true",
    );

export const mountSelect = (root) => {
    if (!root || MOUNTED.has(root)) return;
    const trigger = root.querySelector(".vd-select__trigger");
    const panel = root.querySelector(".vd-select__panel");
    const valueLabel = root.querySelector(".vd-select__value");
    const input = root.querySelector('input[type="hidden"]');
    if (!trigger || !panel || !valueLabel) return;
    MOUNTED.add(root);
    const controller = new AbortController();
    const listenerOptions = { signal: controller.signal };

    let activeIndex = -1;
    let typeahead = "";
    let typeaheadAt = 0;

    const setActive = (index) => {
        const options = optionsOf(panel);
        if (!options.length) return;
        activeIndex = Math.max(0, Math.min(index, options.length - 1));
        options.forEach((option, at) => {
            const isActive = at === activeIndex;
            option.dataset.active = String(isActive);
            if (isActive) {
                // `nearest` rather than `center`: a list that re-centres on
                // every arrow press makes the whole panel move under the eye.
                option.scrollIntoView({ block: "nearest" });
                if (option.id) {
                    panel.setAttribute("aria-activedescendant", option.id);
                }
            }
        });
    };

    const close = ({ focusTrigger = true } = {}) => {
        if (panel.hidden) return;
        panel.hidden = true;
        panel.removeAttribute("aria-activedescendant");
        trigger.setAttribute("aria-expanded", "false");
        typeahead = "";
        typeaheadAt = 0;
        optionsOf(panel).forEach((option) => {
            option.dataset.active = "false";
        });
        if (focusTrigger) trigger.focus({ preventScroll: true });
    };

    const open = () => {
        if (!panel.hidden || trigger.disabled) return;
        panel.hidden = false;
        trigger.setAttribute("aria-expanded", "true");

        // Flip above the trigger when the panel would otherwise run off the
        // bottom of the viewport. Measured after it is visible, because a
        // hidden element has no height to measure.
        const spaceBelow =
            window.innerHeight - trigger.getBoundingClientRect().bottom;
        panel.dataset.placement =
            spaceBelow < panel.offsetHeight + 16 ? "top" : "bottom";

        const options = optionsOf(panel);
        const selected = options.findIndex(
            (option) => option.getAttribute("aria-selected") === "true",
        );
        setActive(selected >= 0 ? selected : 0);
        panel.focus({ preventScroll: true });
    };

    const commit = (option) => {
        if (!option || option.getAttribute("aria-disabled") === "true") return;
        for (const other of panel.querySelectorAll('[role="option"]')) {
            other.setAttribute("aria-selected", String(other === option));
        }
        const label = option.dataset.label ?? option.textContent.trim();
        valueLabel.textContent = label;
        valueLabel.dataset.placeholder = "false";
        if (input) {
            input.value = option.dataset.value ?? label;
            // Fires so a form listening for change sees this as it would a
            // native select.
            input.dispatchEvent(new Event("change", { bubbles: true }));
        }
        root.dispatchEvent(
            new CustomEvent("vd-select:change", {
                bubbles: true,
                detail: { value: input ? input.value : label, label },
            }),
        );
        close();
    };

    const jumpTo = (text) => {
        const options = optionsOf(panel);
        const at = options.findIndex((option) =>
            (option.dataset.label ?? option.textContent)
                .trim()
                .toLowerCase()
                .startsWith(text),
        );
        if (at >= 0) setActive(at);
    };

    trigger.addEventListener(
        "click",
        () => {
            if (panel.hidden) open();
            else close();
        },
        listenerOptions,
    );

    trigger.addEventListener(
        "keydown",
        (event) => {
            if (
                panel.hidden &&
                ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)
            ) {
                event.preventDefault();
                open();
            }
        },
        listenerOptions,
    );

    panel.addEventListener(
        "click",
        (event) => {
            const option = event.target.closest('[role="option"]');
            if (option) commit(option);
        },
        listenerOptions,
    );

    panel.addEventListener(
        "mousemove",
        (event) => {
            const option = event.target.closest('[role="option"]');
            if (!option) return;
            const at = optionsOf(panel).indexOf(option);
            if (at >= 0) setActive(at);
        },
        listenerOptions,
    );

    panel.addEventListener(
        "keydown",
        (event) => {
            const options = optionsOf(panel);
            switch (event.key) {
                case "ArrowDown":
                    event.preventDefault();
                    setActive(activeIndex + 1);
                    return;
                case "ArrowUp":
                    event.preventDefault();
                    setActive(activeIndex - 1);
                    return;
                case "Home":
                    event.preventDefault();
                    setActive(0);
                    return;
                case "End":
                    event.preventDefault();
                    setActive(options.length - 1);
                    return;
                case "Enter":
                case " ":
                    event.preventDefault();
                    commit(options[activeIndex]);
                    return;
                case "Escape":
                    event.preventDefault();
                    // Escape abandons: the value is whatever it was before.
                    close();
                    return;
                case "Tab":
                    close();
                    return;
                default:
                    break;
            }
            if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
                const now = Date.now();
                typeahead =
                    now - typeaheadAt > TYPEAHEAD_WINDOW_MS
                        ? event.key.toLowerCase()
                        : typeahead + event.key.toLowerCase();
                typeaheadAt = now;
                jumpTo(typeahead);
            }
        },
        listenerOptions,
    );

    document.addEventListener(
        "pointerdown",
        (event) => {
            if (!panel.hidden && !root.contains(event.target)) {
                close({ focusTrigger: false });
            }
        },
        listenerOptions,
    );
    return () => {
        controller.abort();
        close({ focusTrigger: false });
        MOUNTED.delete(root);
    };
};

export const mountSelects = (scope = document) => {
    for (const root of scope.querySelectorAll("[data-vd-select]")) {
        mountSelect(root);
    }
};
