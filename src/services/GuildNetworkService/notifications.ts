import Configuration from "@/Configuration";
import Colours from "@/utils/Colours";
import { runDetachedTask } from "@/utils/backgroundTask";
import { Prisma } from "@/utils/prisma";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import type { NetworkApplication } from "@/../generated/prisma";

import { APPLICATION_KIND_LABELS } from "./definitions";
import { recordApplicationEvent } from "./applications";

/**
 * Notifications for the network application pipeline.
 *
 * Two audiences, two channels:
 *
 *   applicant  a Discord DM. Sent detached, and `decisionNotifiedAt` is only
 *              stamped when the send actually succeeds, sendUserDirectMessage
 *              returns falsy (it does not throw) when the recipient has DMs
 *              closed, so stamping first would make the audit line lie.
 *   VinDevs    a card in the central staff server's `partnerships` channel.
 *              That category already exists and is where the legacy Discord
 *              partnership modal posted. Note this is a NOTIFICATION, not an
 *              authorization surface: seeing the card does not let a staff
 *              member act on the application. Review is superuser-only and
 *              lives on the web console.
 */

const reviewUrl = (applicationId: string) =>
    `${Configuration.webApp.baseUrl}/staff/network/${encodeURIComponent(applicationId)}`;

const applicantUrl = (applicationId: string) =>
    `${Configuration.webApp.baseUrl}/network/applications/${encodeURIComponent(applicationId)}`;

const line = (label: string, value: string | null | undefined) =>
    value ? `**${label}:** ${value}` : null;

/** Fire-and-forget: the staff card for a newly submitted application. */
export const notifyNetworkApplicationSubmitted = (
    application: NetworkApplication,
) => {
    runDetachedTask("Failed to post network application card", async () => {
        const memberCount =
            typeof application.inviteMemberCount === "number"
                ? application.inviteMemberCount.toLocaleString("en-GB")
                : "not reported";

        const result = await sendStaffLog("partnerships", {
            embeds: [
                {
                    title: `${APPLICATION_KIND_LABELS[application.kind]} application`,
                    description: [
                        line("Community", application.communityName),
                        line(
                            "Discord server",
                            application.inviteGuildName ?? "not resolved",
                        ),
                        line("Server id", application.inviteGuildId),
                        line("Members", memberCount),
                        line(
                            "Invite",
                            application.inviteValid
                                ? application.inviteUrl
                                : `${application.inviteUrl} (did not resolve: ${
                                      application.inviteError ?? "unknown"
                                  })`,
                        ),
                        line("Applicant", `<@${application.applicantId}>`),
                        line("Rules", application.rulesUrl ?? "no link given"),
                    ]
                        .filter(Boolean)
                        .join("\n"),
                    color: application.inviteValid
                        ? Colours.Brand.Mint
                        : Colours.Brand.Danger,
                    footer: {
                        text: "Reviewable by superusers only, open the console to decide.",
                    },
                },
            ],
            components: [
                {
                    type: 1,
                    components: [
                        {
                            type: 2,
                            style: 5,
                            label: "Open review console",
                            url: reviewUrl(application.id),
                        },
                    ],
                },
            ],
        });

        if (!result.delivered) {
            console.warn(
                `Network application ${application.id} card not delivered (${result.reason}).`,
            );
        }
    });
};

/**
 * DM the applicant a decision, then stamp `decisionNotifiedAt` only if the DM
 * actually landed.
 */
export const notifyNetworkApplicationDecided = (input: {
    application: NetworkApplication;
    decision: "approve" | "reject" | "request-changes";
    reviewerMessage: string | null;
    memberSlug?: string | null;
}) => {
    const { application, decision } = input;

    runDetachedTask(
        "Failed to deliver network application decision DM",
        async () => {
            const title =
                decision === "approve"
                    ? `${application.communityName} is in the VinDevs network`
                    : decision === "reject"
                      ? `Your VinDevs network application was not accepted`
                      : `Your VinDevs network application needs a change`;

            const lines: string[] = [];
            if (decision === "approve") {
                lines.push(
                    application.kind === "PARTNER"
                        ? "Your community qualified for Partner status. The next step is the subscription, nothing has been charged."
                        : "Your community is now listed as a VinDevs Guild.",
                );
                if (input.memberSlug) {
                    lines.push(
                        `Your listing: ${Configuration.webApp.baseUrl}/network/${input.memberSlug}`,
                    );
                }
            } else if (decision === "request-changes") {
                lines.push(
                    "A reviewer has asked for a change before deciding. You can edit and resubmit without starting again.",
                );
            } else {
                lines.push(
                    "You are welcome to apply again once the points below have changed.",
                );
            }

            if (input.reviewerMessage) {
                lines.push("", `> ${input.reviewerMessage}`);
            }

            lines.push("", applicantUrl(application.id));

            const delivered = await sendUserDirectMessage({
                userId: application.applicantId,
                embed: buildStandardDmEmbed({
                    title,
                    lines,
                    footer: ["VinDevs Guild & Partner Network"],
                    colour:
                        decision === "approve"
                            ? Colours.Brand.Success
                            : decision === "reject"
                              ? Colours.Brand.Danger
                              : Colours.Brand.Mint,
                }),
            }).catch(() => null);

            // Only a real delivery is recorded. A closed-DM applicant still
            // sees the decision on the web page.
            if (!delivered) return;

            await Prisma.networkApplication
                .update({
                    where: { id: application.id },
                    data: { decisionNotifiedAt: new Date() },
                })
                .catch(() => undefined);

            await recordApplicationEvent({
                applicationId: application.id,
                type: "notified",
                data: { channel: "dm" },
            });
        },
    );
};
