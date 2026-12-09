/* Dependencies */
import { Prisma } from "@utils/prisma";

/**
 * Will fetch the Top 10 Vinyls holders.
 * @returns
 */
export const fetchTopVinyls = async function () {
    const vinylsData = await Prisma.userProfile.findMany({
        orderBy: {
            vinylsBalance: "desc",
        },
        take: 10,
    });

    return vinylsData;
};
