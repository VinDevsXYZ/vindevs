import type { Request, Response } from "express";
import {
    renderButton,
    renderHero,
    renderPage,
    renderSection,
    escapeHtml,
} from "@utils/render";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffOrg, type OrgMember } from "@/views/staff/org";


const PAGE_STYLE = `
    <style>
        .org-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
            gap: 16px;
            align-items: start;
        }
        .org-dept {
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 16px;
            background: rgba(255, 255, 255, 0.02);
            display: grid;
            gap: 12px;
        }
        .org-dept__header h3 { margin: 0 0 8px; font-size: 1.02rem; }
        .org-dept__meta {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
        }
        .org-chip {
            font-size: 0.72rem;
            padding: 2px 9px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.14);
            opacity: 0.85;
        }
        .org-chip--warn {
            border-color: rgba(255, 180, 84, 0.5);
            color: #ffcf8f;
            opacity: 1;
        }
        .org-chip--ok {
            border-color: rgba(126, 226, 168, 0.4);
            color: #9fe8bd;
            opacity: 1;
        }
        .org-rank { display: grid; gap: 8px; }
        .org-rank__title {
            margin: 0;
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.09em;
            opacity: 0.6;
        }
        .org-rank--leader .org-rank__title { color: #ffd98f; opacity: 1; }
        .org-member {
            display: flex;
            gap: 10px;
            align-items: flex-start;
            border: 1px solid rgba(255, 255, 255, 0.07);
            border-radius: 12px;
            padding: 10px;
            background: rgba(255, 255, 255, 0.015);
            position: relative;
        }
        .org-rank--leader .org-member {
            border-color: rgba(255, 217, 143, 0.45);
            background: rgba(255, 217, 143, 0.05);
        }
        .org-member__avatar,
        .org-member__avatar-fallback {
            width: 34px;
            height: 34px;
            border-radius: var(--ds-radius-sm, 3px);
            flex-shrink: 0;
            object-fit: cover;
        }
        .org-member__avatar-fallback {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: rgba(255, 255, 255, 0.08);
            font-weight: 700;
            font-size: 0.85rem;
        }
        .org-member__info { display: grid; gap: 3px; min-width: 0; flex: 1; }
        .org-member__name {
            font-weight: 600;
            font-size: 0.9rem;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .org-member__id { font-size: 0.7rem; opacity: 0.55; }
        .org-member__badges {
            display: flex;
            flex-wrap: wrap;
            gap: 5px;
            font-size: 0.7rem;
        }
        .org-badge {
            padding: 1px 7px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.12);
            opacity: 0.8;
        }
        .org-badge--leave {
            border-color: rgba(255, 140, 140, 0.5);
            color: #ffb4b4;
            opacity: 1;
        }
        .org-badge--returning {
            border-color: rgba(255, 180, 84, 0.5);
            color: #ffcf8f;
            opacity: 1;
        }
        .org-menu { position: absolute; top: 8px; right: 8px; }
        .org-menu > summary {
            list-style: none;
            cursor: pointer;
            width: 24px;
            height: 24px;
            border-radius: 8px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border: 1px solid rgba(255, 255, 255, 0.14);
            font-weight: 700;
            opacity: 0.7;
        }
        .org-menu > summary::-webkit-details-marker { display: none; }
        .org-menu[open] > summary { opacity: 1; }
        .org-menu__panel {
            position: absolute;
            right: 0;
            top: 30px;
            z-index: 30;
            width: 230px;
            display: grid;
            gap: 8px;
            padding: 12px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: #14151d;
            box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
        }
        .org-menu__panel label {
            display: grid;
            gap: 4px;
            font-size: 0.72rem;
            opacity: 0.85;
        }
        .org-menu__panel select { width: 100%; }
        .org-menu__panel button { width: 100%; }
        .org-menu__status {
            font-size: 0.72rem;
            min-height: 1em;
            display: block;
        }
        .org-menu__status[data-tone="error"] { color: #ff9d9d; }
        .org-menu__status[data-tone="ok"] { color: #7ee2a8; }
        .org-server-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
            gap: 16px;
        }
        .org-server-card {
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 16px;
            display: grid;
            gap: 10px;
            background: rgba(255, 255, 255, 0.02);
        }
        .org-server-card h3 { margin: 0; font-size: 0.98rem; }
        .org-server-card__id { font-size: 0.72rem; opacity: 0.55; }
        .org-server-card__depts {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
        }
        .org-server-card__links {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
        }
    
            /* #ffcf8f is an amber picked for a dark canvas; on white it is
               1.44:1. The warning chip becomes a tinted pill with the
               semantic warning ink instead. */
            html[data-color-mode="light"] body .org-chip--warn {
                background: rgba(154, 106, 18, 0.1);
                color: var(--ds-warning);
            }
</style>
`;

