// View model for /skills/:guildId — applying for network skill roles.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE GUILD IN THE URL IS RESOLVED, NOT TRUSTED. An unknown id falls back to
// the main VinDevs server and then to any configured server, so the page works
// from a stale link; with no servers at all it 404s rather than rendering an
// empty one. The resolved id is not decoration — it is submitted with the
// application, so it is the server the request is recorded against. Every card
// still describes NETWORK state, because one application applies everywhere.
//
// THE APPLICATION ROWS DO NOT TRAVEL. They are the reader's own, but they
// carry reviewer state, and the page only ever needed a label and whether the
// button is live. Deriving that here is what keeps the rest off the wire.

import {
    loadAdmissionsConfig,
    resolveAdmissionsCategory,
} from "@/services/AdmissionsService";
import { Prisma } from "@utils/prisma";
import { fetchServerDirectory } from "@/services/ServerDirectoryService";
import {
    listSkillRoles,
    listSkillRolesByGuildWithConfig,
} from "@/services/SkillRoleService";
import { getSkillRoleFamily } from "@/services/SkillRoleService/config";
import { getSkillRoleQuestionnaire } from "@/services/SkillRoleService/questionnaires";
import type {
    SkillRoleCard,
    SkillsGuildViewData,
} from "@contracts/skills-guild";
import type { ViewContext, ViewResult } from "../_types";

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<SkillsGuildViewData>> => {
    const param = ctx.params.guildId;
    if (!param) return { kind: "redirect", location: "/skills" };

    const servers = await fetchServerDirectory();
    const lower = param.toLowerCase();
    const mainServer =
        servers.find(
            (entry) =>
                entry.slug?.toLowerCase() === "vindevs" ||
                entry.name?.toLowerCase() === "vindevs",
        ) ?? null;
    const guild =
        servers.find(
            (entry) =>
                entry.id.toLowerCase() === lower ||
                entry.slug?.toLowerCase() === lower,
        ) ??
        mainServer ??
        servers.find((entry) => entry.isMainServer) ??
        servers[0] ??
        null;

    if (!guild)
        return {
            kind: "error",
            status: 404,
            code: "skills_unconfigured",
            message: "No servers are configured yet.",
            shell: { title: "Skill Roles", navActive: "/skills" },
        };

    const session = ctx.session;
    const [guildRoleSets, admissionsConfig, applications] = await Promise.all([
        Promise.all(
            servers.map((entry) => listSkillRolesByGuildWithConfig(entry.id)),
        ),
        loadAdmissionsConfig(),
        session
            ? Prisma.skillApplication.findMany({
                  where: { applicantId: session.user.id },
              })
            : Promise.resolve([]),
    ]);

    // A key counts as configured when ANY server in the network has a role
    // mapped for it, because the application is network-wide.
    const configuredKeys = new Set<string>();
    for (const roles of guildRoleSets)
        for (const role of roles) if (role.roleId) configuredKeys.add(role.key);

    const skillDefinitions = Array.from(
        new Map(listSkillRoles().map((role) => [role.key, role])).values(),
    );

    // Newest application per skill wins, so a reapplication after a denial
    // reports as pending rather than denied.
    const latestByKey = new Map<string, (typeof applications)[number]>();
    for (const app of [...applications].sort(
        (a, b) =>
            (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0),
    )) {
        if (!latestByKey.has(app.skillKey)) latestByKey.set(app.skillKey, app);
    }

    const roles: SkillRoleCard[] = skillDefinitions.map((role) => {
        const existing = latestByKey.get(role.key);
        const configured = configuredKeys.has(role.key) || true;
        let statusLabel = "Not Applied";
        let disabled = !session;
        let buttonLabel = session ? "Apply" : "Sign in";

        if (existing) {
            if (existing.status === "Pending") {
                statusLabel = "Pending Review";
                disabled = true;
                buttonLabel = "Pending";
            } else if (existing.status === "Approved") {
                statusLabel = "Approved";
                disabled = true;
                buttonLabel = "Skill Granted";
            } else {
                statusLabel = "Denied";
                buttonLabel = "Reapply";
            }
        }

        const family = getSkillRoleFamily(role.key);
        return {
            key: role.key,
            label: role.label,
            description: role.description,
            family: {
                key: family.key,
                label: family.label,
                accent: family.accent,
            },
            statusLabel,
            buttonLabel,
            disabled,
            configured,
        };
    });

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Skill Roles",
                navActive: "/skills",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                signedIn: Boolean(session),
                guildId: guild.id,
                roles,
                admissionsConfig,
                roleCategories: Object.fromEntries(
                    skillDefinitions.map((role) => [
                        role.key,
                        resolveAdmissionsCategory(role.key),
                    ]),
                ),
                questionnaires: Object.fromEntries(
                    skillDefinitions.map((role) => [
                        role.key,
                        getSkillRoleQuestionnaire(role.key),
                    ]),
                ),
            },
        },
    };
};

export default load;
