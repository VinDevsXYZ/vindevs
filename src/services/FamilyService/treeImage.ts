import { Resvg } from "@resvg/resvg-js";
import { container } from "@sapphire/framework";
import { escapeHtml } from "@/utils/render";
import {
    describeChildLabel,
    describeRelationType,
    getAncestorGenerations,
    getDescendantGenerations,
    getFamilySnapshot,
    resolveAncestorLabel,
    resolveDescendantLabel,
    type FamilyGeneration,
} from "./index";

type FamilyTreeMode = "summary" | "blood" | "full";

type TreeTone = "bio" | "adopt" | "spouse" | "neutral";

type RawEntry = {
    id: string;
    meta?: string;
    tone: TreeTone;
    name?: string;
    placeholder?: boolean;
};

type Section = {
    label: string;
    entries: RawEntry[];
};

type DisplayInfo = {
    name: string;
    avatarDataUrl: string | null;
};

const AVATAR_CACHE_TTL_MS = 10 * 60 * 1000;
const avatarCache = new Map<
    string,
    { dataUrl: string | null; expiresAt: number }
>();

const clampText = (value: string, max: number) => {
    if (value.length <= max) return value;
    if (max <= 3) return value.slice(0, max);
    return `${value.slice(0, max - 3)}...`;
};

const resolveTone = (relationType: string): TreeTone =>
    relationType === "BIOLOGICAL" ? "bio" : "adopt";

const resolveAvatarDataUrl = async (url: string | null) => {
    if (!url) return null;
    const cached = avatarCache.get(url);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.dataUrl;
    }
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error("Avatar fetch failed.");
        const buffer = Buffer.from(await response.arrayBuffer());
        const contentType = response.headers.get("content-type") ?? "image/png";
        const dataUrl = `data:${contentType};base64,${buffer.toString("base64")}`;
        avatarCache.set(url, {
            dataUrl,
            expiresAt: Date.now() + AVATAR_CACHE_TTL_MS,
        });
        return dataUrl;
    } catch {
        avatarCache.set(url, {
            dataUrl: null,
            expiresAt: Date.now() + AVATAR_CACHE_TTL_MS,
        });
        return null;
    }
};

const resolveDisplayMap = async (ids: string[]) => {
    const uniqueIds = Array.from(new Set(ids));
    const entries = await Promise.all(
        uniqueIds.map(async (id) => {
            try {
                const user =
                    container.client.users.cache.get(id) ??
                    (await container.client.users.fetch(id));
                if (user) {
                    const avatarUrl = user.displayAvatarURL({
                        size: 64,
                        extension: "png",
                    });
                    const avatarDataUrl = await resolveAvatarDataUrl(avatarUrl);
                    return [
                        id,
                        {
                            name: user.globalName ?? user.username,
                            avatarDataUrl,
                        },
                    ] as const;
                }
            } catch {
                // ignore fetch failures
            }
            return [
                id,
                {
                    name: id,
                    avatarDataUrl: null,
                },
            ] as const;
        })
    );

    return new Map(entries);
};

const capEntries = (entries: RawEntry[], label: string) => {
    const MAX = 6;
    if (entries.length <= MAX) return entries;
    const trimmed = entries.slice(0, MAX - 1);
    const remaining = entries.length - (MAX - 1);
    trimmed.push({
        id: `more-${label}`,
        name: `+${remaining} more`,
        meta: "additional",
        tone: "neutral",
        placeholder: true,
    });
    return trimmed;
};

const buildSummarySections = async (userId: string) => {
    const snapshot = await getFamilySnapshot(userId);
    if (!snapshot.hasFamily) return null;

    const parents = snapshot.parents.map((parent) => ({
        id: parent.id,
        meta: `${describeRelationType(parent.relationType)} parent`,
        tone: resolveTone(parent.relationType),
    }));
    const spouses = snapshot.spouses.map((id) => ({
        id,
        meta: "spouse",
        tone: "spouse" as TreeTone,
    }));
    const children = snapshot.children.map((child) => ({
        id: child.id,
        meta: `${describeRelationType(child.relationType)} ${describeChildLabel(
            child.label
        )}`,
        tone: resolveTone(child.relationType),
    }));

    return {
        sections: [
            {
                label: "Child of",
                entries: capEntries(parents, "parents"),
            },
            {
                label: "Spouse of",
                entries: capEntries(spouses, "spouses"),
            },
            {
                label: "Parent of",
                entries: capEntries(children, "children"),
            },
        ],
        ids: [
            userId,
            ...parents.map((entry) => entry.id),
            ...spouses.map((entry) => entry.id),
            ...children.map((entry) => entry.id),
        ],
    };
};

