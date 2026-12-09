import { Prisma } from "@utils/prisma";
import { isSuperuser } from "@/services/ExperienceService";
import type {
    FamilyChildLabel,
    FamilyChildType,
    FamilyConfig,
} from "@/../generated/prisma";

const FAMILY_CONFIG_KEY = "family-module";

export type FamilyParent = {
    id: string;
    relationType: FamilyChildType;
};

export type FamilyChild = {
    id: string;
    relationType: FamilyChildType;
    label?: FamilyChildLabel | null;
};

export type FamilySnapshot = {
    parents: FamilyParent[];
    children: FamilyChild[];
    spouses: string[];
    hasFamily: boolean;
};

export type FamilyGeneration = {
    level: number;
    entries: FamilyChild[];
};

const resolveRelationTypes = (options?: {
    includeBiological?: boolean;
    includeAdopted?: boolean;
}) => {
    const includeBiological = options?.includeBiological ?? true;
    const includeAdopted = options?.includeAdopted ?? true;
    const types: FamilyChildType[] = [];
    if (includeBiological) types.push("BIOLOGICAL");
    if (includeAdopted) types.push("ADOPTED");
    return types;
};

const normalizeDepth = (value: unknown, fallback = 3) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(1, Math.min(6, Math.floor(parsed)));
};

export const describeRelationType = (relationType: FamilyChildType) =>
    relationType === "BIOLOGICAL" ? "biological" : "adoptive";

export const describeChildLabel = (label?: FamilyChildLabel | null) => {
    switch (label) {
        case "SON":
            return "son";
        case "DAUGHTER":
            return "daughter";
        default:
            return "child";
    }
};

export const getFamilyConfig = async (): Promise<FamilyConfig> => {
    const existing = await Prisma.familyConfig.findUnique({
        where: { key: FAMILY_CONFIG_KEY },
    });
    if (existing) return existing;

    try {
        return await Prisma.familyConfig.create({
            data: {
                key: FAMILY_CONFIG_KEY,
                moduleEnabled: true,
            },
        });
    } catch (error) {
        const fallback = await Prisma.familyConfig.findUnique({
            where: { key: FAMILY_CONFIG_KEY },
        });
        if (fallback) return fallback;
        throw error;
    }
};

export const isFamilyModuleEnabled = async () => {
    try {
        const config = await getFamilyConfig();
        return config.moduleEnabled;
    } catch {
        return true;
    }
};

export const setFamilyModuleEnabled = async (
    userId: string,
    enabled: boolean
) => {
    if (!isSuperuser(userId)) {
        throw new Error("Only the superuser can update the family module.");
    }

    return Prisma.familyConfig.upsert({
        where: { key: FAMILY_CONFIG_KEY },
        update: {
            moduleEnabled: enabled,
            updatedBy: userId,
        },
        create: {
            key: FAMILY_CONFIG_KEY,
            moduleEnabled: enabled,
            updatedBy: userId,
        },
    });
};

export const createMarriage = async ({
    partnerAId,
    partnerBId,
    createdBy,
}: {
    partnerAId: string;
    partnerBId: string;
    createdBy?: string;
}) => {
    const [first, second] =
        partnerAId < partnerBId
            ? [partnerAId, partnerBId]
            : [partnerBId, partnerAId];
    const pairKey = `${first}:${second}`;

    return Prisma.familyMarriage.upsert({
        where: { pairKey },
        update: {},
        create: {
            partnerAId: first,
            partnerBId: second,
            pairKey,
            createdBy,
        },
    });
};

export const createParentChildLink = async ({
    parentId,
    childId,
    relationType,
    label,
    createdBy,
}: {
    parentId: string;
    childId: string;
    relationType: FamilyChildType;
    label?: FamilyChildLabel | null;
    createdBy?: string;
}) => {
    return Prisma.familyParentChild.upsert({
        where: {
            parentId_childId: {
                parentId,
                childId,
            },
        },
        update: {
            relationType,
            childLabel: label ?? null,
        },
        create: {
            parentId,
            childId,
            relationType,
            childLabel: label ?? null,
            createdBy,
        },
    });
};

export const removeParentChildLink = async ({
    parentId,
    childId,
}: {
    parentId?: string;
    childId?: string;
}) => {
    if (!parentId && !childId) {
        return { count: 0 };
    }
    return Prisma.familyParentChild.deleteMany({
        where: {
            ...(parentId ? { parentId } : {}),
            ...(childId ? { childId } : {}),
        },
    });
};

