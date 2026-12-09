import { renderPage, escapeHtml } from "@/utils/render";

/**
 * Shared chrome for the VinAuth credential + organization pages. A scoped
 * <style> block (prefixed `.vinauth`) is inlined so the surface is fully
 * self-contained and needs no shell-asset-version bump. Colours lean on the
 * existing design tokens (electric blue = primary, gold = organization accent).
 */

const VINAUTH_STYLE = `
<style>
.vinauth{min-height:60vh;display:flex;justify-content:center;padding:32px 16px 64px}
.vinauth__inner{width:100%;max-width:440px}
.vinauth__inner.is-wide{max-width:960px}
.vinauth-card{background:var(--surface-raised,rgba(255,255,255,.04));border:1px solid var(--border-subtle,rgba(194,205,220,.14));border-radius:var(--ds-radius-lg,16px);padding:28px 26px;box-shadow:0 24px 60px -40px rgba(0,0,0,.55)}
.vinauth-eyebrow{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--ds-accent,#5b9dff);font-weight:600;margin:0 0 6px}
.vinauth-card h1{font-size:24px;line-height:1.2;margin:0 0 8px;color:var(--text-strong,#f4f7fb)}
.vinauth-card .vinauth-sub{color:var(--text-muted,#a7b2c4);font-size:14px;margin:0 0 22px}
.vinauth-field{display:block;margin:0 0 16px}
.vinauth-field>span{display:block;font-size:13px;color:var(--text-muted,#a7b2c4);margin:0 0 6px}
.vinauth-field input,.vinauth-field select,.vinauth-field textarea{width:100%;background:var(--surface-sunken,rgba(9,12,18,.55));border:1px solid var(--border-subtle,rgba(194,205,220,.16));border-radius:10px;padding:11px 13px;color:var(--text-strong,#f4f7fb);font-size:15px;font-family:inherit}
.vinauth-field input:focus,.vinauth-field select:focus,.vinauth-field textarea:focus{outline:none;border-color:var(--ds-accent,#5b9dff);box-shadow:0 0 0 3px rgba(91,157,255,.18)}
.vinauth-row{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.vinauth-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;border:none;cursor:pointer;border-radius:10px;padding:12px 16px;font-size:15px;font-weight:600;background:var(--ds-accent,#5b9dff);color:#04101f;transition:filter .15s ease}
.vinauth-btn:hover{filter:brightness(1.06)}
.vinauth-btn--ghost{background:transparent;border:1px solid var(--border-subtle,rgba(194,205,220,.2));color:var(--text-strong,#f4f7fb)}
.vinauth-btn--gold{background:var(--accent-secondary,#e8b64c);color:#1a1206}
.vinauth-alt{margin-top:18px;font-size:13px;color:var(--text-muted,#a7b2c4);text-align:center}
.vinauth-alt a{color:var(--ds-accent,#5b9dff);text-decoration:none;font-weight:600}
.vinauth-notice{border-radius:10px;padding:11px 13px;font-size:13.5px;margin:0 0 18px;line-height:1.45}
.vinauth-notice--error{background:rgba(255,107,107,.12);border:1px solid rgba(255,107,107,.35);color:#ffb4b4}
.vinauth-notice--ok{background:rgba(74,222,157,.12);border:1px solid rgba(74,222,157,.32);color:#9ff0c8}
.vinauth-notice--info{background:rgba(91,157,255,.1);border:1px solid rgba(91,157,255,.3);color:#bcd6ff}
.vinauth-notice a{color:inherit;font-weight:600}
.vinauth-hint{font-size:12px;color:var(--text-subtle,#7d879a);margin:6px 0 0}
.org-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px;margin-top:8px}
.org-tile{display:block;text-decoration:none;background:var(--surface-raised,rgba(255,255,255,.04));border:1px solid var(--border-subtle,rgba(194,205,220,.14));border-radius:12px;padding:18px;transition:border-color .15s ease,transform .15s ease}
.org-tile:hover{border-color:var(--ds-accent,#5b9dff);transform:translateY(-2px)}
.org-tile__name{font-weight:600;color:var(--text-strong,#f4f7fb);margin:0 0 4px;display:flex;align-items:center;gap:8px}
.org-tile__meta{font-size:12.5px;color:var(--text-muted,#a7b2c4)}
.org-pill{display:inline-block;font-size:11px;letter-spacing:.06em;text-transform:uppercase;font-weight:600;padding:2px 8px;border-radius:var(--ds-radius-sm, 3px);background:rgba(232,182,76,.16);color:var(--accent-secondary,#e8b64c)}
.org-pill--role{background:rgba(91,157,255,.16);color:var(--ds-accent,#5b9dff)}
.vinauth-table{width:100%;border-collapse:collapse;margin-top:8px}
.vinauth-table th,.vinauth-table td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--border-subtle,rgba(194,205,220,.1));font-size:14px}
.vinauth-table th{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--text-subtle,#7d879a)}
.vinauth-perm{display:inline-flex;flex-wrap:wrap;gap:6px}
.vinauth-perm label{font-size:12px;display:inline-flex;gap:5px;align-items:center;background:var(--surface-sunken,rgba(9,12,18,.5));border:1px solid var(--border-subtle,rgba(194,205,220,.14));border-radius:8px;padding:4px 8px;color:var(--text-muted,#a7b2c4)}
.vinauth-inline{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.vinauth-copy{word-break:break-all;background:var(--surface-sunken,rgba(9,12,18,.5));border:1px dashed var(--border-subtle,rgba(194,205,220,.24));border-radius:8px;padding:9px 11px;font-size:12.5px;color:var(--text-muted,#a7b2c4);margin-top:6px}

            /* The submit button is the accent fill; its ink was #04101f,
               which is near-black on deep teal (1.75:1). */
            html[data-color-mode="light"] body .vinauth-btn {
                background: var(--ds-accent);
                color: var(--ds-accent-ink);
            }
</style>`;

export const renderVinAuthPage = (options: {
    title: string;
    description?: string;
    main: string;
    sessionUser?: Parameters<typeof renderPage>[0]["sessionUser"];
    csrfToken?: string;
    navActive?: string;
    wide?: boolean;
}) => {
    const body = `
        <div class="vinauth">
            <div class="vinauth__inner${options.wide ? " is-wide" : ""}">
                ${options.main}
            </div>
        </div>
        ${VINAUTH_STYLE}`;
    return renderPage({
        title: options.title,
        description: options.description,
        navActive: options.navActive ?? "/login",
        bodyClassName: "vinauth-page",
        sessionUser: options.sessionUser,
        csrfToken: options.csrfToken,
        body,
    });
};

const NOTICE_KIND = new Set(["error", "ok", "info"]);
export const vinauthNotice = (
    message: string | null | undefined,
    kind: "error" | "ok" | "info" = "info",
) =>
    message && NOTICE_KIND.has(kind)
        ? `<div class="vinauth-notice vinauth-notice--${kind}">${escapeHtml(
              message,
          )}</div>`
        : "";
