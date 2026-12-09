import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadVinAuthVerify } from "@/views/vinauth/verify";
import { renderVinAuthPage, vinauthNotice } from "./_shell";

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    // The verification write lives in src/views/vinauth/verify.ts; opening this
    // link is what confirms the address.
    const view = await loadVinAuthVerify(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Verification unavailable.");
    }
    const { shell } = view.envelope;
    const result = { ok: view.envelope.data.ok };
    const sessionUser = shell.sessionUser;
    const main = result.ok
        ? `<div class="vinauth-card">
                <p class="vinauth-eyebrow">VinAuth - Business</p>
                <h1>Email verified</h1>
                ${vinauthNotice("Your organization email is verified.", "ok")}
                <a class="vinauth-btn" href="/organizations" style="width:auto;padding:11px 18px">Go to dashboard</a>
           </div>`
        : `<div class="vinauth-card">
                <p class="vinauth-eyebrow">VinAuth - Business</p>
                <h1>Verification link invalid</h1>
                ${vinauthNotice("This verification link is invalid or has expired.", "error")}
                <a class="vinauth-btn vinauth-btn--ghost" href="/organizations" style="width:auto;padding:11px 18px">Back to dashboard</a>
           </div>`;
    res
        .status(result.ok ? 200 : 400)
        .send(
            renderVinAuthPage({ ...shell, main }),
        );
}
