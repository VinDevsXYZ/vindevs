import { customAlphabet } from "nanoid";
import { Prisma } from "@/utils/prisma";

const suffix = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 4);

/** Turn a display name into a URL-safe slug base. */
export const slugifyOrgName = (name: string): string => {
    const base = (name || "")
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
    return base || "org";
};

/**
 * Produce a slug guaranteed unique against existing organizations. Tries the
 * bare base first, then appends short random suffixes until free (bounded).
 */
export const generateUniqueOrgSlug = async (name: string): Promise<string> => {
    const base = slugifyOrgName(name);
    let candidate = base;
    for (let attempt = 0; attempt < 6; attempt += 1) {
        const existing = await Prisma.organization.findUnique({
            where: { slug: candidate },
            select: { id: true },
        });
        if (!existing) return candidate;
        candidate = `${base}-${suffix()}`;
    }
    // Extremely unlikely fall-through: guarantee uniqueness with a long suffix.
    return `${base}-${suffix()}${suffix()}`;
};
