// Automod tuning and review console.
//
// Six panels, in the order they are actually used: reproduce a decision (test
// bench), judge the ones that already happened (feed), read whether the filter
// has earned enforcement (precision), change what it does (thresholds), curate
// domain reputation, and check the runtime.
//
// The page ships a skeleton and lets automod.js fill it. Nothing here renders a
// number the engine has not produced, an empty panel says "nothing yet", it
// does not draw a zero that looks like a measurement.

import type { Request, Response } from "express";

import { escapeHtml, renderPage, serializeJsonForScript } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/automod";
import { respondStaffNonView } from "../_denied";

/** /ux/* is served immutable, so this must be bumped whenever
 *  public/ux/automod.css or public/ux/automod.js changes. */
const AUTOMOD_ASSET_VERSION = "20260812-automod-a";

const TOGGLES = [
    {
        id: "commerce",
        label: "Commerce channel",
        hint: "Deal rooms and marketplace surfaces: commerce vocabulary is dampened.",
    },
    {
        id: "report",
        label: "Scam-report channel",
        hint: "Quoting a scam in order to report it is dampened.",
    },
    {
        id: "nsfw",
        label: "NSFW channel",
        hint: "Marks the channel age-gated for the media detector.",
    },
    {
        id: "newAccount",
        label: "Author is new",
        hint: "Two-day-old account, twenty minutes in the guild.",
    },
    {
        id: "mentions",
        label: "Mentions someone",
        hint: "Makes the message target-directed, which harassment and threats require.",
    },
] as const;

