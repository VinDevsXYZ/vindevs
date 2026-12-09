import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/classes/rate";

const escapeHtml = (value: string | number | null | undefined) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { classRecord } } = result.envelope;
    if (!classRecord) {
        res.status(404).send(
            renderPage({
                ...shell,
                body: `<div class="container"><p class="disc-empty">Class not found.</p></div>`,
            })
        );
        return;
    }

    const { isOpen } = classRecord;
    const body = `
        <div class="container class-rating-page">
            <a href="/classes" class="subtle" style="display:inline-block;margin-bottom:10px;">&larr; Class schedule</a>
            <section class="class-rating-card">
                <span class="class-kicker">Class rating</span>
                <h1>${escapeHtml(classRecord.title)}</h1>
                <p>${escapeHtml(
                    isOpen
                        ? "Rate the class after attending."
                        : "Ratings unlock after the host ends the class."
                )}</p>
                <form data-class-rating>
                    <input type="hidden" name="id" value="${escapeHtml(classRecord.id)}" />
                    <div class="rating-options">
                        ${[1, 2, 3, 4, 5]
                            .map(
                                (score) => `<label>
                                    <input type="radio" name="score" value="${score}" ${
                                        score === 5 ? "checked" : ""
                                    } ${isOpen ? "" : "disabled"} />
                                    <span>${score}</span>
                                </label>`
                            )
                            .join("")}
                    </div>
                    <label class="rating-feedback">
                        <span>Feedback</span>
                        <textarea name="feedback" rows="5" maxlength="1000" ${
                            isOpen ? "" : "disabled"
                        } placeholder="What worked well? What should change next time?"></textarea>
                    </label>
                    <button class="apply-button" type="submit" ${isOpen ? "" : "disabled"}>Submit rating</button>
                    <p class="rating-status" data-rating-status></p>
                </form>
            </section>
        </div>
        <style>
            .class-rating-page{max-width:720px;}
            .class-rating-card{border:1px solid rgba(203,213,225,0.14);background:rgba(15,19,27,0.82);box-shadow:0 18px 44px rgba(4,8,14,0.26);border-radius:16px;padding:22px;display:grid;gap:14px;}
            .class-kicker{display:inline-flex;color:oklch(0.77 0.11 186);font-size:0.76rem;font-weight:600;letter-spacing:0;}
            .class-rating-card h1{font-family:var(--font-display);margin:0;color:oklch(0.96 0.012 255);font-size:2rem;line-height:1.1;}
            .class-rating-card p{margin:0;color:rgba(236,241,248,0.68);}
            form[data-class-rating]{display:grid;gap:14px;}
            .rating-options{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;}
            .rating-options label{cursor:pointer;}
            .rating-options input{position:absolute;opacity:0;pointer-events:none;}
            .rating-options span{display:grid;place-items:center;min-height:52px;border:1px solid rgba(203,213,225,0.14);border-radius:12px;background:rgba(236,241,248,0.055);color:#f6f7fb;font-weight:600;}
            .rating-options input:checked+span{border-color:rgba(95,227,197,0.58);background:rgba(95,227,197,0.16);color:oklch(0.82 0.13 174);}
            .rating-feedback{display:grid;gap:7px;color:rgba(236,241,248,0.72);font-size:0.84rem;font-weight:600;}
            .rating-feedback textarea{width:100%;padding:12px;border-radius:12px;border:1px solid rgba(203,213,225,0.16);background:rgba(236,241,248,0.055);color:#f6f7fb;font:inherit;resize:vertical;}
            .rating-status{min-height:20px;font-size:0.9rem;}
            @media(max-width:560px){.rating-options{grid-template-columns:repeat(5,1fr);}.class-rating-card{padding:18px;}}
        </style>
        <script>
            (() => {
                const form = document.querySelector("[data-class-rating]");
                const status = document.querySelector("[data-rating-status]");
                form?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const fd = new FormData(form);
                    const payload = {
                        action: "rate",
                        id: fd.get("id"),
                        score: fd.get("score"),
                        feedback: fd.get("feedback"),
                    };
                    if (status) status.textContent = "Submitting...";
                    const response = await fetch("/api/classes", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify(payload),
                    });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok || !data.ok) {
                        if (status) status.textContent = data.error || "Rating failed.";
                        return;
                    }
                    if (status) status.textContent = "Rating saved.";
                });
            })();
        </script>
    `;

    res.send(
        renderPage({ ...shell, body })
    );
}
