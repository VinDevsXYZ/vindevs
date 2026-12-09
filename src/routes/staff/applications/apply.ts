import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderHero,
    renderPage,
} from "@utils/render";
import { HIRING_STAFF_DEPARTMENT_DEFINITIONS } from "@/services/StaffService/definitions";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffApply } from "@/views/staff/applications/apply";
import { getStaffDepartmentIcon } from "@/utils/staffDepartmentIcons";
import {
    CAREERS_DEPARTMENT_THEMES,
    careersMastheadStyles,
    getCareersTheme,
    renderCareersMasthead,
} from "./_careers";

const serializeJsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

// Accent variables per department, generated from the shared palette so the
// picker can restyle the whole shell by flipping data-department.
const departmentAccentCss = HIRING_STAFF_DEPARTMENT_DEFINITIONS.map((dept) => {
    const theme = CAREERS_DEPARTMENT_THEMES[dept.key];
    return `.staff-apply-shell[data-department="${dept.key}"] {
            --dept-accent: ${theme.accent};
            --dept-deep: ${theme.deep};
            --dept-soft: ${theme.soft};
            --dept-gradient: ${theme.gradient};
        }`;
}).join("\n");

const applyStyles = `
    <style>
        ${careersMastheadStyles}
        .careers-app {
            min-height: 100vh;
            min-height: 100dvh;
            display: flex;
            flex-direction: column;
        }
        .careers-apply-wrap {
            width: 100%;
            padding: clamp(18px, 4vw, 40px) clamp(12px, 3vw, 32px) 60px;
        }
        .staff-apply-shell {
            --dept-accent: #9aa6c4;
            --dept-deep: #45507a;
            --dept-soft: rgba(154, 166, 196, 0.12);
            --dept-gradient: linear-gradient(135deg, #6c7aa8, #3c4568);
            width: min(1240px, 100%);
            margin: 0 auto;
            display: grid;
            grid-template-columns: minmax(280px, 350px) minmax(0, 1fr);
            overflow: hidden;
            border: 1px solid oklch(80% 0.015 252 / 0.16);
            border-radius: 20px;
            background: oklch(18% 0.015 252);
            box-shadow: 0 1px 0 oklch(100% 0 0 / 0.04),
                0 30px 70px oklch(8% 0.02 252 / 0.45);
        }
        ${departmentAccentCss}

        /* ---- Department rail: the accent carries this panel ---- */
        .apply-context {
            position: relative;
            display: flex;
            flex-direction: column;
            gap: 28px;
            padding: clamp(24px, 3vw, 34px);
            overflow: hidden;
            border-right: 1px solid oklch(80% 0.015 252 / 0.12);
            background:
                radial-gradient(120% 90% at 0% 0%, color-mix(in srgb, var(--dept-deep) 52%, transparent), transparent 62%),
                oklch(14% 0.014 252);
            color: oklch(96% 0.005 252);
        }
        .apply-context__top {
            display: grid;
            gap: 20px;
        }
        .apply-context__back {
            justify-self: start;
            display: inline-flex;
            align-items: center;
            gap: 7px;
            color: oklch(88% 0.008 252 / 0.75);
            font-size: 0.8rem;
            font-weight: 600;
            text-decoration: none;
            transition: color 160ms ease;
        }
        .apply-context__back:hover {
            color: oklch(97% 0.004 252);
        }
        .apply-brand-lockup {
            display: grid;
            gap: 14px;
        }
        .application-logo {
            width: 52px;
            height: 52px;
            display: grid;
            place-items: center;
            border-radius: 16px;
            background: var(--dept-gradient);
            color: oklch(99% 0 0);
            font: 900 0.9rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.02em;
            box-shadow:
                inset 0 1px 0 oklch(100% 0 0 / 0.25),
                0 12px 26px oklch(10% 0.02 252 / 0.4);
        }
        /* Department artwork is colored line-art; on the gradient tile it
           flips to white for contrast. */
        .application-logo img {
            width: 32px;
            height: 32px;
            object-fit: contain;
            filter: brightness(0) invert(1);
        }
        .apply-context__eyebrow {
            color: var(--dept-accent);
            font: 800 0.68rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.14em;
            text-transform: uppercase;
        }
        .apply-context h2 {
            margin: 6px 0 0;
            max-width: 12ch;
            color: oklch(97% 0.004 252);
            font-size: clamp(1.8rem, 3vw, 2.5rem);
            line-height: 1.04;
            letter-spacing: -0.04em;
            text-wrap: balance;
        }
        .apply-context > .apply-context__top p {
            margin: 0;
            max-width: 36ch;
            color: oklch(85% 0.01 252 / 0.85);
            font-size: 0.88rem;
            line-height: 1.65;
        }
        .apply-context__footer {
            margin-top: auto;
            display: grid;
            gap: 18px;
        }
        .apply-process-list {
            display: grid;
            gap: 12px;
            margin: 0;
            padding: 0;
            list-style: none;
        }
        .apply-process-list li {
            display: grid;
            grid-template-columns: 30px minmax(0, 1fr);
            gap: 12px;
            align-items: start;
            color: oklch(86% 0.01 252 / 0.85);
            font-size: 0.82rem;
            line-height: 1.5;
        }
        .apply-process-list b {
            width: 30px;
            height: 30px;
            display: grid;
            place-items: center;
            border-radius: 10px;
            border: 1px solid color-mix(in srgb, var(--dept-accent) 45%, transparent);
            background: var(--dept-soft);
            color: var(--dept-accent);
            font: 800 0.74rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .apply-context__meta {
            display: grid;
            gap: 9px;
            padding-top: 18px;
            border-top: 1px solid oklch(80% 0.015 252 / 0.16);
            font-size: 0.78rem;
            color: oklch(80% 0.01 252 / 0.72);
        }
        .apply-context__meta strong {
            color: oklch(94% 0.006 252);
            font-weight: 600;
        }

        /* ---- Form workspace ---- */
        .apply-workspace {
            min-width: 0;
            display: grid;
            grid-template-rows: auto 1fr auto;
            background: oklch(18.5% 0.015 252);
        }
        .apply-workspace__top {
            display: grid;
            grid-template-columns: minmax(0, 1fr) minmax(210px, 0.55fr);
            gap: 20px;
            align-items: end;
            padding: 18px clamp(22px, 4vw, 44px);
            border-bottom: 1px solid oklch(80% 0.015 252 / 0.12);
            background: oklch(16% 0.014 252 / 0.85);
        }
        .apply-progress {
            display: grid;
            gap: 9px;
        }
        .apply-progress__copy {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            color: oklch(77% 0.012 252);
            font: 700 0.68rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.08em;
            text-transform: uppercase;
        }
        .apply-progress__track {
            height: 4px;
            border-radius: var(--ds-radius-sm, 3px);
            overflow: hidden;
            background: oklch(80% 0.015 252 / 0.16);
        }
        .apply-progress__track span {
            display: block;
            width: 0;
            height: 100%;
            border-radius: var(--ds-radius-sm, 3px);
            background: var(--dept-accent);
            transition: width 240ms ease;
        }
        .apply-department-picker {
            display: grid;
            gap: 6px;
            color: oklch(77% 0.012 252);
            font: 700 0.66rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.08em;
            text-transform: uppercase;
        }
        .apply-form {
            min-width: 0;
            padding: clamp(26px, 4vw, 42px) clamp(22px, 4vw, 44px) 36px;
        }
        .apply-page-intro {
            margin-bottom: 28px;
        }
        .apply-page-intro span {
            color: var(--dept-accent);
            font: 800 0.68rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.12em;
            text-transform: uppercase;
        }
        .apply-page-intro h3 {
            margin: 10px 0 8px;
            max-width: 24ch;
            color: oklch(97% 0.004 252);
            font-size: clamp(1.5rem, 3vw, 2.1rem);
            line-height: 1.1;
            letter-spacing: -0.035em;
            text-wrap: balance;
        }
        .apply-page-intro p {
            margin: 0;
            max-width: 62ch;
            color: oklch(80% 0.01 252);
            font-size: 0.88rem;
            line-height: 1.6;
        }
        .apply-announcement {
            display: grid;
            gap: 6px;
            margin: 0 0 26px;
            padding: 15px 18px;
            border: 1px solid color-mix(in srgb, var(--dept-accent) 32%, transparent);
            border-radius: 12px;
            background: var(--dept-soft);
        }
        .apply-announcement strong {
            color: oklch(96% 0.005 252);
            font-size: 0.92rem;
        }
        .apply-announcement p {
            margin: 0;
            max-width: 66ch;
            color: oklch(84% 0.01 252);
            font-size: 0.84rem;
            line-height: 1.55;
        }
        #staff-apply-questions {
            display: grid;
            gap: 24px;
            max-width: 720px;
        }
        .apply-question {
            display: grid;
            gap: 8px;
            animation: apply-question-enter 240ms ease both;
        }
        @keyframes apply-question-enter {
            from { opacity: 0; transform: translateY(5px); }
            to { opacity: 1; transform: translateY(0); }
        }
        .apply-question label {
            color: oklch(94% 0.006 252);
            font-size: 0.93rem;
            font-weight: 600;
            line-height: 1.4;
        }
        .apply-question .subtle {
            margin: -3px 0 2px;
            color: oklch(74% 0.012 252);
            font-size: 0.79rem;
            line-height: 1.5;
        }
        .apply-question input,
        .apply-question textarea,
        .apply-question select {
            width: 100%;
            border: 1px solid oklch(80% 0.015 252 / 0.2);
            border-radius: 12px;
            background: oklch(14.5% 0.013 252);
            color: oklch(95% 0.005 252);
            padding: 12px 14px;
            font: inherit;
            line-height: 1.5;
            outline: none;
            transition: border-color 160ms ease, box-shadow 160ms ease;
        }
        .apply-question input::placeholder,
        .apply-question textarea::placeholder {
            color: oklch(62% 0.012 252);
        }
        .apply-question textarea {
            min-height: 120px;
            resize: vertical;
        }
        .apply-question input:focus,
        .apply-question textarea:focus,
        .apply-question select:focus {
            border-color: var(--dept-accent);
            box-shadow: 0 0 0 3px color-mix(in srgb, var(--dept-accent) 22%, transparent);
        }
        .apply-question.is-invalid input,
        .apply-question.is-invalid textarea,
        .apply-question.is-invalid select {
            border-color: oklch(70% 0.15 24);
        }
        .apply-question__error {
            color: oklch(78% 0.13 24);
            font-size: 0.76rem;
        }
        .apply-form-actions {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 14px;
            padding: 16px clamp(22px, 4vw, 44px) 20px;
            border-top: 1px solid oklch(80% 0.015 252 / 0.12);
            background: oklch(16% 0.014 252 / 0.85);
        }
        .apply-form-actions .subtle {
            color: oklch(72% 0.012 252);
            font-size: 0.78rem;
        }
        .apply-form-actions > div {
            display: flex;
            gap: 10px;
        }
        .staff-apply-shell .apply-button,
        .staff-apply-shell .ghost-button {
            min-height: 42px;
            border-radius: 12px;
            padding: 10px 18px;
        }
        .careers-app .staff-apply-shell .apply-button {
            background: linear-gradient(180deg,
                color-mix(in srgb, var(--dept-accent) 32%, var(--dept-deep)),
                var(--dept-deep));
            border: 1px solid color-mix(in srgb, var(--dept-accent) 55%, transparent);
            color: oklch(99% 0 0);
            box-shadow: 0 10px 26px color-mix(in srgb, var(--dept-deep) 42%, transparent);
        }
        .apply-status {
            margin: 0;
            color: oklch(76% 0.012 252);
            font-size: 0.8rem;
        }
        @media (max-width: 860px) {
            .staff-apply-shell {
                grid-template-columns: 1fr;
            }
            .apply-context {
                border-right: 0;
                border-bottom: 1px solid oklch(80% 0.015 252 / 0.12);
                gap: 18px;
            }
            .apply-context h2 {
                max-width: 18ch;
            }
            .apply-context__footer {
                display: none;
            }
            .apply-workspace__top {
                grid-template-columns: 1fr;
                align-items: stretch;
            }
        }
        @media (max-width: 560px) {
            .apply-form-actions,
            .apply-form-actions > div {
                display: grid;
                grid-template-columns: 1fr;
                align-items: stretch;
            }
            .apply-form-actions button {
                width: 100%;
            }
        }
        @media (max-width: 640px) {
            /* Keep the iOS keyboard from zooming the page on focus. */
            .apply-question input,
            .apply-question textarea,
            .apply-question select {
                font-size: 16px;
            }
        }
        @media (pointer: coarse) {
            .staff-apply-shell .apply-button,
            .staff-apply-shell .ghost-button {
                min-height: 44px;
            }
            .apply-context__back {
                min-height: 44px;
            }
        }
    </style>
`;

