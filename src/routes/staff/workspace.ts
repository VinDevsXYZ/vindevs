import type { Request, Response } from "express";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { runStaffWorkspaceAction } from "@/actions/staff/runStaffWorkspaceAction";
import { renderPage, escapeHtml, formatNumber } from "@utils/render";
import {
    buildSessionUser,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import {
    resolveStaffAccessSnapshot,
    hasAnyDepartmentLeader,
} from "@/services/StaffService/permissions";
import {
    STAFF_RANK_ORDER,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import {
    getStaffProfileBoard,
    getRewardHistory,
    getUserLeaves,
    listPendingLeaves,
    getUserPromotionRequests,
    listPromotionRequests,
    evaluateEligibility,
    listPunishments,
    listEvaluations,
    listStaffAudit,
    COMPETENCIES,
    type CompetencyKey,
    type CompetencyAverages,
    type StaffProfileBoard,
    REWARD_AMOUNTS,
    listSuggestions,
    listPolls,
    getPollResults,
    listAnonymousReports,
    REPORT_CATEGORIES,
    REPORT_CATEGORY_LABELS,
    QUOTA_METRIC_KEYS,
    QUOTA_METRIC_LABELS,
    type QuotaMetric,
} from "@/services/StaffOSService";
import {
    DEPARTMENT_CHOICES,
    departmentLabel,
    rankLabel,
    isDepartmentKey,
} from "@/utils/staffCommands";
import {
    resolveActiveStaffGuild,
    resolveStaffIdentities,
    type StaffIdentity,
} from "@/utils/staffDashboard";
import { Prisma } from "@/utils/prisma";

const DEFAULT_AVATAR = "https://cdn.discordapp.com/embed/avatars/0.png";

const TABS = [
    { id: "overview", label: "Dashboard" },
    { id: "quota", label: "Productivity" },
    { id: "leaves", label: "Leave queue" },
    { id: "promotions", label: "Promotions" },
    { id: "record", label: "Staff record" },
    { id: "assembly", label: "Feedback" },
    { id: "team", label: "Team operations", leaderOnly: true },
] as const;

type TabId = (typeof TABS)[number]["id"];

const rankTier = (rank: StaffRankKey | null): number => {
    if (!rank) return 0;
    const index = STAFF_RANK_ORDER.indexOf(rank);
    return index < 0 ? 0 : STAFF_RANK_ORDER.length - index; // 1..6, leader highest
};

const rankInitials = (label: string) =>
    label
        .split(/\s+/)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

const ymd = (date: Date) => date.toISOString().slice(0, 10);

const STATUS_TONE: Record<string, string> = {
    pending: "warn",
    approved: "good",
    rejected: "bad",
    info_requested: "info",
    eligible_review: "good",
};

const ACTIVITY_LABELS: Record<string, string> = {
    "staff_enroll.add": "Enrolled into a department",
    "staff_enroll.remove": "Removed from a department",
    "staff_enroll.change_rank": "Rank changed",
    "staff_quota.reward": "Earned a quota reward",
    "staff_quota.log": "Quota progress logged",
    "staff_leave.submit": "Requested a leave",
    "staff_leave.approve": "Leave approved",
    "staff_leave.reject": "Leave rejected",
    "staff_promotion.request": "Requested a promotion review",
    "staff_promotion.approve": "Promotion approved",
    "staff_promotion.reject": "Promotion rejected",
    "staff_punishment.reminder": "Received a reminder",
    "staff_punishment.deduction": "Vintoken deduction",
    "staff_punishment.strike": "Received a strike",
    "staff_punishment.demotion": "Demoted",
    "staff_punishment.removal": "Removed from staff",
    "staff_evaluation.create": "Evaluated by a leader",
};

// ── styles (scoped, built on the global design tokens) ──────────────────────
const buildStyles = () => {
    const tabRules = TABS.map(
        (tab) => `
        .staff-os:has(#sot-${tab.id}:checked) .so-panel[data-panel="${tab.id}"]{display:grid;gap:clamp(16px,1.8vw,24px);align-content:start}
        .staff-os:has(#sot-${tab.id}:checked) .so-tab[for="sot-${tab.id}"]{color:var(--text-strong);background:var(--bg-surface)}
        .staff-os:has(#sot-${tab.id}:checked) .so-tab[for="sot-${tab.id}"]::after{transform:scaleX(1)}`,
    ).join("");

    return `
    .staff-os{--so-good:var(--accent-primary);--so-warn:var(--accent-warning);--so-bad:var(--accent-danger);--so-info:#7ea6ff;display:flex;flex-direction:column;gap:clamp(20px,2vw,28px);font-family:var(--font-sans);color:var(--text-muted)}
    .staff-os input.so-tabstate{position:absolute;opacity:0;pointer-events:none;width:0;height:0}

    .so-identity{display:grid;grid-template-columns:auto 1fr auto;gap:clamp(16px,2vw,28px);align-items:center;padding:clamp(20px,2.2vw,30px);border:1px solid var(--border-soft);border-radius:var(--radius-lg);background:linear-gradient(160deg,var(--bg-surface),var(--bg-panel));box-shadow:var(--shadow-soft)}
    .so-emblem{position:relative;width:clamp(64px,7vw,84px);height:clamp(64px,7vw,84px);border-radius:var(--ds-radius-sm, 3px);display:grid;place-items:center;background:var(--bg-primary)}
    .so-emblem img{width:100%;height:100%;border-radius:var(--ds-radius-sm, 3px);object-fit:cover}
    .so-emblem__ring{position:absolute;inset:-4px;border-radius:var(--ds-radius-sm, 3px);background:conic-gradient(var(--accent-primary) calc(var(--tier)*16.66%),rgba(255,255,255,0.08) 0);-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 4px),#000 calc(100% - 4px));mask:radial-gradient(farthest-side,transparent calc(100% - 4px),#000 calc(100% - 4px))}
    .so-id__name{font-family:var(--font-display);font-size:clamp(1.3rem,2.4vw,1.7rem);font-weight:600;color:var(--text-strong);line-height:1.1}
    .so-id__meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;align-items:center}
    .so-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 11px;border-radius:var(--button-radius-pill);font-size:0.78rem;font-weight:500;border:1px solid var(--border-soft);background:var(--bg-panel);color:var(--text-subtle)}
    .so-chip--rank{border-color:color-mix(in oklch,var(--accent-primary) 45%,transparent);color:var(--text-strong);background:color-mix(in oklch,var(--accent-primary) 12%,transparent)}
    .so-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 11px;border-radius:var(--button-radius-pill);font-size:0.76rem;font-weight:600}
    .so-pill::before{content:"";width:7px;height:7px;border-radius:var(--ds-radius-sm, 3px);background:currentColor}
    .so-pill--good{color:var(--so-good);background:color-mix(in oklch,var(--accent-primary) 14%,transparent)}
    .so-pill--warn{color:var(--so-warn);background:color-mix(in oklch,var(--accent-warning) 15%,transparent)}
    .so-pill--info{color:var(--so-info);background:color-mix(in oklch,var(--so-info) 15%,transparent)}
    .so-pill--bad{color:var(--so-bad);background:color-mix(in oklch,var(--accent-danger) 15%,transparent)}
    .so-id__view{font-size:0.78rem;color:var(--text-subtle);text-align:right}
    .so-id__view a{color:var(--accent-primary);text-decoration:none}

    .so-rail{display:flex;flex-wrap:wrap;gap:0;border:1px solid var(--border-soft);border-radius:var(--radius-md);background:var(--bg-panel);overflow:hidden}
    .so-rail__item{flex:1 1 130px;padding:clamp(14px,1.5vw,18px) clamp(16px,1.6vw,20px);border-right:1px solid var(--border-soft);display:flex;flex-direction:column;gap:4px}
    .so-rail__item:last-child{border-right:0}
    .so-rail__k{font-size:0.72rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-subtle)}
    .so-rail__v{font-family:var(--font-display);font-size:1.4rem;font-weight:600;color:var(--text-strong);line-height:1}
    .so-rail__v small{font-size:0.72rem;font-weight:500;color:var(--text-subtle)}

    .so-tabs{display:flex;gap:4px;flex-wrap:wrap;padding:5px;border:1px solid var(--border-soft);border-radius:var(--radius-md);background:var(--bg-panel)}
    .so-tab{position:relative;cursor:pointer;padding:9px 16px;border-radius:var(--radius-sm);font-size:0.9rem;font-weight:600;color:var(--text-subtle);transition:color var(--motion-duration-short) var(--motion-ease-standard),background var(--motion-duration-short) var(--motion-ease-standard);user-select:none}
    .so-tab:hover{color:var(--text-muted)}
    .so-tab::after{content:"";position:absolute;left:14px;right:14px;bottom:4px;height:2px;border-radius:2px;background:var(--accent-primary);transform:scaleX(0);transition:transform var(--motion-duration-medium) var(--motion-ease-decelerate)}
    ${tabRules}

    .so-panel{display:none;animation:so-fade var(--motion-duration-medium) var(--motion-ease-decelerate)}
    @keyframes so-fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
    .so-grid{display:grid;gap:clamp(16px,1.6vw,22px)}
    @media(min-width:880px){.so-grid--2{grid-template-columns:1fr 1fr}.so-grid--3{grid-template-columns:repeat(3,1fr)}}

    .so-block{border:1px solid var(--border-soft);border-radius:var(--radius-md);background:var(--bg-panel);padding:clamp(18px,1.8vw,24px)}
    .so-block__h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:16px}
    .so-block__h h3{font-family:var(--font-display);font-size:1.02rem;font-weight:600;color:var(--text-strong);margin:0}
    .so-block__h .so-sub{font-size:0.78rem;color:var(--text-subtle)}
    .so-muted{color:var(--text-subtle);font-size:0.88rem}

    .so-meter{margin-bottom:14px}
    .so-meter:last-child{margin-bottom:0}
    .so-meter__top{display:flex;justify-content:space-between;font-size:0.86rem;margin-bottom:7px}
    .so-meter__top b{color:var(--text-strong);font-weight:600}
    .so-meter__track{height:8px;border-radius:6px;background:rgba(255,255,255,0.06);overflow:hidden}
    .so-meter__fill{height:100%;border-radius:6px;background:var(--accent-primary);transition:width var(--motion-duration-long) var(--motion-ease-decelerate)}
    .so-meter__fill[data-tone="warn"]{background:var(--accent-warning)}
    .so-meter__fill[data-tone="bad"]{background:var(--accent-danger)}

    .so-comp{display:grid;gap:13px}
    .so-comp__row{display:grid;grid-template-columns:130px 1fr 34px;align-items:center;gap:12px}
    .so-comp__label{font-size:0.86rem;color:var(--text-muted)}
    .so-comp__val{font-size:0.84rem;color:var(--text-strong);text-align:right;font-variant-numeric:tabular-nums}
    .so-dots{display:flex;gap:4px}
    .so-dots span{flex:1;height:6px;border-radius:4px;background:rgba(255,255,255,0.07)}
    .so-dots span.on{background:var(--accent-primary)}

    .so-sw{display:grid;gap:9px}
    .so-sw li{list-style:none;display:flex;gap:9px;align-items:flex-start;font-size:0.9rem;color:var(--text-muted);line-height:1.4}
    .so-sw li::before{content:"";flex:none;width:16px;height:16px;margin-top:2px;border-radius:6px;background:color-mix(in oklch,var(--accent-primary) 22%,transparent)}
    .so-sw--growth li::before{background:color-mix(in oklch,var(--accent-warning) 22%,transparent)}

    .so-list{display:grid;gap:10px}
    .so-row{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:14px 16px;border:1px solid var(--border-soft);border-radius:var(--radius-sm);background:var(--bg-surface)}
    .so-row__main{display:flex;flex-direction:column;gap:4px;min-width:0}
    .so-row__t{color:var(--text-strong);font-weight:600;font-size:0.92rem}
    .so-row__s{color:var(--text-subtle);font-size:0.82rem;word-break:break-word}
    .so-row__side{display:flex;gap:8px;align-items:center;flex:none}
    .so-action{display:grid;gap:10px}
    .so-action__item{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:flex-start;padding:14px 16px;border:1px solid var(--border-soft);border-radius:var(--radius-sm);background:var(--bg-surface)}
    .so-action__mark{width:24px;height:24px;border-radius:var(--ds-radius-sm, 3px);display:grid;place-items:center;font-size:0.78rem;font-weight:700;background:color-mix(in oklch,var(--accent-primary) 16%,transparent);color:var(--accent-primary)}
    .so-action__mark[data-tone="warn"]{background:color-mix(in oklch,var(--accent-warning) 16%,transparent);color:var(--accent-warning)}
    .so-action__mark[data-tone="bad"]{background:color-mix(in oklch,var(--accent-danger) 16%,transparent);color:var(--accent-danger)}
    .so-action__title{display:block;color:var(--text-strong);font-size:0.92rem;font-weight:600}
    .so-action__detail{display:block;color:var(--text-subtle);font-size:0.82rem;line-height:1.4;margin-top:3px}
    .so-action__link{align-self:center;padding:6px 11px;border:1px solid var(--border-soft);border-radius:var(--button-radius-pill);color:var(--text-muted);text-decoration:none;font-size:0.76rem;font-weight:600;white-space:nowrap}
    .so-action__link:hover{border-color:var(--border-strong);color:var(--text-strong)}

    .so-time{display:grid;gap:0;position:relative;padding-left:22px}
    .so-time::before{content:"";position:absolute;left:6px;top:6px;bottom:6px;width:2px;background:var(--border-soft)}
    .so-time__item{position:relative;padding:10px 0}
    .so-time__item::before{content:"";position:absolute;left:-19px;top:15px;width:9px;height:9px;border-radius:var(--ds-radius-sm, 3px);background:var(--accent-primary);box-shadow:0 0 0 3px var(--bg-primary)}
    .so-time__item[data-tone="bad"]::before{background:var(--accent-danger)}
    .so-time__item[data-tone="warn"]::before{background:var(--accent-warning)}
    .so-time__t{color:var(--text-strong);font-size:0.9rem;font-weight:500}
    .so-time__s{color:var(--text-subtle);font-size:0.8rem}

    .so-form{display:grid;gap:14px}
    .so-form .field{margin:0}
    .so-form__row{display:grid;gap:14px}
    @media(min-width:680px){.so-form__row--2{grid-template-columns:1fr 1fr}}
    .so-check{display:flex;gap:9px;align-items:center;font-size:0.88rem;color:var(--text-muted)}
    .so-inline-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}
    .so-inline-form input[type=text],.so-inline-form input:not([type]){flex:1;min-width:150px;padding:9px 12px;border-radius:var(--radius-sm);border:1px solid var(--border-soft);background:var(--ds-surface);color:var(--ds-text);font:inherit}

    .so-range{display:grid;grid-template-columns:130px 1fr 22px;align-items:center;gap:12px}
    .so-range label{font-size:0.86rem;color:var(--text-muted)}
    .so-range input[type=range]{width:100%;accent-color:var(--accent-primary)}
    .so-range output{font-variant-numeric:tabular-nums;color:var(--text-strong);text-align:right;font-size:0.86rem}

    .so-roster{display:grid;gap:10px}
    .so-roster a{display:flex;gap:12px;align-items:center;padding:11px 14px;border:1px solid var(--border-soft);border-radius:var(--radius-sm);background:var(--bg-surface);text-decoration:none;color:inherit;transition:border-color var(--motion-duration-short) var(--motion-ease-standard)}
    .so-roster a:hover{border-color:var(--border-strong)}
    .so-roster img{width:36px;height:36px;border-radius:var(--ds-radius-sm, 3px);flex:none}
    .so-roster__n{color:var(--text-strong);font-weight:500;font-size:0.9rem}
    .so-roster__d{color:var(--text-subtle);font-size:0.79rem}

    .so-flash{padding:13px 16px;border:1px solid color-mix(in oklch,var(--accent-primary) 40%,transparent);border-radius:var(--radius-sm);background:color-mix(in oklch,var(--accent-primary) 10%,transparent);color:var(--text-strong);font-size:0.9rem}
    .so-empty{padding:28px 16px;text-align:center;color:var(--text-subtle);font-size:0.9rem;border:1px dashed var(--border-soft);border-radius:var(--radius-sm)}

    .so-eyebrow{font-size:0.72rem;text-transform:uppercase;letter-spacing:0.15em;color:var(--text-subtle);font-weight:600;margin:clamp(6px,1vw,10px) 2px 2px}
    .so-divider{height:1px;background:linear-gradient(90deg,var(--border-strong),transparent);margin:clamp(8px,1.2vw,16px) 0 4px}

    .so-badges{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}
    .so-badge{display:inline-flex;align-items:center;gap:7px;padding:4px 12px 4px 7px;border-radius:var(--button-radius-pill);font-size:0.75rem;font-weight:600;border:1px solid var(--border-soft);background:var(--bg-panel);color:var(--text-muted)}
    .so-badge i{width:18px;height:18px;border-radius:var(--ds-radius-sm, 3px);display:grid;place-items:center;font-style:normal;font-size:0.68rem;background:var(--bg-surface);color:var(--text-strong)}
    .so-badge--good{border-color:color-mix(in oklch,var(--accent-primary) 40%,transparent);color:var(--text-strong)}
    .so-badge--good i{background:color-mix(in oklch,var(--accent-primary) 30%,transparent)}
    .so-badge--warn{border-color:color-mix(in oklch,var(--accent-warning) 40%,transparent);color:var(--text-strong)}
    .so-badge--warn i{background:color-mix(in oklch,var(--accent-warning) 30%,transparent)}
    .so-badge--gold{border-color:color-mix(in oklch,#f3c061 55%,transparent);color:var(--text-strong)}
    .so-badge--gold i{background:linear-gradient(135deg,#ffe08a,#f0b73f);color:#2c1d05}

    .so-radar{display:grid;grid-template-columns:210px 1fr;gap:clamp(14px,2vw,26px);align-items:center}
    @media(max-width:620px){.so-radar{grid-template-columns:1fr}}
    .so-radar svg{width:210px;height:210px;display:block;margin:auto}
    .so-legend{display:grid;gap:11px;min-width:0}
    .so-leg{display:grid;grid-template-columns:96px 1fr 30px;gap:10px;align-items:center;font-size:0.84rem}
    .so-leg__l{color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .so-leg__t{height:6px;border-radius:4px;background:rgba(255,255,255,0.07);overflow:hidden}
    .so-leg__f{height:100%;border-radius:4px;background:var(--accent-primary)}
    .so-leg__f[data-low="1"]{background:var(--accent-warning)}
    .so-leg__v{text-align:right;color:var(--text-strong);font-variant-numeric:tabular-nums;font-size:0.82rem}

    .so-lead{display:grid;gap:9px}
    .so-rank{display:flex;align-items:center;gap:13px;padding:11px 15px;border:1px solid var(--border-soft);border-radius:var(--radius-sm);background:var(--bg-surface);text-decoration:none;color:inherit;transition:border-color var(--motion-duration-short) var(--motion-ease-standard),transform var(--motion-duration-short) var(--motion-ease-standard)}
    .so-rank:hover{border-color:var(--border-strong);transform:translateX(2px)}
    .so-rank__p{flex:none;width:30px;height:30px;border-radius:var(--ds-radius-sm, 3px);display:grid;place-items:center;font-weight:700;font-size:0.8rem;background:var(--bg-panel);color:var(--text-subtle)}
    .so-rank__p[data-medal="1"]{background:linear-gradient(135deg,#ffe08a,#f0b73f);color:#2c1d05}
    .so-rank__p[data-medal="2"]{background:linear-gradient(135deg,#e6ebf2,#b9c2d0);color:#1a1e26}
    .so-rank__p[data-medal="3"]{background:linear-gradient(135deg,#e3a877,#bd7f53);color:#241308}
    .so-rank img{width:36px;height:36px;border-radius:var(--ds-radius-sm, 3px);flex:none}
    .so-rank__m{flex:1;min-width:0}
    .so-rank__n{color:var(--text-strong);font-weight:600;font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .so-rank__d{color:var(--text-subtle);font-size:0.77rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .so-rank__s{flex:none;font-family:var(--font-display);font-weight:600;color:var(--text-strong);font-variant-numeric:tabular-nums}
    .so-rank__s small{color:var(--text-subtle);font-weight:500;font-size:0.7rem}

    .so-welcome{display:flex;justify-content:space-between;align-items:flex-end;gap:18px;flex-wrap:wrap;padding:2px 4px 0}
    .so-welcome__hi{font-family:var(--font-display);font-size:clamp(1.55rem,3.2vw,2.15rem);font-weight:700;color:var(--text-strong);margin:0;line-height:1.08;letter-spacing:-0.01em}
    .so-welcome__hi b{color:var(--accent-primary);font-weight:700}
    .so-welcome__sub{color:var(--text-subtle);font-size:0.92rem;margin:7px 0 0}
    .so-motto{font-size:0.78rem;color:var(--text-subtle);text-align:right;max-width:240px;line-height:1.4;font-style:italic;opacity:0.85}

    .so-vote{display:grid;gap:12px}
    .so-vote__opt{display:grid;grid-template-columns:1fr auto auto;gap:10px;align-items:center}
    .so-vote__name{font-size:0.88rem;color:var(--text-muted)}
    .so-vote__pct{font-variant-numeric:tabular-nums;color:var(--text-strong);font-size:0.84rem;min-width:38px;text-align:right}
    .so-vote__bar{grid-column:1/-1;height:8px;border-radius:6px;background:rgba(255,255,255,0.07);overflow:hidden}
    .so-vote__fill{height:100%;border-radius:6px;background:rgba(255,255,255,0.16);transition:width var(--motion-duration-long) var(--motion-ease-decelerate)}
    .so-vote__fill[data-mine="1"]{background:var(--accent-primary)}
    .so-vote button{padding:6px 12px;border-radius:var(--button-radius-pill);border:1px solid var(--border-soft);background:var(--bg-panel);color:var(--text-muted);cursor:pointer;font:inherit;font-size:0.78rem;font-weight:600}
    .so-vote button:hover{border-color:var(--border-strong);color:var(--text-strong)}

    .so-up{display:inline-flex;align-items:center;gap:6px;padding:6px 13px;border-radius:var(--button-radius-pill);border:1px solid var(--border-soft);background:var(--bg-panel);color:var(--text-muted);cursor:pointer;font:inherit;font-size:0.82rem;font-weight:600}
    .so-up[data-on="1"]{border-color:color-mix(in oklch,var(--accent-primary) 45%,transparent);color:var(--text-strong);background:color-mix(in oklch,var(--accent-primary) 14%,transparent)}
    .so-anon-note{display:flex;gap:8px;align-items:center;font-size:0.8rem;color:var(--text-subtle);margin-bottom:12px}
    .so-anon-note b{color:var(--accent-primary);font-weight:600}

    .staff-workspace-container{width:min(1480px,calc(100% - 32px));max-width:none}
    .staff-os{--so-line:rgba(255,255,255,.09);--so-base:#0d1015;--so-raised:#13171d;gap:14px;font-size:14px}
    .so-command{display:flex;justify-content:space-between;gap:18px;padding:4px 0 14px;border-bottom:1px solid var(--so-line)}
    .so-command__crumb{margin:0 0 5px;color:var(--text-subtle);font-size:.68rem;font-weight:700;letter-spacing:.07em;text-transform:uppercase}
    .so-command h1{margin:0;color:var(--text-strong);font-family:var(--font-sans);font-size:1.35rem;font-weight:600;letter-spacing:-.025em}
    .so-command p:last-child{margin:5px 0 0;color:var(--text-subtle);font-size:.8rem}
    .so-command__actions{display:flex;align-items:flex-start;justify-content:flex-end;gap:7px;flex-wrap:wrap}
    .so-command__actions a,.so-command__status{display:inline-flex;align-items:center;min-height:31px;padding:6px 10px;border:1px solid var(--so-line);border-radius:8px;background:var(--so-base);color:var(--text-muted);font-size:.74rem;font-weight:600;text-decoration:none}
    .so-command__actions a:hover{border-color:var(--border-strong);color:var(--text-strong);background:var(--bg-surface)}
    .so-command__status{gap:7px}.so-command__status::before{content:"";width:6px;height:6px;border-radius:var(--ds-radius-sm, 3px);background:var(--accent-primary)}
    .so-ops{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--so-line);border-radius:10px;background:var(--so-base);overflow:hidden}
    .so-ops a{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:11px 13px;border-right:1px solid var(--so-line);color:inherit;text-decoration:none}
    .so-ops a:last-child{border-right:0}.so-ops a:hover{background:rgba(255,255,255,.035)}
    .so-ops__label{color:var(--text-subtle);font-size:.66rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase}
    .so-ops__value{grid-row:1/span 2;grid-column:2;color:var(--text-strong);font-size:1.1rem;font-weight:600;font-variant-numeric:tabular-nums}
    .so-ops__detail{color:var(--text-muted);font-size:.72rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .so-workbench{display:grid;grid-template-columns:196px minmax(0,1fr);gap:18px;align-items:start}
    .so-sidebar{position:sticky;top:calc(var(--nav-height) + 14px);display:grid;gap:14px}.so-sidebar__group{display:grid;gap:3px}
    .so-sidebar__label{padding:0 8px 4px;color:var(--text-subtle);font-size:.64rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
    .so-tabs{display:grid;gap:2px;padding:0;border:0;border-radius:0;background:transparent;overflow:visible}
    .so-tab{display:flex;align-items:center;min-height:34px;padding:7px 9px;border-radius:6px;color:var(--text-muted);font-size:.78rem;font-weight:600}.so-tab::after{display:none}
    .so-tab:hover{background:rgba(255,255,255,.04);color:var(--text-strong)}
    ${TABS.map((tab) => `.staff-os:has(#sot-${tab.id}:checked) .so-tab[for="sot-${tab.id}"]{color:var(--text-strong);background:rgba(255,255,255,.075);box-shadow:inset 0 0 0 1px var(--so-line)}`).join("")}
    .so-toolnav{display:grid;gap:2px}.so-toolnav a{display:flex;justify-content:space-between;padding:7px 9px;border-radius:6px;color:var(--text-muted);font-size:.76rem;text-decoration:none}.so-toolnav a::after{content:"›";color:var(--text-subtle)}
    .so-toolnav a:hover{background:rgba(255,255,255,.04);color:var(--text-strong)}.so-main{min-width:0;display:grid;gap:12px}
    .so-welcome{display:none}.so-identity{grid-template-columns:auto minmax(0,1fr) auto;gap:12px;padding:12px 14px;border-color:var(--so-line);border-radius:10px;background:var(--so-base);box-shadow:none}
    .so-emblem{width:42px;height:42px;border-radius:8px}.so-emblem img,.so-emblem__ring{border-radius:8px}.so-id__name{font-family:var(--font-sans);font-size:.95rem}.so-id__meta{margin-top:5px}
    .so-badges{display:none}.so-chip,.so-pill{padding:2px 7px;border-radius:6px;font-size:.66rem}.so-pill::before{width:5px;height:5px}
    .so-rail{border-color:var(--so-line);border-radius:10px;background:var(--so-base)}.so-rail__item{padding:10px 12px;border-color:var(--so-line)}.so-rail__v{font-family:var(--font-sans);font-size:1.05rem;font-variant-numeric:tabular-nums}
    .so-panel{animation:none}.so-block{padding:14px;border-color:var(--so-line);border-radius:10px;background:var(--so-base)}.so-block__h{margin-bottom:12px}.so-block__h h3{font-family:var(--font-sans);font-size:.84rem}
    .so-grid{gap:12px}.so-row,.so-action__item,.so-rank,.so-roster a{padding:10px 11px;border-color:var(--so-line);border-radius:8px;background:var(--so-raised)}.so-action{gap:6px}.so-action__item{grid-template-columns:auto minmax(0,1fr) auto;gap:9px}
    .so-row__t,.so-action__title,.so-rank__n{font-size:.8rem}.so-row__s,.so-action__detail,.so-rank__d{font-size:.71rem}.so-action__mark{width:20px;height:20px;border-radius:5px}.so-action__link{border-radius:5px}
    .so-eyebrow{margin:2px 0 -3px;font-size:.64rem;letter-spacing:.08em}.so-divider{margin:3px 0;background:var(--so-line)}.so-meter__track{height:5px;border-radius:2px}.so-meter__fill{border-radius:2px}
    @media(max-width:980px){.so-workbench{grid-template-columns:1fr}.so-sidebar{position:static}.so-sidebar__group--tools{display:none}.so-tabs{display:flex;overflow-x:auto}.so-tab{white-space:nowrap}.so-ops{grid-template-columns:repeat(2,1fr)}}
    @media(max-width:640px){.so-command{display:grid}.so-command__actions{justify-content:flex-start}.so-command__actions a{display:none}.so-ops{grid-template-columns:1fr}.so-ops a{border-right:0;border-bottom:1px solid var(--so-line)}.so-ops a:last-child{border-bottom:0}.so-identity{grid-template-columns:auto 1fr}.so-id__view{display:none}}

    /* ── Light mode ──────────────────────────────────────────────────────
       This console was the worst light-mode surface in the product: 346
       measured defects across its six pages, including 75 runs of text at
       under 1.8:1, ink painted onto a #0d1015 panel.

       Almost all of it comes from three page-local custom properties, not
       from forty separate rules. --so-base/--so-raised are literal dark
       fills and --so-line is white at 9% alpha, which is a line you can only
       see against black. A custom property is resolved from the nearest
       ancestor that declares it, so no amount of token work in the shell can
       reach these, they can only be fixed where .staff-os declares them.
       Repointing the three values re-colours every consumer at once. */
    html[data-color-mode="light"] body .staff-os{--so-line:rgba(24,43,48,.14);--so-base:var(--ds-surface);--so-raised:var(--ds-canvas-raised)}
    /* The console sits directly on the page, so its own panels are the white
       cards and the field behind them is the canvas, the reverse of dark
       mode, where the panel is lighter than the page. */
    html[data-color-mode="light"] body .staff-os{background:transparent}
    html[data-color-mode="light"] body :is(.so-block,.so-identity,.so-rail,.so-ops,.so-tabs){background:var(--ds-surface);border-color:var(--ds-border);color:var(--ds-text-body)}
    html[data-color-mode="light"] body :is(.so-row,.so-action__item,.so-rank,.so-roster a){background:var(--ds-canvas-raised);border-color:var(--ds-border);color:var(--ds-text-body)}
    html[data-color-mode="light"] body :is(.so-block__h h3,.so-id__name,.so-rail__v,.so-ops__value,.so-row__t,.so-action__title,.so-rank__n,.so-leg__v,.so-comp__val,.so-vote__pct,.so-meter__top b,.so-command h1){color:var(--ds-text)}
    html[data-color-mode="light"] body :is(.so-sub,.so-muted,.so-empty,.so-id__view,.so-ops__label,.so-rail__k,.so-row__s,.so-action__detail,.so-rank__d,.so-eyebrow,.so-command__crumb,.so-command p:last-child,.so-leg__l,.so-ops__detail,.so-anon-note){color:var(--ds-text-muted)}
    /* --text-subtle is 4.6:1 on the canvas but these labels sit on white
       cards inside a dense console; muted (5.8:1) is the floor here. */
    html[data-color-mode="light"] body .so-comp__label,html[data-color-mode="light"] body .so-vote__name{color:var(--ds-text-muted)}
    html[data-color-mode="light"] body .so-id__view a,html[data-color-mode="light"] body .so-anon-note b{color:var(--ds-link)}

    /* Tracks and bars are white-alpha over black. On a light card they are
       white on white, the meter reads as empty at every value. */
    html[data-color-mode="light"] body :is(.so-meter__track,.so-vote__bar){background:var(--ds-canvas-raised)}
    html[data-color-mode="light"] body .so-vote__fill{background:var(--ds-border-strong)}
    html[data-color-mode="light"] body .so-divider{background:var(--ds-border)}

    /* Hover and selected states are all rgba(255,255,255,.035–.075). */
    html[data-color-mode="light"] body :is(.so-ops a:hover,.so-tab:hover,.so-toolnav a:hover){background:var(--ds-surface-hover);color:var(--ds-text)}
    html[data-color-mode="light"] body .staff-os .so-tab{color:var(--ds-text-muted)}
    ${TABS.map((tab) => `html[data-color-mode="light"] body .staff-os:has(#sot-${tab.id}:checked) .so-tab[for="sot-${tab.id}"]{color:var(--ds-text);background:var(--ds-surface-selected);box-shadow:inset 0 0 0 1px var(--ds-border)}`).join("")}

    /* The command-bar pills and the select carry their fill inline or from
       --so-base; both need their ink stated alongside it. */
    html[data-color-mode="light"] body :is(.so-command__actions a,.so-command__status){background:var(--ds-surface);border-color:var(--ds-border);color:var(--ds-text-muted)}
    html[data-color-mode="light"] body .so-command__actions a:hover{background:var(--ds-surface-hover);border-color:var(--ds-border-strong);color:var(--ds-text)}
    html[data-color-mode="light"] body .so-select{background:var(--ds-surface);border-color:var(--ds-border-strong);color:var(--ds-text)}
    html[data-color-mode="light"] body :is(.so-vote button,.so-up){background:var(--ds-surface);border-color:var(--ds-border);color:var(--ds-text-muted)}
    html[data-color-mode="light"] body :is(.so-vote button:hover,.so-up:hover){border-color:var(--ds-border-strong);color:var(--ds-text)}
    html[data-color-mode="light"] body :is(.so-chip,.so-pill){background:var(--ds-canvas-raised);color:var(--ds-text-muted)}
    html[data-color-mode="light"] body .so-action__mark{background:var(--ds-canvas-raised);color:var(--ds-text)}

    /* The competency radar is an inline SVG drawn with currentColor strokes
       inherited from the dark panel, so on a white card the whole chart
       disappears. Stroke and label colour both have to be restated. */
    html[data-color-mode="light"] body .so-radar :is(path,line,polygon,circle){stroke:var(--ds-border-strong)}
    html[data-color-mode="light"] body .so-radar text{fill:var(--ds-text-muted)}
    `;
};

// ── small render helpers ────────────────────────────────────────────────────
const meter = (
    label: string,
    value: string,
    percent: number,
    tone?: string,
) => {
    const width = Math.max(0, Math.min(100, percent));
    const toneAttr = tone ? ` data-tone="${tone}"` : "";
    return `<div class="so-meter"><div class="so-meter__top"><span>${label}</span><b>${value}</b></div><div class="so-meter__track"><div class="so-meter__fill"${toneAttr} style="width:${width}%"></div></div></div>`;
};

const dots = (score: number) =>
    `<div class="so-dots">${Array.from({ length: 5 }, (_, i) => `<span class="${i < Math.round(score) ? "on" : ""}"></span>`).join("")}</div>`;

const block = (title: string, body: string, sub?: string) =>
    `<div class="so-block"><div class="so-block__h"><h3>${escapeHtml(title)}</h3>${sub ? `<span class="so-sub">${escapeHtml(sub)}</span>` : ""}</div>${body}</div>`;

const pill = (text: string, tone: string) =>
    `<span class="so-pill so-pill--${tone}">${escapeHtml(text)}</span>`;

const empty = (text: string) =>
    `<div class="so-empty">${escapeHtml(text)}</div>`;

const button = (
    label: string,
    tone: "primary" | "secondary" | "ghost" | "danger",
    name?: string,
    value?: string,
) =>
    `<button type="submit" class="button button-${tone} button-sm"${name ? ` name="${name}" value="${escapeHtml(value ?? "")}"` : ""}>${escapeHtml(label)}</button>`;

const departmentSelect = (name: string, includeNone: boolean) => {
    const opts = [
        ...(includeNone ? [`<option value="">— None,</option>`] : []),
        ...DEPARTMENT_CHOICES.map(
            (choice) =>
                `<option value="${choice.value}">${escapeHtml(choice.name)}</option>`,
        ),
    ].join("");
    return `<select name="${name}" class="so-select" style="padding:9px 12px;border-radius:var(--radius-sm);border:1px solid var(--border-soft);background:var(--ds-surface);color:var(--ds-text);font:inherit;width:100%">${opts}</select>`;
};

const eyebrow = (text: string) =>
    `<p class="so-eyebrow">${escapeHtml(text)}</p>`;
const divider = () => `<div class="so-divider"></div>`;

type Badge = {
    label: string;
    tone: "good" | "warn" | "gold" | "neutral";
    icon: string;
};

const badgesFor = (board: StaffProfileBoard): Badge[] => {
    const out: Badge[] = [];
    const avgQuota = board.quota.length
        ? Math.round(
              board.quota.reduce((s, q) => s + q.percent, 0) /
                  board.quota.length,
          )
        : 0;

    if (board.isSuperuser)
        out.push({ label: "Superuser", tone: "gold", icon: "★" });
    if (board.highestRank === "department_leader")
        out.push({ label: "Division Leader", tone: "gold", icon: "◆" });
    else if (board.highestRank === "team_leader")
        out.push({ label: "Team Leader", tone: "good", icon: "◆" });

    if (board.evaluation.sampleSize && board.evaluation.overall >= 4.5)
        out.push({ label: "Top performer", tone: "gold", icon: "★" });
    if (board.trustScore >= 80)
        out.push({ label: "Trusted", tone: "good", icon: "✓" });
    if (avgQuota >= 100)
        out.push({ label: "Quota crushed", tone: "good", icon: "▲" });
    else if (avgQuota >= 50)
        out.push({ label: "On track", tone: "warn", icon: "▲" });
    if (board.departments.length && board.activeStrikes === 0)
        out.push({ label: "Spotless record", tone: "good", icon: "✓" });
    if (board.activeStrikes > 0)
        out.push({
            label: `${board.activeStrikes} strike${board.activeStrikes === 1 ? "" : "s"}`,
            tone: "warn",
            icon: "!",
        });
    if (board.vinTokens >= 100000)
        out.push({ label: "100k club", tone: "gold", icon: "◈" });
    else if (board.vinTokens >= 10000)
        out.push({ label: "10k club", tone: "good", icon: "◈" });

    return out.slice(0, 6);
};

const renderBadges = (badges: Badge[]) =>
    badges.length
        ? `<div class="so-badges">${badges
              .map(
                  (b) =>
                      `<span class="so-badge so-badge--${b.tone}"><i>${b.icon}</i>${escapeHtml(b.label)}</span>`,
              )
              .join("")}</div>`
        : "";

type ActionTone = "good" | "warn" | "bad" | "info";

type StaffActionItem = {
    title: string;
    detail: string;
    tone: ActionTone;
    href?: string;
    label?: string;
};

const renderActionList = (items: StaffActionItem[]) =>
    items.length
        ? `<div class="so-action">${items
              .map((item) => {
                  const mark =
                      item.tone === "good"
                          ? "✓"
                          : item.tone === "warn"
                            ? "!"
                            : item.tone === "bad"
                              ? "!"
                              : "i";
                  return `<div class="so-action__item"><span class="so-action__mark" data-tone="${item.tone}">${mark}</span><span><span class="so-action__title">${escapeHtml(item.title)}</span><span class="so-action__detail">${escapeHtml(item.detail)}</span></span>${item.href ? `<a class="so-action__link" href="${escapeHtml(item.href)}">${escapeHtml(item.label ?? "Open")}</a>` : ""}</div>`;
              })
              .join("")}</div>`
        : empty("No urgent actions. Keep the cycle moving.");

const averageQuotaPercent = (board: StaffProfileBoard) =>
    board.quota.length
        ? Math.round(
              board.quota.reduce((sum, q) => sum + q.percent, 0) /
                  board.quota.length,
          )
        : 0;

const buildPersonalActions = (
    board: StaffProfileBoard,
    guildId: string,
    viewingSelf: boolean,
): StaffActionItem[] => {
    const avgQuota = averageQuotaPercent(board);
    const weakestCompetency = COMPETENCIES.map((competency) => ({
        ...competency,
        score: board.evaluation.averages[competency.key] || 0,
    }))
        .filter((entry) => entry.score > 0)
        .sort((left, right) => left.score - right.score)[0];
    const actions: StaffActionItem[] = [];

    if (board.leaveStatus === "on_leave") {
        actions.push({
            title: "Protect your leave window",
            detail: "Your workspace shows you on leave. Keep coverage expectations explicit and avoid taking new work until you return.",
            tone: "warn",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=leaves`,
            label: "Leaves",
        });
    } else if (board.leaveStatus === "returning") {
        actions.push({
            title: "Plan your return",
            detail: "You are close to returning from leave. Review active work and ask a leader where to restart.",
            tone: "info",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=leaves`,
            label: "Leaves",
        });
    }

    if (board.activeStrikes > 0) {
        actions.push({
            title: "Repair standing",
            detail: `${board.activeStrikes} active strike${board.activeStrikes === 1 ? "" : "s"} are affecting trust. Ask for a clear recovery checkpoint and document progress.`,
            tone: "bad",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=record`,
            label: "Record",
        });
    }

    if (board.quota.length && avgQuota < 50) {
        const lowest = [...board.quota].sort(
            (left, right) => left.percent - right.percent,
        )[0]!;
        actions.push({
            title: "Recover quota pace",
            detail: `${lowest.departmentLabel} is at ${lowest.percent}%. Prioritize the next ${Math.max(1, lowest.target - lowest.counted)} counted action${Math.max(1, lowest.target - lowest.counted) === 1 ? "" : "s"}.`,
            tone: "bad",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=quota`,
            label: "Quota",
        });
    } else if (board.quota.length && avgQuota < 100) {
        actions.push({
            title: "Push to full reward",
            detail: `Your quota average is ${avgQuota}%. A few focused actions can move this cycle into reward territory.`,
            tone: "warn",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=quota`,
            label: "Quota",
        });
    } else if (board.quota.length) {
        actions.push({
            title: "Bank the momentum",
            detail: `Quota average is ${avgQuota}%. Keep a small buffer so late-cycle surprises do not erase the reward tier.`,
            tone: "good",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=quota`,
            label: "Quota",
        });
    }

    if (!board.evaluation.sampleSize) {
        actions.push({
            title: "Get your first evaluation",
            detail: "No leader evaluation is recorded yet. Ask for one after a meaningful work sample so promotion checks have context.",
            tone: "info",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=overview`,
            label: "Overview",
        });
    } else if (weakestCompetency && weakestCompetency.score < 3) {
        actions.push({
            title: `Improve ${weakestCompetency.label.toLowerCase()}`,
            detail: `${weakestCompetency.label} is your lowest scored competency at ${weakestCompetency.score.toFixed(1)}/5. Pick one visible behavior to improve this cycle.`,
            tone: "warn",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=overview`,
            label: "Profile",
        });
    }

    if (board.promotionEligible && viewingSelf) {
        actions.push({
            title: "Prepare a promotion review",
            detail:
                board.promotionNote ||
                "You meet the current eligibility checks. Submit the request with recent examples ready.",
            tone: "good",
            href: `/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=promotions`,
            label: "Request",
        });
    }

    return actions.slice(0, 5);
};

const buildReadinessBlock = (board: StaffProfileBoard) => {
    const avgQuota = averageQuotaPercent(board);
    const evaluationScore = board.evaluation.sampleSize
        ? Math.round((board.evaluation.overall / 5) * 100)
        : 50;
    const readiness = Math.round(
        board.trustScore * 0.35 +
            board.activityScore * 0.25 +
            Math.min(100, avgQuota) * 0.25 +
            evaluationScore * 0.15,
    );
    return block(
        "Readiness snapshot",
        [
            meter(
                "Leadership trust",
                `${board.trustScore}/100`,
                board.trustScore,
                board.trustScore < 50
                    ? "bad"
                    : board.trustScore < 70
                      ? "warn"
                      : undefined,
            ),
            meter(
                "Operations pace",
                `${board.activityScore}/100`,
                board.activityScore,
                board.activityScore < 35
                    ? "bad"
                    : board.activityScore < 65
                      ? "warn"
                      : undefined,
            ),
            meter(
                "Cycle readiness",
                `${readiness}/100`,
                readiness,
                readiness < 50 ? "bad" : readiness < 75 ? "warn" : undefined,
            ),
        ].join(""),
        board.evaluation.sampleSize
            ? `Evaluation signal ${board.evaluation.overall.toFixed(1)}/5`
            : "Evaluation signal pending",
    );
};

// Pentagon radar of the five competency averages (0–5), on the design tokens.
const competencyRadar = (averages: CompetencyAverages, hasData: boolean) => {
    const cx = 105;
    const cy = 105;
    const R = 78;
    const point = (i: number, r: number): [number, number] => {
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / COMPETENCIES.length;
        return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
    };
    const polyAt = (r: number) =>
        COMPETENCIES.map((_, i) =>
            point(i, r)
                .map((n) => n.toFixed(1))
                .join(","),
        ).join(" ");

    const rings = [1, 2, 3, 4, 5]
        .map(
            (level) =>
                `<polygon points="${polyAt((level / 5) * R)}" fill="none" stroke="rgba(255,255,255,0.06)" />`,
        )
        .join("");
    const axes = COMPETENCIES.map((_, i) => {
        const [x, y] = point(i, R);
        return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.06)" />`;
    }).join("");
    const labels = COMPETENCIES.map((c, i) => {
        const [x, y] = point(i, R + 15);
        return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="rgba(247,244,239,0.62)" font-size="8.5" text-anchor="middle" dominant-baseline="middle">${escapeHtml(c.label.slice(0, 4))}</text>`;
    }).join("");
    const dataPoly = hasData
        ? `<polygon points="${COMPETENCIES.map((c, i) =>
              point(i, ((averages[c.key] || 0) / 5) * R)
                  .map((n) => n.toFixed(1))
                  .join(","),
          ).join(
              " ",
          )}" fill="rgba(95,227,197,0.16)" stroke="#5fe3c5" stroke-width="2" stroke-linejoin="round" />`
        : "";
    const dots = hasData
        ? COMPETENCIES.map((c, i) => {
              const [x, y] = point(i, ((averages[c.key] || 0) / 5) * R);
              return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="#5fe3c5" />`;
          }).join("")
        : "";
    return `<svg viewBox="0 0 210 210" role="img" aria-label="Competency radar">${rings}${axes}${dataPoly}${dots}${labels}</svg>`;
};

const radarLegend = (averages: CompetencyAverages, hasData: boolean) =>
    `<div class="so-legend">${COMPETENCIES.map((c) => {
        const v = averages[c.key] || 0;
        const pct = (v / 5) * 100;
        const low = hasData && v > 0 && v < 3 ? ' data-low="1"' : "";
        return `<div class="so-leg"><span class="so-leg__l" title="${escapeHtml(c.blurb)}">${escapeHtml(c.label)}</span><span class="so-leg__t"><span class="so-leg__f"${low} style="width:${pct}%"></span></span><span class="so-leg__v">${hasData && v ? v.toFixed(1) : "—"}</span></div>`;
    }).join("")}</div>`;

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        const next = encodeURIComponent(req.originalUrl || "/staff/workspace");
        return res.redirect(`/login/start?next=${next}`);
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const sessionUser = buildSessionUser(session);
    if (sessionUser)
        sessionUser.staffAccess = access ?? sessionUser.staffAccess ?? null;

    const isStaff = access.isSuperuser || access.departments.length > 0;
    const isLeader = access.isSuperuser || hasAnyDepartmentLeader(access);

    if (!isStaff) {
        return res.status(403).send(
            renderPage({
                title: "Staff workspace",
                description: "Your staff operating system.",
                navActive: "staff",
                sessionUser,
                showStaffNav: true,
                body: `<style>${buildStyles()}</style><div class="so-empty" style="margin-top:24px">You are not enrolled as staff in this server.</div>`,
            }),
        );
    }

    const active = await resolveActiveStaffGuild(
        session.user.id,
        typeof req.query.guild === "string" ? req.query.guild : null,
        access,
    );
    const guildId = active.guildId;

    const requestedUser =
        isLeader && typeof req.query.user === "string"
            ? req.query.user.trim()
            : null;
    const targetUserId = requestedUser || session.user.id;
    const viewingSelf = targetUserId === session.user.id;
    const tabParam =
        typeof req.query.tab === "string" ? req.query.tab : "overview";
    const activeTab: TabId = TABS.some((tab) => tab.id === tabParam)
        ? (tabParam as TabId)
        : "overview";
    const flash = typeof req.query.flash === "string" ? req.query.flash : null;

    // Gather everything for the viewed staffer.
    const board = await getStaffProfileBoard(targetUserId, guildId);
    const [
        rewards,
        myLeaves,
        pendingLeaves,
        myPromotions,
        punishments,
        evaluations,
        audit,
    ] = await Promise.all([
        getRewardHistory(targetUserId, guildId),
        getUserLeaves(targetUserId, guildId),
        isLeader ? listPendingLeaves(guildId) : Promise.resolve([]),
        getUserPromotionRequests(targetUserId, guildId),
        listPunishments(targetUserId, guildId),
        listEvaluations(targetUserId, guildId),
        listStaffAudit(guildId, { targetId: targetUserId, limit: 25 }),
    ]);

    // Consultative-republic data (guild-wide, shown on every workspace).
    const [suggestions, polls, anonReports, quotaRules] = await Promise.all([
        listSuggestions(guildId),
        listPolls(guildId),
        isLeader ? listAnonymousReports(guildId) : Promise.resolve([]),
        isLeader
            ? Prisma.staffQuotaRule.findMany({
                  where: { guildId },
                  orderBy: [{ department: "asc" }],
              })
            : Promise.resolve([]),
    ]);
    const pollResults = await Promise.all(
        polls.map((poll) =>
            getPollResults(poll.id, poll.options.length, session.user.id),
        ),
    );

    // Identity for header + (leader) pending-leave authors + roster.
    const idsToResolve = [targetUserId, ...pendingLeaves.map((l) => l.userId)];
    const identities = await resolveStaffIdentities(idsToResolve);
    const targetIdentity: StaffIdentity =
        viewingSelf && sessionUser
            ? {
                  username: sessionUser.username,
                  avatarUrl: sessionUser.avatarUrl,
              }
            : (identities.get(targetUserId) ?? {
                  username: null,
                  avatarUrl: null,
              });
    const displayName =
        targetIdentity.username ?? `Staff ${targetUserId.slice(0, 6)}`;
    const avatar = targetIdentity.avatarUrl ?? DEFAULT_AVATAR;

    // ── identity header ──
    const deptChips = board.departments.length
        ? board.departments
              .map(
                  (d) =>
                      `<span class="so-chip${d.rank ? " so-chip--rank" : ""}">${escapeHtml(d.label)}${d.rankLabel ? ` - ${escapeHtml(d.rankLabel)}` : ""}</span>`,
              )
              .join("")
        : `<span class="so-chip">No departments</span>`;
    const leaveTone =
        board.leaveStatus === "on_leave"
            ? "warn"
            : board.leaveStatus === "returning"
              ? "info"
              : "good";
    const identityHeader = `
        <div class="so-identity">
            <div class="so-emblem" style="--tier:${rankTier(board.highestRank)}">
                <div class="so-emblem__ring"></div>
                <img src="${escapeHtml(avatar)}" alt="" loading="lazy" />
            </div>
            <div>
                <div class="so-id__name">${escapeHtml(displayName)}</div>
                <div class="so-id__meta">
                    ${board.highestRankLabel ? `<span class="so-chip so-chip--rank">${escapeHtml(board.highestRankLabel)}</span>` : ""}
                    ${pill(board.leaveStatusLabel, leaveTone)}
                    ${deptChips}
                </div>
                ${renderBadges(badgesFor(board))}
            </div>
            <div class="so-id__view">
                ${viewingSelf ? "Your workspace" : `Viewing as leader<br/><a href="/staff/workspace?guild=${encodeURIComponent(guildId)}">← back to mine</a>`}
            </div>
        </div>`;

    // ── stat rail ──
    const avgQuota = board.quota.length
        ? Math.round(
              board.quota.reduce((s, q) => s + q.percent, 0) /
                  board.quota.length,
          )
        : 0;
    const statRail = `
        <div class="so-rail">
            <div class="so-rail__item"><span class="so-rail__k">Vintokens</span><span class="so-rail__v">${formatNumber(board.vinTokens)}</span></div>
            <div class="so-rail__item"><span class="so-rail__k">Trust</span><span class="so-rail__v">${board.trustScore}<small> / 100</small></span></div>
            <div class="so-rail__item"><span class="so-rail__k">Activity</span><span class="so-rail__v">${board.activityScore}<small> / 100</small></span></div>
            <div class="so-rail__item"><span class="so-rail__k">Quota avg</span><span class="so-rail__v">${avgQuota}<small>%</small></span></div>
            <div class="so-rail__item"><span class="so-rail__k">Evaluations</span><span class="so-rail__v">${board.evaluation.sampleSize}</span></div>
        </div>`;
    const quotaRemaining = board.quota.reduce(
        (sum, quota) => sum + Math.max(0, quota.target - quota.counted),
        0,
    );
    const commandHeader = `
        <header class="so-command">
            <div>
                <p class="so-command__crumb">Staff / Operations</p>
                <h1>${viewingSelf ? "Staff operations" : `Staff review: ${escapeHtml(displayName)}`}</h1>
                <p>${viewingSelf ? "Monitor workload, resolve queues, and keep your performance cycle on track." : "Review performance, standing, and development history."}</p>
            </div>
            <div class="so-command__actions">
                <span class="so-command__status">Staff access active</span>
                <a href="/staff/tickets">Ticket queue</a>
                <a href="/staff/appeals">Appeal queue</a>
                <a href="/staff">Moderation console</a>
            </div>
        </header>`;
    const operationsStrip = `
        <section class="so-ops" aria-label="Operational summary">
            <a href="/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=leaves"><span class="so-ops__label">Leave reviews</span><strong class="so-ops__value">${pendingLeaves.length}</strong><span class="so-ops__detail">${pendingLeaves.length ? "Awaiting decision" : "Queue clear"}</span></a>
            <a href="/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=assembly"><span class="so-ops__label">Staff proposals</span><strong class="so-ops__value">${suggestions.length}</strong><span class="so-ops__detail">${suggestions.length ? "Open for review" : "No open proposals"}</span></a>
            <a href="/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=quota"><span class="so-ops__label">Quota remaining</span><strong class="so-ops__value">${quotaRemaining}</strong><span class="so-ops__detail">${avgQuota}% average completion</span></a>
            <a href="/staff/workspace?guild=${encodeURIComponent(guildId)}&tab=record"><span class="so-ops__label">Active strikes</span><strong class="so-ops__value">${board.activeStrikes}</strong><span class="so-ops__detail">${board.activeStrikes ? "Standing needs attention" : "Record clear"}</span></a>
        </section>`;

    // ── OVERVIEW ──
    const hasEval = board.evaluation.sampleSize > 0;
    const score = (k: CompetencyKey) => board.evaluation.averages[k] || 0;
    const topComp = COMPETENCIES.filter((c) => score(c.key) >= 4).sort(
        (a, b) => score(b.key) - score(a.key),
    );
    const growthComp = COMPETENCIES.filter(
        (c) => score(c.key) > 0 && score(c.key) < 3,
    ).sort((a, b) => score(a.key) - score(b.key));

    const competencyBlock = block(
        "Competency profile",
        `<div class="so-radar">${competencyRadar(board.evaluation.averages, hasEval)}${radarLegend(board.evaluation.averages, hasEval)}</div>${hasEval ? "" : `<p class="so-muted" style="margin:14px 0 0">No evaluations yet. Leaders score these from the Team tab.</p>`}`,
        hasEval
            ? `${board.evaluation.sampleSize} review${board.evaluation.sampleSize === 1 ? "" : "s"} - overall ${board.evaluation.overall.toFixed(1)}/5`
            : "Awaiting first review",
    );
    const strengthItems = [
        ...topComp.map(
            (c) =>
                `<li><b>${escapeHtml(c.label)}</b> &middot; ${score(c.key).toFixed(1)}/5</li>`,
        ),
        ...board.evaluation.strengths.map((s) => `<li>${escapeHtml(s)}</li>`),
    ];
    const strengthsBlock = block(
        "Strengths",
        strengthItems.length
            ? `<ul class="so-sw">${strengthItems.join("")}</ul>`
            : empty("Strengths your leaders highlight will appear here."),
    );
    const growthItems = [
        ...growthComp.map(
            (c) =>
                `<li><b>${escapeHtml(c.label)}</b> &middot; ${score(c.key).toFixed(1)}/5, room to grow</li>`,
        ),
        ...board.evaluation.growthAreas.map((s) => `<li>${escapeHtml(s)}</li>`),
    ];
    const growthBlock = block(
        "Growth areas",
        growthItems.length
            ? `<ul class="so-sw so-sw--growth">${growthItems.join("")}</ul>`
            : empty("Development areas will appear here, framed as growth."),
    );
    const personalActionsBlock = block(
        viewingSelf ? "Action plan" : "Recommended focus",
        renderActionList(buildPersonalActions(board, guildId, viewingSelf)),
        viewingSelf
            ? "Computed from your current standing"
            : "Computed from their current standing",
    );
    const readinessBlock = buildReadinessBlock(board);
    const quotaMini = block(
        "This cycle",
        board.quota.length
            ? board.quota
                  .map((q) =>
                      meter(
                          `${q.departmentLabel}`,
                          `${q.counted}/${q.target} - ${q.percent}%`,
                          q.percent,
                          q.percent >= 100
                              ? undefined
                              : q.percent >= 50
                                ? "warn"
                                : "bad",
                      ),
                  )
                  .join("")
            : empty("No quota-bearing departments."),
        "Targets reset each cycle",
    );
    const promotionMini = block(
        "Promotion",
        `<p class="${board.promotionEligible ? "" : "so-muted"}" style="margin:0 0 6px">${board.promotionEligible ? "✓ " : ""}${escapeHtml(board.promotionNote ?? "")}</p>`,
    );

    const overviewPanel = `
        <div class="so-panel" data-panel="overview">
            ${eyebrow("Performance")}
            <div class="so-grid so-grid--2">
                ${competencyBlock}
                <div class="so-grid">${quotaMini}${promotionMini}</div>
            </div>
            ${divider()}
            ${eyebrow("Feedback")}
            <div class="so-grid so-grid--2">
                ${strengthsBlock}
                ${growthBlock}
            </div>
            ${divider()}
            ${eyebrow("Next best moves")}
            <div class="so-grid so-grid--2">
                ${personalActionsBlock}
                ${readinessBlock}
            </div>
        </div>`;

    // ── QUOTA ──
    const tierBlock = block(
        "Reward tiers",
        `<div class="so-grid so-grid--3">
            ${block("50% reached", `<div class="so-rail__v">${formatNumber(REWARD_AMOUNTS.half)}<small> Vintokens</small></div>`)}
            ${block("100% reached", `<div class="so-rail__v">${formatNumber(REWARD_AMOUNTS.full)}<small> Vintokens</small></div>`)}
            ${block("150% reached", `<div class="so-rail__v">${formatNumber(REWARD_AMOUNTS.bonus)}<small> Vintokens</small></div>`)}
        </div>`,
    );
    const quotaRuleRows = quotaRules.length
        ? `<div class="so-list">${quotaRules
              .map(
                  (rule) =>
                      `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${escapeHtml(
                          isDepartmentKey(rule.department)
                              ? departmentLabel(rule.department)
                              : rule.department,
                      )}${rule.rank ? ` - ${escapeHtml(rankLabel(rule.rank as Parameters<typeof rankLabel>[0]))}` : ""}</span><span class="so-row__s">${escapeHtml(
                          QUOTA_METRIC_LABELS[rule.metric as QuotaMetric] ??
                              rule.metric,
                      )}</span></div><div class="so-row__side"><strong>${rule.target}</strong> / ${rule.period === "weekly" ? "week" : "month"}</div></div>`,
              )
              .join("")}</div>`
        : empty(
              "No custom rules yet, departments use their built-in defaults.",
          );
    const quotaRuleForm = `
        <form method="POST" action="/staff/workspace" class="so-form">
            <input type="hidden" name="action" value="quota_rule_set" />
            <input type="hidden" name="guild" value="${escapeHtml(guildId)}" />
            <input type="hidden" name="tab" value="quota" />
            <div class="so-form__row so-form__row--2">
                <div class="field"><label for="qr-dept">Department</label>${departmentSelect("department", false)}</div>
                <div class="field"><label for="qr-metric">Counts</label>
                    <select id="qr-metric" name="metric" data-select-panel required>
                        ${QUOTA_METRIC_KEYS.map(
                            (key) =>
                                `<option value="${key}">${escapeHtml(QUOTA_METRIC_LABELS[key])}</option>`,
                        ).join("")}
                    </select>
                </div>
            </div>
            <div class="so-form__row so-form__row--2">
                <div class="field"><label for="qr-target">Target per cycle</label><input id="qr-target" type="number" name="target" min="1" max="10000" required placeholder="e.g. 30" /></div>
                <div class="field"><label for="qr-period">Cycle length</label>
                    <select id="qr-period" name="period" data-select-panel>
                        <option value="monthly">Monthly</option>
                        <option value="weekly">Weekly</option>
                    </select>
                </div>
            </div>
            <div>${button("Save rule", "primary")}</div>
        </form>`;
    const quotaRulesBlock = isLeader
        ? block(
              "Quota rules",
              `${quotaRuleRows}${divider()}${quotaRuleForm}`,
              "Saving a rule replaces the existing one for that department and metric. Staff see the change at the next page load.",
          )
        : "";
    const quotaPanel = `
        <div class="so-panel" data-panel="quota">
            ${eyebrow("Quota & rewards")}
            ${block(
                "Quota progress",
                board.quota.length
                    ? board.quota
                          .map((q) =>
                              meter(
                                  `${q.departmentLabel} - ${q.cycleKey}`,
                                  `${q.counted}/${q.target} - ${q.percent}% - ${q.tier}${q.auto ? " - auto" : ""}${q.rewarded ? " - rewarded" : ""}`,
                                  q.percent,
                                  q.percent >= 100
                                      ? undefined
                                      : q.percent >= 50
                                        ? "warn"
                                        : "bad",
                              ),
                          )
                          .join("")
                    : empty("No quota-bearing departments."),
                isLeader
                    ? "Manage the rules below or with /staff quota set in Discord"
                    : "Progress counts automatically for reports and tickets; other work is logged by leads",
            )}
            ${quotaRulesBlock}
            ${tierBlock}
            ${block(
                "Reward history",
                rewards.length
                    ? `<div class="so-list">${rewards
                          .map(
                              (r) =>
                                  `<div class="so-row"><div class="so-row__main"><span class="so-row__t">+${formatNumber(r.amount)} Vintokens</span><span class="so-row__s">${escapeHtml(r.reason)}</span></div><div class="so-row__side so-muted">${ymd(r.createdAt)}</div></div>`,
                          )
                          .join("")}</div>`
                    : empty("No rewards earned yet."),
            )}
        </div>`;

    // ── LEAVES ──
    const leaveSelfForm = viewingSelf
        ? block(
              "Request a leave",
              `<form method="POST" action="/staff/workspace" class="so-form">
                <input type="hidden" name="action" value="leave_submit" />
                <input type="hidden" name="guild" value="${escapeHtml(guildId)}" />
                <input type="hidden" name="tab" value="leaves" />
                <div class="field"><label for="lr-reason">Reason</label><textarea id="lr-reason" name="reason" rows="2" required></textarea></div>
                <div class="so-form__row so-form__row--2">
                    <div class="field"><label for="lr-start">Start</label><input id="lr-start" type="date" name="start" required /></div>
                    <div class="field"><label for="lr-end">End</label><input id="lr-end" type="date" name="end" required /></div>
                </div>
                <div class="field"><label>Affected department</label>${departmentSelect("department", true)}</div>
                <label class="so-check"><input type="checkbox" name="emergency" value="1" /> Emergency leave</label>
                <div>${button("Submit request", "primary")}</div>
              </form>`,
          )
        : "";
    const myLeavesBlock = block(
        viewingSelf ? "Your requests" : "Their requests",
        myLeaves.length
            ? `<div class="so-list">${myLeaves
                  .map(
                      (l) =>
                          `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${ymd(l.startDate)} → ${ymd(l.endDate)}${l.emergency ? " - emergency" : ""}</span><span class="so-row__s">${escapeHtml(l.reason)}${l.reviewNote ? `, note: ${escapeHtml(l.reviewNote)}` : ""}</span></div><div class="so-row__side">${pill(l.status, STATUS_TONE[l.status] ?? "info")}</div></div>`,
                  )
                  .join("")}</div>`
            : empty("No leave requests."),
    );
    const pendingLeavesBlock =
        isLeader && pendingLeaves.length
            ? block(
                  "Pending review",
                  `<div class="so-list">${pendingLeaves
                      .map((l) => {
                          const who =
                              identities.get(l.userId)?.username ?? l.userId;
                          return `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${escapeHtml(who)}${l.emergency ? " - emergency" : ""}</span><span class="so-row__s">${ymd(l.startDate)} → ${ymd(l.endDate)} - ${escapeHtml(l.reason)}</span>
                            <form method="POST" action="/staff/workspace" class="so-inline-form">
                                <input type="hidden" name="action" value="leave_review" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="leaves" /><input type="hidden" name="leaveId" value="${escapeHtml(l.id)}" />
                                <input type="text" name="note" placeholder="Optional note" />
                                ${button("Approve", "primary", "decision", "approve")}
                                ${button("Reject", "danger", "decision", "reject")}
                                ${button("Need info", "ghost", "decision", "request_info")}
                            </form></div></div>`;
                      })
                      .join("")}</div>`,
              )
            : "";
    const leavesPanel = `<div class="so-panel" data-panel="leaves">${eyebrow("Leaves of absence")}${leaveSelfForm ? `<div class="so-grid so-grid--2">${leaveSelfForm}${myLeavesBlock}</div>` : myLeavesBlock}${pendingLeavesBlock ? `${divider()}${eyebrow("Review queue")}${pendingLeavesBlock}` : ""}</div>`;

    // ── PROMOTIONS ──
    const myDeptKeys = Array.from(new Set(board.departments.map((d) => d.key)));
    const eligibilityResults = await Promise.all(
        myDeptKeys.map((dept) =>
            evaluateEligibility(targetUserId, guildId, dept),
        ),
    );
    const openPromoByDept = new Set(
        myPromotions
            .filter(
                (p) => p.status === "pending" || p.status === "eligible_review",
            )
            .map((p) => p.department),
    );
    const eligibilityBlocks = eligibilityResults.length
        ? eligibilityResults
              .map((result, i) => {
                  const dept = myDeptKeys[i]!;
                  const checks = result.checks
                      .map(
                          (c) =>
                              `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${c.passed ? "✓" : "○"} ${escapeHtml(c.label)}</span><span class="so-row__s">${escapeHtml(c.detail)}</span></div></div>`,
                      )
                      .join("");
                  const cta =
                      viewingSelf &&
                      !openPromoByDept.has(dept) &&
                      result.nextRank
                          ? `<form method="POST" action="/staff/workspace" style="margin-top:12px"><input type="hidden" name="action" value="promotion_request" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="promotions" /><input type="hidden" name="department" value="${escapeHtml(dept)}" />${button("Request review", result.eligible ? "primary" : "ghost")}</form>`
                          : openPromoByDept.has(dept)
                            ? `<p class="so-muted" style="margin:10px 0 0">Open request in review.</p>`
                            : "";
                  return block(
                      departmentLabel(dept),
                      `<div style="margin-bottom:10px">${pill(result.eligible ? "Eligible for review" : "Not yet eligible", result.eligible ? "good" : "bad")}</div><div class="so-list">${checks}</div><p class="so-muted" style="margin:12px 0 0">${escapeHtml(result.note)}</p>${cta}`,
                  );
              })
              .join("")
        : empty("No departments to evaluate.");
    const promoQueueBlock = isLeader
        ? await (async () => {
              const open = (await listPromotionRequests(guildId)).filter(
                  (p) =>
                      p.status === "pending" || p.status === "eligible_review",
              );
              if (!open.length) return "";
              const ids = await resolveStaffIdentities(
                  open.map((p) => p.userId),
              );
              return block(
                  "Promotion queue",
                  `<div class="so-list">${open
                      .map((p) => {
                          const who = ids.get(p.userId)?.username ?? p.userId;
                          return `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${escapeHtml(who)}, ${escapeHtml(departmentLabel(p.department as any))}</span><span class="so-row__s">${escapeHtml(p.fromRank)} → ${escapeHtml(p.toRank)} - ${p.eligible ? "eligible" : "not eligible"}</span>
                                <form method="POST" action="/staff/workspace" class="so-inline-form"><input type="hidden" name="action" value="promotion_review" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="promotions" /><input type="hidden" name="requestId" value="${escapeHtml(p.id)}" /><input type="text" name="note" placeholder="Optional note" />${button("Approve", "primary", "decision", "approve")}${button("Reject", "danger", "decision", "reject")}</form></div></div>`;
                      })
                      .join("")}</div>`,
              );
          })()
        : "";
    const promotionsPanel = `<div class="so-panel" data-panel="promotions">${eyebrow("Your eligibility")}<div class="so-grid so-grid--2">${eligibilityBlocks}</div>${promoQueueBlock ? `${divider()}${eyebrow("Review queue")}${promoQueueBlock}` : ""}</div>`;

    // ── RECORD ──
    const recordItems = [
        ...punishments.map((p) => ({
            when: p.createdAt,
            tone: p.type === "reminder" ? "warn" : "bad",
            t: `${p.type} - ${p.severity}${p.active ? "" : " - cleared"}`,
            s: p.reason,
        })),
        ...audit
            .filter((a) => a.action.startsWith("staff_"))
            .map((a) => ({
                when: a.createdAt,
                tone:
                    a.action.includes("reward") || a.action.includes("approve")
                        ? "good"
                        : "info",
                t: ACTIVITY_LABELS[a.action] ?? a.action,
                s: "",
            })),
    ].sort((a, b) => b.when.getTime() - a.when.getTime());
    const recordPanel = `<div class="so-panel" data-panel="record">${eyebrow("History & record")}${block(
        "Timeline",
        recordItems.length
            ? `<div class="so-time">${recordItems
                  .slice(0, 40)
                  .map(
                      (it) =>
                          `<div class="so-time__item" data-tone="${it.tone}"><div class="so-time__t">${escapeHtml(it.t)}</div><div class="so-time__s">${escapeHtml(ymd(it.when))}${it.s ? `, ${escapeHtml(it.s)}` : ""}</div></div>`,
                  )
                  .join("")}</div>`
            : empty("Nothing on record yet."),
    )}${
        isLeader
            ? block(
                  "Leader actions",
                  `<form method="POST" action="/staff/workspace" class="so-form">
                    <input type="hidden" name="action" value="punishment_issue" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="record" /><input type="hidden" name="user" value="${escapeHtml(targetUserId)}" />
                    <div class="so-form__row so-form__row--2">
                        <div class="field"><label>Type</label><select name="type" class="so-select" style="padding:9px 12px;border-radius:var(--radius-sm);border:1px solid var(--border-soft);background:var(--ds-surface);color:var(--ds-text);font:inherit;width:100%"><option value="reminder">Reminder</option><option value="deduction">Vintoken deduction</option><option value="strike">Strike</option><option value="demotion">Demotion</option><option value="removal">Removal</option></select></div>
                        <div class="field"><label>Severity</label><select name="severity" class="so-select" style="padding:9px 12px;border-radius:var(--radius-sm);border:1px solid var(--border-soft);background:var(--ds-surface);color:var(--ds-text);font:inherit;width:100%"><option value="minor">Minor</option><option value="major">Major</option><option value="severe">Severe (never expires)</option></select></div>
                    </div>
                    <div class="field"><label>Reason</label><textarea name="reason" rows="2" required></textarea></div>
                    <div class="so-form__row so-form__row--2">
                        <div class="field"><label>Department (demotion/removal)</label>${departmentSelect("department", true)}</div>
                        <div class="field"><label>Vintokens to deduct</label><input type="number" name="vintokens" min="1" /></div>
                    </div>
                    <div>${button("Apply", "danger")}</div>
                  </form>
                  ${
                      punishments.some((p) => p.active)
                          ? `<div class="so-list" style="margin-top:14px">${punishments
                                .filter((p) => p.active)
                                .map(
                                    (p) =>
                                        `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${escapeHtml(p.type)} - ${escapeHtml(p.severity)}</span><span class="so-row__s">${escapeHtml(p.reason)}</span></div><form method="POST" action="/staff/workspace"><input type="hidden" name="action" value="punishment_revoke" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="record" /><input type="hidden" name="user" value="${escapeHtml(targetUserId)}" /><input type="hidden" name="punishmentId" value="${escapeHtml(p.id)}" />${button("Revoke", "ghost")}</form></div>`,
                                )
                                .join("")}</div>`
                          : ""
                  }`,
              )
            : ""
    }</div>`;

    // ── TEAM (leaders) ──
    let teamPanel = "";
    if (isLeader) {
        const roster = await Prisma.staffDepartmentAssignment
            .findMany({
                where: { active: true, OR: [{ guildId }, { guildId: null }] },
                select: { userId: true, department: true, rank: true },
            })
            .catch(
                () =>
                    [] as {
                        userId: string;
                        department: string;
                        rank: string | null;
                    }[],
            );
        const byUser = new Map<string, { departments: string[] }>();
        for (const r of roster) {
            const entry = byUser.get(r.userId) ?? { departments: [] };
            entry.departments.push(
                isDepartmentKey(r.department)
                    ? departmentLabel(r.department)
                    : r.department,
            );
            byUser.set(r.userId, entry);
        }
        const userIds = Array.from(byUser.keys());
        const now = new Date();
        const [
            rosterIds,
            profiles,
            userProfiles,
            activePunishments,
            activeLeaves,
        ] = await Promise.all([
            resolveStaffIdentities(userIds),
            Prisma.staffProfile
                .findMany({
                    where: { guildId, userId: { in: userIds } },
                    select: {
                        userId: true,
                        trustScore: true,
                        activityScore: true,
                    },
                })
                .catch(
                    () =>
                        [] as {
                            userId: string;
                            trustScore: number;
                            activityScore: number;
                        }[],
                ),
            Prisma.userProfile
                .findMany({
                    where: { discordId: { in: userIds } },
                    select: { discordId: true, vinTokensBalance: true },
                })
                .catch(
                    () =>
                        [] as { discordId: string; vinTokensBalance: number }[],
                ),
            Prisma.staffPunishment
                .findMany({
                    where: { guildId, userId: { in: userIds }, active: true },
                    select: { userId: true, type: true, severity: true },
                })
                .catch(
                    () =>
                        [] as {
                            userId: string;
                            type: string;
                            severity: string;
                        }[],
                ),
            Prisma.staffLeave
                .findMany({
                    where: {
                        guildId,
                        userId: { in: userIds },
                        status: "approved",
                        endDate: { gte: now },
                    },
                    select: {
                        userId: true,
                        startDate: true,
                        endDate: true,
                        emergency: true,
                    },
                })
                .catch(
                    () =>
                        [] as {
                            userId: string;
                            startDate: Date;
                            endDate: Date;
                            emergency: boolean;
                        }[],
                ),
        ]);
        const profMap = new Map(profiles.map((p) => [p.userId, p]));
        const vinMap = new Map(
            userProfiles.map((u) => [u.discordId, u.vinTokensBalance]),
        );
        const punishmentMap = new Map<string, typeof activePunishments>();
        for (const punishment of activePunishments) {
            punishmentMap.set(punishment.userId, [
                ...(punishmentMap.get(punishment.userId) ?? []),
                punishment,
            ]);
        }
        const leaveMap = new Map(
            activeLeaves.map((leave) => [leave.userId, leave]),
        );
        // Recognition = trust (40%) + activity (30%) + Vintoken standing (30%).
        const ranked = userIds
            .map((uid) => {
                const p = profMap.get(uid);
                const trust = p?.trustScore ?? 50;
                const activity = p?.activityScore ?? 0;
                const vinScore = Math.min(100, (vinMap.get(uid) ?? 0) / 1000);
                return {
                    uid,
                    recognition: Math.round(
                        trust * 0.4 + activity * 0.3 + vinScore * 0.3,
                    ),
                    departments: Array.from(
                        new Set(byUser.get(uid)?.departments ?? []),
                    ),
                };
            })
            .sort((a, b) => b.recognition - a.recognition);
        const rosterMarkup = ranked.length
            ? `<div class="so-lead">${ranked
                  .map((r, idx) => {
                      const id = rosterIds.get(r.uid);
                      const medal = idx < 3 ? ` data-medal="${idx + 1}"` : "";
                      return `<a class="so-rank" href="/staff/workspace?guild=${encodeURIComponent(guildId)}&user=${encodeURIComponent(r.uid)}&tab=overview"><span class="so-rank__p"${medal}>${idx + 1}</span><img src="${escapeHtml(id?.avatarUrl ?? DEFAULT_AVATAR)}" alt="" /><span class="so-rank__m"><span class="so-rank__n">${escapeHtml(id?.username ?? r.uid)}</span><span class="so-rank__d">${escapeHtml(r.departments.join(", ") || "—")}</span></span><span class="so-rank__s">${r.recognition}<small> pts</small></span></a>`;
                  })
                  .join("")}</div>`
            : empty("No staff enrolled yet.");

        const attentionItems = ranked
            .map((member) => {
                const p = profMap.get(member.uid);
                const trust = p?.trustScore ?? 50;
                const activity = p?.activityScore ?? 0;
                const punishmentsForUser = punishmentMap.get(member.uid) ?? [];
                const leave = leaveMap.get(member.uid);
                const reasons: string[] = [];
                let severity = 0;

                if (punishmentsForUser.length) {
                    const severe = punishmentsForUser.some(
                        (p) => p.severity === "severe",
                    );
                    reasons.push(
                        `${punishmentsForUser.length} active record item${punishmentsForUser.length === 1 ? "" : "s"}`,
                    );
                    severity += severe ? 45 : 30;
                }
                if (trust < 50) {
                    reasons.push(`trust ${trust}/100`);
                    severity += 25;
                }
                if (activity < 25) {
                    reasons.push(`activity ${activity}/100`);
                    severity += 20;
                }
                if (leave) {
                    reasons.push(
                        `${leave.emergency ? "emergency " : ""}leave until ${ymd(leave.endDate)}`,
                    );
                    severity += leave.emergency ? 20 : 10;
                }

                return {
                    ...member,
                    severity,
                    reasons,
                    trust,
                    activity,
                };
            })
            .filter((member) => member.reasons.length)
            .sort((left, right) => right.severity - left.severity)
            .slice(0, 8);
        const attentionMarkup = attentionItems.length
            ? `<div class="so-action">${attentionItems
                  .map((member) => {
                      const id = rosterIds.get(member.uid);
                      const tone =
                          member.severity >= 45
                              ? "bad"
                              : member.severity >= 25
                                ? "warn"
                                : "info";
                      return `<div class="so-action__item"><span class="so-action__mark" data-tone="${tone}">!</span><span><span class="so-action__title">${escapeHtml(id?.username ?? member.uid)}</span><span class="so-action__detail">${escapeHtml(member.reasons.join(" - "))}</span></span><a class="so-action__link" href="/staff/workspace?guild=${encodeURIComponent(guildId)}&user=${encodeURIComponent(member.uid)}&tab=overview">Open</a></div>`;
                  })
                  .join("")}</div>`
            : empty("No immediate staff attention signals.");

        const evalForm = !viewingSelf
            ? block(
                  `Evaluate ${displayName}`,
                  `<form method="POST" action="/staff/workspace" class="so-form">
                    <input type="hidden" name="action" value="evaluation_create" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="team" /><input type="hidden" name="user" value="${escapeHtml(targetUserId)}" />
                    ${COMPETENCIES.map(
                        (c) =>
                            `<div class="so-range"><label title="${escapeHtml(c.blurb)}">${escapeHtml(c.label)}</label><input type="range" name="score_${c.key}" min="1" max="5" value="3" oninput="this.nextElementSibling.value=this.value" /><output>3</output></div>`,
                    ).join("")}
                    <div class="field"><label>Strengths (visible to them)</label><textarea name="strengths" rows="2" placeholder="What they do well"></textarea></div>
                    <div class="field"><label>Growth areas (visible to them)</label><textarea name="growthAreas" rows="2" placeholder="Framed as development, not blame"></textarea></div>
                    <div class="field"><label>Private note (leaders only)</label><textarea name="privateNote" rows="2"></textarea></div>
                    <div>${button("Save evaluation", "primary")}</div>
                  </form>`,
                  "Feeds Trust score and promotion review",
              )
            : block(
                  "Evaluating members",
                  empty("Open a member from the roster to evaluate them."),
              );

        const evalHistory =
            !viewingSelf && evaluations.length
                ? block(
                      "Evaluation history",
                      `<div class="so-list">${evaluations
                          .map((e) => {
                              const avg = [
                                  e.reliability,
                                  e.communication,
                                  e.judgment,
                                  e.initiative,
                                  e.teamwork,
                              ].filter((v) => v > 0);
                              const mean = avg.length
                                  ? (
                                        avg.reduce((s, v) => s + v, 0) /
                                        avg.length
                                    ).toFixed(1)
                                  : "—";
                              return `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${ymd(e.createdAt)} - overall ${mean}/5</span>${e.strengths ? `<span class="so-row__s">+ ${escapeHtml(e.strengths)}</span>` : ""}${e.growthAreas ? `<span class="so-row__s">→ ${escapeHtml(e.growthAreas)}</span>` : ""}${e.privateNote ? `<span class="so-row__s">🔒 ${escapeHtml(e.privateNote)}</span>` : ""}</div></div>`;
                          })
                          .join("")}</div>`,
                  )
                : "";

        teamPanel = `<div class="so-panel" data-panel="team">
            ${eyebrow("Recognition")}
            <div class="so-grid so-grid--2">${block("Leaderboard", rosterMarkup, "Trust + activity + Vintokens")}${evalForm}</div>
            ${divider()}${eyebrow("Attention")}
            ${block("Leader attention queue", attentionMarkup, "Low trust, low activity, active records, and approved leaves")}
            ${evalHistory ? `${divider()}${eyebrow("Evaluation record")}${evalHistory}` : ""}
        </div>`;
    }

    // ── ASSEMBLY (consultative republic) ──
    const SUGGESTION_TONE: Record<string, string> = {
        open: "info",
        considered: "warn",
        accepted: "good",
        declined: "bad",
    };
    const suggestionForm = block(
        "Share a suggestion",
        `<form method="POST" action="/staff/workspace" class="so-form">
            <input type="hidden" name="action" value="suggestion_create" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" />
            <div class="field"><label>Title</label><input name="title" maxlength="160" required /></div>
            <div class="field"><label>Details</label><textarea name="body" rows="3" maxlength="2000" required></textarea></div>
            <div>${button("Post suggestion", "primary")}</div>
        </form>`,
        "Every staffer has a voice",
    );
    const suggestionsList = suggestions.length
        ? `<div class="so-list">${suggestions
              .map((s) => {
                  const mine = s.upvoterIds.includes(session.user.id);
                  const leaderControls = isLeader
                      ? `<form method="POST" action="/staff/workspace" class="so-inline-form"><input type="hidden" name="action" value="suggestion_status" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" /><input type="hidden" name="suggestionId" value="${escapeHtml(s.id)}" />${button("Consider", "ghost", "status", "considered")}${button("Accept", "primary", "status", "accepted")}${button("Decline", "danger", "status", "declined")}</form>`
                      : "";
                  return `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${escapeHtml(s.title)}</span><span class="so-row__s">${escapeHtml(s.body)}</span>${leaderControls}</div><div class="so-row__side" style="flex-direction:column;align-items:flex-end;gap:8px">${pill(s.status, SUGGESTION_TONE[s.status] ?? "info")}<form method="POST" action="/staff/workspace"><input type="hidden" name="action" value="suggestion_upvote" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" /><input type="hidden" name="suggestionId" value="${escapeHtml(s.id)}" /><button class="so-up" data-on="${mine ? 1 : 0}" type="submit">▲ ${s.upvoterIds.length}</button></form></div></div>`;
              })
              .join("")}</div>`
        : empty("No suggestions yet. Be the first to propose something.");

    const pollCreate = isLeader
        ? block(
              "Open a vote",
              `<form method="POST" action="/staff/workspace" class="so-form">
                <input type="hidden" name="action" value="poll_create" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" />
                <div class="field"><label>Question</label><input name="title" maxlength="200" required /></div>
                <div class="field"><label>Context (optional)</label><textarea name="description" rows="2" maxlength="1000"></textarea></div>
                <div class="field"><label>Options (one per line, 2–12)</label><textarea name="options" rows="4" required placeholder="Option A&#10;Option B"></textarea></div>
                <div>${button("Open vote", "primary")}</div>
              </form>`,
          )
        : "";
    const pollBlocks = polls.length
        ? polls
              .map((poll, i) => {
                  const result = pollResults[i]!;
                  const total = result.total || 0;
                  const closed = poll.status === "closed";
                  const optionsMarkup = poll.options
                      .map((option, idx) => {
                          const count = result.counts[idx] ?? 0;
                          const pct = total
                              ? Math.round((count / total) * 100)
                              : 0;
                          const mine = result.myChoice === idx;
                          const voteBtn =
                              !closed && result.myChoice === null
                                  ? `<form method="POST" action="/staff/workspace"><input type="hidden" name="action" value="poll_vote" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" /><input type="hidden" name="pollId" value="${escapeHtml(poll.id)}" /><button type="submit" name="choice" value="${idx}">Vote</button></form>`
                                  : mine
                                    ? `<span class="so-pill so-pill--good" style="font-size:0.7rem">your vote</span>`
                                    : "<span></span>";
                          return `<div class="so-vote__opt"><span class="so-vote__name">${escapeHtml(option)}</span><span class="so-vote__pct">${pct}%</span>${voteBtn}<span class="so-vote__bar"><span class="so-vote__fill" data-mine="${mine ? 1 : 0}" style="width:${pct}%"></span></span></div>`;
                      })
                      .join("");
                  const closeBtn =
                      isLeader && !closed
                          ? `<form method="POST" action="/staff/workspace" style="margin-top:12px"><input type="hidden" name="action" value="poll_close" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" /><input type="hidden" name="pollId" value="${escapeHtml(poll.id)}" />${button("Close vote", "ghost")}</form>`
                          : "";
                  return block(
                      poll.title,
                      `${poll.description ? `<p class="so-muted" style="margin:0 0 12px">${escapeHtml(poll.description)}</p>` : ""}<div class="so-vote">${optionsMarkup}</div>${closeBtn}`,
                      `${total} vote${total === 1 ? "" : "s"}${closed ? " - closed" : ""}`,
                  );
              })
              .join("")
        : empty("No active votes.");

    const reportForm = block(
        "Submit an anonymous report",
        `<div class="so-anon-note">🔒 <span><b>Truly anonymous.</b> Your identity is never shown to leaders.</span></div>
        <form method="POST" action="/staff/workspace" class="so-form">
            <input type="hidden" name="action" value="report_submit" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" />
            <div class="field"><label>Category</label><select name="category" class="so-select" style="padding:9px 12px;border-radius:var(--radius-sm);border:1px solid var(--border-soft);background:var(--ds-surface);color:var(--ds-text);font:inherit;width:100%">${REPORT_CATEGORIES.map((c) => `<option value="${c}">${escapeHtml(REPORT_CATEGORY_LABELS[c] ?? c)}</option>`).join("")}</select></div>
            <div class="field"><label>What's on your mind?</label><textarea name="body" rows="4" maxlength="2000" required></textarea></div>
            <div>${button("Send anonymously", "primary")}</div>
        </form>`,
    );
    const reportsList = isLeader
        ? block(
              "Reports inbox",
              anonReports.length
                  ? `<div class="so-list">${anonReports
                        .map(
                            (r) =>
                                `<div class="so-row"><div class="so-row__main"><span class="so-row__t">${escapeHtml(REPORT_CATEGORY_LABELS[r.category ?? "other"] ?? "Report")}</span><span class="so-row__s">${escapeHtml(r.body)}</span>${r.reviewNote ? `<span class="so-row__s">Note: ${escapeHtml(r.reviewNote)}</span>` : ""}<form method="POST" action="/staff/workspace" class="so-inline-form"><input type="hidden" name="action" value="report_review" /><input type="hidden" name="guild" value="${escapeHtml(guildId)}" /><input type="hidden" name="tab" value="assembly" /><input type="hidden" name="reportId" value="${escapeHtml(r.id)}" /><input type="text" name="note" placeholder="Optional note" />${button("Reviewing", "ghost", "status", "reviewing")}${button("Resolve", "primary", "status", "resolved")}</form></div><div class="so-row__side">${pill(r.status, r.status === "resolved" ? "good" : r.status === "reviewing" ? "warn" : "info")}</div></div>`,
                        )
                        .join("")}</div>`
                  : empty("No reports. A quiet inbox is a good sign."),
          )
        : block(
              "Where reports go",
              `<p class="so-muted" style="margin:0">Reports are read only by department leaders and management. Your name is never attached. Use this for leadership concerns, peer conduct, or anything you can't raise openly.</p>`,
          );

    const assemblyPanel = `<div class="so-panel" data-panel="assembly">
        ${eyebrow("Suggestions")}
        <div class="so-grid so-grid--2">${suggestionForm}${block("Open suggestions", suggestionsList, `${suggestions.length} total`)}</div>
        ${divider()}${eyebrow("Voting")}
        ${pollCreate}
        <div class="so-grid so-grid--2">${pollBlocks}</div>
        ${divider()}${eyebrow("Anonymous reporting")}
        <div class="so-grid so-grid--2">${reportForm}${reportsList}</div>
    </div>`;

    // ── home welcome ──
    const hour = new Date().getUTCHours();
    const greeting =
        hour < 12
            ? "Good morning"
            : hour < 18
              ? "Good afternoon"
              : "Good evening";
    const standingBits = [
        board.leaveStatusLabel,
        `${board.departments.length} department${board.departments.length === 1 ? "" : "s"}`,
        board.activeStrikes
            ? `${board.activeStrikes} active strike${board.activeStrikes === 1 ? "" : "s"}`
            : "clean record",
    ];
    const welcome = viewingSelf
        ? `<div class="so-welcome">
            <div>
                <p class="so-welcome__hi">${escapeHtml(greeting)}, <b>${escapeHtml(displayName)}</b></p>
                <p class="so-welcome__sub">${escapeHtml(standingBits.join(" - "))}</p>
            </div>
            <p class="so-motto">A team where your voice is heard and cared for: your standing, your voice, your growth.</p>
        </div>`
        : "";

    // ── assemble ──
    const visibleTabs = TABS.filter(
        (tab) => !("leaderOnly" in tab && tab.leaderOnly) || isLeader,
    );
    const radios = visibleTabs
        .map(
            (tab) =>
                `<input class="so-tabstate so-tabstate--${tab.id}" type="radio" name="sotab" id="sot-${tab.id}"${tab.id === activeTab ? " checked" : ""} />`,
        )
        .join("");
    const tabLabels = visibleTabs
        .map(
            (tab) =>
                `<label class="so-tab" for="sot-${tab.id}">${tab.label}</label>`,
        )
        .join("");

    const body = `
        <style>${buildStyles()}</style>
        <div class="staff-os">
            ${radios}
            ${flash ? `<div class="so-flash">${escapeHtml(flash)}</div>` : ""}
            ${commandHeader}
            ${operationsStrip}
            <div class="so-workbench">
                <aside class="so-sidebar" aria-label="Staff workspace navigation">
                    <div class="so-sidebar__group"><span class="so-sidebar__label">Workspace</span><div class="so-tabs">${tabLabels}</div></div>
                    <div class="so-sidebar__group so-sidebar__group--tools">
                        <span class="so-sidebar__label">Moderation tools</span>
                        <nav class="so-toolnav">
                            <a href="/staff">Investigation console</a>
                            <a href="/staff/tickets">Ticket queue</a>
                            <a href="/staff/appeals">Appeal queue</a>
                            <a href="/staff/middleman">Protected deals</a>
                            <a href="/staff/admissions">Admissions</a>
                            <a href="/staff/apps">Applications</a>
                        </nav>
                    </div>
                </aside>
                <section class="so-main" aria-label="Workspace content">
                    ${welcome}
                    ${identityHeader}
                    ${statRail}
                    ${overviewPanel}
                    ${quotaPanel}
                    ${leavesPanel}
                    ${promotionsPanel}
                    ${recordPanel}
                    ${assemblyPanel}
                    ${teamPanel}
                </section>
            </div>
        </div>`;

    return res.status(200).send(
        renderPage({
            title: "Staff workspace",
            description:
                "Your staff operating system: profile, quota, leaves, promotions and growth.",
            navActive: "staff",
            sessionUser,
            showStaffNav: true,
            bodyClassName: "staff-workspace-page",
            mainContainerClassName: "staff-workspace-container",
            body,
        }),
    );
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) return res.redirect("/login/start?next=/staff/workspace");
    // src/actions/staff/runStaffWorkspaceAction.ts owns the staff gate, the
    // per-branch leader checks and every write; /api/staff/workspace calls the
    // same action.
    respondToPage(
        await runStaffWorkspaceAction(buildActionContext(req, session)),
        req,
        res,
    );
}
