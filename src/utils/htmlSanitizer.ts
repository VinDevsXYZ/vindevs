/**
 * Conservative allowlist HTML sanitizer for VinDevs Docs.
 *
 * Implemented as a tokenizer walk (state machine over < > with quoted-attribute
 * awareness) rather than regex replacement so malformed markup can never smuggle
 * an unsafe construct through. Unknown tags are dropped while their text content
 * is kept; script/style/iframe/object/embed/svg/math are dropped with content.
 */

const ALLOWED_TAGS = new Set([
    "p",
    "br",
    "b",
    "strong",
    "i",
    "em",
    "u",
    "s",
    "h1",
    "h2",
    "h3",
    "h4",
    "ul",
    "ol",
    "li",
    "blockquote",
    "code",
    "pre",
    "a",
    "img",
    "hr",
    "div",
    "span",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);

const DROP_WITH_CONTENT_TAGS = new Set([
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "svg",
    "math",
]);

// Tags whose boundaries imply a line break when flattening to plain text.
const BLOCK_BREAK_TAGS = new Set([
    "p",
    "br",
    "li",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "div",
    "blockquote",
    "pre",
    "tr",
    "hr",
    "ul",
    "ol",
    "table",
    "section",
    "article",
    "header",
    "footer",
]);

// Escape "&" only when it does not already start a plausible entity so that
// pre-encoded content ("&amp;", "&#39;") is not double-escaped.
const LONE_AMP_PATTERN = /&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g;

const escapeTextContent = (value: string) =>
    value
        .replace(LONE_AMP_PATTERN, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

const escapeAttributeValue = (value: string) =>
    value
        .replace(LONE_AMP_PATTERN, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

const sanitizeUrl = (value: string, allowRelative: boolean): string | null => {
    // Control characters can defeat prefix checks in some parsers; strip them.
    const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (!cleaned) return null;
    const lower = cleaned.toLowerCase();
    if (lower.startsWith("http://") || lower.startsWith("https://")) {
        return cleaned;
    }
    if (allowRelative && cleaned.startsWith("/") && !cleaned.startsWith("//")) {
        return cleaned;
    }
    return null;
};

type TagAttribute = { name: string; value: string };

type TagToken =
    | { kind: "comment" | "declaration"; endIndex: number }
    | {
          kind: "tag";
          name: string;
          closing: boolean;
          selfClosing: boolean;
          attributes: TagAttribute[];
          endIndex: number;
      };

const isWhitespace = (char: string) =>
    char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";

/**
 * Parses one markup token starting at input[start] === "<".
 * Returns null for malformed or unterminated markup, in which case the caller
 * must escape the "<" and continue scanning from the next character.
 */
const parseTagToken = (input: string, start: number): TagToken | null => {
    if (input.startsWith("<!--", start)) {
        const end = input.indexOf("-->", start + 4);
        return { kind: "comment", endIndex: end === -1 ? input.length : end + 3 };
    }
    const second = input[start + 1];
    if (second === "!" || second === "?") {
        const end = input.indexOf(">", start + 1);
        return { kind: "declaration", endIndex: end === -1 ? input.length : end + 1 };
    }

    let index = start + 1;
    let closing = false;
    if (input[index] === "/") {
        closing = true;
        index += 1;
    }

    let name = "";
    while (index < input.length && /[a-zA-Z0-9:-]/.test(input[index])) {
        if (!name && !/[a-zA-Z]/.test(input[index])) break;
        name += input[index];
        index += 1;
    }
    if (!name) return null;

    const attributes: TagAttribute[] = [];
    let selfClosing = false;

    while (index < input.length) {
        while (index < input.length && (isWhitespace(input[index]) || input[index] === "/")) {
            if (input[index] === "/") selfClosing = true;
            index += 1;
        }
        if (index >= input.length) return null;
        if (input[index] === ">") {
            return { kind: "tag", name, closing, selfClosing, attributes, endIndex: index + 1 };
        }
        if (input[index] === "<") {
            // A new tag opened before this one terminated: malformed.
            return null;
        }
        selfClosing = false;

        let attrName = "";
        while (
            index < input.length &&
            !isWhitespace(input[index]) &&
            input[index] !== "=" &&
            input[index] !== ">" &&
            input[index] !== "/" &&
            input[index] !== "<"
        ) {
            attrName += input[index];
            index += 1;
        }
        while (index < input.length && isWhitespace(input[index])) index += 1;

        let value = "";
        if (input[index] === "=") {
            index += 1;
            while (index < input.length && isWhitespace(input[index])) index += 1;
            const quote = input[index];
            if (quote === '"' || quote === "'") {
                index += 1;
                const end = input.indexOf(quote, index);
                if (end === -1) return null;
                value = input.slice(index, end);
                index = end + 1;
            } else {
                while (
                    index < input.length &&
                    !isWhitespace(input[index]) &&
                    input[index] !== ">"
                ) {
                    value += input[index];
                    index += 1;
                }
            }
        }
        if (attrName) {
            attributes.push({ name: attrName.toLowerCase(), value });
        }
    }
    return null;
};

const findAttribute = (attributes: TagAttribute[], name: string) =>
    attributes.find((attribute) => attribute.name === name);

/**
 * Builds the allowlisted attribute string for a tag, or null when the tag
 * itself must be dropped (an <img> without a safe src carries no content).
 */
const buildSafeAttributes = (name: string, attributes: TagAttribute[]): string | null => {
    const parts: string[] = [];
    if (name === "a") {
        const href = findAttribute(attributes, "href");
        const safeHref = href ? sanitizeUrl(href.value, true) : null;
        if (safeHref) {
            parts.push(`href="${escapeAttributeValue(safeHref)}"`);
        }
        const target = findAttribute(attributes, "target");
        if (target && target.value.trim().toLowerCase() === "_blank") {
            parts.push('target="_blank"', 'rel="noopener noreferrer"');
        }
    } else if (name === "img") {
        const src = findAttribute(attributes, "src");
        const safeSrc = src ? sanitizeUrl(src.value, false) : null;
        if (!safeSrc) return null;
        parts.push(`src="${escapeAttributeValue(safeSrc)}"`);
        const alt = findAttribute(attributes, "alt");
        if (alt) {
            parts.push(`alt="${escapeAttributeValue(alt.value)}"`);
        }
    } else if (name === "td" || name === "th") {
        for (const spanAttr of ["colspan", "rowspan"]) {
            const entry = findAttribute(attributes, spanAttr);
            if (entry && /^\d{1,3}$/.test(entry.value.trim())) {
                parts.push(`${spanAttr}="${entry.value.trim()}"`);
            }
        }
    }
    return parts.length ? ` ${parts.join(" ")}` : "";
};

/** Skips past the matching close tag of a drop-with-content element. */
const skipDroppedContent = (input: string, lowerInput: string, from: number, name: string) => {
    const closeIndex = lowerInput.indexOf(`</${name}`, from);
    if (closeIndex === -1) return input.length;
    const gt = input.indexOf(">", closeIndex);
    return gt === -1 ? input.length : gt + 1;
};

export const sanitizeDocumentHtml = (html: string): string => {
    const input = String(html ?? "");
    const lowerInput = input.toLowerCase();
    let output = "";
    const openStack: string[] = [];
    let i = 0;

    while (i < input.length) {
        if (input[i] !== "<") {
            const next = input.indexOf("<", i);
            const chunk = next === -1 ? input.slice(i) : input.slice(i, next);
            output += escapeTextContent(chunk);
            i = next === -1 ? input.length : next;
            continue;
        }

        const token = parseTagToken(input, i);
        if (!token) {
            output += "&lt;";
            i += 1;
            continue;
        }
        i = token.endIndex;
        if (token.kind !== "tag") continue;

        const name = token.name.toLowerCase();
        if (DROP_WITH_CONTENT_TAGS.has(name)) {
            if (!token.closing && !token.selfClosing) {
                i = skipDroppedContent(input, lowerInput, i, name);
            }
            continue;
        }
        if (!ALLOWED_TAGS.has(name)) {
            // Unknown/disallowed tag: drop the tag, keep surrounding content.
            continue;
        }

        if (token.closing) {
            const stackIndex = openStack.lastIndexOf(name);
            if (stackIndex === -1) continue;
            while (openStack.length > stackIndex) {
                const popped = openStack.pop();
                output += `</${popped}>`;
            }
            continue;
        }

        const attributeMarkup = buildSafeAttributes(name, token.attributes);
        if (attributeMarkup === null) continue;
        if (VOID_TAGS.has(name)) {
            output += `<${name}${attributeMarkup}>`;
            continue;
        }
        if (token.selfClosing) {
            output += `<${name}${attributeMarkup}></${name}>`;
            continue;
        }
        output += `<${name}${attributeMarkup}>`;
        openStack.push(name);
    }

    while (openStack.length) {
        const popped = openStack.pop();
        output += `</${popped}>`;
    }
    return output;
};

const NAMED_ENTITIES: Record<string, string> = {
    nbsp: " ",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    amp: "&",
};

// Single pass so a decoded "&" can never re-trigger entity decoding.
const decodeEntities = (value: string) =>
    value.replace(
        /&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]+);/g,
        (match, body: string) => {
            if (body[0] === "#") {
                const isHex = body[1] === "x" || body[1] === "X";
                const point = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
                if (!Number.isFinite(point) || point < 32 || point > 0x10ffff) return match;
                try {
                    return String.fromCodePoint(point);
                } catch {
                    return match;
                }
            }
            const decoded = NAMED_ENTITIES[body.toLowerCase()];
            return decoded === undefined ? match : decoded;
        }
    );

/**
 * Flattens HTML (or plain text) to readable plain text: tags removed, block
 * boundaries become newlines, entities decoded. Safe on malformed input.
 */
export const stripToPlainText = (html: string): string => {
    const input = String(html ?? "");
    const lowerInput = input.toLowerCase();
    let output = "";
    let i = 0;

    while (i < input.length) {
        if (input[i] !== "<") {
            const next = input.indexOf("<", i);
            const chunk = next === -1 ? input.slice(i) : input.slice(i, next);
            output += decodeEntities(chunk);
            i = next === -1 ? input.length : next;
            continue;
        }
        const token = parseTagToken(input, i);
        if (!token) {
            output += "<";
            i += 1;
            continue;
        }
        i = token.endIndex;
        if (token.kind !== "tag") continue;

        const name = token.name.toLowerCase();
        if (DROP_WITH_CONTENT_TAGS.has(name)) {
            if (!token.closing && !token.selfClosing) {
                i = skipDroppedContent(input, lowerInput, i, name);
            }
            continue;
        }
        if (BLOCK_BREAK_TAGS.has(name)) {
            output += "\n";
        } else if ((name === "td" || name === "th") && token.closing) {
            output += "\t";
        }
    }

    return output
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
};
