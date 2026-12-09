/* =====================================================================
   Help & Community content tokens.

   Recurring language decisions live here so the three help routes and the
   client script stop reinventing them page by page. Before adding a
   literal string to a help route, check whether it belongs here.

   Decisions locked in:

   - Umbrella noun for a published thing is "post". It used to be "help
     item", "entry", "thread", and "content" depending on the file.
   - A DISCUSSION-kind post is a "discussion". "Thread" is retired from
     user-facing copy; the page is called Roblox Creator Discussions, so
     "discussion" is the word readers already have.
   - Metadata segments are joined with a middle dot, not a hyphen. A
     hyphen reads as punctuation inside values that already contain
     words ("alex.dev - 59d ago - Looking For Work").
   - Headings, buttons, and status labels are sentence case.
   ===================================================================== */

/** Joins metadata segments (author, time, category, counts). */
export const META_SEPARATOR = " - ";

export const joinMeta = (...parts: (string | number | null | undefined)[]) =>
    parts
        .map((part) => (part === null || part === undefined ? "" : String(part)))
        .map((part) => part.trim())
        .filter(Boolean)
        .join(META_SEPARATOR);

/** The reader-facing name of a post kind. Never print the raw enum. */
export const kindLabel = (kind: string) =>
    kind === "FAQ" ? "FAQ" : kind === "GUIDE" ? "Guide" : "Discussion";

/** Lowercase form for mid-sentence use ("Public FAQ", "Public guide"). */
export const kindNoun = (kind: string) =>
    kind === "FAQ" ? "FAQ" : kind === "GUIDE" ? "guide" : "discussion";

export const kindDescription = (kind: string) =>
    kind === "FAQ"
        ? "Answer a common question"
        : kind === "GUIDE"
          ? "Publish public documentation"
          : "Ask a question or start a conversation";

export const plural = (count: number, one: string, many: string) =>
    Math.abs(count) === 1 ? one : many;

export const countLabel = (count: number, one: string, many: string) =>
    `${count} ${plural(count, one, many)}`;

/* ---- Replies offered as fixes ---------------------------------------
   The reader sees this concept as "Fixes people tried". It used to also
   be called a "Solution Tree" in two client toasts and "Possible
   Solution / Did Not Work" in Title Case in the status select. One name,
   sentence case.
   --------------------------------------------------------------------- */
export const FIX_STATES = [
    "POSSIBLE_SOLUTION",
    "WORKED",
    "DID_NOT_WORK",
    "NEEDS_MORE_INFO",
    "FINAL_FIX",
] as const;

export const fixStateLabel = (state: string | null | undefined) => {
    switch (String(state ?? "").toUpperCase()) {
        case "POSSIBLE_SOLUTION":
            return "Possible fix";
        case "WORKED":
            return "Worked";
        case "DID_NOT_WORK":
            return "Did not work";
        case "NEEDS_MORE_INFO":
            return "Needs more info";
        case "FINAL_FIX":
            return "Confirmed fix";
        default:
            return null;
    }
};

/* ---- Shared help chrome ----------------------------------------------
   Both /help and /help/:publicId render this. It used to be pasted into
   each file, which is how the two button labels drifted apart.
   --------------------------------------------------------------------- */
export const renderNotificationCenter = (
    signedIn: boolean,
    announcementsIcon: string,
) =>
    signedIn
        ? `<aside class="hc-notification-center" data-notification-center>
                <button class="hc-notification-center__button" type="button" data-notification-toggle aria-label="Notifications" data-vd-tip="Notifications" aria-expanded="false">
                    ${announcementsIcon}
                    <b data-notification-count hidden>0</b>
                </button>
                <section class="hc-notification-center__panel" data-notification-panel hidden>
                    <header><strong>Notifications</strong><button type="button" data-notification-read>Mark all as read</button></header>
                    <div data-notification-list><p class="hc-empty">Loading notifications...</p></div>
                </section>
            </aside>`
        : "";
