import type { Request, Response } from "express";
import { Prisma } from "@utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { container } from "@sapphire/framework";
import { getGuildById } from "@/services/GuildService";
import { fetchUserProfile } from "@/services/secondProfileService";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import Configuration from "@/Configuration";
import { getDecorationConfig, PORTFOLIO_ASSET_LIBRARY } from "@/services/ExperienceService";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import { addVinyls } from "@/services/ProfileService/functions/ProfileManager";
import { sanitizeUserText } from "@/utils/textFilter";
import { resolvePremiumState } from "@/services/PremiumService";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import GeneratePortfolioReviewPreview from "@/services/MarketplaceService/functions/Posts/GeneratePortfolioReviewPreview";
import { recordFirstMeaningfulAction } from "@/community/telemetry";

const VALID_ASSET_IDS = new Set(PORTFOLIO_ASSET_LIBRARY.map((asset) => asset.id));

const ALLOWED_MEDIA_TYPES = new Set([
    "IMAGE",
    "VIDEO",
    "AUDIO",
    "MODEL",
    "DOCUMENT",
]);
const PORTFOLIO_VINYLS_REWARD = 50;
const INTERNAL_MEDIA_PREFIXES = ["/api/media/", "/media/"];
const FREE_PORTFOLIO_LIMITS = {
    media: 12,
    links: 10,
    customNodes: 40,
};
const PREMIUM_PORTFOLIO_LIMITS = {
    media: 24,
    links: 20,
    customNodes: 80,
};

const isInternalMediaUrl = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (INTERNAL_MEDIA_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
        return true;
    }
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    if (trimmed.startsWith(baseUrl)) {
        const path = trimmed.slice(baseUrl.length);
        return INTERNAL_MEDIA_PREFIXES.some((prefix) => path.startsWith(prefix));
    }
    return false;
};

