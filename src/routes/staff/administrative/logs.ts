import type { Request, Response } from "express";
import {
    renderButton,
    renderHero,
    renderPage,
    renderSection,
    escapeHtml,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/administrative/logs";

const formatTimestamp = (value: Date | string) => {
    const date = value instanceof Date ? value : new Date(value);
    return date.toLocaleString();
};

const STATUS_TONE: Record<string, string> = {
    received: "neutral",
    deferred: "neutral",
    responded: "neutral",
    expired: "warning",
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") {
        return res.status(500).send("Interaction logs unavailable.");
    }
    const { shell, data } = result.envelope;

    if (data.state === "forbidden") {
        const hero = renderHero({
            eyebrow: "Administrative",
            title: "Staff access required",
            description:
                "Only authorized VinDevs staff accounts can review interaction logs.",
        });

        return res.status(403).send(
            renderPage({
                ...shell,
                body: hero,
            })
        );
    }

    const { entries, nextCursor, limit } = data;

    const tableRows = entries.map((log) => {
        const statusTone = STATUS_TONE[log.status] ?? "neutral";
        const contextParts = [
            log.userId ? `User: <code>${escapeHtml(log.userId)}</code>` : null,
            log.guildId ? `Guild: <code>${escapeHtml(log.guildId)}</code>` : null,
            log.channelId
                ? `Channel: <code>${escapeHtml(log.channelId)}</code>`
                : null,
        ]
            .filter(Boolean)
            .join("<br />");

        const payloadBlock = log.payload
            ? `<details><summary>Inspect payload</summary><pre>${escapeHtml(
                  JSON.stringify(log.payload, null, 2)
              )}</pre></details>`
            : "—";
        const lastEventBlock = log.lastEvent
            ? `<details><summary>Last event</summary><pre>${escapeHtml(
                  JSON.stringify(log.lastEvent, null, 2)
              )}</pre></details>`
            : "";

        const identifier = log.commandName
            ? `/${escapeHtml(log.commandName)}`
            : log.customId
            ? escapeHtml(log.customId)
            : "—";

        return `
            <tr>
                <td>${escapeHtml(
                    formatTimestamp(log.timestamp)
                )}</td>
                <td>${escapeHtml(log.interactionType ?? "unknown")}</td>
                <td>${identifier}</td>
                <td>${contextParts || "—"}</td>
                <td><span class="badge ${statusTone}">${escapeHtml(
                    log.status ?? "received"
                )}</span></td>
                <td>
                    ${payloadBlock}
                    ${lastEventBlock}
                </td>
            </tr>
        `;
    });

    const tableMarkup =
        tableRows.length > 0
            ? `
                <div class="table-wrapper">
                    <table>
                        <thead>
                            <tr>
                                <th>Timestamp</th>
                                <th>Type</th>
                                <th>Identifier</th>
                                <th>Context</th>
                                <th>Status</th>
                                <th>Details</th>
                            </tr>
                        </thead>
                        <tbody>${tableRows.join("")}</tbody>
                    </table>
                </div>
            `
            : `<p>No interactions have been recorded yet.</p>`;

    const paginationActions: string[] = [];
    if (nextCursor) {
        const searchParams = new URLSearchParams();
        searchParams.set("cursor", nextCursor);
        searchParams.set("limit", String(limit));
        paginationActions.push(
            renderButton({
                label: "Older logs",
                href: `/staff/administrative/logs?${searchParams.toString()}`,
                tone: "ghost",
            })
        );
    }

    const hero = renderHero({
        eyebrow: "Administrative",
        title: "Interaction logs",
        description:
            "Every Discord interaction routed through the VinDevs bot is archived for staff review, even after the Discord token expires.",
        actions: [
            renderButton({
                label: "Back to staff hub",
                href: "/staff",
                tone: "ghost",
            }),
        ],
    });

    const section = renderSection({
        title: "Recent interactions",
        subtitle: `Showing up to ${limit} entries.`,
        body: tableMarkup,
        actions: paginationActions,
        tone: "surface",
    });

    const body = `
        <div class="section-group">
            ${hero}
            ${section}
        </div>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
