import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadTesterProgramView } from "@/views/testing-program/index";
import { escapeHtml, renderPage } from "@utils/render";
import {
    TESTER_PROGRAM_AGREEMENT_VERSION,
    testerScenarioChoices,
} from "@/services/TesterProgramService";

const scenarioOptions = testerScenarioChoices
    .map(
        (scenario) =>
            `<option value="${scenario.key}">${escapeHtml(scenario.label)}</option>`,
    )
    .join("");

const scenarioRows = testerScenarioChoices
    .map((scenario) => {
        const actions = scenario.premiumAllowed
            ? `<div class="tp-scenario-actions">
                        <button type="button" data-scenario="${scenario.key}" data-premium="false">Free account</button>
                        <button type="button" class="secondary" data-scenario="${scenario.key}" data-premium="true">Premium account</button>
                   </div>`
            : `<div class="tp-scenario-actions">
                        <button type="button" data-scenario="${scenario.key}" data-premium="false">Open public mode</button>
                   </div>`;
        return `<article class="tp-scenario-row">
                        <div>
                            <h3>${escapeHtml(scenario.label)}</h3>
                            <p>${escapeHtml(scenario.description)}</p>
                        </div>
                        ${actions}
                    </article>`;
    })
    .join("");

const testerProgramStyles = `
<style>
    body.tester-program-page {
        background: var(--ds-canvas, oklch(14.5% .012 252));
        color: var(--ds-text, oklch(96% .008 252));
    }
    body.tester-program-page .container {
        width: min(1160px, calc(100% - 40px));
        max-width: none;
        padding: 0 0 64px;
    }
    .tester-program {
        --tp-panel: var(--ds-surface, oklch(20% .015 252));
        --tp-raised: var(--ds-canvas-raised, oklch(17.5% .014 252));
        --tp-border: var(--ds-border, oklch(33% .018 252 / .66));
        --tp-accent: var(--ds-accent, oklch(63% .19 260));
        --tp-muted: var(--ds-text-muted, oklch(77% .012 252));
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif);
        color: var(--ds-text, oklch(96% .008 252));
        width: min(1160px, calc(100% - 40px));
        margin: 0 auto;
    }
    .tp-topbar {
        min-height: 72px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 18px;
        border-bottom: 1px solid var(--tp-border);
    }
    .tp-brand, .tp-status {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: .9rem;
        font-weight: 600;
        letter-spacing: -.01em;
    }
    .tp-mark {
        width: 28px;
        height: 28px;
        display: grid;
        place-items: center;
        border-radius: 8px;
        background: var(--tp-accent);
        color: var(--ds-accent-ink, oklch(98% .005 252));
        font-size: .75rem;
        font-weight: 800;
    }
    .tp-status {
        color: var(--tp-muted);
        font-weight: 500;
    }
    .tp-status::before {
        content: "";
        width: 8px;
        height: 8px;
        border-radius: var(--ds-radius-sm, 3px);
        background: var(--ds-success, oklch(72% .13 162));
    }
    .tp-hero {
        display: grid;
        grid-template-columns: minmax(0, 1.32fr) minmax(270px, .68fr);
        gap: clamp(28px, 6vw, 72px);
        align-items: end;
        padding: clamp(42px, 8vw, 92px) 0 42px;
    }
    .tp-kicker, .tp-section-kicker {
        margin: 0 0 12px;
        color: var(--tp-accent);
        font-size: .76rem;
        font-weight: 700;
        letter-spacing: .08em;
        text-transform: uppercase;
    }
    .tp-hero h1 {
        max-width: 14ch;
        margin: 0;
        font-size: clamp(2.25rem, 5vw, 4.5rem);
        letter-spacing: -.055em;
        line-height: .98;
    }
    .tp-hero p:not(.tp-kicker) {
        max-width: 61ch;
        margin: 20px 0 0;
        color: var(--tp-muted);
        font-size: 1.04rem;
        line-height: 1.65;
    }
    .tp-hero-note {
        padding: 20px;
        border: 1px solid var(--tp-border);
        border-radius: var(--radius-lg, 16px);
        background: color-mix(in oklch, var(--tp-raised) 82%, var(--tp-accent));
    }
    .tp-hero-note strong, .tp-hero-note p { display: block; }
    .tp-hero-note strong { font-size: .94rem; }
    .tp-hero-note p { margin: 8px 0 0; color: var(--tp-muted); line-height: 1.55; font-size: .9rem; }
    .tp-shell {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(250px, .42fr);
        gap: 28px;
        align-items: start;
    }
    .tp-main, .tp-aside { min-width: 0; }
    .tp-panel {
        padding: clamp(22px, 3vw, 34px);
        border: 1px solid var(--tp-border);
        border-radius: var(--radius-lg, 16px);
        background: var(--tp-panel);
        box-shadow: 0 18px 44px color-mix(in oklch, var(--ds-canvas, black) 75%, transparent);
    }
    .tp-panel + .tp-panel, .tp-aside > * + * { margin-top: 22px; }
    .tp-panel h2, .tp-panel h3 { margin: 0; letter-spacing: -.025em; }
    .tp-panel h2 { font-size: 1.35rem; }
    .tp-panel h3 { font-size: .99rem; }
    .tp-intro, .tp-panel > p { color: var(--tp-muted); line-height: 1.6; }
    .tp-intro { margin: 10px 0 0; max-width: 65ch; }
    .tp-rules {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 1px;
        margin: 24px 0;
        overflow: hidden;
        border: 1px solid var(--tp-border);
        border-radius: var(--radius-md, 12px);
        background: var(--tp-border);
    }
    .tp-rules div { padding: 17px; background: var(--tp-raised); }
    .tp-rules strong, .tp-rules span { display: block; }
    .tp-rules strong { font-size: .9rem; }
    .tp-rules span { margin-top: 6px; color: var(--tp-muted); font-size: .86rem; line-height: 1.5; }
    .tp-legal-list { display: grid; gap: 14px; margin: 24px 0 0; }
    .tp-legal-list article { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 12px; }
    .tp-legal-list b { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--tp-raised); color: var(--tp-accent); font-size: .8rem; }
    .tp-legal-list h3 { font-size: .95rem; }
    .tp-legal-list p { margin: 5px 0 0; color: var(--tp-muted); line-height: 1.55; font-size: .91rem; }
    .tp-form { display: grid; gap: 16px; margin-top: 24px; }
    .tp-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .tp-field { display: grid; gap: 7px; }
    .tp-field label, .tp-field > span { color: var(--ds-text, oklch(96% .008 252)); font-size: .86rem; font-weight: 600; }
    .tp-field small { color: var(--tp-muted); line-height: 1.45; }
    .tp-field input, .tp-field select, .tp-field textarea {
        width: 100%;
        box-sizing: border-box;
        border: 1px solid var(--tp-border);
        border-radius: 10px;
        background: var(--tp-raised);
        color: var(--ds-text, oklch(96% .008 252));
        font: inherit;
        line-height: 1.4;
    }
    .tp-field input, .tp-field select { min-height: 42px; padding: 0 12px; }
    .tp-field textarea { min-height: 116px; padding: 11px 12px; resize: vertical; }
    .tp-field input:focus-visible, .tp-field select:focus-visible, .tp-field textarea:focus-visible, .tp-action:focus-visible, .tp-scenario-actions button:focus-visible { outline: 3px solid color-mix(in oklch, var(--tp-accent) 46%, transparent); outline-offset: 2px; }
    .tp-check { display: flex; gap: 10px; align-items: flex-start; color: var(--tp-muted); font-size: .9rem; line-height: 1.5; }
    .tp-check input { width: 16px; height: 16px; margin: 3px 0 0; accent-color: var(--tp-accent); }
    .tp-action, .tp-scenario-actions button {
        min-height: 42px;
        padding: 0 15px;
        border: 1px solid var(--tp-accent);
        border-radius: 10px;
        background: var(--tp-accent);
        color: var(--ds-accent-ink, oklch(98% .005 252));
        font: inherit;
        font-size: .9rem;
        font-weight: 700;
        cursor: pointer;
        transition: transform 180ms cubic-bezier(.16, 1, .3, 1), background 180ms cubic-bezier(.16, 1, .3, 1), border-color 180ms cubic-bezier(.16, 1, .3, 1);
    }
    .tp-action:hover, .tp-scenario-actions button:hover { background: var(--ds-accent-hover, oklch(68% .19 260)); }
    .tp-action:active, .tp-scenario-actions button:active { transform: translateY(1px); }
    .tp-action[disabled], .tp-scenario-actions button[disabled] { cursor: wait; opacity: .65; }
    .tp-scenario-actions button.secondary { border-color: var(--tp-border); background: var(--tp-raised); color: var(--ds-text, oklch(96% .008 252)); }
    .tp-scenario-actions button.secondary:hover { border-color: var(--ds-border-strong, oklch(47% .018 252 / .72)); background: var(--ds-surface-hover, oklch(23% .015 252)); }
    .tp-message { min-height: 1.45em; margin: 0; color: var(--tp-muted); font-size: .9rem; line-height: 1.5; }
    .tp-message.error { color: var(--ds-danger, oklch(70% .15 24)); }
    .tp-message.success { color: var(--ds-success, oklch(72% .13 162)); }
    .tp-scenario-list { margin-top: 22px; border: 1px solid var(--tp-border); border-radius: var(--radius-md, 12px); overflow: hidden; }
    .tp-scenario-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 18px; align-items: center; padding: 18px; background: var(--tp-panel); }
    .tp-scenario-row + .tp-scenario-row { border-top: 1px solid var(--tp-border); }
    .tp-scenario-row p { margin: 5px 0 0; color: var(--tp-muted); font-size: .88rem; line-height: 1.5; }
    .tp-scenario-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .tp-aside h2 { font-size: 1rem; }
    .tp-aside p, .tp-aside li { color: var(--tp-muted); font-size: .9rem; line-height: 1.55; }
    .tp-aside ul { margin: 14px 0 0; padding-left: 19px; }
    .tp-aside li + li { margin-top: 7px; }
    .tp-agreement-record { display: grid; gap: 4px; padding: 16px; border-radius: var(--radius-md, 12px); background: color-mix(in oklch, var(--tp-raised) 82%, var(--ds-success) 8%); }
    .tp-agreement-record b { font-size: .9rem; }
    .tp-agreement-record span { color: var(--tp-muted); font-size: .86rem; line-height: 1.45; }
    .tp-report-head { display: flex; justify-content: space-between; gap: 18px; align-items: baseline; }
    .tp-report-head p { margin: 0; color: var(--tp-muted); font-size: .88rem; }
    @media (max-width: 780px) {
        body.tester-program-page .container { width: min(100% - 28px, 1160px); }
        .tester-program { width: min(100% - 28px, 1160px); }
        .tp-topbar { min-height: 62px; }
        .tp-status { font-size: .78rem; }
        .tp-hero, .tp-shell { grid-template-columns: 1fr; }
        .tp-hero { padding: 42px 0 28px; gap: 24px; }
        .tp-hero h1 { max-width: 12ch; font-size: 2.55rem; }
        .tp-rules, .tp-form-grid { grid-template-columns: 1fr; }
        .tp-scenario-row { grid-template-columns: 1fr; }
        .tp-scenario-actions { justify-content: flex-start; }
    }
    @media (prefers-reduced-motion: reduce) { .tp-action, .tp-scenario-actions button { transition: none; } }
</style>`;

