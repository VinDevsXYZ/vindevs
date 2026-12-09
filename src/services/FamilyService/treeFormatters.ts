import {
    describeChildLabel,
    describeRelationType,
    resolveAncestorLabel,
    resolveDescendantLabel,
    type FamilyChild,
    type FamilyGeneration,
    type FamilyParent,
    type FamilySnapshot,
} from "./index";

const formatMention = (id: string) => `<@${id}>`;

export const formatParentEntry = (entry: FamilyParent) =>
    `${formatMention(entry.id)} (${describeRelationType(entry.relationType)})`;

export const formatChildEntry = (entry: FamilyChild) =>
    `${formatMention(entry.id)} (${describeRelationType(
        entry.relationType
    )} ${describeChildLabel(entry.label)})`;

export const formatSpouseEntry = (id: string) => formatMention(id);

const formatBlock = (title: string, lines: string[]) =>
    lines.length
        ? `**${title}**\n${lines.map((line) => `- ${line}`).join("\n")}`
        : "";

export const formatFamilySnapshot = (snapshot: FamilySnapshot) => {
    const parents = snapshot.parents.map(formatParentEntry);
    const spouses = snapshot.spouses.map(formatSpouseEntry);
    const children = snapshot.children.map(formatChildEntry);

    const blocks = [
        formatBlock("Parents", parents),
        formatBlock("Spouses", spouses),
        formatBlock("Children", children),
    ].filter(Boolean);

    return blocks.length ? blocks.join("\n\n") : "No family links recorded yet.";
};

const formatGenerationEntries = (
    entries: FamilyChild[],
    formatter: (entry: FamilyChild) => string
) => entries.map(formatter);

export const formatAncestorGenerations = (generations: FamilyGeneration[]) =>
    generations
        .map((generation) => {
            const label = resolveAncestorLabel(generation.level);
            const lines = formatGenerationEntries(
                generation.entries,
                formatParentEntry
            );
            return formatBlock(label, lines);
        })
        .filter(Boolean)
        .join("\n\n");

export const formatDescendantGenerations = (generations: FamilyGeneration[]) =>
    generations
        .map((generation) => {
            const label = resolveDescendantLabel(generation.level);
            const lines = formatGenerationEntries(
                generation.entries,
                formatChildEntry
            );
            return formatBlock(label, lines);
        })
        .filter(Boolean)
        .join("\n\n");
