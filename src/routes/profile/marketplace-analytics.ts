import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/profile/marketplace-analytics";
import { escapeHtml, formatNumber, renderPage } from "@/utils/render";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));
const signed = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
const dateTime = (value: Date | string) =>
    new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const metric = (label: string, value: number | string, delta: number, hint: string) => `
    <article class="analytics-metric">
        <span>${esc(label)}</span>
        <strong>${typeof value === "number" ? formatNumber(value) : esc(value)}</strong>
        <small data-tone="${delta >= 0 ? "positive" : "negative"}">${esc(signed(delta))} vs previous 30 days</small>
        <p>${esc(hint)}</p>
    </article>`;

const bars = (rows: Array<{ label: string; count: number }>, empty: string) => {
    const max = Math.max(1, ...rows.map((row) => row.count));
    return rows.length
        ? rows.map((row) => `<div class="analytics-bar"><span>${esc(row.label)}</span><i style="--size:${Math.round((row.count / max) * 100)}%"></i><strong>${formatNumber(row.count)}</strong></div>`).join("")
        : `<p class="subtle">${esc(empty)}</p>`;
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data } = result.envelope;
    if (data.state === "premium_required") {
        const body = `
            <style>
                .analytics-preview{min-height:65vh;display:grid;place-items:center}.analytics-preview article{max-width:720px;padding:34px;border:1px solid rgba(226,182,122,.3);border-radius:20px;background:linear-gradient(135deg,rgba(226,182,122,.12),transparent 48%),rgba(255,255,255,.025)}.analytics-preview h1{margin:10px 0 8px;font-size:clamp(2.2rem,7vw,5rem);letter-spacing:-.065em}.analytics-preview p{max-width:58ch;color:var(--text-subtle);line-height:1.6}.analytics-preview div{display:flex;gap:8px;flex-wrap:wrap;margin-top:20px}
            </style>
            <div class="analytics-preview"><article><span class="badge premium">Premium analytics</span><h1>Know what converts.</h1><p>Unlock private views, clicks, click-through rate, saves, responses, deals, listing comparisons, rolling growth, and CSV exports.</p><div><a class="apply-button" href="/currency">Upgrade Premium</a><a class="ghost-button" href="/profile/growth-studio">Preview Growth Studio</a></div></article></div>`;
        return res.status(402).send(renderPage({
            ...shell,
            body,
            experienceFlags: { premiumActive: false },
        }));
    }
    const { analytics } = data;
    const maxDaily = Math.max(1, ...analytics.daily.map((day) => day.views));

    const listingRows = analytics.topListings.length
        ? analytics.topListings.map((listing) => `
            <tr>
                <td><a href="/marketplace?post=${esc(listing.id)}">${esc(listing.title)}</a><small>${esc(listing.status)}</small></td>
                <td>${formatNumber(listing.views)}</td>
                <td>${formatNumber(listing.clicks)}</td>
                <td>${esc(listing.clickThroughRate)}%</td>
                <td>${formatNumber(listing.responses)}</td>
                <td>${esc(listing.responseRate)}%</td>
            </tr>`).join("")
        : `<tr><td colspan="6">No listing activity in this period.</td></tr>`;

    const activity = analytics.recentActivity.length
        ? analytics.recentActivity.map((entry) => `
            <li><span>${esc(entry.label)}</span><strong>${esc(entry.postTitle)}</strong><time>${esc(dateTime(entry.createdAt))}</time></li>`).join("")
        : `<li><span>No activity recorded yet.</span></li>`;

    const body = `
        <style>
            .analytics-shell{display:grid;gap:18px}.analytics-hero{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:18px;align-items:end;padding:26px;border:1px solid rgba(255,255,255,.1);border-radius:20px;background:linear-gradient(125deg,rgba(63,224,208,.12),transparent 45%),rgba(255,255,255,.025)}
            .analytics-hero h1,.analytics-hero p{margin:0}.analytics-hero h1{font-size:clamp(2rem,5vw,4rem);letter-spacing:-.06em}.analytics-hero p{max-width:62ch;margin-top:8px;color:var(--text-subtle)}.analytics-actions{display:flex;gap:8px;flex-wrap:wrap}
            .analytics-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}.analytics-metric,.analytics-panel{border:1px solid rgba(255,255,255,.09);border-radius:16px;background:rgba(255,255,255,.025)}.analytics-metric{min-height:150px;padding:16px;display:grid;align-content:start;gap:6px}.analytics-metric span,.analytics-metric p{color:var(--text-subtle)}.analytics-metric strong{font-size:1.8rem;letter-spacing:-.04em}.analytics-metric small[data-tone=positive]{color:#5fe3c5}.analytics-metric small[data-tone=negative]{color:#f49a9a}.analytics-metric p{margin:8px 0 0;font-size:.82rem}
            .analytics-layout{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(280px,.5fr);gap:12px}.analytics-panel{padding:18px;min-width:0}.analytics-panel h2,.analytics-panel p{margin:0}.analytics-panel header{margin-bottom:16px}.analytics-panel header p{margin-top:4px;color:var(--text-subtle)}
            .analytics-chart{height:220px;display:grid;grid-template-columns:repeat(30,minmax(3px,1fr));align-items:end;gap:4px;padding-top:20px}.analytics-chart span{min-height:4px;height:calc(var(--size) * 1%);border-radius:6px 6px 2px 2px;background:linear-gradient(to top,#238d82,#5fe3c5);opacity:.85}.analytics-bars{display:grid;gap:10px}.analytics-bar{display:grid;grid-template-columns:110px 1fr auto;gap:8px;align-items:center;font-size:.82rem}.analytics-bar i{height:7px;width:var(--size);border-radius:var(--ds-radius-sm, 3px);background:#5fe3c5}.analytics-activity{list-style:none;margin:0;padding:0;display:grid;gap:9px}.analytics-activity li{display:grid;grid-template-columns:100px minmax(0,1fr) auto;gap:10px;padding-bottom:9px;border-bottom:1px solid rgba(255,255,255,.07)}.analytics-activity span,.analytics-activity time{color:var(--text-subtle);font-size:.78rem}
            .analytics-table td:first-child{display:grid;gap:3px}.analytics-table small{color:var(--text-subtle)}.analytics-lock{padding:12px 14px;border:1px solid rgba(226,182,122,.3);border-radius:12px;background:rgba(226,182,122,.08)}
            @media(max-width:1050px){.analytics-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.analytics-layout{grid-template-columns:1fr}}@media(max-width:650px){.analytics-hero{grid-template-columns:1fr}.analytics-grid{grid-template-columns:1fr}.analytics-activity li{grid-template-columns:1fr}.analytics-bar{grid-template-columns:90px 1fr auto}}
        </style>
        <div class="analytics-shell">
            <section class="analytics-hero">
                <div><span class="badge premium">Premium analytics</span><h1>Marketplace analytics</h1><p>Views, clicks, intent, conversion, listing performance, and the activity behind your marketplace growth.</p></div>
                <div class="analytics-actions"><a class="apply-button" href="/marketplace/create">Create listing</a><a class="ghost-button" href="/api/marketplace/analytics/export">Export CSV</a><a class="ghost-button" href="/profile/growth-studio">Growth Studio</a></div>
            </section>
            <section class="analytics-grid">
                ${metric("Views", analytics.summary.views, analytics.changes.views, `${formatNumber(analytics.summary.uniqueViewers)} unique viewers`)}
                ${metric("Clicks", analytics.summary.clicks, analytics.changes.clicks, `${analytics.summary.clickThroughRate}% click-through rate`)}
                ${metric("Saves", analytics.summary.saves, analytics.changes.saves, "High-intent shortlist actions")}
                ${metric("Responses", analytics.summary.responses, analytics.changes.responses, `${analytics.summary.responseRate}% view-to-response`)}
                ${metric("Deals", analytics.summary.deals, analytics.changes.deals, `${analytics.summary.dealRate}% response-to-deal`)}
            </section>
            <section class="analytics-layout">
                <article class="analytics-panel"><header><h2>30-day reach</h2><p>Daily listing views. Compare the shape of attention, not only the total.</p></header><div class="analytics-chart">${analytics.daily.map((day) => `<span title="${esc(day.date)} - ${formatNumber(day.views)} views" style="--size:${Math.max(2, Math.round((day.views / maxDaily) * 100))}"></span>`).join("")}</div></article>
                <article class="analytics-panel"><header><h2>Click actions</h2><p>Where buyers move after seeing your listing.</p></header><div class="analytics-bars">${bars(analytics.clickActions, "Clicks will appear after buyers interact with listings.")}</div></article>
            </section>
            <section class="analytics-layout">
                <article class="analytics-panel"><header><h2>Listing performance</h2><p>Ranked by buyer intent and conversion.</p></header><div class="table-wrapper"><table class="analytics-table"><thead><tr><th>Listing</th><th>Views</th><th>Clicks</th><th>CTR</th><th>Responses</th><th>Response rate</th></tr></thead><tbody>${listingRows}</tbody></table></div></article>
                <article class="analytics-panel"><header><h2>Recent activity</h2><p>Latest marketplace events across your listings.</p></header><ul class="analytics-activity">${activity}</ul></article>
            </section>
        </div>`;

    return res.send(renderPage({
        ...shell,
        body,
        experienceFlags: { premiumActive: true },
    }));
}
