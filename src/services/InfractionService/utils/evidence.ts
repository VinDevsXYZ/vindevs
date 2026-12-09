type EvidenceSource = {
    evidenceLinks?: string[] | null;
    evidenceAttachments?: string[] | null;
};

export const buildEvidenceLines = (source: EvidenceSource) => {
    const lines: string[] = [];

    const links = Array.isArray(source.evidenceLinks)
        ? source.evidenceLinks.filter((value) => typeof value === "string" && value.length > 0)
        : [];
    const attachments = Array.isArray(source.evidenceAttachments)
        ? source.evidenceAttachments.filter((value) => typeof value === "string" && value.length > 0)
        : [];

    links.forEach((url, index) => {
        lines.push(`- Link ${index + 1}: ${url}`);
    });

    attachments.forEach((url, index) => {
        lines.push(`- Attachment ${index + 1}: ${url}`);
    });

    return lines;
};