const renderToggle = (toggle: (typeof TOGGLES)[number]) => `
    <label class="amd-toggle" for="amd-toggle-${toggle.id}">
        <input type="checkbox" id="amd-toggle-${toggle.id}" data-bench-toggle="${toggle.id}" />
        <span>
            <strong>${escapeHtml(toggle.label)}</strong>
            <small>${escapeHtml(toggle.hint)}</small>
        </span>
    </label>
`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;
    const { actions, bootstrap, csrfToken } = data;
    const { guilds, categories, rungs } = bootstrap;

    const renderCategoryOptions = () =>
        categories.map(
            ({ key, label }) => `<option value="${key}">${escapeHtml(label)}</option>`,
        ).join("");

    const renderActionOptions = () =>
        actions.map(
            (action) => `<option value="${action}">${escapeHtml(action)}</option>`,
        ).join("");

    const guildOptions = guilds
        .map(
            (guild) =>
                `<option value="${escapeHtml(guild.id)}">${escapeHtml(
                    guild.name,
                )}</option>`,
        )
        .join("");

    const body = `
        <link rel="stylesheet" href="/ux/automod.css?v=${AUTOMOD_ASSET_VERSION}" />

        <div class="amd" data-automod-console>
            <header class="amd-head">
                <div class="amd-head__copy">
                    <p class="amd-eyebrow">Moderation engineering</p>
                    <h1>Automod tuning &amp; review</h1>
                    <p class="amd-lede">
                        Replay a message through the live detectors, judge what the engine
                        already decided, and change what it does, per guild, per category.
                    </p>
                </div>
                <div class="amd-head__scope">
                    <label class="amd-field" for="amd-guild">
                        <span>Server</span>
                        <select id="amd-guild" data-guild-select>
                            ${
                                bootstrap.allowAllGuilds
                                    ? '<option value="all">All servers</option>'
                                    : ""
                            }
                            ${guildOptions}
                        </select>
                    </label>
                    <button type="button" class="amd-button" data-reload-all>
                        Reload panels
                    </button>
                </div>
            </header>

            <p class="amd-status" role="status" aria-live="polite" data-global-status></p>

            ${
                guilds.length
                    ? ""
                    : `<p class="amd-callout amd-callout--warn">
                            Your staff enrollment does not resolve to any server the bot is in,
                            so every panel below will stay empty.
                       </p>`
            }

            <!-- 1. Test bench -------------------------------------------------->
            <section class="amd-panel" aria-labelledby="amd-bench-title">
                <header class="amd-panel__head">
                    <div>
                        <p class="amd-kicker">Panel 1</p>
                        <h2 id="amd-bench-title">Test bench</h2>
                        <p class="amd-panel__note">
                            Runs the same synchronous layers the gateway runs, against the selected
                            server's live configuration. It writes nothing, records no decision, and
                            never counts toward anyone's spam velocity.
                        </p>
                    </div>
                </header>

                <form class="amd-bench" data-bench-form autocomplete="off">
                    <label class="amd-field" for="amd-bench-content">
                        <span>Message</span>
                        <textarea
                            id="amd-bench-content"
                            data-bench-content
                            rows="5"
                            maxlength="4000"
                            spellcheck="false"
                            placeholder="Paste the message exactly as it was posted."
                            required
                        ></textarea>
                    </label>

                    <fieldset class="amd-toggles">
                        <legend>Context</legend>
                        ${TOGGLES.map(renderToggle).join("")}
                    </fieldset>

                    <div class="amd-bench__actions">
                        <button type="submit" class="amd-button amd-button--primary" data-bench-run>
                            Evaluate
                        </button>
                        <p class="amd-status" role="status" aria-live="polite" data-bench-status></p>
                    </div>
                </form>

                <div class="amd-bench__result" data-bench-result hidden>
                    <div class="amd-verdict" data-bench-verdict></div>

                    <div class="amd-subpanel">
                        <h3>Matched spans</h3>
                        <p class="amd-panel__note">
                            Highlights are the detectors' own offsets into the text you pasted.
                        </p>
                        <pre class="amd-highlight" data-bench-highlight></pre>
                    </div>

                    <div class="amd-subpanel">
                        <h3>Signals</h3>
                        <div class="amd-scroll" tabindex="0">
                            <table class="amd-table">
                                <caption class="amd-sr-only">
                                    Every detector signal with its family, score, confidence and evidence
                                </caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Detector</th>
                                        <th scope="col">Category</th>
                                        <th scope="col">Family</th>
                                        <th scope="col">Score</th>
                                        <th scope="col">Conf.</th>
                                        <th scope="col">Evidence</th>
                                        <th scope="col">Match</th>
                                    </tr>
                                </thead>
                                <tbody data-bench-signals>
                                    <tr><td colspan="7" class="amd-empty">No signals.</td></tr>
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div class="amd-subpanel">
                        <h3>Category aggregate</h3>
                        <div class="amd-scroll" tabindex="0">
                            <table class="amd-table">
                                <caption class="amd-sr-only">
                                    Aggregated score per category and the rung it resolved to
                                </caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Category</th>
                                        <th scope="col">Score</th>
                                        <th scope="col">Families</th>
                                        <th scope="col">Conf.</th>
                                        <th scope="col">Corroborated</th>
                                        <th scope="col">Resolves to</th>
                                        <th scope="col">Thresholds</th>
                                    </tr>
                                </thead>
                                <tbody data-bench-categories>
                                    <tr><td colspan="7" class="amd-empty">Nothing scored.</td></tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </section>

            <!-- 2. Decision feed ----------------------------------------------->
            <section class="amd-panel" aria-labelledby="amd-feed-title">
                <header class="amd-panel__head">
                    <div>
                        <p class="amd-kicker">Panel 2</p>
                        <h2 id="amd-feed-title">Decision feed</h2>
                        <p class="amd-panel__note" data-feed-access>
                            Confirming a decision keeps it counting toward the author's repeat
                            escalation. Dismissing it removes it from that count and from precision.
                        </p>
                    </div>
                    <span class="amd-count" data-feed-count></span>
                </header>

                <form class="amd-filters" data-feed-filters autocomplete="off">
                    <label class="amd-field" for="amd-feed-category">
                        <span>Category</span>
                        <select id="amd-feed-category" data-feed-filter="category">
                            <option value="">Any</option>
                            ${renderCategoryOptions()}
                        </select>
                    </label>
                    <label class="amd-field" for="amd-feed-action">
                        <span>Action</span>
                        <select id="amd-feed-action" data-feed-filter="action">
                            <option value="">Any</option>
                            ${renderActionOptions()}
                        </select>
                    </label>
                    <label class="amd-field" for="amd-feed-shadow">
                        <span>Mode</span>
                        <select id="amd-feed-shadow" data-feed-filter="shadow">
                            <option value="">Any</option>
                            <option value="true">Shadow</option>
                            <option value="false">Enforced</option>
                        </select>
                    </label>
                    <label class="amd-field" for="amd-feed-review">
                        <span>Review</span>
                        <select id="amd-feed-review" data-feed-filter="review">
                            <option value="">Any</option>
                            <option value="pending">Pending</option>
                            <option value="confirmed">Confirmed</option>
                            <option value="false_positive">Dismissed</option>
                        </select>
                    </label>
                    <label class="amd-field" for="amd-feed-author">
                        <span>Author id</span>
                        <input id="amd-feed-author" type="text" inputmode="numeric" data-feed-filter="authorId" />
                    </label>
                    <label class="amd-field" for="amd-feed-days">
                        <span>Window</span>
                        <select id="amd-feed-days" data-feed-filter="days">
                            <option value="1">24 hours</option>
                            <option value="7" selected>7 days</option>
                            <option value="30">30 days</option>
                            <option value="90">90 days</option>
                        </select>
                    </label>
                    <button type="submit" class="amd-button">Apply</button>
                </form>

                <p class="amd-status" role="status" aria-live="polite" data-feed-status></p>

                <div class="amd-scroll" tabindex="0">
                    <table class="amd-table">
                        <caption class="amd-sr-only">
                            Automod decisions with category, score, action, signal families and review state
                        </caption>
                        <thead>
                            <tr>
                                <th scope="col">When</th>
                                <th scope="col">Category</th>
                                <th scope="col">Score</th>
                                <th scope="col">Action</th>
                                <th scope="col">Families</th>
                                <th scope="col">Content</th>
                                <th scope="col">Review</th>
                            </tr>
                        </thead>
                        <tbody data-feed-body>
                            <tr><td colspan="7" class="amd-empty">Loading decisions.</td></tr>
                        </tbody>
                    </table>
                </div>
            </section>

            <!-- 3. Precision --------------------------------------------------->
            <section class="amd-panel" aria-labelledby="amd-precision-title">
                <header class="amd-panel__head">
                    <div>
                        <p class="amd-kicker">Panel 3</p>
                        <h2 id="amd-precision-title">Precision</h2>
                        <p class="amd-panel__note">
                            <strong>This is the number to look at before switching a guild from
                            shadow to enforce.</strong> It is confirmed ÷ reviewed, so it only means
                            something once staff have actually judged a useful number of rows,
                            pending decisions are counted separately and never as a pass.
                        </p>
                    </div>
                </header>

                <div class="amd-scroll" tabindex="0">
                    <table class="amd-table">
                        <caption class="amd-sr-only">
                            Review outcomes per category over 7 and 30 days
                        </caption>
                        <thead>
                            <tr>
                                <th scope="col" rowspan="2">Category</th>
                                <th scope="col" colspan="5">Last 7 days</th>
                                <th scope="col" colspan="5">Last 30 days</th>
                            </tr>
                            <tr>
                                <th scope="col">Total</th>
                                <th scope="col">Confirmed</th>
                                <th scope="col">Dismissed</th>
                                <th scope="col">Pending</th>
                                <th scope="col">Precision</th>
                                <th scope="col">Total</th>
                                <th scope="col">Confirmed</th>
                                <th scope="col">Dismissed</th>
                                <th scope="col">Pending</th>
                                <th scope="col">Precision</th>
                            </tr>
                        </thead>
                        <tbody data-precision-body>
                            <tr><td colspan="11" class="amd-empty">Loading precision.</td></tr>
                        </tbody>
                    </table>
                </div>
            </section>

            <!-- 4. Thresholds -------------------------------------------------->
            <section class="amd-panel" aria-labelledby="amd-thresholds-title">
                <header class="amd-panel__head">
                    <div>
                        <p class="amd-kicker">Panel 4</p>
                        <h2 id="amd-thresholds-title">Thresholds</h2>
                        <p class="amd-panel__note">
                            The shipped default sits under every field. A blank field means
                            "use the default", not "never reach this rung", the config normalizer
                            fills a missing rung back in from the default.
                        </p>
                    </div>
                    <span class="amd-count" data-config-updated></span>
                </header>

                <form class="amd-config" data-config-form autocomplete="off">
                    <div class="amd-config__mode">
                        <label class="amd-field" for="amd-config-mode">
                            <span>Guild mode</span>
                            <select id="amd-config-mode" data-config-mode>
                                <option value="off">Off, engine scores nothing</option>
                                <option value="shadow">Shadow, decides and records, never acts</option>
                                <option value="enforce">Enforce, acts on the ladder</option>
                            </select>
                        </label>
                        <p class="amd-panel__note" data-config-mode-note></p>
                    </div>

                    <div class="amd-scroll" tabindex="0">
                        <table class="amd-table amd-table--config">
                            <caption class="amd-sr-only">
                                Per-category score thresholds for each action rung
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col">Category</th>
                                    <th scope="col">On</th>
                                    ${rungs.map(
                                        (rung) =>
                                            `<th scope="col">${escapeHtml(rung)}</th>`,
                                    ).join("")}
                                </tr>
                            </thead>
                            <tbody data-config-body>
                                <tr>
                                    <td colspan="${rungs.length + 2}" class="amd-empty">
                                        Loading configuration.
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div class="amd-bench__actions">
                        <button type="submit" class="amd-button amd-button--primary">
                            Save configuration
                        </button>
                        <button type="button" class="amd-button" data-config-reset>
                            Discard changes
                        </button>
                        <p class="amd-status" role="status" aria-live="polite" data-config-status></p>
                    </div>
                </form>
            </section>

            <!-- 5. Domains ----------------------------------------------------->
            <section class="amd-panel" aria-labelledby="amd-domains-title">
                <header class="amd-panel__head">
                    <div>
                        <p class="amd-kicker">Panel 5</p>
                        <h2 id="amd-domains-title">Domain reputation</h2>
                        <p class="amd-panel__note">
                            Verdicts apply to every server the bot is in, and cover subdomains.
                            The blocklist ships empty on purpose and only grows from review here.
                        </p>
                    </div>
                    <span class="amd-count" data-domain-count></span>
                </header>

                <form class="amd-filters" data-domain-form autocomplete="off">
                    <label class="amd-field" for="amd-domain-name">
                        <span>Domain</span>
                        <input id="amd-domain-name" type="text" data-domain-input
                            placeholder="example.com" spellcheck="false" autocapitalize="none" required />
                    </label>
                    <label class="amd-field" for="amd-domain-verdict">
                        <span>Verdict</span>
                        <select id="amd-domain-verdict" data-domain-verdict>
                            <option value="watch">Watch</option>
                            <option value="allow">Allow</option>
                            <option value="block">Block</option>
                        </select>
                    </label>
                    <label class="amd-field" for="amd-domain-category">
                        <span>Category</span>
                        <select id="amd-domain-category" data-domain-category>
                            ${renderCategoryOptions()}
                        </select>
                    </label>
                    <label class="amd-field amd-field--wide" for="amd-domain-notes">
                        <span>Notes</span>
                        <input id="amd-domain-notes" type="text" maxlength="500" data-domain-notes />
                    </label>
                    <button type="submit" class="amd-button amd-button--primary">Save domain</button>
                </form>

                <div class="amd-filters">
                    <label class="amd-field" for="amd-domain-search">
                        <span>Search</span>
                        <input id="amd-domain-search" type="search" data-domain-search placeholder="Filter by host" />
                    </label>
                    <label class="amd-field" for="amd-domain-filter">
                        <span>Verdict</span>
                        <select id="amd-domain-filter" data-domain-filter>
                            <option value="">Any</option>
                            <option value="allow">Allow</option>
                            <option value="watch">Watch</option>
                            <option value="block">Block</option>
                        </select>
                    </label>
                </div>

                <p class="amd-status" role="status" aria-live="polite" data-domain-status></p>

                <div class="amd-scroll" tabindex="0">
                    <table class="amd-table">
                        <caption class="amd-sr-only">
                            Curated domains with verdict, category, hit count and first and last sighting
                        </caption>
                        <thead>
                            <tr>
                                <th scope="col">Domain</th>
                                <th scope="col">Verdict</th>
                                <th scope="col">Category</th>
                                <th scope="col">Hits</th>
                                <th scope="col">First seen</th>
                                <th scope="col">Last seen</th>
                                <th scope="col">Notes</th>
                                <th scope="col"><span class="amd-sr-only">Actions</span></th>
                            </tr>
                        </thead>
                        <tbody data-domain-body>
                            <tr><td colspan="8" class="amd-empty">Loading domains.</td></tr>
                        </tbody>
                    </table>
                </div>
            </section>

            <!-- 6. Health ------------------------------------------------------>
            <section class="amd-panel" aria-labelledby="amd-health-title">
                <header class="amd-panel__head">
                    <div>
                        <p class="amd-kicker">Panel 6</p>
                        <h2 id="amd-health-title">Runtime health</h2>
                        <p class="amd-panel__note">
                            <strong>Every counter below is process-local and resets on restart.</strong>
                            Latency samples, breaker latches, the AI circuit and the hourly budget
                            windows all live in memory, a clean reading after a deploy means the
                            process is new, not that an incident is over.
                        </p>
                    </div>
                    <div class="amd-head__scope">
                        <button type="button" class="amd-button" data-health-reload-lexicon>
                            Reload lexicons
                        </button>
                    </div>
                </header>

                <div class="amd-tiles" data-health-tiles>
                    <p class="amd-empty">Loading runtime health.</p>
                </div>

                <div class="amd-subpanel">
                    <h3>Tripped guilds</h3>
                    <p class="amd-panel__note">
                        The engine latches its own action rate per guild and stops enforcing until a
                        human clears it. Re-arming also clears the action window, so it will not
                        immediately re-trip on the timestamps that caused it.
                    </p>
                    <div data-health-tripped>
                        <p class="amd-empty">Loading.</p>
                    </div>
                </div>

                <div class="amd-subpanel">
                    <h3>Lexicons</h3>
                    <div data-health-lexicon>
                        <p class="amd-empty">Loading.</p>
                    </div>
                </div>

                <p class="amd-status" role="status" aria-live="polite" data-health-status></p>
            </section>
        </div>

        <script type="application/json" data-automod-bootstrap>${serializeJsonForScript(
            bootstrap,
        )}</script>
        <script defer src="/ux/automod.js?v=${AUTOMOD_ASSET_VERSION}"></script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
            csrfToken,
        }),
    );
}
