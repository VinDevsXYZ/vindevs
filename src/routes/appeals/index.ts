import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadAppealsView } from "@/views/appeals";
import {
    renderButton,
    renderHero,
    renderInputField,
    renderPage,
    renderSection,
    renderTextareaField,
} from "@utils/render";

const APPEALS_URL = "https://www.vindevs.xyz/appeals";

export async function GET(req: Request, res: Response) {
    // The enforcement lookup lives in src/views/appeals/index.ts; it is keyed
    // on the client signals rather than the session.
    const view = await loadAppealsView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Appeals unavailable.");
    }
    const { shell } = view.envelope;
    const { activeBan, globalBanMessage, canAppeal } = view.envelope.data;
    const sessionUser = shell.sessionUser;
    const showStaffNav = Boolean(shell.showStaffNav);

    const hero = renderHero({
        eyebrow: activeBan ? "VinSec enforcement" : "VinSec appeals",
        title: activeBan ? "VinSec paused access" : "Appeal a VinSec decision",
        description:
            globalBanMessage ||
            "VinSec uses first-party network, browser, device, and interaction signals to protect the platform. Behavioral and correlation signals stay review-only; automatic bans are reserved for explicit probe attempts or existing bans.",
        actions: [
            renderButton({
                label: "Home",
                href: "/",
                tone: "secondary",
                size: "sm",
            }),
        ],
        tone: "surface",
    });

    const statusCard = renderSection({
        tone: "surface",
        title: activeBan ? "Ban details" : "Why am I seeing this?",
        body: activeBan
            ? `
                <p>${canAppeal ? "Access is paused until staff review your appeal." : "Access is paused and this decision is marked as not appealable."}</p>
                <p class="subtle">Reference: <code>${activeBan.id}</code></p>
                <p class="subtle">Signals: ${
                    "reasons" in activeBan
                        ? ((activeBan.reasons ?? []) as string[]).join(", ") ||
                          "Global access ban"
                        : activeBan.reason ?? "Global access ban"
                }</p>
            `
            : `
                <p>VinSec only auto-blocks explicit probe attempts and already-existing bans. We still retain pseudonymized network, device, and behavior summaries so staff can investigate suspicious sessions, review appeals, and connect alternative accounts without auto-banning ordinary browsing.
</p>
                <p class="subtle">Link: <code>${APPEALS_URL}</code></p>
            `,
    });

    const queryActionType =
        typeof req.query.type === "string" ? req.query.type.trim() : "";
    const defaultActionType =
        queryActionType === "scam" ||
        queryActionType === "security" ||
        queryActionType === "moderation"
            ? queryActionType
            : activeBan
              ? "security"
              : "moderation";
    const queryReference =
        typeof req.query.reference === "string" ? req.query.reference.trim() : "";
    // The enforcement the loader resolved is already the authoritative one —
    // the global match where both applied — so its id is the reference.
    const defaultReference = queryReference || (activeBan?.id ?? "");

    const formSection = renderSection({
        id: "appeal-form",
        tone: "surface",
        title: "Submit your appeal",
        subtitle:
            "Appeal moderation actions, scam or banlog decisions, and VinSec security actions. Include the case, infraction, banlog, or scam flag reference when you have it.",
        body: canAppeal
            ? `
            <form id="appeal-form-element" class="stack" method="POST" action="/api/appeals">
                <label class="field-group" for="actionType">
                    <span class="field-label">What are you appealing?</span>
                    <select id="actionType" name="actionType" required>
                        <option value="moderation" ${defaultActionType === "moderation" ? "selected" : ""}>Moderation action</option>
                        <option value="scam" ${defaultActionType === "scam" ? "selected" : ""}>Scam or banlog action</option>
                        <option value="security" ${defaultActionType === "security" ? "selected" : ""}>VinSec or global security action</option>
                    </select>
                </label>
                ${renderInputField({
                    id: "referenceId",
                    label: "Reference ID",
                    placeholder: "Infraction, banlog, scam flag, or security ban ID",
                    required: false,
                    maxLength: 120,
                    defaultValue: defaultReference,
                })}
                ${renderInputField({
                    id: "targetId",
                    label: "Discord or Roblox ID involved",
                    placeholder: "Your Discord ID, Roblox ID, or affected account",
                    required: false,
                    maxLength: 120,
                })}
                ${renderTextareaField({
                    id: "message",
                    label: "What happened?",
                    placeholder: "Describe the action, relevant timestamps, context, evidence, and what outcome you are asking staff to review.",
                    rows: 5,
                    required: true,
                    maxLength: 2400,
                })}
                ${renderInputField({
                    id: "contact",
                    label: "How can we reach you? (Discord, email)",
                    placeholder: "discordname or user@example.com",
                    required: false,
                    maxLength: 200,
                })}
                <p class="subtle">Submitting an appeal does not guarantee reversal. Factual references and evidence help staff verify the event faster.</p>
                ${renderButton({
                    label: "Send appeal",
                    type: "submit",
                    size: "sm",
                })}
            </form>
            <script>
                (function(){
                    const form = document.getElementById("appeal-form-element");
                    if (!form) return;
                    form.addEventListener("submit", async (e) => {
                        e.preventDefault();
                        const data = Object.fromEntries(new FormData(form));
                        const response = await fetch("/api/appeals", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(data)
                        });
                        const result = await response.json();
                        if (result.success) {
                            void window.VinDialog.alert({
                                title: "Appeal submitted",
                                body: "Appeal submitted. Staff reviewers have been notified.",
                                tone: "success",
                            });
                            form.reset();
                        } else {
                            void window.VinDialog.alert({
                                title: "Appeal not sent",
                                body: result.error || "Unable to send appeal.",
                                tone: "danger",
                            });
                        }
                    });
                })();
            </script>
        `
            : `<p class="subtle">This ban is not appealable. Contact staff directly if you believe this is an error.</p>`,
    });

    const page = renderPage({
        ...shell,
        body: `${hero}${statusCard}${formSection}`,
    });

    res.send(page);
}
