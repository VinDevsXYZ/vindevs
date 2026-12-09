export const EDITABLE_MARKETPLACE_POST_STATUSES = [
    "Draft",
    "RevisionsRequired",
] as const;

export const WEB_EDITABLE_MARKETPLACE_POST_STATUSES = [
    ...EDITABLE_MARKETPLACE_POST_STATUSES,
    "Approved",
] as const;

export const MARKETPLACE_REVISION_REMINDER_MS = 12 * 60 * 60 * 1000;
export const MARKETPLACE_REVISION_TIMEOUT_MS = 24 * 60 * 60 * 1000;
// Storage-cost policy: published posts are hard-removed (row + delivery
// messages + any self-hosted images) once they hit this age.
export const MARKETPLACE_POST_RETENTION_DAYS = 7;
export const MARKETPLACE_POST_LIFETIME_MS =
    MARKETPLACE_POST_RETENTION_DAYS * 24 * 60 * 60 * 1000;
