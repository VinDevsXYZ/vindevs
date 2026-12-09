import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgActivity } from "@/views/organizations/[slug]/activity";
import { escapeHtml } from "@/utils/render";
import { TIER_LABELS } from "@/services/OrganizationService/entitlements";
import {
    onlineUserIds,
    type OrgActivityCategory,
    type OrgActivityChange,
    type OrgActivityEntry,
} from "@/services/OrgActivityService";
import { renderOrgHq, kindLabel, orgRelativeTime } from "../_shell";
import { orgPageHead, orgSection, orgEmpty, describeActivity } from "../_ui";
import { respondOrgNonView } from "../_context";

const PAGE_SIZE = 25;
const DAY_MS = 86_400_000;

const CATEGORY_LABELS: Record<OrgActivityCategory, string> = {
    members: "People",
    marketplace: "Marketplace",
    workspace: "Workspaces",
    projects: "Projects",
    docs: "Documents",
    assets: "Assets",
    settings: "Settings",
    general: "General",
};

const exactTime = (iso: string) =>
    new Date(iso).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });

/** Audit values are shown in full on a line of their own only when short; a
 *  pasted "about" paragraph must not push the page sideways. */
const shortValue = (value: string | null) => {
    if (!value) return "not set";
    return value.length > 48 ? `${value.slice(0, 47)}…` : value;
};

/**
 * One line per changed field. The field name is a pill (short, never wraps);
 * the values are ordinary text so a long tagline wraps instead of pushing the
 * page sideways on a phone.
 */
const changeLines = (changes: OrgActivityChange[]) =>
    changes.length
        ? `<ul style="list-style:none;margin:4px 0 0;padding:0;display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--text-subtle,#8a93a6)">${changes
              .map(
                  (change) =>
                      `<li><span class="org-pill">${escapeHtml(change.label)}</span> ${escapeHtml(
                          shortValue(change.before),
                      )} → ${escapeHtml(shortValue(change.after))}</li>`,
              )
              .join("")}</ul>`
        : "";

/**
 * The page's own feed renderer rather than renderActivityFeed: this surface is
 * the audit log, so each entry carries its before/after delta, and it is
 * deliberately NOT tagged data-org-activity, the live refresher replaces that
 * container wholesale with page one, which would yank a page of history out
 * from under someone reading it.
 */
const auditFeed = (entries: OrgActivityEntry[], names: Map<string, string>) =>
    `<ol class="org-activity" style="list-style:none;margin:0;padding:0">${entries
        .map(
            (entry) => `
        <li class="org-activity__item" data-activity-id="${escapeHtml(entry.id)}">
            <span class="org-activity__dot"><span></span></span>
            <div class="org-activity__body">
                <div class="org-activity__text">${describeActivity(entry, names)}</div>
                ${changeLines(entry.changes)}
                <div class="org-activity__time">
                    <time datetime="${escapeHtml(entry.createdAt)}" data-vd-tip="${escapeHtml(exactTime(entry.createdAt))}">${escapeHtml(
                        orgRelativeTime(entry.createdAt),
                    )}</time>
                </div>
            </div>
        </li>`,
        )
        .join("")}</ol>`;