const slugify = (input: string) =>
    input
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48);

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    // Ensure the submitting user has a UserProfile row before we attempt to create a portfolio
    let profile;
    try {
        profile = await fetchUserProfile(session.user.id);
    } catch (error) {
        console.error("Failed to ensure user profile before portfolio submit:", error);
        return res
            .status(500)
            .json({ success: false, error: "Unable to prepare user profile. Please try again." });
    }

    if (!profile?.robloxId && !shouldBypassRobloxVerification(session)) {
        return res.status(403).json({
            success: false,
            error: "Verify your Roblox account before creating a portfolio.",
        });
    }

    const muteStatus = resolveSubmissionMute(profile as any, "portfolio");
    if (muteStatus.active) {
        return res.status(403).json({
            success: false,
            error: `Portfolio submissions are muted until ${
                muteStatus.until?.toLocaleString() ?? "further notice"
            }. ${muteStatus.reason ? `Reason: ${muteStatus.reason}` : ""}`.trim(),
        });
    }

    const {
        title,
        bio,
        tagline,
        focusAreas = [],
        availability,
        rateCard,
        primaryTools = [],
        highlightVideoUrl,
        thumbnailUrl,
        contactEmail,
        customDomainIntent,
        autoAttach,
        media = [],
        links = [],
        tosAccepted,
        decorationId,
        customLayout,
        allowCvExport,
    } = req.body ?? {};

    if (!tosAccepted) {
        return res.status(400).json({ success: false, error: "You must accept the VinDevs portfolio terms." });
    }

    const sanitizeList = (input: unknown, limit: number, slice = 48) =>
        Array.isArray(input)
            ? input
                  .map((item) =>
                      typeof item === "string"
                          ? sanitizeUserText(item)
                                .replace(/\s+/g, " ")
                                .slice(0, slice)
                          : null
                  )
                  .filter((item): item is string => Boolean(item))
                  .slice(0, limit)
            : [];

    // Drop entries that are strict prefixes of another entry ("ro", "rob",
    // "robl" next to "roblox"), leftovers from a client bug that saved a
    // tag per keystroke. Cleans existing portfolios on their next save.
    const dropPrefixFragments = (items: string[]) =>
        items.filter((item, index) => {
            const lower = item.toLowerCase();
            return !items.some(
                (other, otherIndex) =>
                    otherIndex !== index &&
                    other.length > item.length &&
                    other.toLowerCase().startsWith(lower)
            );
        });

    const sanitizedFocusAreas = dropPrefixFragments(
        sanitizeList(focusAreas, 12, 42)
    ).slice(0, 6);
    const sanitizedPrimaryTools = sanitizeList(primaryTools, 8, 36);

    const sanitizeField = (value: unknown, length: number) =>
        typeof value === "string"
            ? sanitizeUserText(value)
                  .replace(/\s+/g, " ")
                  .slice(0, length) || null
            : null;

    const sanitizedRateCard = sanitizeField(rateCard, 160);
    const sanitizedAvailability = sanitizeField(availability, 80);
    const sanitizedTagline = sanitizeField(tagline, 140);
    const sanitizedContactEmail = sanitizeField(contactEmail, 180);
    const sanitizedDomainIntent = sanitizeField(customDomainIntent, 120);
    const sanitizedHighlightVideo =
        typeof highlightVideoUrl === "string" && highlightVideoUrl.trim().length
            ? highlightVideoUrl.trim().slice(0, 280)
            : null;
    const sanitizePortfolioUrl = (value: unknown, length = 500) => {
        if (typeof value !== "string") return null;
        const trimmed = value.trim().slice(0, length);
        if (!trimmed) return null;
        if (/^https?:\/\//i.test(trimmed)) return trimmed;
        if (isInternalMediaUrl(trimmed)) return trimmed;
        return null;
    };
    const sanitizedThumbnailUrl = sanitizePortfolioUrl(thumbnailUrl);
    const resolvedAutoAttach = Boolean(autoAttach);
    const premiumState = resolvePremiumState(profile);
    const premiumActive = premiumState.active;
    const portfolioLimits = premiumActive
        ? PREMIUM_PORTFOLIO_LIMITS
        : FREE_PORTFOLIO_LIMITS;
    const resolvedAllowCvExport =
        typeof allowCvExport === "boolean"
            ? allowCvExport
            : typeof (customLayout as { allowCvExport?: unknown } | null)?.allowCvExport === "boolean"
              ? Boolean((customLayout as { allowCvExport?: unknown }).allowCvExport)
              : true;
    const sanitizeCustomLayout = (value: unknown) => {
        if (!value || typeof value !== "object") {
            return {
                mode: "classic",
                zoom: 0.72,
                panels: { left: true, right: true },
                nodes: [],
                allowCvExport: resolvedAllowCvExport,
            };
        }
        const raw = value as {
            mode?: unknown;
            nodes?: unknown;
            zoom?: unknown;
            panels?: {
                left?: unknown;
                right?: unknown;
            };
        };
        const numberOr = (input: unknown, fallback: number, min: number, max: number) => {
            const parsed = Number(input);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.max(min, Math.min(max, Math.round(parsed * 100) / 100));
        };
        const nodes = Array.isArray(raw.nodes)
            ? raw.nodes
                  .slice(0, portfolioLimits.customNodes)
                  .map((node: any) => {
                      const type = typeof node?.type === "string" ? node.type : "card";
                      const safeType = [
                          "hero",
                          "text",
                          "image",
                          "model",
                          "card",
                          "stats",
                          "quote",
                          "gallery",
                          "button",
                          "divider",
                          "page",
                          "menu",
                          "color",
                          "slider",
                          "assets",
                          "marketplace",
                          "contact",
                          "tags",
                          "asset",
                      ].includes(type)
                          ? type
                          : "card";
                      return {
                          id:
                              typeof node?.id === "string"
                                  ? sanitizeUserText(node.id).slice(0, 80)
                                  : "",
                          type: safeType,
                          label:
                              typeof node?.label === "string"
                                  ? sanitizeUserText(node.label).slice(0, 80)
                                  : "Component",
                          content:
                              typeof node?.content === "string"
                                  ? sanitizeUserText(node.content).slice(0, 800)
                                  : "",
	                          url: sanitizePortfolioUrl(node?.url, 500) ?? "",
                              font:
                                  typeof node?.font === "string" &&
                                  ["display", "sans", "serif", "mono", "rounded"].includes(node.font)
                                      ? node.font
                                      : "",
                              radius: numberOr(node?.radius, 14, 0, 999),
                              color:
                                  typeof node?.color === "string" &&
                                  /^#[0-9a-f]{6}$/i.test(node.color)
                                      ? node.color
                                      : "",
                              asset:
                                  typeof node?.asset === "string" &&
                                  VALID_ASSET_IDS.has(node.asset)
                                      ? node.asset
                                      : "",
                              parentId:
                                  typeof node?.parentId === "string"
                                      ? sanitizeUserText(node.parentId).slice(0, 80)
                                      : "",
                              items: Array.isArray(node?.items)
                                  ? node.items
                                        .slice(0, 12)
                                        .map((item: any) => ({
                                            id:
                                                typeof item?.id === "string"
                                                    ? sanitizeUserText(item.id).slice(0, 80)
                                                    : "",
                                            label:
                                                typeof item?.label === "string"
                                                    ? sanitizeUserText(item.label).slice(0, 80)
                                                    : "Page",
                                        }))
                                        .filter((item: { id: string; label: string }) => item.id && item.label)
                                  : [],
	                          x: Math.round(numberOr(node?.x, 0, 0, 2800)),
	                          y: Math.round(numberOr(node?.y, 0, 0, 2000)),
	                          w: Math.round(numberOr(node?.w, 280, 120, 1800)),
	                          h: Math.round(numberOr(node?.h, 160, 36, 1200)),
                          z: numberOr(node?.z, 1, -1000, 1000),
                      };
                  })
                  .filter((node) => node.id || node.label || node.content || node.url)
            : [];
        return {
            mode: raw.mode === "custom" ? "custom" : "classic",
            zoom: numberOr(raw.zoom, 0.72, 0.4, 1.2),
            panels: {
                left: raw.panels?.left !== false,
                right: raw.panels?.right !== false,
            },
            nodes,
            allowCvExport: resolvedAllowCvExport,
        };
    };
    const sanitizedCustomLayout = sanitizeCustomLayout(customLayout);

    const sanitizedMediaInput = Array.isArray(media)
        ? media
              .slice(0, portfolioLimits.media)
              .filter((item: any) => typeof item?.url === "string")
              .map((item: any, index: number) => {
                  const normalizedType =
                      typeof item?.type === "string"
                          ? item.type.toUpperCase()
                          : null;
                  const mediaType =
                      normalizedType && ALLOWED_MEDIA_TYPES.has(normalizedType)
                          ? normalizedType
                          : "IMAGE";
                  return {
                      mediaType,
                      url: String(item.url).trim(),
                      caption:
                          typeof item?.caption === "string"
                              ? sanitizeUserText(item.caption).slice(0, 200)
                              : null,
                      order: index,
                  };
              })
        : [];

    const hasInternalVideo =
        sanitizedMediaInput.some(
            (item) => item.mediaType === "VIDEO" && isInternalMediaUrl(item.url)
        ) ||
        (sanitizedHighlightVideo ? isInternalMediaUrl(sanitizedHighlightVideo) : false);

    if (!premiumActive && hasInternalVideo) {
        return res.status(403).json({
            success: false,
            error:
                "Hosted video uploads are a premium feature. Use an external video link or upgrade to premium.",
        });
    }

    const sanitizedLinksInput = Array.isArray(links)
        ? links
              .slice(0, portfolioLimits.links)
              .filter((item: any) => typeof item?.url === "string")
              .map((item: any, index: number) => ({
                  label:
                      sanitizeUserText(String(item.label || "Link"))
                          .trim()
                          .slice(0, 60) || "Link",
                  url: String(item.url).trim(),
                  order: index,
              }))
        : [];

    const sanitizedTitle =
        typeof title === "string"
            ? sanitizeUserText(title).slice(0, 120)
            : null;
    const sanitizedBio =
        typeof bio === "string"
            ? sanitizeUserText(bio).slice(0, 2000)
            : null;
    const rawDecorationInventory =
        (profile as { decorationInventory?: unknown }).decorationInventory;
    const decorationInventory: string[] = Array.isArray(rawDecorationInventory)
        ? rawDecorationInventory
              .map((value) => (typeof value === "string" ? value : null))
              .filter((value): value is string => Boolean(value))
        : [];
    const defaultDecoration =
        typeof (profile as { activePortfolioDecoration?: string | null })
            .activePortfolioDecoration === "string"
            ? (profile as { activePortfolioDecoration?: string }).activePortfolioDecoration
            : null;
    let resolvedDecorationId =
        typeof decorationId === "string" && decorationId.trim().length
            ? decorationId.trim()
            : null;
    if (!resolvedDecorationId && defaultDecoration) {
        resolvedDecorationId = decorationInventory.includes(defaultDecoration)
            ? defaultDecoration
            : null;
    }
    const decorationConfig = resolvedDecorationId
        ? getDecorationConfig(resolvedDecorationId)
        : null;
    if (resolvedDecorationId) {
        if (!decorationConfig) {
            return res.status(400).json({
                success: false,
                error: "Unknown style overlay selection.",
            });
        }
        if (!decorationInventory.includes(resolvedDecorationId)) {
            return res.status(403).json({
                success: false,
                error:
                    "Purchase this style overlay with VinTokens before applying it.",
            });
        }
    }

    const baseSlug = slugify(
        sanitizedTitle || session.user.username || "portfolio"
    );
    let slug = baseSlug;
    let suffix = 1;
    // Only the caller's own personal portfolio may keep the slug: an
    // organization portfolio they happen to own still holds it against the
    // globally unique Portfolio.slug.
    const slugTaken = async (candidate: string) => {
        const holders = await Prisma.portfolio.findMany({
            where: { slug: candidate },
            select: { discordId: true, orgId: true },
        });
        return holders.some(
            (holder) => holder.discordId !== session.user.id || Boolean(holder.orgId)
        );
    };
    while (await slugTaken(slug)) {
        slug = `${baseSlug}-${suffix++}`;
    }

    // This endpoint owns the creator's PERSONAL portfolio. The same creator is
    // also the row owner of every organization portfolio they created, so
    // without this the newest org row would be updated in place and the
    // personal portfolio silently overwritten. Rows written before
    // Portfolio.orgId existed carry no orgId key, which an `orgId: null`
    // filter would not match, so personal ownership is resolved in memory.
    const owned = await Prisma.portfolio.findMany({
        where: {
            discordId: session.user.id,
        },
        orderBy: { updatedAt: "desc" },
        include: {
            media: {
                orderBy: { order: "asc" },
            },
            links: {
                orderBy: { order: "asc" },
            },
        },
    });
    const existing = owned.find((row) => !row.orgId) ?? null;

    const stringChanged = (
        previous: string | null | undefined,
        next: string | null | undefined
    ) => (previous ?? null) !== (next ?? null);

    const focusChanged =
        (existing?.focusAreas?.length ?? 0) !== sanitizedFocusAreas.length ||
        (existing?.focusAreas ?? []).some(
            (value, index) => value !== sanitizedFocusAreas[index]
        );

    const toolsChanged =
        (existing?.primaryTools?.length ?? 0) !== sanitizedPrimaryTools.length ||
        (existing?.primaryTools ?? []).some(
            (value, index) => value !== sanitizedPrimaryTools[index]
        );

    const existingMediaSignature = (existing?.media ?? []).map(
        (item) =>
            `${item.mediaType}|${item.url}|${item.caption ?? ""}|${item.order}`
    );
    const newMediaSignature = sanitizedMediaInput.map(
        (item) =>
            `${item.mediaType}|${item.url}|${item.caption ?? ""}|${item.order}`
    );
    const mediaChanged =
        existingMediaSignature.length !== newMediaSignature.length ||
        existingMediaSignature.some(
            (value, index) => value !== newMediaSignature[index]
        );

    const existingLinkSignature = (existing?.links ?? []).map(
        (item) => `${item.label}|${item.url}|${item.order}`
    );
    const newLinkSignature = sanitizedLinksInput.map(
        (item) => `${item.label}|${item.url}|${item.order}`
    );
    const linksChanged =
        existingLinkSignature.length !== newLinkSignature.length ||
        existingLinkSignature.some(
            (value, index) => value !== newLinkSignature[index]
        );
    const customLayoutChanged =
        JSON.stringify((existing as any)?.customLayout ?? null) !==
        JSON.stringify(sanitizedCustomLayout);

    const coreContentChanged =
        stringChanged(existing?.title, sanitizedTitle) ||
        stringChanged(existing?.bio, sanitizedBio) ||
        stringChanged(existing?.tagline, sanitizedTagline) ||
        focusChanged ||
        toolsChanged ||
        stringChanged(existing?.availability, sanitizedAvailability) ||
        stringChanged(existing?.rateCard, sanitizedRateCard) ||
        stringChanged(existing?.highlightVideoUrl, sanitizedHighlightVideo) ||
        stringChanged((existing as any)?.thumbnailUrl, sanitizedThumbnailUrl) ||
        stringChanged(existing?.contactEmail, sanitizedContactEmail) ||
        stringChanged(existing?.decorationId, resolvedDecorationId) ||
        mediaChanged ||
        linksChanged ||
        customLayoutChanged;

    const requiresReReview =
        !existing || existing.status !== "Approved" || coreContentChanged;

    const resolvedSlug =
        existing && !requiresReReview ? existing.slug : slug;

    const payload = {
        discordId: session.user.id,
        orgId: null,
        title: sanitizedTitle,
        bio: sanitizedBio,
        slug: resolvedSlug,
        tosAcceptedAt: existing?.tosAcceptedAt ?? new Date(),
        tagline: sanitizedTagline,
        focusAreas: sanitizedFocusAreas,
        availability: sanitizedAvailability,
        rateCard: sanitizedRateCard,
        primaryTools: sanitizedPrimaryTools,
        highlightVideoUrl: sanitizedHighlightVideo,
        thumbnailUrl: sanitizedThumbnailUrl,
        contactEmail: sanitizedContactEmail,
        customDomainIntent: sanitizedDomainIntent,
        autoAttach: resolvedAutoAttach,
        decorationId: decorationConfig ? resolvedDecorationId : null,
        customLayout: sanitizedCustomLayout,
    };

    const data = requiresReReview
        ? {
              ...payload,
              status: "PendingReview" as const,
              isPublic: false,
              reviewerId: null,
              reviewFeedback: null,
              reviewedAt: null,
              publishedAt: null,
          }
        : payload;

    const portfolio = existing
        ? await Prisma.portfolio.update({
              where: { id: existing.id },
              data,
          })
        : await Prisma.portfolio.create({
              data,
          });

    let vinylsRewarded = 0;
    if (!existing) {
        try {
            await addVinyls(PORTFOLIO_VINYLS_REWARD, session.user.id);
            vinylsRewarded = PORTFOLIO_VINYLS_REWARD;
        } catch (error) {
            console.error("Failed to award Vinyls for portfolio:", error);
        }
        void recordFirstMeaningfulAction({
            userId: session.user.id,
            feature: "PORTFOLIO",
            action: "created_portfolio",
            req,
            metadata: {
                portfolioId: portfolio.id,
                status: portfolio.status,
            },
        }).catch((error) => {
            console.error("Failed to record VinGrowth portfolio activation:", error);
        });
    }

    await Prisma.portfolioMedia.deleteMany({
        where: { portfolioId: portfolio.id },
    });
    await Prisma.portfolioLink.deleteMany({
        where: { portfolioId: portfolio.id },
    });

    if (sanitizedMediaInput.length) {
        await Prisma.portfolioMedia.createMany({
            data: sanitizedMediaInput.map((item) => ({
                portfolioId: portfolio.id,
                mediaType: item.mediaType,
                url: item.url,
                caption: item.caption,
                order: item.order,
            })),
        });
    }

    if (sanitizedLinksInput.length) {
        await Prisma.portfolioLink.createMany({
            data: sanitizedLinksInput.map((item) => ({
                portfolioId: portfolio.id,
                label: item.label,
                url: item.url,
                order: item.order,
            })),
        });
    }

    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    const shareUrl = `${baseUrl}/portfolios/${portfolio.slug}`;
    const previewUrl = `${shareUrl}?preview=${portfolio.shareCode}`;

    // Only route a review card to staff when the submission actually needs a
    // review pass. Posts a rich, actionable card (thumbnail + Approve / Request
    // Revisions / Reject) to the central staff server, falling back to the main
    // staff channel only when no staff server is registered.
    if (requiresReReview) {
        try {
            const reviewCard = await GeneratePortfolioReviewPreview(portfolio.id);
            if (reviewCard) {
                const payload = {
                    components: [reviewCard],
                    flags: "IsComponentsV2" as const,
                };
                // Portfolio review CARD → marketplace approvals queue (separate
                // from general marketplace logs).
                const centralLog = await sendStaffLog(
                    "marketplaceApprovals",
                    payload
                );
                if (!centralLog.delivered) {
                    const staffGuildId = Configuration.discordApp.servers.main;
                    const staffGuild = staffGuildId
                        ? await getGuildById(staffGuildId)
                        : null;
                    if (staffGuild?.staffChannelId) {
                        const channel =
                            container.client.channels.cache.get(
                                staffGuild.staffChannelId
                            ) ??
                            (await container.client.channels.fetch(
                                staffGuild.staffChannelId
                            ));
                        if (
                            channel &&
                            channel.isTextBased() &&
                            "send" in channel
                        ) {
                            await (channel as any).send(payload);
                        }
                    }
                }
            }
        } catch (error) {
            console.error(
                "Failed to emit portfolio submission review card:",
                error
            );
        }
    }

    return res.json({
        success: true,
        slug: portfolio.slug,
        status: portfolio.status,
        overallStatus: resolveMarketplaceStatus(portfolio.status, {
            reviewerId: portfolio.reviewerId,
        }),
        isPublic: portfolio.isPublic,
        requiresReview: requiresReReview,
        shareUrl,
        previewUrl,
        vinylsRewarded,
    });
}