export const removeMarriage = async ({
    userId,
    spouseId,
}: {
    userId: string;
    spouseId?: string;
}) => {
    if (!spouseId) {
        return Prisma.familyMarriage.deleteMany({
            where: {
                OR: [{ partnerAId: userId }, { partnerBId: userId }],
            },
        });
    }

    const [first, second] =
        userId < spouseId ? [userId, spouseId] : [spouseId, userId];
    const pairKey = `${first}:${second}`;
    return Prisma.familyMarriage.deleteMany({
        where: { pairKey },
    });
};

export const getFamilySnapshot = async (
    userId: string
): Promise<FamilySnapshot> => {
    const [parents, children, marriages] = await Promise.all([
        Prisma.familyParentChild.findMany({
            where: { childId: userId },
        }),
        Prisma.familyParentChild.findMany({
            where: { parentId: userId },
        }),
        Prisma.familyMarriage.findMany({
            where: {
                OR: [{ partnerAId: userId }, { partnerBId: userId }],
            },
        }),
    ]);

    const spouseIds = marriages.map((marriage) =>
        marriage.partnerAId === userId
            ? marriage.partnerBId
            : marriage.partnerAId
    );

    const parentsList: FamilyParent[] = parents.map((parent) => ({
        id: parent.parentId,
        relationType: parent.relationType,
    }));
    const childrenList: FamilyChild[] = children.map((child) => ({
        id: child.childId,
        relationType: child.relationType,
        label: child.childLabel,
    }));

    const hasFamily =
        parentsList.length > 0 ||
        childrenList.length > 0 ||
        spouseIds.length > 0;

    return {
        parents: parentsList,
        children: childrenList,
        spouses: Array.from(new Set(spouseIds)),
        hasFamily,
    };
};

export const getAncestorGenerations = async (
    userId: string,
    options?: {
        includeBiological?: boolean;
        includeAdopted?: boolean;
        depth?: number;
    }
): Promise<FamilyGeneration[]> => {
    const relationTypes = resolveRelationTypes(options);
    if (!relationTypes.length) return [];
    const depth = normalizeDepth(options?.depth, 3);
    const generations: FamilyGeneration[] = [];
    let current = [userId];
    const visited = new Set<string>([userId]);

    for (let level = 1; level <= depth; level += 1) {
        if (!current.length) break;
        const edges = await Prisma.familyParentChild.findMany({
            where: {
                childId: { in: current },
                relationType: { in: relationTypes },
            },
        });
        if (!edges.length) break;
        const nextIds: string[] = [];
        const entriesMap = new Map<string, FamilyChild>();

        for (const edge of edges) {
            if (visited.has(edge.parentId)) continue;
            visited.add(edge.parentId);
            nextIds.push(edge.parentId);
            if (!entriesMap.has(edge.parentId)) {
                entriesMap.set(edge.parentId, {
                    id: edge.parentId,
                    relationType: edge.relationType,
                });
            }
        }

        const entries = Array.from(entriesMap.values());
        if (!entries.length) break;
        generations.push({ level, entries });
        current = Array.from(new Set(nextIds));
    }

    return generations;
};

export const getDescendantGenerations = async (
    userId: string,
    options?: {
        includeBiological?: boolean;
        includeAdopted?: boolean;
        depth?: number;
    }
): Promise<FamilyGeneration[]> => {
    const relationTypes = resolveRelationTypes(options);
    if (!relationTypes.length) return [];
    const depth = normalizeDepth(options?.depth, 3);
    const generations: FamilyGeneration[] = [];
    let current = [userId];
    const visited = new Set<string>([userId]);

    for (let level = 1; level <= depth; level += 1) {
        if (!current.length) break;
        const edges = await Prisma.familyParentChild.findMany({
            where: {
                parentId: { in: current },
                relationType: { in: relationTypes },
            },
        });
        if (!edges.length) break;
        const nextIds: string[] = [];
        const entriesMap = new Map<string, FamilyChild>();

        for (const edge of edges) {
            if (visited.has(edge.childId)) continue;
            visited.add(edge.childId);
            nextIds.push(edge.childId);
            if (!entriesMap.has(edge.childId)) {
                entriesMap.set(edge.childId, {
                    id: edge.childId,
                    relationType: edge.relationType,
                    label: edge.childLabel,
                });
            }
        }

        const entries = Array.from(entriesMap.values());
        if (!entries.length) break;
        generations.push({ level, entries });
        current = Array.from(new Set(nextIds));
    }

    return generations;
};

export const resolveAncestorLabel = (level: number) => {
    if (level === 1) return "Parents";
    if (level === 2) return "Grandparents";
    if (level === 3) return "Great-grandparents";
    return `${level - 2}x Great-grandparents`;
};

export const resolveDescendantLabel = (level: number) => {
    if (level === 1) return "Children";
    if (level === 2) return "Grandchildren";
    if (level === 3) return "Great-grandchildren";
    return `${level - 2}x Great-grandchildren`;
};
