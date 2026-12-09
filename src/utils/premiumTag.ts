/**
 * The Premium mark.
 *
 * Premium is the paid tier, so it is signed with the brand's own mark rather
 * than set as a word in a box: the VinDevs V stamped out of gold foil, wordmark
 * in the same ink. Styles live with the shell (`.vd-premium` in
 * public/ux/shell/render.css) so the tag is identical on every surface that
 * loads it, and re-tones itself on the light and public surfaces via
 * --premium-gold.
 *
 * "Boosted" deliberately stays on `.badge.premium`. It is a promotion someone
 * bought for one listing, not a tier, and the two used to render identically.
 *
 * The mark is decorative, the wordmark next to it already says "Premium", so
 * announcing it twice would only add noise for screen readers.
 */

/** Server-rendered markup. `variant: "compact"` for dense card badge rows. */
export function premiumTagMarkup(
    options: { variant?: "default" | "compact"; className?: string } = {},
): string {
    const classes = ["vd-premium"];
    if (options.variant === "compact") classes.push("vd-premium--compact");
    if (options.className) classes.push(options.className);
    return (
        `<span class="${classes.join(" ")}">` +
        `<span class="vd-premium__mark" aria-hidden="true"></span>` +
        `<span class="vd-premium__label">Premium</span>` +
        `</span>`
    );
}

/**
 * The same markup as a JavaScript string *literal*, for the inline client
 * scripts that build listing rows by concatenation. Interpolating this (rather
 * than the raw markup) keeps the quoting correct at the one place it is
 * defined instead of at every call site.
 */
export function premiumTagLiteral(
    options: { variant?: "default" | "compact"; className?: string } = {},
): string {
    return JSON.stringify(premiumTagMarkup(options));
}
