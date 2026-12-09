/* Dependencies */
import { Prisma, generateId } from "@/utils/prisma";
import { type Infraction, InfractionType } from "../types";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { container } from "@sapphire/framework";
import { captureUserIdentitySnapshot } from "@/services/UserIdentitySnapshotService";

export const CreateInfraction = async function (c: {
    infractionType: Infraction;
    infractionReason?: string;
    evidenceLinks?: string[];
    evidenceAttachments?: string[];

    infractionAuthorId: string;
    infractionRecipientId: string;

    guildId?: string | null;

    startTimestamp: string;
    endTimestamp?: string;
}) {
    try {
        // Fetch Profile
        await Promise.all([
            fetchProfile(c.infractionAuthorId),
            fetchProfile(c.infractionRecipientId),
        ]);

        // Create Infraction
        const infractionId = generateId();
        const { persistInfractionEvidenceAttachments } =
            await import("@/services/InfractionService/utils/evidenceStorage");
        const normalizedAttachments =
            await persistInfractionEvidenceAttachments({
                infractionId,
                attachments: c.evidenceAttachments ?? [],
            });

        await Promise.allSettled(
            [c.infractionAuthorId, c.infractionRecipientId].map(
                async (userId) => {
                    const user =
                        container.client.users.cache.get(userId) ??
                        (await container.client.users.fetch(userId));
                    if (user) {
                        await captureUserIdentitySnapshot(user);
                    }
                },
            ),
        );

        const infractionData = await Prisma.userInfraction.create({
            data: {
                infractionId,
                infractionType: InfractionType[c.infractionType],
                infractionReason: c.infractionReason,
                evidenceLinks: c.evidenceLinks ?? [],
                evidenceAttachments: normalizedAttachments,

                infractionAuthorId: c.infractionAuthorId,
                infractionRecipientId: c.infractionRecipientId,

                guildId: c.guildId ?? undefined,

                issuedTimestamp: c.startTimestamp,
                endTimestamp: c.endTimestamp,
            },
        });

        // Return Infraction
        return infractionData;
    } catch (e) {
        console.error("Failed to create infraction: ", e);
        return null;
    }
};
