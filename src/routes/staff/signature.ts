import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffSignatureView } from "@/views/staff/signature";
import { renderPage, renderSection } from "@utils/render";

export async function GET(req: Request, res: Response) {
    // Reads and the access predicate live in src/views/staff/signature.ts.
    const result = await loadStaffSignatureView(buildViewContext(req));
    if (result.kind === "redirect") {
        return res.redirect(result.status ?? 302, result.location);
    }
    if (result.kind !== "view") {
        return res.status(500).send("Signature unavailable.");
    }
    const { shell, data: { hasSignatureAccess } } = result.envelope;

    if (!hasSignatureAccess) {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderSection({
                    title: "Moderation access required",
                    body: `<p class="subtle">Moderation or Administration access is required to manage signatures.</p>`,
                }),
            })
        );
    }

    const page = renderPage({
        ...shell,
        body: renderSection({
            title: "Sign to approve moderation interventions",
            body: `
                <p class="subtle">Draw your signature below. It will be attached to coaching and counseling records.</p>
                <div id="signature-pad" style="border:1px solid rgba(255,255,255,0.08);border-radius:12px;overflow:hidden;background:#0f121e;position:relative;max-width:720px;">
                    <canvas id="signature-canvas" width="700" height="260" style="display:block;cursor:crosshair;width:100%;height:260px;"></canvas>
                    <button id="clear-btn" type="button" class="ghost-button button-sm" style="position:absolute;top:12px;right:12px;">Clear</button>
                </div>
                <div style="margin-top:16px;display:flex;gap:12px;align-items:center;">
                    <button id="save-btn" class="button button-primary button-sm" type="button">Save Signature</button>
                    <span id="status" class="subtle"></span>
                </div>
                <script>
                    (function() {
                        const canvas = document.getElementById("signature-canvas");
                        const ctx = canvas.getContext("2d");
                        const clearBtn = document.getElementById("clear-btn");
                        const saveBtn = document.getElementById("save-btn");
                        const status = document.getElementById("status");
                        let drawing = false;
                        let last = null;

                        const setStatus = (text, color = "#aaa") => {
                            if (status) {
                                status.textContent = text;
                                status.style.color = color;
                            }
                        };

                        const resizeCanvas = () => {
                            const ratio = Math.max(window.devicePixelRatio || 1, 1);
                            const displayWidth = canvas.clientWidth || 700;
                            const displayHeight = canvas.clientHeight || 260;
                            canvas.width = displayWidth * ratio;
                            canvas.height = displayHeight * ratio;
                            ctx.setTransform(1, 0, 0, 1, 0, 0);
                            ctx.scale(ratio, ratio);
                            ctx.lineWidth = 2;
                            ctx.lineCap = "round";
                            ctx.strokeStyle = "#ffffff";
                            ctx.lineJoin = "round";
                        };

                        resizeCanvas();
                        window.addEventListener("resize", resizeCanvas);

                        const pointerDown = (e) => {
                            drawing = true;
                            const rect = canvas.getBoundingClientRect();
                            last = { x: e.clientX - rect.left, y: e.clientY - rect.top };
                        };

                        const pointerUp = () => { drawing = false; last = null; };

                        const pointerMove = (e) => {
                            if (!drawing) return;
                            const rect = canvas.getBoundingClientRect();
                            const pos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
                            if (last) {
                                ctx.beginPath();
                                ctx.moveTo(last.x, last.y);
                                ctx.lineTo(pos.x, pos.y);
                                ctx.stroke();
                            }
                            last = pos;
                        };

                        canvas.addEventListener("pointerdown", pointerDown);
                        canvas.addEventListener("pointerup", pointerUp);
                        canvas.addEventListener("pointerleave", pointerUp);
                        canvas.addEventListener("pointermove", pointerMove);

                        clearBtn.addEventListener("click", () => {
                            ctx.clearRect(0, 0, canvas.width, canvas.height);
                            setStatus("");
                        });

                        saveBtn.addEventListener("click", async () => {
                            const dataUrl = canvas.toDataURL("image/png");
                            setStatus("Saving...");
                            saveBtn.disabled = true;
                            try {
                                const response = await fetch("/api/staff/signature", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "include",
                                    body: JSON.stringify({ imageData: dataUrl })
                                });
                                const result = await response.json();
                                if (!result.success) {
                                    throw new Error(result.error || "Failed to save signature.");
                                }
                                setStatus("Saved. You can close this tab.", "#67e8f9");
                            } catch (error) {
                                console.error(error);
                                setStatus(error.message || "Failed to save signature.", "#ff5c5c");
                            } finally {
                                saveBtn.disabled = false;
                            }
                        });

                        // Preload existing signature status
                        (async () => {
                            try {
                                const response = await fetch("/api/staff/signature", { credentials: "include" });
                                const result = await response.json();
                                if (result?.success && result.signature) {
                                    setStatus("Signature already on file. Save again to update.", "#67e8f9");
                                }
                            } catch (error) {
                                console.error(error);
                            }
                        })();
                    })();
                </script>
            `,
        }),
    });

    return res.send(page);
}
