import {
    isAdmissionsEvaluator,
    resolveAdmissionsCategory,
} from "@/services/AdmissionsService";
import { getGuildById } from "@/services/GuildService";
import { getSkillRoleKeyLabel } from "@/services/SkillRoleService";
import { getSkillRoleQuestionnaire } from "@/services/SkillRoleService/questionnaires";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { Prisma } from "@utils/prisma";
import type { ViewContext, ViewResult } from "../../_types";

const asRecord = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object"
        ? (value as Record<string, unknown>)
        : {};
const admissionsText = (value: unknown) => (value ? String(value) : null);

const modelExampleUrl = (source: string) => {
    if (!source.startsWith("/") || source.startsWith("//")) {
        return "/api/models/proxy?src=" + encodeURIComponent(source);
    }
    return source.startsWith("/api/media/models/")
        ? signMediaPath(source)
        : source;
};

const readEvidence = (
    input: unknown,
    category: ReturnType<typeof resolveAdmissionsCategory>,
) => {
    const raw = asRecord(input);
    const examples = Array.isArray(raw.examples)
        ? raw.examples.flatMap((example) => {
              if (!example || typeof example.url !== "string") return [];
              return [
                  {
                      url: example.url,
                      notes: admissionsText(example.notes),
                      modelSource:
                          category === "modeling"
                              ? modelExampleUrl(example.url)
                              : undefined,
                  },
              ];
          })
        : [];
    const portfolio = asRecord(raw.attachedPortfolio);
    return {
        examples,
        questionnaireAnswers: asRecord(asRecord(raw.questionnaire).answers),
        payload: {
            practicalDrawing:
                typeof raw.practicalDrawing === "string" &&
                raw.practicalDrawing.startsWith("data:image/")
                    ? raw.practicalDrawing
                    : null,
            outputVideoUrl: admissionsText(raw.outputVideoUrl),
            outputNotes: admissionsText(raw.outputNotes),
            ensurers: admissionsText(raw.ensurers),
            modelNotes: admissionsText(raw.modelNotes),
            generalNotes: admissionsText(raw.generalNotes),
            attachedPortfolio: portfolio.slug
                ? {
                      slug: String(portfolio.slug),
                      title: admissionsText(portfolio.title),
                      tagline: admissionsText(portfolio.tagline),
                      rateCard: admissionsText(portfolio.rateCard),
                      focusAreas: Array.isArray(portfolio.focusAreas)
                          ? portfolio.focusAreas.map(String)
                          : [],
                  }
                : null,
        },
    };
};

export const load = async (ctx: ViewContext) => {
    const shell = {
        title: "Admissions review",
        navActive: "/staff/admissions",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
    };
    if (!ctx.session) {
        return {
            kind: "view",
            status: 401,
            envelope: { shell, data: { state: "sign_in" } },
        } as const;
    }
    if (!(await isAdmissionsEvaluator(ctx.session.user.id))) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        } as const;
    }
    const id = ctx.params.applicationId;
    if (!id)
        return { kind: "redirect", location: "/staff/admissions" } as const;

    const application = await Prisma.skillApplication.findUnique({
        where: { id },
        select: {
            id: true,
            guildId: true,
            skillKey: true,
            status: true,
            applicantId: true,
            createdAt: true,
            motivation: true,
            applicationData: true,
        },
    });
    if (!application) {
        return {
            kind: "view",
            status: 404,
            envelope: { shell, data: { state: "not_found" } },
        } as const;
    }

    const guildName =
        (await getGuildById(application.guildId))?.name ?? application.guildId;
    const skillLabel = await getSkillRoleKeyLabel(
        application.guildId,
        application.skillKey,
    );
    const category = resolveAdmissionsCategory(application.skillKey);
    const { applicationData, ...summary } = application;
    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready" as const,
                application: summary,
                guildName,
                skillLabel,
                category,
                ...readEvidence(applicationData, category),
                questionnaireDefinition: getSkillRoleQuestionnaire(
                    application.skillKey,
                ),
            },
        },
    } satisfies ViewResult<unknown>;
};