const buildGenerationSectionsWithLabels = (
    generations: FamilyGeneration[],
    labelResolver: (level: number) => string,
    metaLabel: string
) =>
    generations.map((generation) => ({
        label: labelResolver(generation.level),
        entries: generation.entries.map((entry) => ({
            id: entry.id,
            meta: `${describeRelationType(entry.relationType)} ${metaLabel}`,
            tone: resolveTone(entry.relationType),
        })),
    }));

const buildBloodSections = async (userId: string, depth: number) => {
    const [ancestors, descendants] = await Promise.all([
        getAncestorGenerations(userId, {
            includeBiological: true,
            includeAdopted: false,
            depth,
        }),
        getDescendantGenerations(userId, {
            includeBiological: true,
            includeAdopted: false,
            depth,
        }),
    ]);

    const ancestorSections = buildGenerationSectionsWithLabels(
        ancestors,
        resolveAncestorLabel,
        "ancestor"
    );
    const descendantSections = buildGenerationSectionsWithLabels(
        descendants,
        resolveDescendantLabel,
        "descendant"
    );
    const sections = [...ancestorSections, ...descendantSections];
    const ids = [
        userId,
        ...sections.flatMap((section) =>
            section.entries.map((entry) => entry.id)
        ),
    ];

    if (!sections.some((section) => section.entries.length)) return null;
    return { sections, ids };
};

const buildFullSections = async (userId: string, depth: number) => {
    const snapshot = await getFamilySnapshot(userId);
    const [ancestors, descendants] = await Promise.all([
        getAncestorGenerations(userId, {
            includeBiological: true,
            includeAdopted: true,
            depth,
        }),
        getDescendantGenerations(userId, {
            includeBiological: true,
            includeAdopted: true,
            depth,
        }),
    ]);

    const spouses = snapshot.spouses.map((id) => ({
        id,
        meta: "spouse",
        tone: "spouse" as TreeTone,
    }));
    const spouseSection: Section = {
        label: "Spouses",
        entries: capEntries(spouses, "spouses"),
    };

    const ancestorSections = buildGenerationSectionsWithLabels(
        ancestors,
        resolveAncestorLabel,
        "ancestor"
    );
    const descendantSections = buildGenerationSectionsWithLabels(
        descendants,
        resolveDescendantLabel,
        "descendant"
    );

    const sections = [spouseSection, ...ancestorSections, ...descendantSections];
    const ids = [
        userId,
        ...spouseSection.entries.map((entry) => entry.id),
        ...ancestorSections.flatMap((section) =>
            section.entries.map((entry) => entry.id)
        ),
        ...descendantSections.flatMap((section) =>
            section.entries.map((entry) => entry.id)
        ),
    ];

    if (!snapshot.hasFamily && !sections.some((section) => section.entries.length)) {
        return null;
    }

    return { sections, ids };
};

const addPlaceholders = (sections: Section[]): Section[] =>
    sections.map((section) => {
        if (section.entries.length) return section;
        return {
            ...section,
            entries: [
                {
                    id: `empty-${section.label}`,
                    name: "None yet",
                    meta: "empty",
                    tone: "neutral",
                    placeholder: true,
                } satisfies RawEntry,
            ],
        };
    });

