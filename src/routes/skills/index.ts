import type { Request, Response } from "express";
import {
    renderButton,
    renderCard,
    renderCardGrid,
    renderHero,
    renderPage,
    renderSection,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/skills";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data: { servers, roleCount, canApply } } = result.envelope;

    const hero = renderHero({
        eyebrow: "Skill Roles",
        title: "Apply for verified roles",
        description:
            "Apply once and your verified role follows you across every server in the VinDevs network.",
    });

    const cardsSection = renderSection({
        title: "servers",
        tone: "surface",
        body: servers.length
            ? renderCardGrid(
                  servers.map((guild) =>
                      renderCard({
                          title: guild.name,
                          subtitle: `${roleCount} skill role${roleCount === 1 ? "" : "s"}`,
                          body:
                              guild.isMainServer
                                  ? "<p>VinDevs main server. Approvals sync across every server.</p>"
                                  : "<p>Applications sync across all servers. One approval covers the network.</p>",
                          actions: [
                              renderButton({
                                  label: canApply ? "Open applications" : "View skill roles",
                                  href: guild.href,
                                  tone: "primary",
                              }),
                          ],
                      })
                  )
              )
            : "<p>No servers are configured yet.</p>",
    });

    const body = `${hero}${cardsSection}`;

    return res.send(
        renderPage({ ...shell, body })
    );
}
