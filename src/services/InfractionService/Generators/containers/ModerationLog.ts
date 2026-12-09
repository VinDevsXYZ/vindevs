import Colours from "@utils/Colours";
import { type Infraction } from "../../Infractions/types";
import { container } from "@sapphire/framework";
import { EmbedBuilder, User } from "discord.js";
import { FetchInfraction } from "../../Infractions/modules/FetchInfraction";
import { InfractionType } from "../../Infractions/types";
import {
    fetchProfile,
    fetchRobloxProfile,
} from "@/services/ProfileService/Profiles/Manager";
import { buildEvidenceLines } from "../../utils/evidence";
import { findPotentialAltAccounts } from "@/services/ProfileService/functions/AltsManager";
import { findIdentitySnapshotNear } from "@/services/UserIdentitySnapshotService";

export class Modlog {
    public client = container.client;

    public InfractionId: string;
    public ModlogConfig: ModlogConfig | undefined;
    private ModlogFields: Array<FieldOption> = [];

    constructor(infractionId: string, config?: ModlogConfig) {
        this.InfractionId = infractionId;
        this.ModlogConfig = config;
    }

    public AddFields(options: Array<FieldOption | null> | FieldOption) {
        if (Array.isArray(options)) {
            this.ModlogFields.push(
                ...options.filter(
                    (option): option is FieldOption => option !== null
                )
            );
        } else {
            this.ModlogFields.push(options);
        }
        return this;
    }

    public async Build() {
        if (!this.InfractionId) {
            throw new Error("Cannot create a Modlog without an InfractionId.");
        }

        const SelectedInfraction = await FetchInfraction(this.InfractionId);
        if (!SelectedInfraction) {
            throw new Error("Failed to fetch infraction.");
        }

        const InfractionAuthor = await FetchUser(
            SelectedInfraction.infractionAuthorId
        );
        const InfractionRecipient = await FetchUser(
            SelectedInfraction.infractionRecipientId
        );

        if (!InfractionAuthor || !InfractionRecipient) {
            throw new Error("Failed to fetch infraction users.");
        }

        const AuthorDiscordProfile = await fetchProfile(
            InfractionRecipient.id
        ).catch(() => null);
        const AuthorRobloxProfile = AuthorDiscordProfile?.robloxId
            ? await fetchRobloxProfile(String(AuthorDiscordProfile.robloxId)).catch(
                  () => null
              )
            : null;

        const SelectedInfractionType =
            InfractionType[SelectedInfraction.infractionType as Infraction];

        const SelectedColour = SelectedInfraction.infractionReversed
            ? Colours.Orange.Aerospace
            : Colours.Red.Candy_Apple;
        const SelectedTitle = this.ModlogConfig?.infractionRemoved?.hasRemoved
            ? "Infraction Removed"
            : SelectedInfraction.infractionReversed
            ? "Action Reversed"
            : "Moderation Action";

        const FormattedStart = Math.floor(
            Number(SelectedInfraction.issuedTimestamp) / 1000
        );
        const FormattedEnd = SelectedInfraction.endTimestamp
            ? Math.floor(Number(SelectedInfraction.endTimestamp) / 1000)
            : null;

        const evidenceLines = buildEvidenceLines(SelectedInfraction);
        const recipientSnapshot = await findIdentitySnapshotNear(
            InfractionRecipient.id,
            Number(SelectedInfraction.issuedTimestamp)
        ).catch(() => null);
        const recipientAvatarUrl =
            recipientSnapshot?.avatarUrl ??
            InfractionRecipient.displayAvatarURL({ extension: "png", size: 256 });
        const altResult = await findPotentialAltAccounts(
            InfractionRecipient.id
        ).catch(() => null);
        const altSummary =
            altResult && altResult.matchDetails.length
                ? altResult.matchDetails
                      .slice(0, 5)
                      .map(
                          (match) =>
                              `- <@${match.suspectDiscordId}> (${match.riskLevel}, ${Math.round(match.confidenceScore)}%)`
                      )
                      .join("\n")
                : "No linked alts found.";

        const embed = new EmbedBuilder()
            .setColor(this.ModlogConfig?.colorOverride ?? SelectedColour)
            .setTitle(SelectedTitle)
            .setAuthor({
                name: `${InfractionRecipient.username} (${InfractionRecipient.id})`,
                iconURL: recipientAvatarUrl,
            })
            .addFields(
                {
                    name: "Infraction Type",
                    value: `\`${SelectedInfractionType}\``,
                    inline: true,
                },
                {
                    name: "Issued By",
                    value: `${InfractionAuthor.username} (${InfractionAuthor.id})`,
                    inline: true,
                },
                {
                    name: "Timeline",
                    value: [
                        `Issued: <t:${FormattedStart}:F>`,
                        FormattedEnd
                            ? `Expires: <t:${FormattedEnd}:F> (<t:${FormattedEnd}:R>)`
                            : "Expires: Not scheduled",
                    ].join("\n"),
                    inline: false,
                }
            )
            .setThumbnail(recipientAvatarUrl)
            .setFooter({
                text: `Reference: ${SelectedInfraction.infractionId}`,
            });

        this.AddFields([
            {
                name: "Reason",
                text:
                    SelectedInfraction.infractionReason ??
                    "`<No Reason Provided>`",
            },
        ]);

        if (evidenceLines.length > 0) {
            this.AddFields({
                name: "Evidence",
                text: evidenceLines.join("\n"),
            });
        }

        this.AddFields({
            name: "Potential Alts",
            text: altSummary,
        });

        this.AddFields([
            SelectedInfraction.infractionReversed
                ? {
                      name: `Reversed`,
                      text:
                          SelectedInfraction.infractionReversalReason ??
                          "`<No Reason Provided>`",
                  }
                : null,
            this.ModlogConfig?.infractionRemoved?.hasRemoved
                ? {
                      name: "Removed",
                      text:
                          this.ModlogConfig.infractionRemoved.removalReason ??
                          "`<No Reason Provided>`",
                  }
                : null,
        ]);

        this.AddFields({
            name: "Roblox Account",
            text: AuthorRobloxProfile
                ? `${AuthorRobloxProfile.name} (${AuthorRobloxProfile.id})`
                : "`<No Account Linked>`",
        });

        const SortedFields = [...this.ModlogFields].sort((a, b) => {
            const posA = a.positionOverride ?? Infinity;
            const posB = b.positionOverride ?? Infinity;
            return posA - posB;
        });

        SortedFields.forEach((field) => {
            if (!field) return;
            embed.addFields({
                name: field.name,
                value: field.text,
                inline: false,
            });
        });

        return embed;
    }
}
export type ModlogConfig = {
    titleOverride?: string;
    colorOverride?: number;
    infractionRemoved?: {
        hasRemoved: boolean;
        removalReason?: string;
        positionOverride?: number;
    };
};

export const FetchUser = async (UserId: string): Promise<User | undefined> => {
    const client = container.client;

    let user = client.users.cache.get(UserId);
    if (!user) {
        const tempUser = await client.users.fetch(UserId);
        if (tempUser) {
            user = tempUser;
        }
    }

    return user;
};

export type FieldOption = {
    name: string;
    text: string;
    positionOverride?: number;
};
