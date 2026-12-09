import type { Command } from "@sapphire/framework";

export const extractEvidenceOptions = (
    interaction: Command.ChatInputCommandInteraction
) => {
    const evidenceLink =
        interaction.options.getString("evidence-link", false)?.trim() ?? "";
    const evidenceAttachment =
        interaction.options.getAttachment("evidence-file", false);

    const evidenceLinks =
        evidenceLink.length > 0 ? [evidenceLink] : ([] as string[]);
    const evidenceAttachments = evidenceAttachment
        ? [evidenceAttachment.url]
        : ([] as string[]);

    return {
        evidenceLinks: evidenceLinks.length ? evidenceLinks : undefined,
        evidenceAttachments: evidenceAttachments.length
            ? evidenceAttachments
            : undefined,
    };
};
