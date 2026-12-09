import { Prisma } from "@utils/prisma";

export const fetchCurrentGiveaway = async () => {
    const now = new Date();
    const active = await Prisma.giveaway.findFirst({
        where: {
            status: "ACTIVE",
            OR: [{ endAt: null }, { endAt: { gt: now } }],
        },
        orderBy: { startAt: "desc" },
    });
    if (active) return { item: active, state: "active" as const };

    const upcoming = await Prisma.giveaway.findFirst({
        where: { status: "SCHEDULED", startAt: { gt: now } },
        orderBy: { startAt: "asc" },
    });
    if (upcoming) return { item: upcoming, state: "upcoming" as const };
    return null;
};

export const fetchCurrentEvent = async () => {
    const now = new Date();
    const active = await Prisma.promotionEvent.findFirst({
        where: {
            status: "ACTIVE",
            OR: [{ endAt: null }, { endAt: { gt: now } }],
        },
        orderBy: { startAt: "desc" },
    });
    if (active) return { item: active, state: "active" as const };

    const upcoming = await Prisma.promotionEvent.findFirst({
        where: { status: "SCHEDULED", startAt: { gt: now } },
        orderBy: { startAt: "asc" },
    });
    if (upcoming) return { item: upcoming, state: "upcoming" as const };
    return null;
};
