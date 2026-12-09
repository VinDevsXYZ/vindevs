/* Dependencies */
import { Prisma, generateId } from "@/utils/prisma";
import { type Infraction, InfractionType } from "../types";

export const FetchInfraction = async function (infractionId: string) {
    try {
        const infractionData = await Prisma.userInfraction.findFirst({
            where: {
                infractionId,
            },
        });

        return infractionData;
    } catch (e) {
        return null;
    }
};