const PAGE_SCRIPT = `
    <script>
        (function () {
            const setStatus = (panel, message, tone) => {
                const status = panel ? panel.querySelector("[data-org-status]") : null;
                if (!status) return;
                status.textContent = message || "";
                if (tone) status.setAttribute("data-tone", tone);
                else status.removeAttribute("data-tone");
            };

            document.querySelectorAll("[data-org-action]").forEach((button) => {
                button.addEventListener("click", async () => {
                    const action = button.getAttribute("data-org-action");
                    const panel = button.closest(".org-menu__panel");
                    const payload = {
                        action: action,
                        userId: button.getAttribute("data-user") || "",
                        department: button.getAttribute("data-department") || "",
                        guildId: button.getAttribute("data-guild") || null,
                    };
                    if (action === "move") {
                        const target = panel ? panel.querySelector("[data-org-move-target]") : null;
                        payload.targetDepartment = target ? target.value : "";
                        if (!payload.targetDepartment) {
                            setStatus(panel, "Pick a target department first.", "error");
                            return;
                        }
                    }
                    if (action === "rank") {
                        const rankSelect = panel ? panel.querySelector("[data-org-rank-target]") : null;
                        payload.rank = rankSelect ? rankSelect.value : "";
                        if (!payload.rank) {
                            setStatus(panel, "Pick a rank first.", "error");
                            return;
                        }
                    }
                    if (action === "deactivate") {
                        const name = button.getAttribute("data-username") || payload.userId;
                        if (!(await window.VinDialog.confirm({ title: "Deactivate member", body: name + " loses this department's access immediately. Their infraction and quota history is kept.", confirmLabel: "Deactivate member", danger: true }))) {
                            return;
                        }
                    }
                    button.disabled = true;
                    setStatus(panel, "Applying…", null);
                    try {
                        const response = await fetch("/api/staff/org/assign", {
                            method: "POST",
                            credentials: "include",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(payload),
                        });
                        let data = null;
                        try { data = await response.json(); } catch (error) { data = null; }
                        if (!data || data.success !== true) {
                            throw new Error((data && data.error) || "Request failed.");
                        }
                        setStatus(panel, "Done, refreshing…", "ok");
                        window.setTimeout(() => window.location.reload(), 500);
                    } catch (error) {
                        setStatus(panel, error && error.message ? error.message : "Failed.", "error");
                        button.disabled = false;
                    }
                });
            });
        })();
    </script>
`;

const renderAvatar = (member: OrgMember) => {
    if (member.avatarUrl) {
        return `<img class="org-member__avatar" src="${escapeHtml(member.avatarUrl)}" alt="" loading="lazy" />`;
    }
    const initial = (member.username ?? member.userId).slice(0, 1).toUpperCase();
    return `<span class="org-member__avatar-fallback" aria-hidden="true">${escapeHtml(initial)}</span>`;
};