const buildSvg = async ({
    title,
    subtitle,
    sections,
    displayMap,
}: {
    title: string;
    subtitle: string;
    sections: Section[];
    displayMap: Map<string, DisplayInfo>;
}) => {
    const WIDTH = 1200;
    const PADDING = 52;
    const HEADER_HEIGHT = 92;
    const SECTION_GAP = 24;
    const LABEL_HEIGHT = 22;
    const CHIP_HEIGHT = 74;
    const CHIP_GAP = 14;
    const CONTENT_WIDTH = WIDTH - PADDING * 2;
    const AVATAR_SIZE = 46;

    const resolveColumns = (count: number) => {
        if (count <= 1) return 1;
        if (count <= 4) return 2;
        return 3;
    };

    let currentY = PADDING + HEADER_HEIGHT;
    const sectionSvgs: string[] = [];
    let sectionIndex = 0;

    for (const section of addPlaceholders(sections)) {
        const entries = capEntries(section.entries, section.label);
        const columns = resolveColumns(entries.length);
        const chipWidth = Math.floor(
            (CONTENT_WIDTH - CHIP_GAP * (columns - 1)) / columns
        );
        const rows = Math.ceil(entries.length / columns);
        const sectionHeight =
            LABEL_HEIGHT + rows * CHIP_HEIGHT + (rows - 1) * CHIP_GAP;

        const labelY = currentY + 16;
        sectionSvgs.push(
            `<text class="section-label" x="${PADDING}" y="${labelY}">${escapeHtml(
                section.label.toUpperCase()
            )}</text>`
        );

        entries.forEach((entry, index) => {
            const col = index % columns;
            const row = Math.floor(index / columns);
            const x = PADDING + col * (chipWidth + CHIP_GAP);
            const y = currentY + LABEL_HEIGHT + row * (CHIP_HEIGHT + CHIP_GAP);
            const display = displayMap.get(entry.id);
            const name = clampText(
                entry.name ?? display?.name ?? entry.id,
                22
            );
            const meta = entry.meta ? clampText(entry.meta, 24) : "";
            const avatarDataUrl =
                entry.placeholder ? null : display?.avatarDataUrl ?? null;
            const clipId = `clip-${sectionIndex}-${index}`;

            const toneStyles = {
                bio: {
                    fill: "rgba(95, 227, 197, 0.14)",
                    stroke: "rgba(95, 227, 197, 0.5)",
                },
                adopt: {
                    fill: "rgba(255, 183, 98, 0.16)",
                    stroke: "rgba(255, 183, 98, 0.55)",
                },
                spouse: {
                    fill: "rgba(139, 124, 255, 0.16)",
                    stroke: "rgba(139, 124, 255, 0.55)",
                },
                neutral: {
                    fill: "rgba(255, 255, 255, 0.08)",
                    stroke: "rgba(255, 255, 255, 0.18)",
                },
            } as const;

            const colors = toneStyles[entry.tone] ?? toneStyles.neutral;
            const avatarX = x + 14;
            const avatarY = y + (CHIP_HEIGHT - AVATAR_SIZE) / 2;
            const textX = avatarX + AVATAR_SIZE + 12;
            const nameY = y + 30;
            const metaY = y + 52;

            sectionSvgs.push(`
                <g>
                    <rect x="${x}" y="${y}" width="${chipWidth}" height="${CHIP_HEIGHT}" rx="16" ry="16" fill="${colors.fill}" stroke="${colors.stroke}" />
                    ${
                        avatarDataUrl
                            ? `
                        <clipPath id="${clipId}">
                            <circle cx="${avatarX + AVATAR_SIZE / 2}" cy="${
                                  avatarY + AVATAR_SIZE / 2
                              }" r="${AVATAR_SIZE / 2}" />
                        </clipPath>
                        <image href="${avatarDataUrl}" x="${avatarX}" y="${avatarY}" width="${AVATAR_SIZE}" height="${AVATAR_SIZE}" clip-path="url(#${clipId})" />
                        `
                            : `
                        <circle cx="${avatarX + AVATAR_SIZE / 2}" cy="${
                                  avatarY + AVATAR_SIZE / 2
                              }" r="${AVATAR_SIZE / 2}" fill="rgba(255, 255, 255, 0.18)" />
                        <text class="avatar-initial" x="${
                            avatarX + AVATAR_SIZE / 2
                        }" y="${
                                  avatarY + AVATAR_SIZE / 2 + 4
                              }" text-anchor="middle">${escapeHtml(
                                  name.slice(0, 1).toUpperCase()
                              )}</text>
                        `
                    }
                    <text class="chip-name" x="${textX}" y="${nameY}">${escapeHtml(
                name
            )}</text>
                    ${
                        meta
                            ? `<text class="chip-meta" x="${textX}" y="${metaY}">${escapeHtml(
                                  meta.toUpperCase()
                              )}</text>`
                            : ""
                    }
                </g>
            `);
        });

        currentY += sectionHeight + SECTION_GAP;
        sectionIndex += 1;
    }

    const totalHeight = currentY + PADDING - SECTION_GAP;

    return {
        svg: `
            <svg width="${WIDTH}" height="${totalHeight}" viewBox="0 0 ${WIDTH} ${totalHeight}" xmlns="http://www.w3.org/2000/svg">
                <defs>
                    <linearGradient id="cardGlow" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stop-color="#5fe3c5" stop-opacity="0.16" />
                        <stop offset="100%" stop-color="#1e2742" stop-opacity="0.12" />
                    </linearGradient>
                </defs>
                <rect width="${WIDTH}" height="${totalHeight}" fill="#0b1020" />
                <rect x="24" y="24" width="${WIDTH - 48}" height="${
            totalHeight - 48
        }" rx="28" ry="28" fill="#11182d" stroke="#27314c" />
                <rect x="24" y="24" width="${WIDTH - 48}" height="${
            totalHeight - 48
        }" rx="28" ry="28" fill="url(#cardGlow)" />
                <style>
                    .title { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Sora", "Manrope", "Inter", "Arial", sans-serif; font-size: 32px; font-weight: 700; fill: #f5f6ff; }
                    .subtitle { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Manrope", "Inter", "Arial", sans-serif; font-size: 16px; fill: #a6afcb; }
                    .section-label { font-family: "Share Tech Mono", "Menlo", monospace; font-size: 13px; letter-spacing: 0.2em; fill: #8e97b8; }
                    .chip-name { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Manrope", "Inter", "Arial", sans-serif; font-size: 16px; font-weight: 600; fill: #f2f4ff; }
                    .chip-meta { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Manrope", "Inter", "Arial", sans-serif; font-size: 11px; letter-spacing: 0.08em; fill: #a1aac7; }
                    .avatar-initial { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Manrope", "Inter", "Arial", sans-serif; font-size: 16px; font-weight: 700; fill: #f5f6ff; }
                </style>
                <text class="title" x="${PADDING}" y="${PADDING + 18}">${escapeHtml(
            title
        )}</text>
                <text class="subtitle" x="${PADDING}" y="${
            PADDING + 46
        }">${escapeHtml(subtitle)}</text>
                ${sectionSvgs.join("\n")}
            </svg>
        `,
        width: WIDTH,
        height: totalHeight,
    };
};

