import type { LegalEntity } from "@contracts/legal";

import Configuration from "@/Configuration";

/**
 * Who is actually selling.
 *
 * A consumer buying online is entitled to know the identity of the trader
 * before they pay, the legal name, the trading name if different, a
 * geographic address, and a way to reach a human. That is Art. 6(1) of the EU
 * Consumer Rights Directive (2011/83/EU) and Art. 5 of the E-Commerce Directive
 * (2000/31/EC), mirrored in the UK by the Consumer Contracts Regulations 2013
 * and the E-Commerce Regulations 2002. US law is less prescriptive but the FTC
 * treats an unidentifiable seller as a deception risk in its own right.
 *
 * Nothing here is invented. Every value comes from configuration, and every
 * surface that renders it degrades honestly when it is unset: the imprint page
 * says the details are not published yet rather than showing a plausible-looking
 * placeholder, and the org plan stays unsellable (see offerAvailability's
 * `org_plan` rule) until the entity is configured.
 */

export type { LegalEntity } from "@contracts/legal";

const splitAddress = (value: string | null | undefined) =>
    typeof value === "string"
        ? value
              .split(/\s*\|\s*|\n/)
              .map((part) => part.trim())
              .filter(Boolean)
        : [];

const clean = (value: string | null | undefined) => {
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed.length ? trimmed : null;
};

/**
 * The configured trader identity, or null when it has not been supplied.
 *
 * Callers must handle null rather than substituting a default: a wrong company
 * name on a receipt is worse than an absent one.
 */
export const getLegalEntity = (): LegalEntity | null => {
    const legalName = clean(Configuration.legalEntity.legalName);
    if (!legalName) return null;
    return {
        legalName,
        tradingName: clean(Configuration.legalEntity.tradingName),
        jurisdiction: clean(Configuration.legalEntity.jurisdiction),
        companyNumber: clean(Configuration.legalEntity.companyNumber),
        vatNumber: clean(Configuration.legalEntity.vatNumber),
        address: splitAddress(Configuration.legalEntity.address),
        contactEmail: clean(Configuration.legalEntity.contactEmail),
        supportEmail: clean(Configuration.legalEntity.supportEmail),
    };
};

/** True when enough is published to lawfully take a consumer payment. */
export const isLegalEntityPublished = () => {
    const entity = getLegalEntity();
    return Boolean(
        entity &&
            entity.jurisdiction &&
            entity.address.length > 0 &&
            (entity.contactEmail || entity.supportEmail),
    );
};

/** What is still missing, for the staff payments health view. */
export const missingLegalEntityFields = (): string[] => {
    const entity = getLegalEntity();
    if (!entity) return ["LEGAL_ENTITY_NAME"];
    const missing: string[] = [];
    if (!entity.jurisdiction) missing.push("LEGAL_ENTITY_JURISDICTION");
    if (!entity.address.length) missing.push("LEGAL_ENTITY_ADDRESS");
    if (!entity.contactEmail && !entity.supportEmail) {
        missing.push("LEGAL_ENTITY_CONTACT_EMAIL");
    }
    return missing;
};

/** One-line seller attribution for a footer or a checkout summary. */
export const legalEntityByline = (): string | null => {
    const entity = getLegalEntity();
    if (!entity) return null;
    const parts = [entity.legalName];
    if (entity.companyNumber) parts.push(`No. ${entity.companyNumber}`);
    if (entity.jurisdiction) parts.push(entity.jurisdiction);
    return parts.join(" - ");
};
