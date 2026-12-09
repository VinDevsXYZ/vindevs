/**
 * Suppression list for the engine's own message deletions.
 *
 * `src/listeners/MessageAuditLog.ts` posts a "Message Deleted" card to the
 * staff server for every delete in every managed guild, and, crucially, it
 * re-uploads the deleted image/video attachments there as spoilers so staff can
 * still review them after the CDN link expires.
 *
 * That is the right behaviour for a human deleting a message. It is the wrong
 * behaviour for an automod NSFW or child-safety removal: the material we just
 * took out of a public channel would be re-distributed into the staff server,
 * mirrored a second time in an embed we did not review, and retained there
 * indefinitely. Suppressing our own deletions in that listener is therefore a
 * safety control, not merely de-duplication of a log line, the automod already
 * posts its own review card, with the content policy for the category applied
 * (see NO_CONTENT_CATEGORIES in ./types).
 *
 * Timing trap: mark BEFORE awaiting `message.delete()`. The gateway
 * MESSAGE_DELETE event routinely arrives before the REST call resolves, so
 * marking afterwards loses the race and the card is posted anyway.
 */

import NodeCache from "node-cache";

/**
 * 60s is far longer than the gap between the REST delete and the gateway event
 * (milliseconds), and short enough that a mark left behind by a failed delete
 * cannot swallow a genuine human deletion of the same message later on.
 */
const SUPPRESSION_TTL_SECONDS = 60;

const suppressed = new NodeCache({
    stdTTL: SUPPRESSION_TTL_SECONDS,
    checkperiod: SUPPRESSION_TTL_SECONDS,
    // Values are bare booleans; cloning them is pure overhead.
    useClones: false,
});

/** Claim the next delete event for this message as ours. */
export const markAutomodDeletion = (messageId: string): void => {
    suppressed.set(messageId, true);
};

/**
 * True when this deletion was ours, consuming the mark.
 *
 * One-shot on purpose: a message can only be deleted once, and leaving the mark
 * in place would let a later manual re-delete of a recycled id go unlogged.
 */
export const consumeAutomodDeletion = (messageId: string): boolean =>
    suppressed.take(messageId) === true;
