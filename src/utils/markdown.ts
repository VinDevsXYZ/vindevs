const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

export const stripMarkdown = (value: string) =>
    String(value ?? "")
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/^\s*[-*+]\s+/gm, "")
        .replace(/^\s*\d+\.\s+/gm, "")
        .replace(/!\[.*?\]\(.*?\)/g, "")
        .replace(/\[(.*?)\]\(.*?\)/g, "$1")
        .replace(/[*_~]/g, "")
        .replace(/\s+/g, " ")
        .trim();

const normalizeInlineHeadings = (value: string) =>
    value.replace(/([^\n])\s+(#{1,3}\s+\S)/g, "$1\n\n$2");

export const renderUserMarkdown = (
    value: string | null | undefined,
    fallback = "No description provided.",
    options: {
        /**
         * When false, URLs in user text render as plain text instead of
         * anchors. Public, anonymous surfaces use this: seller-authored
         * descriptions are a contact side-channel (discord.gg invites,
         * off-platform links), and auto-linkifying them hands every anonymous
         * buyer a clickable exit before any protected request exists.
         */
        linkify?: boolean;
    } = {}
) => {
    const shouldLinkify = options.linkify !== false;
    const source = normalizeInlineHeadings(String(value ?? "").trim());
    if (!source) return `<p>${escapeHtml(fallback)}</p>`;

    const escaped = escapeHtml(source);
    const codeBlocks: string[] = [];
    let working = escaped.replace(/```([\s\S]*?)```/g, (_match, code) => {
        const token = `@@CODEBLOCK${codeBlocks.length}@@`;
        codeBlocks.push(code);
        return token;
    });

    const inlineCodes: string[] = [];
    working = working.replace(/`([^`\n]+)`/g, (_match, code) => {
        const token = `@@INLINECODE${inlineCodes.length}@@`;
        inlineCodes.push(code);
        return token;
    });

    const linkify = (text: string) =>
        shouldLinkify
            ? text.replace(/https?:\/\/[^\s<]+/g, (match) => {
                  const trimmed = match.replace(/[),.?!]+$/, "");
                  const suffix = match.slice(trimmed.length);
                  return `<a href="${trimmed}" target="_blank" rel="noopener">${trimmed}</a>${suffix}`;
              })
            : text;

    const applyInline = (text: string) =>
        linkify(
            text
                .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
                .replace(/__(.+?)__/g, "<strong>$1</strong>")
                .replace(/\*(.+?)\*/g, "<em>$1</em>")
                .replace(/_(.+?)_/g, "<em>$1</em>")
        );

    const html: string[] = [];
    let listType: "ul" | "ol" | null = null;
    const closeList = () => {
        if (!listType) return;
        html.push(`</${listType}>`);
        listType = null;
    };

    for (const rawLine of working.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) {
            closeList();
            continue;
        }

        const codeTokenMatch = line.match(/^@@CODEBLOCK(\d+)@@$/);
        if (codeTokenMatch) {
            closeList();
            const idx = Number.parseInt(codeTokenMatch[1] ?? "", 10);
            html.push(`<pre><code>${codeBlocks[idx] ?? ""}</code></pre>`);
            continue;
        }

        if (line.startsWith("### ")) {
            closeList();
            html.push(`<h3>${applyInline(line.slice(4).trim())}</h3>`);
        } else if (line.startsWith("## ")) {
            closeList();
            html.push(`<h2>${applyInline(line.slice(3).trim())}</h2>`);
        } else if (line.startsWith("# ")) {
            closeList();
            html.push(`<h1>${applyInline(line.slice(2).trim())}</h1>`);
        } else if (line.startsWith("-#")) {
            closeList();
            html.push(`<p class="subtext">${applyInline(line.slice(2).trim())}</p>`);
        } else if (line.startsWith("> ")) {
            closeList();
            html.push(`<blockquote>${applyInline(line.slice(2).trim())}</blockquote>`);
        } else if (/^[-*+]\s+/.test(line)) {
            if (listType !== "ul") {
                closeList();
                html.push("<ul>");
                listType = "ul";
            }
            html.push(`<li>${applyInline(line.replace(/^[-*+]\s+/, ""))}</li>`);
        } else if (/^\d+\.\s+/.test(line)) {
            if (listType !== "ol") {
                closeList();
                html.push("<ol>");
                listType = "ol";
            }
            html.push(`<li>${applyInline(line.replace(/^\d+\.\s+/, ""))}</li>`);
        } else {
            closeList();
            html.push(`<p>${applyInline(line)}</p>`);
        }
    }
    closeList();

    let output = html.join("");
    inlineCodes.forEach((code, idx) => {
        output = output
            .split(`@@INLINECODE${idx}@@`)
            .join(`<code>${code}</code>`);
    });
    return output;
};
