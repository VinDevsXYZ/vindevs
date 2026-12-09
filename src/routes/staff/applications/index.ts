import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderHero,
    renderPage,
} from "@utils/render";
import {
    resolveSessionFromRequest,
    buildSessionUser,
} from "@/services/AuthService/sessionStore";
import {
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";
import { STREAMLINE_ICONS } from "@/utils/streamlineIcons";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffApplicationsView } from "@/views/staff/applications";
import type { StaffApplicationDepartment } from "@contracts/staff-applications";

// The four gates, the two access snapshots and the pipeline counts live in
// src/views/staff/applications/index.ts.
import {
    fetchServerDirectory,
    getMainServerSeeds,
} from "@/services/ServerDirectoryService";
import {
    CAREERS_DEPARTMENT_THEMES,
    careersMastheadStyles,
    renderCareersMasthead,
} from "./_careers";

const serializeJsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

const applicationStyles = `
    <style>
        ${careersMastheadStyles}
        .careers-app {
            min-height: 100vh;
            min-height: 100dvh;
            display: flex;
            flex-direction: column;
        }
        .careers-ats-wrap {
            width: min(1400px, 100%);
            margin: 0 auto;
            padding: clamp(16px, 3vw, 30px) clamp(12px, 3vw, 32px) 56px;
        }
        .staff-apps-panel {
            --careers-accent: #7e9cff;
        }
        .staff-apps-panel .section-block {
            border: 1px solid oklch(80% 0.015 252 / 0.14);
        }
        .staff-apps-panel .staff-panel__intro p {
            max-width: 520px;
        }
        .staff-apps-panel .staff-panel__stats {
            min-width: min(340px, 100%);
        }
        .staff-apps-panel .staff-centers__content {
            padding-right: 0;
        }

        /* ---- Pipeline toolbar ---- */
        .applications-toolbar {
            display: grid;
            grid-template-columns: repeat(2, minmax(190px, 1fr)) minmax(0, 1.4fr);
            gap: 14px;
            align-items: end;
            padding: clamp(14px, 2vw, 18px);
            border-radius: 12px;
            border: 1px solid oklch(80% 0.015 252 / 0.16);
            background: oklch(17% 0.014 252 / 0.85);
        }
        .applications-toolbar .form-label {
            min-width: 0;
        }
        .applications-summary {
            color: oklch(80% 0.01 252);
            font-size: 0.86rem;
            min-height: 1.2em;
            align-self: center;
            justify-self: end;
            text-align: right;
        }

        /* ---- Board ---- */
        .ats-board {
            display: grid;
            grid-template-columns: repeat(5, minmax(216px, 1fr));
            gap: 12px;
            margin-top: 16px;
            overflow-x: auto;
            padding-bottom: 6px;
        }
        .ats-column {
            display: grid;
            gap: 10px;
            align-content: start;
            min-width: 0;
            padding: 12px;
            border-radius: 12px;
            border: 1px solid oklch(80% 0.015 252 / 0.12);
            background: oklch(15.5% 0.014 252 / 0.75);
        }
        .ats-column__head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding-bottom: 9px;
            border-bottom: 1px solid oklch(80% 0.015 252 / 0.12);
        }
        .ats-column__head strong {
            font-size: 0.76rem;
            letter-spacing: 0.1em;
            text-transform: uppercase;
            color: oklch(80% 0.01 252);
        }
        .ats-column__count {
            display: grid;
            place-items: center;
            min-width: 24px;
            height: 24px;
            padding: 0 7px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid oklch(85% 0.018 252 / 0.2);
            background: oklch(100% 0 0 / 0.04);
            font: 700 0.72rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            color: oklch(86% 0.008 252);
        }
        .ats-column[data-column="review"] .ats-column__head strong { color: var(--careers-accent); }
        .ats-column[data-column="interview"] .ats-column__head strong { color: oklch(80% 0.13 80); }
        .ats-column[data-column="decided"] .ats-column__head strong { color: oklch(72% 0.13 162); }
        .ats-column[data-column="withdrawn"] .ats-column__head strong { color: oklch(62% 0.012 252); }
        .ats-card {
            display: grid;
            gap: 8px;
            width: 100%;
            padding: 12px 13px;
            border: 1px solid oklch(80% 0.015 252 / 0.16);
            border-radius: 12px;
            background: oklch(18.5% 0.015 252);
            color: inherit;
            text-align: left;
            cursor: pointer;
            transition: transform 160ms ease, border-color 160ms ease;
        }
        .ats-card:hover {
            transform: translateY(-1px);
            border-color: color-mix(in srgb, var(--careers-accent) 55%, transparent);
        }
        .ats-card[data-status="Approved"] { border-color: oklch(72% 0.13 162 / 0.4); }
        .ats-card[data-status="Denied"] { border-color: oklch(70% 0.15 24 / 0.4); }
        .ats-card[data-status="Withdrawn"] { opacity: 0.7; }
        .ats-card__id {
            display: flex;
            align-items: center;
            gap: 8px;
            font: 650 0.8rem/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
            color: oklch(94% 0.006 252);
            overflow-wrap: anywhere;
        }
        .ats-card__id::before {
            content: "";
            flex: 0 0 auto;
            width: 8px;
            height: 8px;
            border-radius: var(--ds-radius-sm, 3px);
            background: var(--careers-accent);
        }
        .ats-card[data-status="Approved"] .ats-card__id::before { background: oklch(72% 0.13 162); }
        .ats-card[data-status="Denied"] .ats-card__id::before { background: oklch(70% 0.15 24); }
        .ats-card[data-status="Withdrawn"] .ats-card__id::before { background: oklch(62% 0.012 252); }
        .ats-card__meta {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            align-items: center;
            font-size: 0.72rem;
            color: oklch(74% 0.012 252);
        }
        .ats-chip {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            padding: 2px 8px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid oklch(85% 0.018 252 / 0.2);
            background: oklch(100% 0 0 / 0.035);
            font-size: 0.68rem;
        }
        .ats-chip--claimed {
            border-color: color-mix(in srgb, var(--careers-accent) 45%, transparent);
            color: var(--careers-accent);
        }
        .ats-chip--approved { border-color: oklch(72% 0.13 162 / 0.5); color: oklch(78% 0.13 162); }
        .ats-chip--denied { border-color: oklch(70% 0.15 24 / 0.5); color: oklch(78% 0.13 24); }
        .ats-column__empty {
            padding: 16px 10px;
            border: 1px dashed oklch(80% 0.015 252 / 0.22);
            border-radius: 10px;
            color: oklch(64% 0.012 252);
            font-size: 0.76rem;
            text-align: center;
        }
        .ats-board-empty {
            grid-column: 1 / -1;
            display: grid;
            gap: 8px;
            padding: clamp(22px, 4vw, 34px);
            border-radius: 12px;
            border: 1px dashed oklch(80% 0.015 252 / 0.25);
            background: oklch(16% 0.014 252 / 0.55);
        }

        /* ---- Review drawer ---- */
        .ats-drawer {
            position: fixed;
            inset: 0;
            z-index: 90;
            display: flex;
            justify-content: flex-end;
        }
        .ats-drawer[hidden] {
            display: none;
        }
        .ats-drawer__scrim {
            position: absolute;
            inset: 0;
            background: oklch(5% 0.01 252 / 0.6);
            backdrop-filter: blur(2px);
        }
        .ats-drawer__panel {
            position: relative;
            width: min(560px, 100%);
            height: 100%;
            display: flex;
            flex-direction: column;
            border-left: 1px solid oklch(80% 0.015 252 / 0.16);
            background: oklch(15% 0.014 252);
            box-shadow: -28px 0 70px oklch(5% 0.012 252 / 0.6);
            animation: ats-drawer-enter 220ms ease both;
        }
        @keyframes ats-drawer-enter {
            from { transform: translateX(24px); opacity: 0; }
            to { transform: translateX(0); opacity: 1; }
        }
        .ats-drawer__head {
            display: flex;
            justify-content: space-between;
            gap: 14px;
            align-items: start;
            padding: 18px 20px 14px;
            border-bottom: 1px solid oklch(80% 0.015 252 / 0.14);
            background:
                radial-gradient(circle at 8% 0%, color-mix(in srgb, var(--careers-accent) 14%, transparent), transparent 40%),
                oklch(14% 0.013 252);
        }
        .ats-drawer__eyebrow {
            color: var(--careers-accent);
            font: 800 0.66rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.12em;
            text-transform: uppercase;
        }
        .ats-drawer__head h3 {
            margin: 6px 0 4px;
            color: oklch(96% 0.005 252);
            font-size: 1.15rem;
            letter-spacing: -0.02em;
            overflow-wrap: anywhere;
        }
        .ats-drawer__meta {
            margin: 0;
            color: oklch(72% 0.012 252);
            font-size: 0.78rem;
        }
        .ats-drawer__close {
            flex: 0 0 auto;
            width: 34px;
            height: 34px;
            display: grid;
            place-items: center;
            border: 1px solid oklch(85% 0.018 252 / 0.22);
            border-radius: 10px;
            background: oklch(100% 0 0 / 0.03);
            color: oklch(86% 0.008 252);
            font-size: 1rem;
            cursor: pointer;
        }
        .ats-drawer__close:hover {
            border-color: oklch(85% 0.018 252 / 0.45);
            color: oklch(98% 0 0);
        }
        .ats-drawer__controls {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            align-items: center;
            padding: 12px 20px;
            border-bottom: 1px solid oklch(80% 0.015 252 / 0.12);
            background: oklch(16% 0.014 252 / 0.9);
        }
        .ats-drawer__controls .form-label {
            margin: 0;
            font-size: 0.72rem;
        }
        .ats-drawer__controls select {
            min-height: 36px;
        }
        .ats-drawer__controls .apply-button,
        .ats-drawer__controls .ghost-button,
        .ats-drawer__controls .button {
            min-height: 36px;
            border-radius: 10px;
            padding: 7px 13px;
            font-size: 0.8rem;
        }
        .ats-deny-panel {
            width: 100%;
            display: grid;
            gap: 8px;
            padding: 10px 20px 4px;
        }
        .ats-drawer__body {
            flex: 1;
            overflow-y: auto;
            padding: 16px 20px 26px;
            display: grid;
            gap: 20px;
            align-content: start;
        }
        .ats-drawer__body h4 {
            margin: 0 0 8px;
            font-size: 0.74rem;
            font-weight: 800;
            letter-spacing: 0.12em;
            text-transform: uppercase;
            color: oklch(72% 0.012 252);
        }
        .application-response {
            padding: 11px 13px;
            border-radius: 12px;
            border: 1px solid oklch(80% 0.015 252 / 0.14);
            background: oklch(17% 0.014 252 / 0.7);
            min-width: 0;
            margin-bottom: 8px;
        }
        .application-response strong {
            display: block;
            margin-bottom: 4px;
            color: oklch(92% 0.006 252);
        }
        .application-response .subtle {
            color: oklch(80% 0.01 252);
            overflow-wrap: anywhere;
            white-space: pre-wrap;
        }
        .ats-note {
            display: grid;
            gap: 5px;
            padding: 11px 13px;
            margin-bottom: 8px;
            border: 1px solid color-mix(in srgb, var(--careers-accent) 22%, transparent);
            border-radius: 12px;
            background: color-mix(in srgb, var(--careers-accent) 7%, transparent);
        }
        .ats-note__head {
            display: flex;
            justify-content: space-between;
            gap: 10px;
            font-size: 0.7rem;
            color: oklch(72% 0.012 252);
        }
        .ats-note__body {
            font-size: 0.84rem;
            color: oklch(90% 0.007 252);
            white-space: pre-wrap;
            overflow-wrap: anywhere;
        }
        .ats-note-form {
            display: grid;
            gap: 8px;
        }
        .ats-note-form textarea {
            width: 100%;
            min-height: 68px;
            border-radius: 10px;
            border: 1px solid oklch(80% 0.015 252 / 0.2);
            background: oklch(13.5% 0.013 252);
            color: oklch(95% 0.005 252);
            padding: 10px 12px;
            font: inherit;
            resize: vertical;
        }
        .ats-note-form .apply-button {
            justify-self: end;
            min-height: 36px;
            border-radius: 10px;
            padding: 7px 14px;
            font-size: 0.8rem;
        }
        .ats-timeline {
            margin: 0;
            padding: 0;
            list-style: none;
            display: grid;
            gap: 0;
        }
        .ats-timeline li {
            position: relative;
            display: grid;
            gap: 2px;
            padding: 0 0 14px 20px;
        }
        .ats-timeline li::before {
            content: "";
            position: absolute;
            left: 5px;
            top: 6px;
            width: 7px;
            height: 7px;
            border-radius: var(--ds-radius-sm, 3px);
            background: var(--careers-accent);
        }
        .ats-timeline li::after {
            content: "";
            position: absolute;
            left: 8px;
            top: 15px;
            bottom: 0;
            width: 1px;
            background: oklch(85% 0.018 252 / 0.16);
        }
        .ats-timeline li:last-child::after {
            display: none;
        }
        .ats-timeline strong {
            color: oklch(92% 0.006 252);
            font-size: 0.82rem;
        }
        .ats-timeline span {
            color: oklch(70% 0.012 252);
            font-size: 0.72rem;
        }
        .ats-drawer__status {
            margin: 0;
            padding: 10px 20px;
            border-top: 1px solid oklch(80% 0.015 252 / 0.14);
            font-size: 0.8rem;
        }

        /* ---- Application studio: editor + always-on live preview ---- */
        .app-studio {
            display: grid;
            grid-template-columns: minmax(0, 1.6fr) minmax(300px, 1fr);
            gap: 18px;
            align-items: start;
        }
        .studio-editor {
            display: grid;
            gap: 18px;
            min-width: 0;
        }
        .studio-block {
            display: grid;
            gap: 16px;
            padding: clamp(18px, 2.5vw, 24px);
            border: 1px solid oklch(80% 0.015 252 / 0.14);
            border-radius: 16px;
            background: oklch(17% 0.014 252 / 0.8);
        }
        .studio-block__head {
            display: grid;
            gap: 4px;
        }
        .studio-block__head h3 {
            margin: 0;
            color: oklch(96% 0.005 252);
            font-size: 1.05rem;
            letter-spacing: -0.02em;
        }
        .studio-block__head p {
            margin: 0;
            max-width: 60ch;
            color: oklch(76% 0.012 252);
            font-size: 0.82rem;
            line-height: 1.55;
        }
        .studio-field-grid {
            display: grid;
            grid-template-columns: minmax(0, 1.6fr) minmax(170px, 0.6fr);
            gap: 12px;
        }
        .studio-field {
            display: grid;
            gap: 7px;
            min-width: 0;
        }
        .studio-field--wide {
            grid-column: 1 / -1;
        }
        .studio-field > span:first-child {
            color: oklch(90% 0.007 252);
            font-size: 0.78rem;
            font-weight: 600;
        }
        .studio-field small {
            color: oklch(68% 0.012 252);
            font-size: 0.72rem;
            line-height: 1.45;
        }
        .studio-field input,
        .studio-field textarea {
            width: 100%;
            border: 1px solid oklch(80% 0.015 252 / 0.2);
            border-radius: 10px;
            background: oklch(14% 0.013 252);
            color: oklch(95% 0.005 252);
            font: inherit;
            padding: 10px 12px;
            outline: none;
            transition: border-color 160ms ease, box-shadow 160ms ease;
        }
        .studio-field input:focus,
        .studio-field textarea:focus {
            border-color: var(--careers-accent);
            box-shadow: 0 0 0 3px color-mix(in srgb, var(--careers-accent) 20%, transparent);
        }
        .studio-field textarea {
            resize: vertical;
        }

        /* Question pages */
        .studio-page-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
        }
        .studio-page-tabs {
            display: flex;
            gap: 7px;
            flex-wrap: wrap;
        }
        .studio-page-tab,
        .studio-add-page {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            border: 1px solid oklch(80% 0.015 252 / 0.2);
            border-radius: 10px;
            background: oklch(100% 0 0 / 0.025);
            color: oklch(84% 0.008 252);
            padding: 8px 12px;
            font: 650 0.78rem/1 inherit;
            cursor: pointer;
            transition: border-color 160ms ease, background 160ms ease, color 160ms ease;
        }
        .studio-page-tab:hover,
        .studio-add-page:hover {
            border-color: color-mix(in srgb, var(--careers-accent) 45%, transparent);
            color: oklch(96% 0.005 252);
        }
        .studio-page-tab.is-active {
            border-color: color-mix(in srgb, var(--careers-accent) 55%, transparent);
            background: color-mix(in srgb, var(--careers-accent) 14%, transparent);
            color: oklch(97% 0.004 252);
        }
        .studio-page-tab i {
            display: grid;
            place-items: center;
            min-width: 20px;
            height: 20px;
            padding: 0 5px;
            border-radius: var(--ds-radius-sm, 3px);
            background: oklch(100% 0 0 / 0.07);
            font-style: normal;
            font-size: 0.68rem;
        }
        .studio-page-tab.is-active i {
            background: color-mix(in srgb, var(--careers-accent) 26%, transparent);
        }

        /* Add-question tray */
        .studio-tray {
            display: grid;
            gap: 8px;
        }
        .studio-tray__label {
            color: oklch(70% 0.012 252);
            font-size: 0.7rem;
            font-weight: 700;
            letter-spacing: 0.1em;
            text-transform: uppercase;
        }
        .studio-tray__buttons {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
        }
        .question-type-button {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            padding: 8px 13px;
            border: 1px solid oklch(80% 0.015 252 / 0.2);
            border-radius: var(--ds-radius-sm, 3px);
            background: oklch(100% 0 0 / 0.02);
            color: oklch(90% 0.007 252);
            font: 650 0.79rem/1 inherit;
            cursor: pointer;
            transition: border-color 160ms ease, background 160ms ease, transform 160ms ease;
        }
        .question-type-button::before {
            content: "+";
            color: var(--careers-accent);
            font-weight: 800;
        }
        .question-type-button:hover {
            border-color: color-mix(in srgb, var(--careers-accent) 50%, transparent);
            background: color-mix(in srgb, var(--careers-accent) 10%, transparent);
            transform: translateY(-1px);
        }

        /* Question cards */
        #staff-app-questions {
            display: grid;
            gap: 12px;
        }
        .question-card {
            display: grid;
            gap: 12px;
            padding: 16px;
            border: 1px solid oklch(80% 0.015 252 / 0.16);
            border-radius: 12px;
            background: oklch(18.5% 0.015 252);
        }
        .question-card__head {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
        }
        .question-card__ord {
            color: var(--careers-accent);
            font: 750 0.7rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.1em;
            text-transform: uppercase;
        }
        .question-actions {
            display: inline-flex;
            gap: 6px;
        }
        .question-actions button {
            min-width: 30px;
            height: 30px;
            padding: 0 8px;
            border-radius: 8px;
            border: 1px solid oklch(85% 0.018 252 / 0.2);
            background: oklch(100% 0 0 / 0.03);
            color: oklch(84% 0.008 252);
            cursor: pointer;
            font-size: 0.8rem;
            transition: border-color 140ms ease, color 140ms ease;
        }
        .question-actions button:hover {
            border-color: color-mix(in srgb, var(--careers-accent) 45%, transparent);
            color: oklch(97% 0.004 252);
        }
        .question-actions button[data-question-action="remove"]:hover {
            border-color: oklch(70% 0.15 24 / 0.55);
            color: oklch(80% 0.13 24);
        }
        .question-card__row {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px;
        }
        .question-field {
            display: grid;
            gap: 6px;
            min-width: 0;
        }
        .question-field > span {
            color: oklch(82% 0.01 252);
            font-size: 0.73rem;
            font-weight: 600;
        }
        .question-field input {
            width: 100%;
            border: 1px solid oklch(80% 0.015 252 / 0.2);
            border-radius: 10px;
            background: oklch(14% 0.013 252);
            color: oklch(95% 0.005 252);
            padding: 9px 11px;
            font: inherit;
            font-size: 0.88rem;
            outline: none;
            transition: border-color 160ms ease, box-shadow 160ms ease;
        }
        .question-field input:focus {
            border-color: var(--careers-accent);
            box-shadow: 0 0 0 3px color-mix(in srgb, var(--careers-accent) 18%, transparent);
        }
        .question-field input::placeholder {
            color: oklch(60% 0.012 252);
        }
        .question-field[data-options-field][hidden] {
            display: none;
        }
        .question-card[data-hidden-page="true"] {
            display: none;
        }
        .builder-empty {
            padding: 26px;
            border: 1px dashed oklch(80% 0.015 252 / 0.24);
            border-radius: 12px;
            color: oklch(70% 0.012 252);
            font-size: 0.86rem;
            text-align: center;
        }

        /* Live preview rail */
        .studio-side {
            position: sticky;
            top: 76px;
            display: grid;
            gap: 14px;
            min-width: 0;
        }
        .studio-preview-card {
            overflow: hidden;
            border: 1px solid oklch(80% 0.015 252 / 0.16);
            border-radius: 16px;
            background: oklch(15.5% 0.014 252);
        }
        .studio-preview-card > header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 13px 16px;
            border-bottom: 1px solid oklch(80% 0.015 252 / 0.14);
            background: oklch(14% 0.013 252);
        }
        .studio-preview-card > header span {
            color: oklch(76% 0.012 252);
            font: 750 0.68rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.12em;
            text-transform: uppercase;
        }
        #staff-app-builder-preview {
            display: grid;
            max-height: min(58vh, 620px);
            overflow-y: auto;
        }
        .studio-preview__top {
            display: grid;
            gap: 8px;
            padding: 18px 16px 16px;
            border-bottom: 1px solid oklch(80% 0.015 252 / 0.12);
        }
        .studio-preview__badge {
            justify-self: start;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            font-size: 0.68rem;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
        }
        .studio-preview__badge.is-open {
            border: 1px solid oklch(72% 0.13 162 / 0.5);
            color: oklch(78% 0.13 162);
            background: oklch(72% 0.13 162 / 0.1);
        }
        .studio-preview__badge.is-draft {
            border: 1px solid oklch(80% 0.13 80 / 0.5);
            color: oklch(82% 0.13 80);
            background: oklch(80% 0.13 80 / 0.1);
        }
        .studio-preview__top h4 {
            margin: 0;
            color: oklch(96% 0.005 252);
            font-size: 1.05rem;
            letter-spacing: -0.02em;
            overflow-wrap: anywhere;
        }
        .studio-preview__top p {
            margin: 0;
            color: oklch(78% 0.012 252);
            font-size: 0.8rem;
            line-height: 1.55;
        }
        .studio-preview__page {
            display: grid;
            gap: 8px;
            padding: 14px 16px;
            border-bottom: 1px solid oklch(80% 0.015 252 / 0.1);
        }
        .studio-preview__page:last-child {
            border-bottom: 0;
        }
        .studio-preview__page-label {
            color: var(--careers-accent);
            font: 750 0.66rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.12em;
            text-transform: uppercase;
        }
        .studio-preview__question {
            display: flex;
            justify-content: space-between;
            align-items: baseline;
            gap: 12px;
            color: oklch(88% 0.008 252);
            font-size: 0.82rem;
            line-height: 1.45;
        }
        .studio-preview__question span:last-child {
            flex: 0 0 auto;
            color: oklch(68% 0.012 252);
            font: 650 0.64rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.06em;
            text-transform: uppercase;
        }
        .studio-preview__empty {
            padding: 14px 16px;
            color: oklch(66% 0.012 252);
            font-size: 0.8rem;
        }
        .studio-save {
            display: grid;
            gap: 8px;
            padding: 16px;
            border: 1px solid oklch(80% 0.015 252 / 0.16);
            border-radius: 16px;
            background: oklch(17% 0.014 252 / 0.8);
        }
        .studio-save .apply-button {
            width: 100%;
            justify-content: center;
            min-height: 44px;
            border-radius: 12px;
        }
        .studio-save .subtle {
            color: oklch(68% 0.012 252);
            font-size: 0.74rem;
            text-align: center;
        }
        .form-status {
            margin-top: 8px;
        }

        /* ---- Exports ---- */
        .application-export {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            align-items: flex-end;
        }
        .export-card {
            padding: 16px;
            border-radius: 12px;
            border: 1px solid oklch(80% 0.015 252 / 0.16);
            background: oklch(16.5% 0.014 252 / 0.75);
            display: grid;
            gap: 12px;
        }
        .export-preview {
            padding: 12px;
            border-radius: 12px;
            border: 1px dashed oklch(80% 0.015 252 / 0.22);
            background: oklch(14% 0.013 252 / 0.8);
            font-size: 0.85rem;
            color: oklch(78% 0.012 252);
        }

        @media (max-width: 1180px) {
            .ats-board {
                grid-template-columns: repeat(5, minmax(232px, 1fr));
            }
            .app-studio {
                grid-template-columns: 1fr;
            }
            .studio-side {
                position: static;
            }
        }
        @media (max-width: 940px) {
            .applications-toolbar {
                grid-template-columns: 1fr;
            }
            .applications-summary {
                justify-self: start;
                text-align: left;
            }
            .studio-field-grid {
                grid-template-columns: 1fr;
            }
        }
        @media (max-width: 640px) {
            .staff-apps-panel {
                padding: 14px;
            }
            .ats-drawer__panel {
                width: 100%;
                padding-bottom: env(safe-area-inset-bottom);
            }
            .ats-drawer__controls {
                display: grid;
                grid-template-columns: 1fr;
                align-items: stretch;
            }
            .question-card__row {
                grid-template-columns: 1fr;
            }
            /* Keep the iOS keyboard from zooming the page on focus. */
            .question-field input {
                font-size: 16px;
            }
            .studio-page-bar {
                align-items: stretch;
                flex-direction: column;
            }
            .application-export {
                display: grid;
                grid-template-columns: 1fr;
                align-items: stretch;
            }
            .application-export .apply-button {
                width: 100%;
            }
        }
        @media (pointer: coarse) {
            .ats-drawer__close {
                width: 44px;
                height: 44px;
            }
            .question-actions button {
                min-height: 44px;
                min-width: 40px;
            }
            .ats-drawer__controls select,
            .ats-drawer__controls .apply-button,
            .ats-drawer__controls .ghost-button,
            .ats-drawer__controls .button,
            .ats-note-form .apply-button,
            .studio-page-tab,
            .studio-add-page,
            .question-type-button {
                min-height: 44px;
            }
        }
    </style>
`;