export const renderFamilyTreeImage = async ({
    userId,
    mode = "summary",
    depth = 3,
    titleOverride,
}: {
    userId: string;
    mode?: FamilyTreeMode;
    depth?: number;
    titleOverride?: string;
}) => {
    const safeDepth = Math.max(1, Math.min(6, Math.floor(depth)));
    let data: { sections: Section[]; ids: string[] } | null = null;

    if (mode === "blood") {
        data = await buildBloodSections(userId, safeDepth);
    } else if (mode === "full") {
        data = await buildFullSections(userId, safeDepth);
    } else {
        data = await buildSummarySections(userId);
    }

    if (!data) return null;
    const sections = data.sections;
    if (!sections.some((section) => section.entries.length)) return null;

    const displayMap = await resolveDisplayMap(data.ids);
    const title =
        titleOverride ??
        (mode === "blood"
            ? "Bloodline Tree"
            : mode === "full"
              ? "Full Family Tree"
              : "Family Tree");
    const rootDisplay = displayMap.get(userId);
    const subtitle = `VinDevs profile - ${
        rootDisplay?.name ?? userId
    }`;
    const { svg, width, height } = await buildSvg({
        title,
        subtitle,
        sections,
        displayMap,
    });

    const renderer = new Resvg(svg, {
        fitTo: { mode: "width", value: width },
    });
    const png = renderer.render().asPng();
    return { buffer: png, width, height };
};