export async function GET(req: Request, res: Response) {
    const result = await loadStaffApply(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data } = result.envelope;

    if (data.state === "sign_in") {
        return res.status(401).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Staff applications",
                    title: "Sign in to apply",
                    description:
                        "Log in with your Discord account to submit a staff application.",
                    actions: [
                        renderButton({
                            label: "Sign in",
                            href: "/login/start",
                            tone: "primary",
                        }),
                    ],
                }),
            }),
        );
    }

    if (data.state === "no_servers") {
        return res.send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Staff applications",
                    title: "No servers configured",
                    description:
                        "Staff applications are not configured yet. Please check back later.",
                }),
            }),
        );
    }

    if (data.state === "no_departments") {
        return res.send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Staff applications",
                    title: "No open departments",
                    description:
                        "There are no active staff application forms for this guild right now. Please check back later.",
                }),
            }),
        );
    }

    const { currentGuild, selectedDepartment, selectedDepartmentLabel, memberGuilds, departmentLabels } = data;
    const selectedTheme = getCareersTheme(selectedDepartment);

    // The selected attribute matters: the custom dropdown (data-select-panel)
    // renders its trigger from the select's initial state, so without it the
    // picker displays the alphabetically-first department instead of the one
    // this page is actually applying to.
    const departmentOptions = data.departmentOptions
        .map(({ departmentKey, label }) => {
            const isSelected = departmentKey === selectedDepartment;
            return `<option value="${escapeHtml(departmentKey)}"${
                isSelected ? " selected" : ""
            }>${escapeHtml(label)}</option>`;
        })
        .join("");

    const seedPayload = serializeJsonForScript({
        defaultDepartment: selectedDepartment,
        guildId: currentGuild.id,
        guildName: currentGuild.slug,
        departmentLabels,
        departmentMonograms: Object.fromEntries(
            HIRING_STAFF_DEPARTMENT_DEFINITIONS.map((dept) => [
                dept.key,
                CAREERS_DEPARTMENT_THEMES[dept.key].monogram,
            ]),
        ),
        departmentIcons: Object.fromEntries(
            HIRING_STAFF_DEPARTMENT_DEFINITIONS.flatMap((dept) => {
                const icon = getStaffDepartmentIcon(dept.key);
                return icon ? [[dept.key, icon]] : [];
            }),
        ),
        memberGuilds,
    });

    const body = `
        ${applyStyles}
        <div class="careers-app">
        ${renderCareersMasthead({
            context: `Apply - ${currentGuild.slug}`,
            links: [
                {
                    label: "All roles",
                    href: `/staff/apps?guild=${encodeURIComponent(currentGuild.id)}`,
                },
                { label: "My applications", href: "/profile/applications" },
            ],
        })}
        <div class="careers-apply-wrap">
        <section class="staff-apply-shell" data-department="${escapeHtml(
            selectedDepartment,
        )}">
            <aside class="apply-context">
                <div class="apply-context__top">
                    <a class="apply-context__back" href="/staff/apps?guild=${encodeURIComponent(
                        currentGuild.id,
                    )}">← All open roles</a>
                    <div class="apply-brand-lockup">
                        <span class="application-logo" data-apply-monogram aria-hidden="true">${(() => {
                            const icon =
                                getStaffDepartmentIcon(selectedDepartment);
                            return icon
                                ? `<img src="${icon}" alt="" />`
                                : escapeHtml(selectedTheme.monogram);
                        })()}</span>
                        <div>
                            <span class="apply-context__eyebrow">Staff application</span>
                            <h2 data-apply-context-title>${escapeHtml(selectedDepartmentLabel)}</h2>
                        </div>
                    </div>
                    <p>Applying to ${escapeHtml(
                        currentGuild.slug,
                    )}. Your answers go to department reviewers together with the account you signed in with.</p>
                </div>
                <div class="apply-context__footer">
                    <ul class="apply-process-list" aria-label="Application process">
                        <li><b>1</b><span>Pick the department that matches the work you want to do.</span></li>
                        <li><b>2</b><span>Answer every required prompt with reviewable detail and links.</span></li>
                        <li><b>3</b><span>Submit once. Reviewers contact you when a decision is ready.</span></li>
                    </ul>
                    <div class="apply-context__meta">
                        <span><strong>Server</strong> ${escapeHtml(currentGuild.slug)}</span>
                        <span><strong>Reviewed by</strong> Department leaders</span>
                    </div>
                </div>
            </aside>
            <div class="apply-workspace">
                <div class="apply-workspace__top">
                    <div class="apply-progress" aria-label="Application progress">
                        <div class="apply-progress__copy">
                            <span data-apply-progress-label>Loading form</span>
                            <span data-apply-progress-count>0 questions</span>
                        </div>
                        <div class="apply-progress__track"><span data-apply-progress-bar></span></div>
                    </div>
                    <label class="apply-department-picker">
                        Department
                        <select id="staff-apply-department" data-select-panel>
                            ${departmentOptions}
                        </select>
                    </label>
                </div>
                <form id="staff-apply-form">
                    <div class="apply-form">
                        <div class="apply-page-intro">
                            <span>Now hiring</span>
                            <h3 data-apply-form-title>${escapeHtml(
                                selectedDepartmentLabel,
                            )}</h3>
                            <p data-apply-form-description>Loading the current application form.</p>
                        </div>
                        <div class="apply-announcement" data-apply-announcement hidden>
                            <strong data-apply-announcement-title></strong>
                            <p data-apply-announcement-message></p>
                        </div>
                        <div id="staff-apply-questions"></div>
                        <p class="form-status apply-status" id="staff-apply-status" style="display:none;"></p>
                    </div>
                    <div class="apply-form-actions">
                        <span class="subtle">Applications are reviewed by department leaders.</span>
                        <div>
                            <a class="ghost-button" href="/staff/apps?guild=${encodeURIComponent(
                                currentGuild.id,
                            )}">All open roles</a>
                            <button class="apply-button" type="submit">Submit application</button>
                        </div>
                    </div>
                </form>
            </div>
        </section>
        </div>
        </div>
        <script type="application/json" id="staff-apply-seed">${seedPayload}</script>
        <script defer src="/ux/staff-apply.js?v=20260811-manifesto-c"></script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