export async function GET(req: Request, res: Response) {
    const result = await loadStaffOrg(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.location);
    const { shell, data } = result.envelope;

    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Staff org",
                    title: "Staff access required",
                    description:
                        "Only enrolled VinDevs staff can view the organization chart.",
                    actions: [
                        renderButton({
                            label: "Back to staff hub",
                            href: "/staff",
                            tone: "ghost",
                        }),
                    ],
                }),
            }),
        );
    }

    const { members, guilds, departments, ranks, rankOrder } = data;
    const manageableDepartments = new Set(data.manageableDepartments);
    const canManageAny = manageableDepartments.size > 0;
    const guildNameById = new Map(guilds.map(({ id, name }) => [id, name]));
    const rankLabels = new Map(ranks.map(({ key, label }) => [key, label]));

    const membersByDepartment = new Map<StaffDepartmentKey, OrgMember[]>();
    const unsortedMembers: OrgMember[] = [];
    for (const member of members) {
        if (!member.departmentKey) {
            unsortedMembers.push(member);
            continue;
        }
        const bucket = membersByDepartment.get(member.departmentKey) ?? [];
        bucket.push(member);
        membersByDepartment.set(member.departmentKey, bucket);
    }

    const memberSort = (left: OrgMember, right: OrgMember) =>
        (left.username ?? left.userId).localeCompare(
            right.username ?? right.userId,
        );

    const renderMemberBadges = (member: OrgMember) => {
        const badges: string[] = [];
        badges.push(
            `<span class="org-badge">${escapeHtml(
                member.guildId
                    ? guildNameById.get(member.guildId) ?? member.guildId
                    : "Network",
            )}</span>`,
        );
        if (member.leaveStatus === "on_leave") {
            badges.push(`<span class="org-badge org-badge--leave">On leave</span>`);
        } else if (member.leaveStatus === "returning") {
            badges.push(
                `<span class="org-badge org-badge--returning">Returning</span>`,
            );
        }
        if (member.trust !== null || member.activity !== null) {
            badges.push(
                `<span class="org-badge">Trust ${escapeHtml(String(member.trust ?? "–"))} - Activity ${escapeHtml(String(member.activity ?? "–"))}</span>`,
            );
        }
        return badges.join("");
    };

    const renderMemberActions = (
        member: OrgMember,
        department: StaffDepartmentKey,
    ) => {
        if (!manageableDepartments.has(department)) return "";
        const moveTargets = departments.filter(
            (definition) =>
                definition.key !== department &&
                manageableDepartments.has(definition.key),
        );
        const moveOptions = moveTargets
            .map(
                (definition) =>
                    `<option value="${escapeHtml(definition.key)}">${escapeHtml(definition.label)}</option>`,
            )
            .join("");
        const rankOptions = ranks.map(
            (definition) =>
                `<option value="${escapeHtml(definition.key)}"${definition.key === member.rankKey ? " selected" : ""}>${escapeHtml(definition.label)}</option>`,
        ).join("");
        const commonAttrs = `data-user="${escapeHtml(member.userId)}" data-department="${escapeHtml(department)}" data-guild="${escapeHtml(member.guildId ?? "")}" data-username="${escapeHtml(member.username ?? member.userId)}"`;
        const moveBlock = moveTargets.length
            ? `
                <label>
                    <span>Move to department</span>
                    <select data-org-move-target>
                        <option value="">-- Pick department --</option>
                        ${moveOptions}
                    </select>
                </label>
                <button type="button" class="button button-ghost button-sm" data-org-action="move" ${commonAttrs}>Move</button>
            `
            : "";
        return `
            <details class="org-menu">
                <summary aria-label="Manage member">⋯</summary>
                <div class="org-menu__panel">
                    ${moveBlock}
                    <label>
                        <span>Rank</span>
                        <select data-org-rank-target>${rankOptions}</select>
                    </label>
                    <button type="button" class="button button-ghost button-sm" data-org-action="rank" ${commonAttrs}>Apply rank</button>
                    <button type="button" class="button button-danger button-sm" data-org-action="deactivate" ${commonAttrs}>Deactivate</button>
                    <span class="org-menu__status" data-org-status></span>
                </div>
            </details>
        `;
    };

    const renderMemberCard = (
        member: OrgMember,
        department: StaffDepartmentKey | null,
    ) => `
        <div class="org-member">
            ${renderAvatar(member)}
            <div class="org-member__info">
                <span class="org-member__name">${escapeHtml(member.username ?? member.userId)}</span>
                <span class="org-member__id"><code>${escapeHtml(member.userId)}</code></span>
                <div class="org-member__badges">${renderMemberBadges(member)}</div>
            </div>
            ${department ? renderMemberActions(member, department) : ""}
        </div>
    `;

    const departmentColumns = departments.map((definition) => {
        const deptMembers = membersByDepartment.get(definition.key) ?? [];
        const leaderCount = deptMembers.filter(
            (member) => member.rankKey === "department_leader",
        ).length;
        const onLeaveCount = deptMembers.filter(
            (member) => member.leaveStatus === "on_leave",
        ).length;

        const metaChips = [
            `<span class="org-chip">${deptMembers.length} member${deptMembers.length === 1 ? "" : "s"}</span>`,
            leaderCount
                ? `<span class="org-chip org-chip--ok">${leaderCount} leader${leaderCount === 1 ? "" : "s"}</span>`
                : `<span class="org-chip org-chip--warn">No leader</span>`,
            ...(onLeaveCount
                ? [
                      `<span class="org-chip org-chip--warn">${onLeaveCount} on leave</span>`,
                  ]
                : []),
        ].join("");

        const rankGroups = rankOrder.map((rankKey) => {
            const rankMembers = deptMembers
                .filter((member) => member.rankKey === rankKey)
                .sort(memberSort);
            if (!rankMembers.length) return "";
            const leaderClass =
                rankKey === "department_leader" ? " org-rank--leader" : "";
            return `
                <div class="org-rank${leaderClass}">
                    <h4 class="org-rank__title">${escapeHtml(rankLabels.get(rankKey) ?? rankKey)}</h4>
                    ${rankMembers.map((member) => renderMemberCard(member, definition.key)).join("")}
                </div>
            `;
        }).join("");

        const unassigned = deptMembers
            .filter((member) => !member.rankKey)
            .sort(memberSort);
        const unassignedGroup = unassigned.length
            ? `
                <div class="org-rank">
                    <h4 class="org-rank__title">Unassigned rank</h4>
                    ${unassigned.map((member) => renderMemberCard(member, definition.key)).join("")}
                </div>
            `
            : "";

        return `
            <article class="org-dept">
                <header class="org-dept__header">
                    <h3>${escapeHtml(definition.label)}</h3>
                    <div class="org-dept__meta">${metaChips}</div>
                </header>
                ${rankGroups}
                ${unassignedGroup}
                ${!deptMembers.length ? `<p class="subtle" style="margin:0;">No active members.</p>` : ""}
            </article>
        `;
    }).join("");

    const unsortedSection = unsortedMembers.length
        ? `
            <article class="org-dept">
                <header class="org-dept__header">
                    <h3>Unrecognized departments</h3>
                    <div class="org-dept__meta">
                        <span class="org-chip org-chip--warn">${unsortedMembers.length} assignment${unsortedMembers.length === 1 ? "" : "s"}</span>
                    </div>
                </header>
                ${unsortedMembers
                    .sort(memberSort)
                    .map(
                        (member) => `
                            <div class="org-member">
                                ${renderAvatar(member)}
                                <div class="org-member__info">
                                    <span class="org-member__name">${escapeHtml(member.username ?? member.userId)}</span>
                                    <span class="org-member__id">Stored as "${escapeHtml(member.rawDepartment)}"</span>
                                    <div class="org-member__badges">${renderMemberBadges(member)}</div>
                                </div>
                            </div>
                        `,
                    )
                    .join("")}
            </article>
        `
        : "";

    const orgChartSection = renderSection({
        title: "Org chart",
        subtitle: canManageAny
            ? "Every active assignment grouped by department and rank. Use the ⋯ menu on a member to move, re-rank, or deactivate."
            : "Every active assignment grouped by department and rank.",
        tone: "surface",
        body: `<div class="org-grid">${departmentColumns}${unsortedSection}</div>`,
    });

    // ---- Server sections ------------------------------------------------
    const countsFor = (filter: (member: OrgMember) => boolean) => {
        const scoped = members.filter(filter);
        const byDept = new Map<StaffDepartmentKey, number>();
        for (const member of scoped) {
            if (!member.departmentKey) continue;
            byDept.set(
                member.departmentKey,
                (byDept.get(member.departmentKey) ?? 0) + 1,
            );
        }
        return { total: scoped.length, byDept };
    };

    const renderDeptChips = (byDept: Map<StaffDepartmentKey, number>) =>
        departments.filter((definition) =>
            byDept.has(definition.key),
        )
            .map(
                (definition) =>
                    `<span class="org-chip">${escapeHtml(definition.label)}: ${byDept.get(definition.key)}</span>`,
            )
            .join("") || `<span class="subtle">No staff assigned.</span>`;

    const guildCards = guilds
        .map((guild) => {
            const { total, byDept } = countsFor(
                (member) => member.guildId === guild.id,
            );
            return `
                <article class="org-server-card">
                    <div>
                        <h3>${escapeHtml(guild.name)}</h3>
                        <span class="org-server-card__id"><code>${escapeHtml(guild.id)}</code> - ${total} staff</span>
                    </div>
                    <div class="org-server-card__depts">${renderDeptChips(byDept)}</div>
                    <div class="org-server-card__links">
                        ${renderButton({
                            label: "Configure",
                            href: `/staff/setup#guild-${guild.id}-overview`,
                            tone: "ghost",
                            size: "sm",
                        })}
                        ${renderButton({
                            label: "View logs",
                            href: "/staff/server",
                            tone: "ghost",
                            size: "sm",
                        })}
                    </div>
                </article>
            `;
        })
        .join("");

    const networkCounts = countsFor((member) => member.guildId === null);
    const networkCard = `
        <article class="org-server-card">
            <div>
                <h3>Network-wide</h3>
                <span class="org-server-card__id">No guild scope - ${networkCounts.total} staff</span>
            </div>
            <div class="org-server-card__depts">${renderDeptChips(networkCounts.byDept)}</div>
            <div class="org-server-card__links">
                ${renderButton({
                    label: "View logs",
                    href: "/staff/server",
                    tone: "ghost",
                    size: "sm",
                })}
            </div>
        </article>
    `;

    const knownGuildIds = new Set(guilds.map((guild) => guild.id));
    const strayGuildIds = Array.from(
        new Set(
            members
                .map((member) => member.guildId)
                .filter(
                    (guildId): guildId is string =>
                        Boolean(guildId) && !knownGuildIds.has(guildId as string),
                ),
        ),
    );
    const strayCards = strayGuildIds
        .map((guildId) => {
            const { total, byDept } = countsFor(
                (member) => member.guildId === guildId,
            );
            return `
                <article class="org-server-card">
                    <div>
                        <h3>Unregistered guild</h3>
                        <span class="org-server-card__id"><code>${escapeHtml(guildId)}</code> - ${total} staff</span>
                    </div>
                    <div class="org-server-card__depts">${renderDeptChips(byDept)}</div>
                </article>
            `;
        })
        .join("");

    const serverSection = renderSection({
        title: "Server sections",
        subtitle:
            "Staff coverage per registered server. Network-wide assignments apply everywhere.",
        tone: "surface",
        body: `<div class="org-server-grid">${networkCard}${guildCards}${strayCards}</div>`,
    });

    const hero = renderHero({
        title: "Staff organization",
        description:
            "The department chart, rank coverage, and per-server staffing for the whole VinDevs network.",
        actions: [
            renderButton({
                label: "Back to staff hub",
                href: "/staff",
                tone: "ghost",
            }),
            renderButton({
                label: "Staff server console",
                href: "/staff/server",
                tone: "ghost",
            }),
        ],
    });

    const body = `
        ${PAGE_STYLE}
        <div class="section-group">
            ${hero}
            ${orgChartSection}
            ${serverSection}
        </div>
        ${canManageAny ? PAGE_SCRIPT : ""}
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
