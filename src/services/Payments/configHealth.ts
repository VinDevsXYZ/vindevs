import Configuration from "@/Configuration";
import { logError, logWarn, logInfo } from "@/utils/logger";

/**
 * Payment configuration health.
 *
 * A misconfigured Stripe webhook secret does not fail loudly: Stripe accepts
 * the payment, the endpoint rejects every delivery with a 400, and the platform
 * looks like it was simply never paid. That silence is expensive, so the shape
 * of every payment credential is checked at boot and surfaced to staff.
 *
 * Nothing here logs a secret value, only whether it is present and whether its
 * prefix matches the documented format.
 */

export type PaymentConfigIssue = {
    key: string;
    severity: "critical" | "warning";
    problem: string;
    impact: string;
    fix: string;
};

const SECRET_KEY_PREFIXES = ["sk_live_", "sk_test_", "rk_live_", "rk_test_"];
const WEBHOOK_SECRET_PREFIX = "whsec_";

const describePrefix = (value: string) => {
    const head = value.slice(0, 8).replace(/[^\x20-\x7e]/g, "");
    return head.length ? `${head}…` : "(empty)";
};

export const checkStripeConfigHealth = (): PaymentConfigIssue[] => {
    const issues: PaymentConfigIssue[] = [];
    const { secretKey, webhookSecret } = Configuration.thirdParty.stripe;

    if (!secretKey) {
        issues.push({
            key: "STRIPE_SECRET_KEY",
            severity: "critical",
            problem: "Not set.",
            impact: "No Stripe checkout can be created. Every paid route fails.",
            fix: "Set STRIPE_SECRET_KEY to the secret key from the Stripe dashboard.",
        });
    } else if (!SECRET_KEY_PREFIXES.some((prefix) => secretKey.startsWith(prefix))) {
        issues.push({
            key: "STRIPE_SECRET_KEY",
            severity: "critical",
            problem: `Does not look like a Stripe secret key (starts with ${describePrefix(secretKey)}).`,
            impact: "Stripe API calls will be rejected, so checkout creation fails.",
            fix: "Use the value beginning with sk_live_ (or sk_test_ outside production).",
        });
    }

    if (!webhookSecret) {
        issues.push({
            key: "STRIPE_WEBHOOK_SECRET",
            severity: "critical",
            problem: "Not set.",
            impact:
                "Every webhook delivery is rejected, so payments are collected but never fulfilled.",
            fix: "Create the endpoint in Stripe, then set STRIPE_WEBHOOK_SECRET to its whsec_ signing secret.",
        });
    } else if (!webhookSecret.startsWith(WEBHOOK_SECRET_PREFIX)) {
        issues.push({
            key: "STRIPE_WEBHOOK_SECRET",
            severity: "critical",
            problem: `Set to a value that is not a signing secret (starts with ${describePrefix(webhookSecret)}). A Stripe signing secret always begins with "${WEBHOOK_SECRET_PREFIX}".`,
            impact:
                "Signature verification fails on every delivery, so Stripe collects payment and the case is never funded. This is silent: the buyer is charged and the deal still reads as awaiting payment.",
            fix: "Open the webhook endpoint in the Stripe dashboard, reveal its signing secret, and set STRIPE_WEBHOOK_SECRET to that whsec_ value. The endpoint URL belongs in Stripe, not in this variable.",
        });
    }

    // A live key paired with a test signing secret (or the reverse) verifies
    // nothing in production even though both values look well-formed.
    if (
        secretKey &&
        webhookSecret?.startsWith(WEBHOOK_SECRET_PREFIX) &&
        secretKey.startsWith("sk_test_")
    ) {
        issues.push({
            key: "STRIPE_SECRET_KEY",
            severity: "warning",
            problem: "A test-mode secret key is configured.",
            impact: "Live payments cannot be processed while the key is in test mode.",
            fix: "Use the live key in production.",
        });
    }

    return issues;
};

/**
 * Called once during boot. Logs at error level for anything that would silently
 * lose money so it is visible in the startup report rather than discovered
 * during a Stripe reconciliation weeks later.
 */
export const reportPaymentConfigHealth = () => {
    const issues = checkStripeConfigHealth();
    if (!issues.length) {
        logInfo("Payment configuration healthy", { provider: "stripe" });
        return issues;
    }

    for (const issue of issues) {
        const detail = {
            key: issue.key,
            problem: issue.problem,
            impact: issue.impact,
            fix: issue.fix,
        };
        if (issue.severity === "critical") {
            logError(
                `PAYMENT CONFIG CRITICAL: ${issue.key}, ${issue.problem}`,
                undefined,
                detail
            );
        } else {
            logWarn(`Payment config warning: ${issue.key}, ${issue.problem}`, detail);
        }
    }
    return issues;
};
