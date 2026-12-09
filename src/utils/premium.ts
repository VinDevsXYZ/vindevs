const escapePremiumHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

export type PremiumPromptOptions = {
    eyebrow?: string;
    title: string;
    body: string;
    features?: string[];
    href?: string;
    ctaLabel?: string;
    secondaryHref?: string;
    secondaryLabel?: string;
    compact?: boolean;
    active?: boolean;
};

export const renderPremiumPrompt = ({
    eyebrow = "VinDevs Premium",
    title,
    body,
    features = [],
    href = "/premium",
    ctaLabel = "Compare Premium",
    secondaryHref,
    secondaryLabel,
    compact = false,
    active = false,
}: PremiumPromptOptions) => `
    <aside class="premium-prompt${compact ? " premium-prompt--compact" : ""}${
        active ? " is-active" : ""
    }">
        <div class="premium-prompt__copy">
            <span class="premium-prompt__eyebrow">${escapePremiumHtml(eyebrow)}</span>
            <h2>${escapePremiumHtml(title)}</h2>
            <p>${escapePremiumHtml(body)}</p>
            ${
                features.length
                    ? `<ul class="premium-prompt__features">${features
                          .map((feature) => `<li>${escapePremiumHtml(feature)}</li>`)
                          .join("")}</ul>`
                    : ""
            }
        </div>
        <div class="premium-prompt__actions">
            <a class="apply-button" href="${escapePremiumHtml(href)}">${escapePremiumHtml(
                ctaLabel
            )}</a>
            ${
                secondaryHref && secondaryLabel
                    ? `<a class="ghost-button" href="${escapePremiumHtml(
                          secondaryHref
                      )}">${escapePremiumHtml(secondaryLabel)}</a>`
                    : ""
            }
        </div>
    </aside>
`;