export async function GET(req: Request, res: Response) {
    // The tester-build check and the agreement read live in
    // src/views/testing-program/index.ts.
    const result = await loadTesterProgramView(buildViewContext(req));
    if (result.kind !== "view") {
        return res
            .status(result.kind === "error" ? result.status : 500)
            .send(result.kind === "error" ? result.message : "Unavailable.");
    }
    const { shell } = result.envelope;
    const { agreement } = result.envelope.data;
    const agreementPanel = agreement
        ? `<div class="tp-agreement-record">
                <b>Agreement recorded</b>
                <span>${escapeHtml(agreement.name)} accepted the tester agreement on ${escapeHtml(new Date(agreement.acceptedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }))}.</span>
           </div>`
        : `<section class="tp-panel" id="agreement">
                <p class="tp-section-kicker">Tester agreement</p>
                <h2>Accept the rules, then enter the test environment.</h2>
                <p class="tp-intro">Your agreement is recorded locally on the testing machine. It is used only to connect your reports with the right tester contact.</p>
                <form class="tp-form" id="tp-agreement-form">
                    <div class="tp-form-grid">
                        <div class="tp-field"><label for="tp-name">Name</label><input id="tp-name" name="name" autocomplete="name" required maxlength="100" /></div>
                        <div class="tp-field"><label for="tp-email">Contact email</label><input id="tp-email" name="email" type="email" autocomplete="email" required maxlength="254" /></div>
                    </div>
                    <div class="tp-field"><label for="tp-code">Tester invite code</label><input id="tp-code" name="inviteCode" autocomplete="off" required maxlength="200" /><small>Request this code from the VinDevs testing coordinator.</small></div>
                    <label class="tp-check"><input name="agreed" type="checkbox" value="true" required /><span>I have read and accept the tester agreement. I will use only synthetic test data and report problems responsibly.</span></label>
                    <button class="tp-action" type="submit">Accept and open the program</button>
                    <p class="tp-message" data-message="agreement" aria-live="polite"></p>
                </form>
           </section>`;
    const programPanel = agreement
        ? `<section class="tp-panel" id="scenarios">
                <p class="tp-section-kicker">Scenario launcher</p>
                <h2>Choose the perspective you need.</h2>
                <p class="tp-intro">Every scenario uses an isolated synthetic identity. Staff capabilities and superuser access are unavailable by design.</p>
                <div class="tp-scenario-list">${scenarioRows}</div>
                <p class="tp-message" data-message="scenario" aria-live="polite"></p>
           </section>
           <section class="tp-panel" id="report">
                <div class="tp-report-head"><div><p class="tp-section-kicker">Report desk</p><h2>Capture a useful signal.</h2>
                <p class="tp-intro">Use a bug report for broken behavior, a test note for coverage, and feedback for a product decision or friction point.</p>
                <form class="tp-form" id="tp-report-form">
                    <div class="tp-form-grid">
                        <div class="tp-field"><label for="tp-kind">Report type</label><select id="tp-kind" name="kind"><option value="bug">Bug report</option><option value="feedback">Product feedback</option><option value="test-note">Test note</option><option value="accessibility">Accessibility concern</option><option value="documentation">Documentation correction</option></select></div>
                        <div class="tp-field"><label for="tp-severity">Impact</label><select id="tp-severity" name="severity"><option value="normal">Normal</option><option value="blocker">Blocker</option><option value="high">High</option><option value="low">Low</option></select></div>
                    </div>
                    <div class="tp-form-grid">
                        <div class="tp-field"><label for="tp-scenario">Scenario</label><select id="tp-scenario" name="scenario">${scenarioOptions}</select></div>
                        <div class="tp-field"><label for="tp-url">Page URL</label><input id="tp-url" name="pageUrl" type="url" inputmode="url" placeholder="https://testing-program.vindevs.xyz/..." maxlength="1500" /></div>
                    </div>
                    <div class="tp-field"><label for="tp-title">Short title</label><input id="tp-title" name="title" required maxlength="160" placeholder="What failed or what should change?" /></div>
                    <div class="tp-field"><label for="tp-details">What happened?</label><textarea id="tp-details" name="details" required maxlength="8000" placeholder="Include the behavior, context, and why it matters."></textarea></div>
                    <div class="tp-form-grid">
                        <div class="tp-field"><label for="tp-steps">Steps to reproduce</label><textarea id="tp-steps" name="steps" maxlength="4000" placeholder="1. Open...&#10;2. Select..."></textarea></div>
                        <div class="tp-field"><label for="tp-expected">Expected result</label><textarea id="tp-expected" name="expected" maxlength="2000" placeholder="What should have happened?"></textarea></div>
                    </div>
                    <div class="tp-field"><label for="tp-actual">Actual result</label><textarea id="tp-actual" name="actual" maxlength="2000" placeholder="What happened instead?"></textarea></div>
                    <button class="tp-action" type="submit">Submit report</button>
                    <p class="tp-message" data-message="report" aria-live="polite"></p>
                </form>
           </section>`
        : "";
    const body = `${testerProgramStyles}
        <div class="tester-program">
            <header class="tp-topbar">
                <a class="tp-brand" href="/testing-program" aria-label="VinDevs tester program"><span class="tp-mark">VD</span><span>VinDevs Tester Program</span></a>
                <span class="tp-status">Sandbox environment</span>
            </header>
            <section class="tp-hero" aria-labelledby="tp-title">
                <div><p class="tp-kicker">Structured product testing</p><h1 id="tp-title">Test real flows without elevated access.</h1><p>Exercise buyer, creator, dual-role, visitor, and premium states. Record clear feedback while keeping the live product and its people out of scope.</p></div>
                <aside class="tp-hero-note"><strong>Scope guarantee</strong><p>All scenarios are synthetic. This program does not provide staff permissions, superuser tools, live billing, or production records.</p></aside>
            </section>
            <div class="tp-shell">
                <main class="tp-main">
                    <section class="tp-panel" id="agreement-terms">
                        <p class="tp-section-kicker">Terms and conditions</p>
                        <h2>Tester agreement</h2>
                        <p class="tp-intro">By entering the program, you agree to the following conditions for version ${escapeHtml(TESTER_PROGRAM_AGREEMENT_VERSION)}.</p>
                        <div class="tp-rules">
                            <div><strong>Use test data only</strong><span>Never enter personal, payment, client, or confidential production data.</span></div>
                            <div><strong>Keep access private</strong><span>Do not share the invite code, test accounts, screenshots, or unpublished behavior outside the testing group.</span></div>
                            <div><strong>Test within scope</strong><span>Use normal product paths. Do not probe infrastructure, attempt privilege escalation, automate attacks, or stress the service.</span></div>
                            <div><strong>Report responsibly</strong><span>Document the issue here. Stop if you encounter a security concern or data exposure and avoid further access.</span></div>
                        </div>
                        <div class="tp-legal-list">
                            <article><b>1</b><div><h3>Purpose and eligibility</h3><p>This is a pre-release sandbox for approved testers. Participation is voluntary, does not create employment, and may be revoked at any time.</p></div></article>
                            <article><b>2</b><div><h3>Confidentiality</h3><p>Features, screenshots, test outcomes, and program materials are confidential until VinDevs publishes them. Do not publicly share or use them for competitive analysis.</p></div></article>
                            <article><b>3</b><div><h3>Security and safety</h3><p>Do not attempt to access another tester, staff space, superuser route, production system, or any information not presented by the selected scenario. Report suspected exposure immediately.</p></div></article>
                            <article><b>4</b><div><h3>Feedback license</h3><p>You may submit feedback voluntarily. VinDevs may use, reproduce, and improve the product from that feedback without compensation or an obligation to implement it.</p></div></article>
                            <article><b>5</b><div><h3>Availability and changes</h3><p>The sandbox may change, reset, or go offline without notice. Test data can be removed at any time and should not be treated as a backup or a real transaction record.</p></div></article>
                        </div>
                    </section>
                    ${agreementPanel}
                    ${programPanel}
                </main>
                <aside class="tp-aside">
                    <section class="tp-panel"><h2>Before you begin</h2><ul><li>Start with one scenario and one task.</li><li>Use a current browser and record the page URL.</li><li>Capture expected versus actual behavior.</li><li>Do not include private data in reports or screenshots.</li></ul></section>
                    <section class="tp-panel"><h2>What to look for</h2><ul><li>Broken permissions or state changes.</li><li>Buyer and creator flow friction.</li><li>Premium gating that is unclear or incorrect.</li><li>Accessibility, mobile, copy, and recovery gaps.</li></ul></section>
                    ${agreement ? `<section class="tp-panel"><h2>Tester status</h2>${agreementPanel}</section>` : `<section class="tp-panel"><h2>Need access?</h2><p>Ask the testing coordinator for an invite code. The code is required with your agreement and is not a production credential.</p></section>`}
                </aside>
            </div>
        </div>
        <script>
            (() => {
                const message = (target, text, tone) => {
                    const node = document.querySelector('[data-message="' + target + '"]');
                    if (!node) return;
                    node.textContent = text || '';
                    node.className = 'tp-message' + (tone ? ' ' + tone : '');
                };
                const submitJson = async (url, payload) => {
                    const response = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok || !data.success) throw new Error(data.error || 'Request failed.');
                    return data;
                };
                const agreementForm = document.getElementById('tp-agreement-form');
                agreementForm?.addEventListener('submit', async (event) => {
                    event.preventDefault();
                    const submit = agreementForm.querySelector('button[type="submit"]');
                    submit.disabled = true;
                    message('agreement', 'Recording your agreement...');
                    try {
                        await submitJson('/api/testing-program/agreement', Object.fromEntries(new FormData(agreementForm)));
                        window.location.reload();
                    } catch (error) {
                        message('agreement', error instanceof Error ? error.message : 'Unable to record the agreement.', 'error');
                        submit.disabled = false;
                    }
                });
                const launch = async (profile, premium, button) => {
                    button.disabled = true;
                    message('scenario', 'Preparing the selected test account...');
                    try {
                        const data = await submitJson('/api/testing-program/launch', { profile, premium });
                        window.location.assign(data.redirectTo);
                    } catch (error) {
                        message('scenario', error instanceof Error ? error.message : 'Unable to launch the scenario.', 'error');
                        button.disabled = false;
                    }
                };
                document.querySelectorAll('[data-scenario]').forEach((button) => button.addEventListener('click', () => launch(button.dataset.scenario, button.dataset.premium === 'true', button)));
                const reportForm = document.getElementById('tp-report-form');
                reportForm?.addEventListener('submit', async (event) => {
                    event.preventDefault();
                    const submit = reportForm.querySelector('button[type="submit"]');
                    submit.disabled = true;
                    message('report', 'Submitting your report...');
                    try {
                        const data = await submitJson('/api/testing-program/report', Object.fromEntries(new FormData(reportForm)));
                        reportForm.reset();
                        message('report', 'Report ' + data.report.id + ' was saved. Thank you.', 'success');
                    } catch (error) {
                        message('report', error instanceof Error ? error.message : 'Unable to submit the report.', 'error');
                    } finally {
                        submit.disabled = false;
                    }
                });
            })();
        </script>`;
    return res.type("html").send(renderPage({ ...shell, body }));
}