const pageHref = (slug: string, category: string | undefined, page: number) => {
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    if (page > 1) params.set("page", String(page));
    const query = params.toString();
    return `/organizations/${encodeURIComponent(slug)}/activity${query ? `?${query}` : ""}`;
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/activity.ts.
    const result = await loadOrgActivity(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        visibleCategories: visible,
        category,
        page,
        feed,
        counts,
        actorNames,
        onlineUserIds: onlineIds,
        retentionDays,
    } = result.envelope.data;
    const { org, csrf, permissions } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;
    const canSeePlans = permissions.includes("org.billing");
    const names = new Map(actorNames);

    const online = onlineIds;

    /* ------------------------------------------------------------ filters */
    const chips = feed
        ? [
              `<a class="org-btn${category ? "" : " org-btn--primary"}" href="${escapeHtml(
                  pageHref(org.slug, undefined, 1),
              )}"${category ? "" : ' aria-current="true"'}>Everything</a>`,
              ...visible
                  .filter((key) => (counts[key] ?? 0) > 0 || key === category)
                  .map((key) => {
                      const active = key === category;
                      // The count rides as text, not as a .org-section__count
                      // pill: the pill's muted grey lands on the accent fill of
                      // the selected chip and stops being readable.
                      return `<a class="org-btn${active ? " org-btn--primary" : ""}" href="${escapeHtml(
                          pageHref(org.slug, key, 1),
                      )}"${active ? ' aria-current="true"' : ""}>${escapeHtml(
                          `${CATEGORY_LABELS[key]} - ${counts[key] ?? 0}`,
                      )}</a>`;
                  }),
          ].join("")
        : "";

    const filters = chips
        ? `<nav class="org-card__meta" style="margin-bottom:16px" aria-label="Filter activity">${chips}</nav>`
        : "";

    /* --------------------------------------------------------- retention */
    const hidden = feed?.hiddenByRetention ?? 0;
    const retentionNote =
        retentionDays && hidden > 0
            ? `<div class="org-note org-note--warn" style="margin-bottom:16px">
                <p style="margin:0">A free ${escapeHtml(TIER_LABELS.workroom)} shows the last ${escapeHtml(
                    String(retentionDays),
                )} days of activity. ${escapeHtml(String(hidden))} older ${
                    hidden === 1 ? "entry is" : "entries are"
                } outside that window, nothing was deleted, and an Organization plan opens all of it.</p>
                ${
                    canSeePlans
                        ? `<p style="margin:8px 0 0"><a class="org-btn" href="/organizations/${escapeHtml(
                              org.slug,
                          )}/billing">See plans</a></p>`
                        : `<p style="margin:8px 0 0">Ask an owner or admin to open the full history.</p>`
                }
            </div>`
            : "";

    /* -------------------------------------------------------------- body */
    const empty = category
        ? orgEmpty({
              icon: "activity",
              title: `Nothing under ${CATEGORY_LABELS[category]}`,
              hint: retentionDays
                  ? `No ${CATEGORY_LABELS[category].toLowerCase()} activity in the last ${retentionDays} days. Clear the filter to see everything else.`
                  : "Clear the filter to see everything else.",
          })
        : orgEmpty({
              icon: "activity",
              title: "No activity yet",
              hint: "Inviting a member, starting a project, writing a document or publishing a listing each records an entry here, with what changed.",
          });

    const errorState = `<div class="org-note org-note--warn">
        <p style="margin:0">The activity log could not be read just now. Nothing has been lost.</p>
        <p style="margin:8px 0 0"><a class="org-btn" href="${escapeHtml(
            pageHref(org.slug, category, page),
        )}">Try again</a></p>
    </div>`;

    const from = feed && feed.entries.length ? feed.offset + 1 : 0;
    const to = feed ? feed.offset + feed.entries.length : 0;
    const pager =
        feed && (page > 1 || feed.hasMore)
            ? `<nav class="org-card__meta" style="justify-content:space-between;margin-top:24px" aria-label="Activity pages">
                ${
                    page > 1
                        ? `<a class="org-btn" href="${escapeHtml(pageHref(org.slug, category, page - 1))}" rel="prev">Newer</a>`
                        : "<span></span>"
                }
                <span>${escapeHtml(`${from}–${to} of ${feed.total}`)}</span>
                ${
                    feed.hasMore
                        ? `<a class="org-btn" href="${escapeHtml(pageHref(org.slug, category, page + 1))}" rel="next">Older</a>`
                        : "<span></span>"
                }
            </nav>`
            : "";

    // Paging past the end is a stale bookmark, not an error: say so and offer
    // the way back rather than showing a blank timeline.
    const pastEnd =
        feed && !feed.entries.length && page > 1
            ? `<div class="org-note">
                <p style="margin:0">There is nothing this far back.</p>
                <p style="margin:8px 0 0"><a class="org-btn" href="${escapeHtml(
                    pageHref(org.slug, category, 1),
                )}">Back to the latest activity</a></p>
            </div>`
            : "";

    const body = orgSection({
        title: category ? CATEGORY_LABELS[category] : "Everything that happened",
        icon: "activity",
        count: feed ? feed.total : null,
        actions: `<span class="org-activity__live" data-org-presence>${online.length} online</span>`,
        body: !feed
            ? errorState
            : `${filters}${retentionNote}${
                  feed.entries.length
                      ? auditFeed(feed.entries, names)
                      : pastEnd || empty
              }${pager}`,
    });

    const main = `${orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${org.name}`,
        title: "Activity",
    })}${body}
    <script>window.__ORG_HQ__=${JSON.stringify({ slug: org.slug, id: org.id }).replace(/</g, "\\u003c")};</script>`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "activity",
            sessionUser,
            title: `Activity - ${org.name}`,
            main,
            csrfToken: csrf,
        }),
    );
}
