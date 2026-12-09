import { listSkillRoles } from "@/services/SkillRoleService";
import { fetchServerDirectory } from "@/services/ServerDirectoryService";
import type { SkillsDirectoryData } from "@contracts/skills";
import type { ViewLoader } from "../_types";

export const load: ViewLoader<SkillsDirectoryData> = async (ctx) => {
    const servers = await fetchServerDirectory();
    const roleCount = new Set(listSkillRoles().map((role) => role.key)).size;
    const mainServer = servers.find(
        (guild) =>
            guild.isMainServer ||
            guild.slug?.toLowerCase() === "vindevs" ||
            guild.name?.toLowerCase() === "vindevs",
    );
    const serverKey = (guild: (typeof servers)[number]) =>
        (guild.slug || guild.name || guild.id).toLowerCase();
    const seen = new Set<string>();
    const ordered = mainServer ? [mainServer] : [];
    for (const guild of servers) {
        const key = serverKey(guild);
        if (mainServer && (guild.id === mainServer.id || key === "vindevs")) {
            // The legacy list records the main server's key when it encounters it.
            if (guild.id === mainServer.id) seen.add(key);
            continue;
        }
        if (seen.has(key)) continue;
        seen.add(key);
        ordered.push(guild);
    }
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
                roleCount,
                canApply: Boolean(ctx.session),
                servers: ordered.map((guild) => ({
                    name: guild.name,
                    href: `/skills/${guild.slug || guild.id}`,
                    isMainServer: guild.id === mainServer?.id,
                })),
            },
        },
    };
};