export async function GET(req: Request, res: Response) {
    const view = await loadStaffApplicationsView(buildViewContext(req));
    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);

    const denial = (title: string, description: string, actions?: string[]) =>
        renderPage({
            title: "Careers - VinDevs",
            body: renderHero({
                eyebrow: "Careers",
                title,
                description,
                ...(actions ? { actions } : {}),
            }),
            navActive: "/staff/applications",
            ...(view.kind === "error" ? (view.shell ?? {}) : {}),
        });

    if (view.kind === "error") {
        if (view.status === 401)
            return res.status(401).send(
                denial("Sign in required", view.message, [
                    renderButton({
                        label: "Sign in",
                        href: "/login/start",
                        tone: "primary",
                    }),
                ]),
            );
        return res
            .status(view.status)
            .send(
                denial(
                    view.code === "staff_applications_no_guild"
                        ? "No guilds available"
                        : "Staff access required",
                    view.message,
                ),
            );
    }

    const { shell, data } = view.envelope;
    if (!data.manageable) {
        return res.send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Careers",
                    title: "Leader access required to manage",
                    description:
                        "Only department leaders can open or edit applications. You can still view open roles and apply.",
                    actions: [
                        renderButton({
                            label: "View open roles",
                            href: "/staff/apps",
                            tone: "primary",
                        }),
                    ],
                }),
            }),
        );
    }

    const leaderDepartments = data.departments;
    const activeCount = data.counts.active;
    const totalCount = data.counts.total;

    const departmentOptions = leaderDepartments
        .map(
            (dept: StaffApplicationDepartment) =>
                `<option value="${dept.key}">${escapeHtml(dept.label)}</option>`,
        )
        .join("");

    const panelStatsMarkup = [
        { label: "Departments", value: leaderDepartments.length },
        { label: "In pipeline", value: activeCount },
        { label: "Total apps", value: totalCount },
    ]
        .map(
            (stat) => `
            <div class="panel-stat">
                <span>${escapeHtml(stat.label)}</span>
                <strong>${escapeHtml(String(stat.value))}</strong>
            </div>
        `,
        )
        .join("");

    const departmentsSeed = leaderDepartments.map((dept: StaffApplicationDepartment) => ({
        key: dept.key,
        label: dept.label,
    }));

    const guildOptions = data.guilds
        .map(
            (guild) =>
                `<option value="${guild.id}" ${
                    guild.selected ? "selected" : ""
                }>${escapeHtml(guild.name)}</option>`,
        )
        .join("");

    const applicationsCenter = `
        <div class="center-stack">
            <section class="section-block section-surface">
                <header class="section-header">
                    <div>
                        <h2>Pipeline</h2>
                        <p>Every application for your departments, from first submission to decision.</p>
                    </div>
                </header>
                <div class="applications-toolbar">
                    <label class="form-label">
                        Guild
                        <select id="staff-apps-guild" data-select-panel>
                            ${guildOptions}
                        </select>
                    </label>
                    <label class="form-label">
                        Department
                        <select id="staff-apps-department" data-select-panel>
                            ${departmentOptions}
                        </select>
                    </label>
                    <div class="applications-summary" data-apps-summary></div>
                </div>
                <div id="staff-applications-board" class="ats-board" aria-busy="true">
                    <div class="staff-loading-skeleton u-grid-10" aria-label="Loading applications"><span></span><span></span><span></span></div>
                </div>
            </section>
        </div>
    `;

    const formCenter = `
        <div class="center-stack">
            <section class="section-block section-surface">
                <header class="section-header">
                    <div>
                        <h2>Application studio</h2>
                        <p>Edit the department form on the left; the live preview on the right always shows what applicants will see.</p>
                    </div>
                </header>
                <form id="staff-app-form" class="app-studio">
                    <div class="studio-editor">
                        <section class="studio-block">
                            <header class="studio-block__head">
                                <h3>Details</h3>
                                <p>The title and opening message appear on the public careers page and above the first question.</p>
                            </header>
                            <div class="studio-field-grid">
                                <label class="studio-field">
                                    <span>Application title</span>
                                    <input type="text" name="title" placeholder="Join the Moderation team" />
                                </label>
                                <label class="studio-field">
                                    <span>Publishing state</span>
                                    <select name="active" data-select-panel>
                                        <option value="true">Open for applications</option>
                                        <option value="false">Keep as draft</option>
                                    </select>
                                    <small>Closing keeps every response.</small>
                                </label>
                                <label class="studio-field studio-field--wide">
                                    <span>Public opening message</span>
                                    <textarea name="description" rows="3" placeholder="Explain the work, expectations, and what a strong application demonstrates."></textarea>
                                </label>
                            </div>
                        </section>
                        <section class="studio-block">
                            <header class="studio-block__head">
                                <h3>Questions</h3>
                                <p>Group related questions into short pages so applicants focus on one idea at a time.</p>
                            </header>
                            <div class="studio-page-bar">
                                <div class="studio-page-tabs" id="staff-app-page-tabs"></div>
                                <button class="studio-add-page" type="button" id="staff-app-add-page">+ New page</button>
                            </div>
                            <div class="studio-tray" aria-label="Add a question">
                                <span class="studio-tray__label">Add a question</span>
                                <div class="studio-tray__buttons">
                                    <button class="question-type-button" type="button" data-add-question-type="textarea">Long response</button>
                                    <button class="question-type-button" type="button" data-add-question-type="text">Short response</button>
                                    <button class="question-type-button" type="button" data-add-question-type="select">Choice</button>
                                </div>
                            </div>
                            <div class="studio-tray" aria-label="Add a guided question template">
                                <span class="studio-tray__label">Or start from a template</span>
                                <div class="studio-tray__buttons">
                                    <button class="question-type-button" type="button" data-add-question-template="scenario">Scenario</button>
                                    <button class="question-type-button" type="button" data-add-question-template="availability">Availability</button>
                                    <button class="question-type-button" type="button" data-add-question-template="proof">Proof link</button>
                                    <button class="question-type-button" type="button" data-add-question-template="values">Values check</button>
                                </div>
                            </div>
                            <div id="staff-app-questions"></div>
                        </section>
                    </div>
                    <aside class="studio-side">
                        <div class="studio-preview-card">
                            <header>
                                <span>Live preview</span>
                            </header>
                            <div id="staff-app-builder-preview"></div>
                        </div>
                        <div class="studio-save">
                            <button type="submit" class="apply-button">Save application</button>
                            <span class="subtle">Saving publishes immediately when the state is open.</span>
                            <p class="form-status" id="staff-app-form-status" style="display:none;"></p>
                        </div>
                    </aside>
                </form>
            </section>
        </div>
    `;

    const exportCenter = `
        <div class="center-stack">
            <section class="section-block section-surface">
                <header class="section-header">
                    <div>
                        <h2>Export applicants</h2>
                        <p>Download CSV exports for reporting or archival.</p>
                    </div>
                </header>
                <div class="export-card">
                    <div class="application-export">
                        <label class="form-label">
                            Status filter
                            <select id="staff-app-export-status" data-select-panel>
                                <option value="all">All statuses</option>
                                <option value="pending">Pending</option>
                                <option value="approved">Approved</option>
                                <option value="denied">Denied</option>
                            </select>
                        </label>
                        <button class="apply-button" type="button" id="staff-app-export">Export CSV</button>
                    </div>
                    <div class="export-preview">
                        CSV includes applicant ID, timestamps, reviewer notes, and every response field.
                    </div>
                    <p class="subtle">Exports are limited to the departments you lead.</p>
                </div>
            </section>
        </div>
    `;

    const centers = [
        {
            id: "applications",
            label: "Pipeline",
            icon: STREAMLINE_ICONS.tickets,
            body: applicationsCenter,
        },
        {
            id: "builder",
            label: "Form builder",
            icon: STREAMLINE_ICONS.category,
            body: formCenter,
        },
        {
            id: "exports",
            label: "Exports",
            icon: STREAMLINE_ICONS.inventory,
            body: exportCenter,
        },
    ];

    const centerNav = centers
        .map(
            (center, idx) => `
            <button type="button" class="center-tab${
                idx === 0 ? " is-active" : ""
            }" data-center-tab="${escapeHtml(center.id)}" aria-selected="${
                idx === 0 ? "true" : "false"
            }">
                <span class="center-tab__icon" aria-hidden="true">${center.icon}</span>
                <span>${escapeHtml(center.label)}</span>
            </button>
        `,
        )
        .join("");

    const centerContent = centers
        .map(
            (center, idx) => `
            <section class="staff-center${
                idx === 0 ? " is-active" : ""
            }" data-center="${escapeHtml(center.id)}" aria-hidden="${
                idx === 0 ? "false" : "true"
            }">
                ${center.body}
            </section>
        `,
        )
        .join("");

    const departmentAccents = Object.fromEntries(
        leaderDepartments.map((dept) => [
            dept.key,
            CAREERS_DEPARTMENT_THEMES[dept.key as StaffDepartmentKey].accent,
        ]),
    );

    const seedPayload = serializeJsonForScript({
        departments: departmentsSeed,
        defaultDepartment: leaderDepartments[0]?.key ?? "",
        guilds: data.guilds.map((guild) => ({
            id: guild.id,
            name: guild.name,
        })),
        defaultGuild: data.selectedGuildId,
        departmentAccents,
        viewerId: data.viewerId,
    });

    const body = `
        ${applicationStyles}
        <div class="careers-app">
        ${renderCareersMasthead({
            context: `Pipeline - ${data.selectedGuildName}`,
            links: [
                { label: "Careers site", href: "/staff/apps" },
                { label: "Return to staff", href: "/staff", tone: "primary" },
            ],
        })}
        <div class="careers-ats-wrap">
        <section class="staff-panel staff-apps-panel">
            <header class="staff-panel__header">
                <div class="staff-panel__intro">
                    <div class="staff-panel__badge">
                        <span class="badge-icon" aria-hidden="true">${STREAMLINE_ICONS.admissions}</span>
                        <span>Careers pipeline</span>
                    </div>
                    <h2>Hiring, from application to decision</h2>
                    <p class="subtle">Claim applications, move candidates through review and interview, and record decisions with a full audit trail.</p>
                </div>
                <div class="staff-panel__stats">
                    ${panelStatsMarkup}
                </div>
            </header>
            <div class="staff-centers">
                <nav class="staff-centers__nav" aria-label="Application centers">
                    ${centerNav}
                </nav>
                <div class="staff-centers__content">
                    ${centerContent}
                </div>
            </div>
        </section>
        </div>
        </div>
        <aside class="ats-drawer" id="ats-drawer" hidden aria-hidden="true">
            <div class="ats-drawer__scrim" data-drawer-close></div>
            <div class="ats-drawer__panel" role="dialog" aria-modal="true" aria-label="Application review">
                <header class="ats-drawer__head">
                    <div>
                        <span class="ats-drawer__eyebrow" data-drawer-eyebrow></span>
                        <h3 data-drawer-title></h3>
                        <p class="ats-drawer__meta" data-drawer-meta></p>
                    </div>
                    <button class="ats-drawer__close" type="button" data-drawer-close aria-label="Close review">✕</button>
                </header>
                <div class="ats-drawer__controls" data-drawer-controls></div>
                <div class="ats-deny-panel" data-drawer-deny hidden>
                    <label class="form-label">
                        Reason shared with applicant
                        <textarea data-drawer-deny-message rows="3" placeholder="Give the applicant a specific, actionable reason (min 8 characters)."></textarea>
                    </label>
                    <div style="display:flex;gap:8px;justify-content:flex-end;">
                        <button class="ghost-button" type="button" data-drawer-action="cancel-deny">Cancel</button>
                        <button class="button button-danger" type="button" data-drawer-action="confirm-deny">Deny application</button>
                    </div>
                </div>
                <div class="ats-drawer__body">
                    <section>
                        <h4>Responses</h4>
                        <div data-drawer-responses></div>
                    </section>
                    <section>
                        <h4>Internal notes</h4>
                        <div data-drawer-notes></div>
                        <form class="ats-note-form" data-drawer-note-form>
                            <textarea data-drawer-note-input maxlength="2000" placeholder="Leave context for the next reviewer…"></textarea>
                            <button class="apply-button" type="submit">Add note</button>
                        </form>
                    </section>
                    <section>
                        <h4>Timeline</h4>
                        <ol class="ats-timeline" data-drawer-timeline></ol>
                    </section>
                </div>
                <p class="ats-drawer__status" data-drawer-status hidden></p>
            </div>
        </aside>
        <script type="application/json" id="staff-app-seed">${seedPayload}</script>
        <script defer src="/ux/staff-applications.js?v=20260811-manifesto-c"></script>
    `;

    return res.send(
        renderPage({ ...shell, body }),
    );
}
