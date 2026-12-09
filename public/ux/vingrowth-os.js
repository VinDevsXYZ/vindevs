(() => {
    "use strict";

    const root = document.querySelector("[data-vgos]");
    if (!root) return;

    const seedEl = document.getElementById("vgos-seed");
    let seed = {};
    try {
        seed = JSON.parse(seedEl ? seedEl.textContent || "{}" : "{}");
    } catch {
        seed = {};
    }

    const esc = (value) =>
        String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");

    const usd = (value) => {
        const number = Number.isFinite(Number(value)) ? Number(value) : 0;
        return (
            "$" +
            number.toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            })
        );
    };

    const fmtDate = (value) => {
        if (!value) return "";
        const date = new Date(value);
        return Number.isFinite(date.getTime())
            ? date.toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
              })
            : "";
    };

    const api = async (path, options) => {
        const response = await fetch(path, {
            headers: options && options.body
                ? { "content-type": "application/json" }
                : undefined,
            method: options && options.method ? options.method : "GET",
            body: options && options.body ? JSON.stringify(options.body) : undefined,
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.success === false) {
            throw new Error(payload.error || "Request failed (" + response.status + ")");
        }
        return payload;
    };

    const views = {};
    root.querySelectorAll("[data-vgos-view]").forEach((el) => {
        views[el.dataset.vgosView] = el;
    });
    const tabs = Array.from(root.querySelectorAll("[data-vgos-tab]"));
    const loaded = { briefing: true };
    let decisionsFilter = null;

    const statusChip = (status) =>
        '<span class="vgos-status ' + esc(status) + '">' + esc(String(status || "").replace(/_/g, " ")) + "</span>";

    const catChip = (category) =>
        '<span class="vgos-cat">' + esc(String(category || "").replace(/_/g, " ")) + "</span>";

    // Fable/ChatGPT-style visible reasoning: collapsed by default, steps
    // rendered as a dim monologue.
    const thinkBlock = (thinking, understanding, label) => {
        if (!thinking && !understanding) return "";
        const steps = String(thinking || "")
            .split(" -> ")
            .map((s) => s.trim())
            .filter(Boolean);
        return (
            '<details class="vgos-think"><summary>' + esc(label || "Thinking") + "</summary>" +
            (understanding ? '<p class="vgos-think-understood">Understood as: ' + esc(understanding) + "</p>" : "") +
            (steps.length
                ? '<ol class="vgos-think-steps">' + steps.map((s) => "<li>" + esc(s) + "</li>").join("") + "</ol>"
                : "") +
            "</details>"
        );
    };

    const panelCard = (panel) => {
        if (!panel) return "";
        const bar = (count, cls) =>
            '<div class="vgos-panelbar-fill ' + cls + '" style="width:' + Math.round((count / Math.max(1, panel.respondents)) * 100) + '%"></div>';
        return (
            '<div class="vgos-panelcard">' +
            '<div class="vgos-panelhead"><h5>Audience simulation - ' + esc(panel.respondents) + " personas</h5>" + statusChip(panel.verdict) + "</div>" +
            '<div class="vgos-panelbar">' + bar(panel.counts.positive, "pos") + bar(panel.counts.mixed, "mix") + bar(panel.counts.negative, "neg") + "</div>" +
            '<p class="vgos-hint">' + esc(panel.counts.positive) + " positive - " + esc(panel.counts.mixed) + " mixed - " + esc(panel.counts.negative) + " negative - would use " + esc(panel.wouldUse) + "/" + esc(panel.respondents) + " - would pay " + esc(panel.wouldPay) + "/" + esc(panel.respondents) + "</p>" +
            (panel.summary ? "<p>" + esc(panel.summary) + "</p>" : "") +
            ((panel.topConcerns || []).length
                ? '<p class="vgos-hint">Top concerns: ' + esc(panel.topConcerns.join(" - ")) + "</p>"
                : "") +
            '<div class="vgos-personas">' +
            (panel.personas || [])
                .map(
                    (p) =>
                        '<div class="vgos-persona ' + esc(p.reaction) + '"><b>' + esc(p.personaLabel) + "</b><span>" + esc(p.reaction) + (p.wouldPay ? " - would pay" : p.wouldUse ? " - would use" : "") + "</span>" +
                        (p.quote ? "<q>" + esc(p.quote) + "</q>" : "") +
                        thinkBlock(p.thinking, "", "Persona thinking") +
                        "</div>",
                )
                .join("") +
            "</div>" +
            "</div>"
        );
    };

    /* ---------------- Boardroom ---------------- */

    let boardState = { deliberations: [], seats: seed.seats || [], categories: [], activeId: null, pollTimer: null };

    const stanceWord = { support: "Supports", concern: "Has concerns", oppose: "Opposes" };

    const renderTranscript = (deliberation) => {
        if (!deliberation) {
            return '<p class="vgos-hint">Select a deliberation to read the board transcript.</p>';
        }
        const rounds = Array.isArray(deliberation.rounds) ? deliberation.rounds : [];
        const seatTitle = (key) => {
            const seat = (boardState.seats || []).find((entry) => entry.key === key);
            return seat ? seat.title : key;
        };
        const seatName = (key) => {
            const seat = (boardState.seats || []).find((entry) => entry.key === key);
            return seat ? seat.name : key;
        };
        let html =
            '<div class="vgos-transcript">' +
            '<div><div class="vgos-drow"><h3 style="margin:0">' + esc(deliberation.topic) + "</h3>" + statusChip(deliberation.status) + "</div>" +
            '<p class="vgos-hint" style="margin:6px 0 0">' + esc(deliberation.question) + "</p>" +
            '<p class="vgos-hint" style="margin:4px 0 0">Proposed by ' + esc(seatTitle(deliberation.proposerSeat)) + " (" + esc(seatName(deliberation.proposerSeat)) + ")" +
            (deliberation.consensusScore != null ? " - weighted board score " + esc(deliberation.consensusScore) + "/10" : "") + "</p></div>";

        const recalled = Array.isArray(deliberation.relatedHistory) ? deliberation.relatedHistory : [];
        if (recalled.length) {
            html +=
                '<div class="vgos-history"><h4>Institutional memory</h4>' +
                recalled
                    .map(
                        (item) =>
                            '<p>' + esc(item.date) + ', "' + esc(item.topic) + '" [' + esc(String(item.status || "").replace(/_/g, " ")) + "]: " + esc(item.decision) +
                            (item.outcomeVerdict ? " Outcome: " + esc(String(item.outcomeVerdict).replace(/_/g, " ").toLowerCase()) + "." : "") + "</p>",
                    )
                    .join("") +
                "</div>";
        }

        if (deliberation.status === "FAILED" && deliberation.error) {
            html += '<div class="vgos-alert"><b>Deliberation failed.</b> ' + esc(deliberation.error) + "</div>";
        }
        if (deliberation.status === "PENDING") {
            html += '<p class="vgos-hint">Queued. The board takes deliberations one at a time so the debate stays coherent.</p>';
        }
        if (deliberation.status === "RUNNING") {
            html += '<p class="vgos-hint">The board is deliberating now, statements appear below the moment each executive finishes speaking.</p>';
        }

        const isRunning = deliberation.status === "RUNNING" || deliberation.status === "PENDING";
        rounds.forEach((round) => {
            if (round.live) {
                // In-progress round: render whatever has been said so far and
                // show who is speaking right now.
                html += '<div class="vgos-roundhead">Round ' + esc(round.round) + (isRunning ? " - in progress" : " - interrupted") + "</div>";
                if (round.audienceProgress) {
                    html +=
                        '<div class="vgos-speaking"><span class="vgos-pulse"></span>Audience panel running - ' +
                        esc(round.audienceProgress.responded) + "/" + esc(round.audienceProgress.total) + " personas responded</div>";
                }
                if (round.proposal) {
                    const p = round.proposal;
                    html +=
                        '<div class="vgos-proposal"><h4>' + esc(p.title) + "</h4>" +
                        thinkBlock(p.thinking, "", "Proposer thinking") +
                        "<p>" + esc(p.summary) + "</p></div>";
                }
                html += "<div>" + (round.critiques || [])
                    .map((critique) =>
                        '<div class="vgos-crit">' +
                        '<div class="vgos-seat"><b>' + esc(critique.seatTitle || seatTitle(critique.seat)) + "</b><span>" + esc(critique.score) + "/10</span></div>" +
                        '<div><span class="vgos-stance ' + esc(critique.stance) + '">' + esc(stanceWord[critique.stance] || critique.stance) + "</span>" +
                        thinkBlock(critique.thinking, critique.understanding, "Thinking") +
                        "<p>" + esc(critique.argument) + "</p></div></div>",
                    )
                    .join("") + "</div>";
                if (isRunning && round.speaking && !round.audienceProgress) {
                    const who = round.speaking === "audience" ? "Audience panel" : seatTitle(round.speaking);
                    html += '<div class="vgos-speaking"><span class="vgos-pulse"></span>' + esc(who) + " is thinking…</div>";
                }
                return;
            }
            const proposal = round.proposal || {};
            html +=
                '<div class="vgos-roundhead">Round ' + esc(round.round) +
                (round.weightedScore != null ? " - weighted " + esc(round.weightedScore) + "/10" : "") +
                (round.audience ? " - after audience simulation" : "") +
                (round.consensus ? " - consensus reached" : "") + "</div>" +
                (round.audience ? panelCard(round.audience) : "") +
                '<div class="vgos-proposal">' +
                "<h4>" + esc(proposal.title) + "</h4>" +
                thinkBlock(proposal.thinking, "", "Proposer thinking") +
                "<p>" + esc(proposal.summary) + "</p>" +
                (proposal.scenario ? "<p>" + esc(proposal.scenario) + "</p>" : "") +
                '<div class="vgos-pmeta">' +
                (proposal.estimatedMonthlyImpactUsd != null ? "<span>Est. " + usd(proposal.estimatedMonthlyImpactUsd) + "/mo</span>" : "<span>Impact: not quantifiable from evidence</span>") +
                "<span>Effort: " + esc(proposal.effort || "MEDIUM") + "</span>" +
                "<span>Confidence: " + esc(proposal.confidence != null ? proposal.confidence : 50) + "%</span>" +
                (proposal.recommendedOwner ? "<span>Owner: " + esc(proposal.recommendedOwner) + "</span>" : "") +
                "</div>" +
                (Array.isArray(proposal.risks) && proposal.risks.length
                    ? '<p class="vgos-hint">Risks: ' + esc(proposal.risks.join(" - ")) + "</p>"
                    : "") +
                (Array.isArray(proposal.scenarios) && proposal.scenarios.length
                    ? '<div class="vgos-scenarios"><h5>Scenario tree' +
                      (proposal.expectedValueUsd != null ? " - expected value est. " + usd(proposal.expectedValueUsd) + "/mo" : "") +
                      "</h5>" +
                      proposal.scenarios
                          .map(
                              (s) =>
                                  '<div class="vgos-scenario"><span>' + esc(Math.round((s.probability || 0) * 100)) + "%</span><div><b>" + esc(s.name) + "</b> - " +
                                  (s.monthlyRevenueImpactUsd != null ? "est. " + usd(s.monthlyRevenueImpactUsd) + "/mo" : "not quantifiable") +
                                  (s.narrative ? "<small>" + esc(s.narrative) + "</small>" : "") + "</div></div>",
                          )
                          .join("") +
                      "</div>"
                    : "") +
                (proposal.opportunityCost && (proposal.opportunityCost.estimatedHours != null || (proposal.opportunityCost.alternatives || []).length)
                    ? '<p class="vgos-hint">Opportunity cost: ' +
                      (proposal.opportunityCost.estimatedHours != null ? "~" + esc(proposal.opportunityCost.estimatedHours) + "h of effort. " : "") +
                      ((proposal.opportunityCost.alternatives || []).length
                          ? "Those hours could instead build: " + proposal.opportunityCost.alternatives.map((a) => esc(a.title) + (a.expectedBenefit ? " (" + esc(a.expectedBenefit) + ")" : "")).join("; ") + "."
                          : "") +
                      "</p>"
                    : "") +
                (proposal.strategicContext
                    ? '<details class="vgos-context"><summary>Strategic context</summary>' +
                      (proposal.strategicContext.whyNow ? "<p><b>Why now:</b> " + esc(proposal.strategicContext.whyNow) + "</p>" : "") +
                      (proposal.strategicContext.whyNotLater ? "<p><b>Cost of waiting:</b> " + esc(proposal.strategicContext.whyNotLater) + "</p>" : "") +
                      ((proposal.strategicContext.assumptions || []).length ? "<p><b>Assumptions:</b> " + esc(proposal.strategicContext.assumptions.join(" - ")) + "</p>" : "") +
                      ((proposal.strategicContext.evidenceFor || []).length ? "<p><b>Evidence for:</b> " + esc(proposal.strategicContext.evidenceFor.join(" - ")) + "</p>" : "") +
                      ((proposal.strategicContext.evidenceAgainst || []).length ? "<p><b>Evidence against:</b> " + esc(proposal.strategicContext.evidenceAgainst.join(" - ")) + "</p>" : "") +
                      ((proposal.strategicContext.wrongIf || []).length ? "<p><b>We are wrong if:</b> " + esc(proposal.strategicContext.wrongIf.join(" - ")) + "</p>" : "") +
                      ((proposal.strategicContext.mustHappenFirst || []).length ? "<p><b>Must happen first:</b> " + esc(proposal.strategicContext.mustHappenFirst.join(" - ")) + "</p>" : "") +
                      ((proposal.strategicContext.interventions || []).length
                          ? "<p><b>Founder interventions:</b> " + proposal.strategicContext.interventions.map((iv) => esc(iv.action) + (iv.effect ? " (" + esc(iv.effect) + ")" : "")).join(" - ") + "</p>"
                          : "") +
                      "</details>"
                    : "") +
                "</div>";
            const critiques = Array.isArray(round.critiques) ? round.critiques : [];
            html += "<div>" + critiques
                .map((critique) =>
                    '<div class="vgos-crit">' +
                    '<div class="vgos-seat"><b>' + esc(critique.seatTitle || seatTitle(critique.seat)) + "</b><span>" + esc(seatName(critique.seat)) + " - " + esc(critique.score) + "/10" +
                    (critique.weight != null ? " - influence " + esc(Math.round(critique.weight * 100)) + "%" : "") + "</span></div>" +
                    '<div><span class="vgos-stance ' + esc(critique.stance) + '">' + esc(stanceWord[critique.stance] || critique.stance) + "</span>" +
                    (critique.respondsTo ? '<span class="vgos-replyto">→ responding to ' + esc(seatTitle(critique.respondsTo)) + "</span>" : "") +
                    thinkBlock(critique.thinking, critique.understanding, "Thinking") +
                    "<p>" + esc(critique.argument) + "</p>" +
                    (critique.conditionToSupport
                        ? '<p class="vgos-suggest">Would support if: ' + esc(critique.conditionToSupport) + "</p>"
                        : "") +
                    (Array.isArray(critique.suggestions) && critique.suggestions.length
                        ? '<p class="vgos-suggest">Suggests: ' + esc(critique.suggestions.join(" - ")) + "</p>"
                        : "") +
                    "</div></div>",
                )
                .join("") + "</div>";
        });

        if (deliberation.status === "CONSENSUS" && deliberation.recommendationId) {
            html += '<p class="vgos-hint">Consensus recorded as a decision. <a href="#" data-vgos-goto="decisions">Review it in Decisions</a>.</p>';
        }
        if (deliberation.status === "NO_CONSENSUS") {
            html += '<p class="vgos-hint">The board could not reach consensus within the round budget. The strongest round is shown; no decision was recorded.</p>';
        }
        return html + "</div>";
    };

    const renderDeliberationList = () => {
        const wrap = root.querySelector("[data-vgos-dlist]");
        if (!wrap) return;
        wrap.innerHTML = boardState.deliberations.length
            ? boardState.deliberations
                  .map(
                      (entry) =>
                          '<button class="vgos-ditem' + (entry.id === boardState.activeId ? " is-active" : "") + '" type="button" data-vgos-open="' + esc(entry.id) + '">' +
                          '<div class="vgos-drow"><strong>' + esc(entry.topic) + "</strong>" + statusChip(entry.status) + "</div>" +
                          "<small>" + esc(String(entry.category).replace(/_/g, " ")) +
                          (entry.consensusScore != null ? " - " + esc(entry.consensusScore) + "/10" : "") +
                          " - " + esc(fmtDate(entry.createdAt)) + "</small>" +
                          "</button>",
                  )
                  .join("")
            : '<p class="vgos-hint">No deliberations yet. Convene the board below, or wait for the hourly sweep to raise the standing agenda.</p>';
    };

    const renderActiveTranscript = () => {
        const wrap = root.querySelector("[data-vgos-transcript]");
        if (!wrap) return;
        const active = boardState.deliberations.find((entry) => entry.id === boardState.activeId) || null;
        wrap.innerHTML = renderTranscript(active);
    };

    // Full render builds the static scaffold (including the convene form) once;
    // the poll only refreshes the list and transcript so typing is never lost.
    const renderBoardroom = () => {
        const view = views.boardroom;
        if (!view) return;
        const seatOptions = (boardState.seats || [])
            .map((seat) => '<option value="' + esc(seat.key) + '">' + esc(seat.title) + " (" + esc(seat.name) + ")</option>")
            .join("");
        const categoryOptions = (boardState.categories || [])
            .map((category) => '<option value="' + esc(category) + '">' + esc(String(category).replace(/_/g, " ")) + "</option>")
            .join("");

        const repLine = (seat) => {
            const rep = seat.reputation;
            if (!rep) return "No evaluated track record yet.";
            const parts = [];
            if (rep.proposalsAccepted + rep.proposalsRejected > 0) {
                parts.push(rep.proposalsAccepted + " accepted / " + rep.proposalsRejected + " rejected");
            }
            const evaluated = rep.recommendationsSucceeded + rep.recommendationsFailed;
            if (evaluated > 0 && rep.accuracy != null) {
                parts.push("accuracy " + Math.round(rep.accuracy * 100) + "% (" + evaluated + " outcomes)");
            }
            if (rep.revenueInfluencedUsd > 0) {
                parts.push(usd(rep.revenueInfluencedUsd) + " influenced");
            }
            return parts.length ? parts.join(" - ") : "No evaluated track record yet.";
        };
        const seatsStrip =
            '<div class="vgos-seats">' +
            (boardState.seats || [])
                .map(
                    (seat) =>
                        '<div class="vgos-seatcard"><b>' + esc(seat.title) + "</b><span>" + esc(seat.name) + "</span><small>" + esc(repLine(seat)) + "</small></div>",
                )
                .join("") +
            "</div>";

        view.innerHTML =
            seatsStrip +
            '<div class="vgos-boardgrid">' +
            "<div>" +
            '<div class="vgos-dlist" data-vgos-dlist></div>' +
            '<div class="vgos-convene">' +
            "<h3>Convene the board</h3>" +
            '<form class="vgos-form" data-vgos-convene>' +
            '<input name="topic" placeholder="Topic (e.g. Should we launch referrals?)" required maxlength="200" />' +
            '<textarea name="question" placeholder="The exact question the board should answer" required maxlength="2000"></textarea>' +
            '<div class="vgos-formrow">' +
            '<select name="category">' + categoryOptions + "</select>" +
            '<select name="proposerSeat">' + seatOptions + "</select>" +
            "</div>" +
            '<div class="vgos-formfoot"><button class="button button-primary button-md" type="submit">Start deliberation</button><span class="vgos-hint" data-vgos-convene-status></span></div>' +
            "</form>" +
            "</div>" +
            "</div>" +
            '<div data-vgos-transcript></div>' +
            "</div>";
        renderDeliberationList();
        renderActiveTranscript();
    };

    const schedulePoll = () => {
        if (boardState.pollTimer) clearTimeout(boardState.pollTimer);
        const active = boardState.deliberations.find((entry) => entry.id === boardState.activeId);
        const busy = boardState.deliberations.some((entry) => entry.status === "RUNNING" || entry.status === "PENDING");
        if (!busy || document.hidden) return;
        boardState.pollTimer = setTimeout(async () => {
            try {
                if (active && (active.status === "RUNNING" || active.status === "PENDING")) {
                    const detail = await api("/api/vingrowth/boardroom/" + encodeURIComponent(active.id));
                    const index = boardState.deliberations.findIndex((entry) => entry.id === active.id);
                    if (index >= 0) boardState.deliberations[index] = detail.deliberation;
                } else {
                    const list = await api("/api/vingrowth/boardroom");
                    boardState.deliberations = list.deliberations || [];
                }
                renderDeliberationList();
                renderActiveTranscript();
            } catch {
                /* transient poll failure, next tick retries */
            }
            schedulePoll();
        }, 6000);
    };

    const loadBoardroom = async () => {
        const view = views.boardroom;
        try {
            const payload = await api("/api/vingrowth/boardroom");
            boardState.deliberations = payload.deliberations || [];
            boardState.seats = payload.seats || seed.seats || [];
            boardState.categories = payload.categories || [];
            if (!boardState.activeId && boardState.deliberations.length) {
                boardState.activeId = boardState.deliberations[0].id;
            }
            renderBoardroom();
            schedulePoll();
        } catch (error) {
            loaded.boardroom = false;
            view.innerHTML = '<div class="vgos-alert"><b>Could not load the boardroom.</b> ' + esc(error.message) + " Click the tab to retry.</div>";
        }
    };

    /* ---------------- Decisions ---------------- */

    let decisionsState = { recommendations: [] };

    const renderDecisions = () => {
        const view = views.decisions;
        if (!view) return;
        const rows = decisionsState.recommendations.filter(
            (rec) => !decisionsFilter || rec.category === decisionsFilter,
        );
        const filterNote = decisionsFilter
            ? '<p class="vgos-hint">Filtered to ' + esc(decisionsFilter.replace(/_/g, " ")) + '. <a href="#" data-vgos-clear-filter>Show all</a></p>'
            : "";
        view.innerHTML =
            '<div class="vgos-decisions">' +
            filterNote +
            (rows.length
                ? '<div class="table-wrapper"><table><thead><tr><th>Decision</th><th>Category</th><th>Est. impact (AI)</th><th>Confidence</th><th>Effort</th><th>Deadline</th><th>Status</th><th></th></tr></thead><tbody>' +
                  rows
                      .map(
                          (rec) =>
                              "<tr>" +
                              '<td class="vgos-dectitle"><strong>' + esc(rec.title) + "</strong><small>" + esc(rec.summary) + "</small></td>" +
                              "<td>" + catChip(rec.category) + "</td>" +
                              '<td class="num">' + (rec.expectedValueUsd != null ? "EV est. " + usd(rec.expectedValueUsd) + "/mo" : rec.estimatedMonthlyImpactUsd != null ? "est. " + usd(rec.estimatedMonthlyImpactUsd) + "/mo" : "—") + "</td>" +
                              '<td class="num">' + esc(rec.confidence) + "%</td>" +
                              "<td>" + esc(rec.effort) + "</td>" +
                              '<td class="num">' + (rec.recommendedDeadline ? esc(fmtDate(rec.recommendedDeadline)) : "—") + "</td>" +
                              "<td>" + statusChip(rec.status) + (rec.outcomeStatus ? " " + statusChip(rec.outcomeStatus) : "") + "</td>" +
                              '<td><div class="vgos-actions">' +
                              (rec.status === "PROPOSED"
                                  ? '<button class="vgos-mini accent" data-vgos-rec="' + esc(rec.id) + '" data-status="ACCEPTED" type="button">Accept → task</button>' +
                                    '<button class="vgos-mini" data-vgos-rec="' + esc(rec.id) + '" data-status="DISMISSED" type="button">Dismiss</button>'
                                  : "") +
                              (rec.status === "ACCEPTED" || rec.status === "IN_PROGRESS"
                                  ? '<button class="vgos-mini accent" data-vgos-rec="' + esc(rec.id) + '" data-status="DONE" type="button">Mark done</button>'
                                  : "") +
                              "</div></td>" +
                              "</tr>",
                      )
                      .join("") +
                  "</tbody></table></div>" +
                  '<p class="vgos-hint" style="margin-top:10px">Impact and confidence are board estimates from deliberation, not Stripe-verified revenue.</p>'
                : '<div class="vgos-empty"><p>No board decisions' + (decisionsFilter ? " in this category yet" : " yet") + ". Decisions appear here after the board reaches consensus in the boardroom.</p></div>") +
            "</div>";
    };

    const loadDecisions = async () => {
        try {
            const payload = await api("/api/vingrowth/recommendations");
            decisionsState.recommendations = payload.recommendations || [];
            renderDecisions();
        } catch (error) {
            loaded.decisions = false;
            views.decisions.innerHTML = '<div class="vgos-alert"><b>Could not load decisions.</b> ' + esc(error.message) + " Click the tab to retry.</div>";
        }
    };

    /* ---------------- Planner ---------------- */

    let plannerState = { tasks: [], calendar: [], simulations: [] };

    const renderPlanner = () => {
        const view = views.planner;
        if (!view) return;
        const now = Date.now();

        const taskRows = plannerState.tasks.length
            ? plannerState.tasks
                  .map((task) => {
                      const done = task.status === "DONE";
                      const overdue = task.dueAt && new Date(task.dueAt).getTime() < now && !done;
                      return (
                          '<div class="vgos-task' + (done ? " done" : "") + '">' +
                          '<input type="checkbox" data-vgos-task="' + esc(task.id) + '"' + (done ? " checked" : "") + " />" +
                          '<div class="vgos-tbody"><strong>' + esc(task.title) + "</strong>" +
                          (task.description ? "<small>" + esc(task.description) + "</small>" : "") +
                          "<small>" + esc(String(task.category || "").replace(/_/g, " ")) +
                          (task.impactUsd != null ? " - est. " + usd(task.impactUsd) + "/mo" : "") +
                          (task.assignee ? " - " + esc(task.assignee) : "") + "</small></div>" +
                          '<span class="vgos-due' + (overdue ? " overdue" : "") + '">' + (task.dueAt ? esc(fmtDate(task.dueAt)) : "") + "</span>" +
                          "</div>"
                      );
                  })
                  .join("")
            : '<p class="vgos-hint">No open tasks. Accept a board decision or add one manually.</p>';

        const byDay = new Map();
        plannerState.calendar.forEach((item) => {
            const key = new Date(item.date).toDateString();
            if (!byDay.has(key)) byDay.set(key, []);
            byDay.get(key).push(item);
        });
        const agenda = byDay.size
            ? Array.from(byDay.entries())
                  .map(
                      ([day, items]) =>
                          '<div class="vgos-day"><h4>' + esc(day) + "</h4>" +
                          items
                              .map(
                                  (item) =>
                                      '<div class="vgos-cal"><b>' + esc(item.title) + "</b><span>" + esc(String(item.kind || "").toLowerCase()) + "</span></div>",
                              )
                              .join("") +
                          "</div>",
                  )
                  .join("")
            : '<p class="vgos-hint">Nothing scheduled. Content, campaigns and deadlines land here.</p>';

        const latestSim = plannerState.simulations[0];
        const simResult = latestSim && latestSim.result && latestSim.result.kind === "audience-panel"
            ? '<div class="vgos-simresult">' +
              "<h4>" + esc(latestSim.scenario) + "</h4>" +
              panelCard(latestSim.result) +
              '<p class="vgos-hint">The panel informs, the board decides. A boardroom session reviewing this simulation was opened automatically.</p>' +
              "</div>"
            : latestSim && latestSim.result
            ? '<div class="vgos-simresult">' +
              "<h4>" + esc(latestSim.scenario) + "</h4>" +
              "<p>" + esc(latestSim.result.narrative) + "</p>" +
              '<div class="vgos-simfacts">' +
              "<div><span>Projected revenue impact (AI estimate)</span><b>" + (latestSim.result.expectedRevenueImpactUsd != null ? "est. " + usd(latestSim.result.expectedRevenueImpactUsd) + "/mo" : "not quantifiable from evidence") + "</b></div>" +
              "<div><span>Growth</span><b>" + esc(latestSim.result.growthImpact) + "</b></div>" +
              "<div><span>Retention</span><b>" + esc(latestSim.result.retentionImpact) + "</b></div>" +
              "<div><span>Cost</span><b>" + esc(latestSim.result.developmentCost) + "</b></div>" +
              "<div><span>Risk</span><b>" + esc(latestSim.result.risk) + "</b></div>" +
              "<div><span>Time to impact</span><b>" + esc(latestSim.result.timeToImpact) + "</b></div>" +
              "<div><span>Confidence</span><b>" + esc(latestSim.result.confidence) + "%</b></div>" +
              "<div><span>Verdict</span><b>" + esc(String(latestSim.result.recommendation || "").replace(/_/g, " ")) + "</b></div>" +
              "</div>" +
              (Array.isArray(latestSim.result.assumptions) && latestSim.result.assumptions.length
                  ? '<p class="vgos-hint">Assumptions: ' + esc(latestSim.result.assumptions.join(" - ")) + "</p>"
                  : "") +
              "</div>"
            : latestSim && latestSim.status === "FAILED"
              ? '<div class="vgos-alert" style="margin-top:12px"><b>Simulation failed.</b> ' + esc(latestSim.error || "") + "</div>"
              : latestSim && latestSim.status !== "COMPLETED"
                ? '<div class="vgos-speaking" style="margin-top:12px"><span class="vgos-pulse"></span>' +
                  (latestSim.result && latestSim.result.kind === "panel-progress"
                      ? "Audience panel running - " + esc(latestSim.result.responded) + "/" + esc(latestSim.result.total) + " personas responded"
                      : "Audience panel starting…") +
                  "</div>"
                : "";

        view.innerHTML =
            '<div class="vgos-planner">' +
            '<div class="vgos-block">' +
            "<h3>Tasks</h3>" +
            '<div class="vgos-tasks">' + taskRows + "</div>" +
            '<form class="vgos-form" data-vgos-addtask style="margin-top:14px">' +
            '<div class="vgos-formrow"><input name="title" placeholder="New task" required maxlength="200" /><input name="dueAt" type="date" /></div>' +
            '<div class="vgos-formfoot"><button class="button button-primary button-md" type="submit">Add task</button><span class="vgos-hint" data-vgos-task-status></span></div>' +
            "</form>" +
            '<div class="vgos-block" style="margin-top:26px">' +
            "<h3>Simulate with an audience panel</h3>" +
            '<p class="vgos-hint" style="margin:0 0 10px">Ten AI personas, buyers, sellers, skeptics, moderators, whales, react independently; the board then reviews the result.</p>' +
            '<form class="vgos-form" data-vgos-simulate>' +
            '<input name="scenario" placeholder="What happens if we lower premium prices by 20%?" required maxlength="500" />' +
            '<div class="vgos-formfoot"><button class="button button-primary button-md" type="submit">Run simulation</button><span class="vgos-hint" data-vgos-sim-status></span></div>' +
            "</form>" + simResult +
            "</div>" +
            "</div>" +
            '<div class="vgos-block">' +
            "<h3>Calendar - next 60 days</h3>" +
            '<div class="vgos-agenda">' + agenda + "</div>" +
            '<form class="vgos-form" data-vgos-addcal style="margin-top:14px">' +
            '<div class="vgos-formrow"><input name="title" placeholder="Schedule something" required maxlength="200" /><input name="date" type="date" required /></div>' +
            '<div class="vgos-formrow"><select name="kind"><option value="CONTENT">Content</option><option value="CAMPAIGN">Campaign</option><option value="RELEASE">Release</option><option value="DEADLINE">Deadline</option><option value="MEETING">Meeting</option><option value="TASK">Task</option></select>' +
            '<button class="button button-primary button-md" type="submit">Add to calendar</button></div>' +
            '<span class="vgos-hint" data-vgos-cal-status></span>' +
            "</form>" +
            "</div>" +
            "</div>";
    };

    let plannerPollTimer = null;
    const schedulePlannerPoll = () => {
        if (plannerPollTimer) clearTimeout(plannerPollTimer);
        const busy = (plannerState.simulations || []).some((sim) => sim.status === "RUNNING");
        if (!busy || document.hidden || (views.planner && views.planner.hidden)) return;
        plannerPollTimer = setTimeout(() => {
            void loadPlanner();
        }, 7000);
    };

    const loadPlanner = async () => {
        try {
            const [tasks, calendar, sims] = await Promise.all([
                api("/api/vingrowth/tasks"),
                api("/api/vingrowth/calendar"),
                api("/api/vingrowth/simulate"),
            ]);
            plannerState.tasks = tasks.tasks || [];
            plannerState.calendar = calendar.items || [];
            plannerState.simulations = sims.simulations || [];
            renderPlanner();
            schedulePlannerPoll();
        } catch (error) {
            loaded.planner = false;
            views.planner.innerHTML = '<div class="vgos-alert"><b>Could not load the planner.</b> ' + esc(error.message) + " Click the tab to retry.</div>";
        }
    };

    /* ---------------- Revenue ---------------- */

    const renderRevenue = (revenue, signals) => {
        const view = views.revenue;
        if (!view) return;
        const maxDay = Math.max(1, ...(revenue.byDay || []).map((day) => day.totalUsd));
        const bars = (revenue.byDay || []).length
            ? revenue.byDay
                  .map(
                      (day) =>
                          '<div class="vgos-bar"><span>' + esc(day.dateKey.slice(5)) + '</span><div class="vgos-barfill" style="width:' +
                          Math.max(2, Math.round((day.totalUsd / maxDay) * 100)) + '%"></div><span class="num">' + usd(day.totalUsd) + "</span></div>",
                  )
                  .join("")
            : '<p class="vgos-hint">No Stripe-confirmed sales in this window.</p>';

        const typeRows = (revenue.byType || [])
            .map(
                (bucket) =>
                    "<tr><td>" + esc(bucket.label) + '</td><td class="num">' + esc(bucket.count) + '</td><td class="num">' + usd(bucket.totalUsd) + '</td><td class="num">' + esc(bucket.share) + "%</td></tr>",
            )
            .join("");

        const recentRows = (revenue.recent || [])
            .map(
                (row) =>
                    "<tr><td>" + esc(row.label) + "</td><td>" + esc(fmtDate(row.completedAt)) + '</td><td class="num">' + usd(row.amountUsd) + "</td></tr>",
            )
            .join("");

        const signalRows = (signals || [])
            .map(
                (signal) =>
                    '<li><i class="vgos-dot ' + (signal.severity === "CRITICAL" ? "critical" : signal.severity === "WARNING" ? "warning" : "") + '"></i><span><b>' +
                    esc(signal.title) + "</b>" + (signal.detail ? ", " + esc(signal.detail) : "") +
                    (signal.verified ? "" : " <em>(unverified)</em>") + "</span></li>",
            )
            .join("");

        view.innerHTML =
            '<div class="vgos-revgrid">' +
            "<div>" +
            '<div class="vgos-money" style="margin-bottom:20px">' +
            '<div class="vgos-moneyhead"><strong>' + usd(revenue.totalUsd) + "</strong>" +
            (revenue.changePercent !== null && revenue.changePercent !== undefined
                ? '<span class="vgos-delta ' + (revenue.changePercent >= 0 ? "up" : "down") + '">' + (revenue.changePercent >= 0 ? "+" : "") + esc(revenue.changePercent) + "% vs prior 30d</span>"
                : "") +
            "</div>" +
            '<div class="vgos-moneyrows">' +
            "<div><span>Completed checkouts</span><b>" + esc(revenue.transactionCount) + "</b></div>" +
            "<div><span>Paying customers</span><b>" + esc(revenue.payingCustomers) + "</b></div>" +
            "<div><span>Average order</span><b>" + usd(revenue.averageOrderUsd) + "</b></div>" +
            "<div><span>Lifetime</span><b>" + usd(revenue.lifetime ? revenue.lifetime.totalUsd : 0) + "</b></div>" +
            "</div></div>" +
            (revenue.chargedButUnfulfilledUsd > 0
                ? '<div class="vgos-alert" style="margin-bottom:20px"><b>' + usd(revenue.chargedButUnfulfilledUsd) + " charged but never fulfilled.</b> Stripe took the money but delivery failed. Refund or fulfill manually.</div>"
                : "") +
            '<div class="vgos-revtable"><table><thead><tr><th>Product line</th><th style="text-align:right">Sales</th><th style="text-align:right">Revenue</th><th style="text-align:right">Share</th></tr></thead><tbody>' +
            (typeRows || '<tr><td colspan="4" class="vgos-hint">No sales in window.</td></tr>') +
            "</tbody></table></div>" +
            '<h3 style="margin:24px 0 10px;font-size:1rem">Daily - last 30d</h3>' +
            '<div class="vgos-bars">' + bars + "</div>" +
            "</div>" +
            "<div>" +
            '<h3 style="margin:0 0 10px;font-size:1rem">Recent Stripe transactions</h3>' +
            '<div class="vgos-revtable"><table><thead><tr><th>Type</th><th>Date</th><th style="text-align:right">Amount</th></tr></thead><tbody>' +
            (recentRows || '<tr><td colspan="3" class="vgos-hint">None yet.</td></tr>') +
            "</tbody></table></div>" +
            '<h3 style="margin:24px 0 10px;font-size:1rem">Signals</h3>' +
            (signalRows ? '<ul class="vgos-gaps">' + signalRows + "</ul>" : '<p class="vgos-hint">No signals recorded.</p>') +
            '<div class="vgos-footnote" style="margin-top:24px">Accuracy notes:<ul>' +
            (revenue.caveats || []).map((caveat) => "<li>" + esc(caveat) + "</li>").join("") +
            "</ul></div>" +
            "</div>" +
            "</div>";
    };

    const loadRevenue = async () => {
        renderRevenue(seed.revenue || {}, seed.signals || []);
        try {
            const payload = await api("/api/vingrowth/signals");
            renderRevenue(seed.revenue || {}, payload.signals || []);
        } catch {
            /* seed data already rendered */
        }
    };

    /* ---------------- Tabs & events ---------------- */

    const loaders = {
        boardroom: loadBoardroom,
        decisions: loadDecisions,
        planner: loadPlanner,
        revenue: loadRevenue,
    };

    const showTab = (name) => {
        tabs.forEach((tab) => {
            const active = tab.dataset.vgosTab === name;
            tab.classList.toggle("is-active", active);
            tab.setAttribute("aria-selected", active ? "true" : "false");
        });
        Object.entries(views).forEach(([key, el]) => {
            el.hidden = key !== name;
        });
        if (!loaded[name] && loaders[name]) {
            loaded[name] = true;
            loaders[name]();
        }
        if (name === "boardroom") schedulePoll();
    };

    tabs.forEach((tab) =>
        tab.addEventListener("click", () => showTab(tab.dataset.vgosTab)),
    );

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) schedulePoll();
    });

    root.addEventListener("click", async (event) => {
        const goto = event.target.closest("[data-vgos-goto]");
        if (goto) {
            event.preventDefault();
            decisionsFilter = goto.dataset.category || null;
            showTab(goto.dataset.vgosGoto);
            if (loaded.decisions) renderDecisions();
            return;
        }
        const clearFilter = event.target.closest("[data-vgos-clear-filter]");
        if (clearFilter) {
            event.preventDefault();
            decisionsFilter = null;
            renderDecisions();
            return;
        }
        const open = event.target.closest("[data-vgos-open]");
        if (open) {
            boardState.activeId = open.dataset.vgosOpen;
            renderDeliberationList();
            renderActiveTranscript();
            try {
                const detail = await api("/api/vingrowth/boardroom/" + encodeURIComponent(boardState.activeId));
                const index = boardState.deliberations.findIndex((entry) => entry.id === boardState.activeId);
                if (index >= 0) boardState.deliberations[index] = detail.deliberation;
                renderDeliberationList();
                renderActiveTranscript();
                schedulePoll();
            } catch {
                /* keep list data */
            }
            return;
        }
        const recButton = event.target.closest("[data-vgos-rec]");
        if (recButton) {
            recButton.disabled = true;
            try {
                await api("/api/vingrowth/recommendations", {
                    method: "POST",
                    body: { id: recButton.dataset.vgosRec, status: recButton.dataset.status },
                });
                await loadDecisions();
            } catch (error) {
                recButton.disabled = false;
                void window.VinDialog.alert({
                    title: "Recommendation update failed",
                    body: error.message,
                    tone: "danger",
                });
            }
            return;
        }
        const genBriefing = event.target.closest("[data-vgos-generate-briefing]");
        if (genBriefing) {
            genBriefing.disabled = true;
            genBriefing.textContent = "Composing… the board reads the evidence first (can take a minute)";
            try {
                await api("/api/vingrowth/briefing", { method: "POST", body: {} });
                window.location.reload();
            } catch (error) {
                genBriefing.disabled = false;
                genBriefing.textContent = "Generate today's briefing";
                void window.VinDialog.alert({
                    title: "Briefing failed",
                    body: error.message,
                    tone: "danger",
                });
            }
        }
    });

    root.addEventListener("change", async (event) => {
        const checkbox = event.target.closest("[data-vgos-task]");
        if (!checkbox) return;
        try {
            await api("/api/vingrowth/tasks", {
                method: "POST",
                body: {
                    id: checkbox.dataset.vgosTask,
                    status: checkbox.checked ? "DONE" : "TODO",
                },
            });
            await loadPlanner();
        } catch (error) {
            checkbox.checked = !checkbox.checked;
            void window.VinDialog.alert({
                title: "Task update failed",
                body: error.message,
                tone: "danger",
            });
        }
    });

    root.addEventListener("submit", async (event) => {
        const form = event.target;
        const setStatus = (selector, text) => {
            const el = form.querySelector(selector) || root.querySelector(selector);
            if (el) el.textContent = text;
        };

        if (form.matches("[data-vgos-convene]")) {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(form).entries());
            setStatus("[data-vgos-convene-status]", "Convening the board…");
            try {
                await api("/api/vingrowth/boardroom", { method: "POST", body: data });
                form.reset();
                await loadBoardroom();
            } catch (error) {
                setStatus("[data-vgos-convene-status]", error.message);
            }
            return;
        }
        if (form.matches("[data-vgos-addtask]")) {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(form).entries());
            setStatus("[data-vgos-task-status]", "Saving…");
            try {
                await api("/api/vingrowth/tasks", { method: "POST", body: data });
                await loadPlanner();
            } catch (error) {
                setStatus("[data-vgos-task-status]", error.message);
            }
            return;
        }
        if (form.matches("[data-vgos-addcal]")) {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(form).entries());
            setStatus("[data-vgos-cal-status]", "Saving…");
            try {
                await api("/api/vingrowth/calendar", { method: "POST", body: data });
                await loadPlanner();
            } catch (error) {
                setStatus("[data-vgos-cal-status]", error.message);
            }
            return;
        }
        if (form.matches("[data-vgos-simulate]")) {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(form).entries());
            setStatus("[data-vgos-sim-status]", "Simulating… the engine reads the evidence pack first.");
            try {
                await api("/api/vingrowth/simulate", { method: "POST", body: data });
                await loadPlanner();
            } catch (error) {
                setStatus("[data-vgos-sim-status]", error.message);
            }
        }
    });
})();
