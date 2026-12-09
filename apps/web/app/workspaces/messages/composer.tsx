"use client";

import {
    useEffect,
    useRef,
    useState,
    type ChangeEvent,
    type FormEvent,
    type KeyboardEvent,
} from "react";
import { VdIcon } from "../../../components/icons";
import { MODEL_ACCEPT } from "../../../lib/media-upload";
import type { MessageReplyTarget } from "./history";

type MessageReply = { success?: boolean; error?: string; attachment?: object };

const QUICK_EMOJIS = [
    "👍",
    "🔥",
    "✅",
    "🎉",
    "🚀",
    "👀",
    "💯",
    "❤️",
    "😂",
    "🤔",
    "⚡",
    "🛠️",
] as const;

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function Composer({
    caseId,
    csrfToken,
    placeholder = "Message this conversation…",
    replyTo,
    onClearReply,
    onSent,
}: {
    caseId: string;
    csrfToken: string;
    placeholder?: string;
    replyTo?: MessageReplyTarget | null;
    onClearReply?: () => void;
    onSent: () => void;
}) {
    const running = useRef(false);
    const uploaded = useRef<object[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const composerRootRef = useRef<HTMLFormElement>(null);

    const [text, setText] = useState("");
    const [files, setFiles] = useState<File[]>([]);
    const [pending, setPending] = useState(false);
    const [menuOpen, setMenuOpen] = useState<"plus" | "emoji" | null>(null);
    const [status, setStatus] = useState<{
        message: string;
        failed: boolean;
    }>();
    const path = `/api/middleman/case/${encodeURIComponent(caseId)}`;
    const hasContent = Boolean(text.trim() || files.length > 0);

    useEffect(() => {
        if (!menuOpen) return;
        const onPointerDown = (e: MouseEvent) => {
            if (
                composerRootRef.current &&
                !composerRootRef.current.contains(e.target as Node)
            ) {
                setMenuOpen(null);
            }
        };
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key === "Escape") setMenuOpen(null);
        };
        window.addEventListener("mousedown", onPointerDown);
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("mousedown", onPointerDown);
            window.removeEventListener("keydown", onKeyDown);
        };
    }, [menuOpen]);

    function syncTextareaHeight(el: HTMLTextAreaElement | null) {
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${Math.min(120, el.scrollHeight)}px`;
    }

    function openFilePicker(accept?: string) {
        setMenuOpen(null);
        if (!fileInputRef.current) return;
        fileInputRef.current.accept = accept ?? "";
        fileInputRef.current.click();
    }

    function handleFilesPicked(event: ChangeEvent<HTMLInputElement>) {
        const picked = Array.from(event.target.files ?? []);
        event.target.value = "";
        if (!picked.length) return;
        uploaded.current = [];
        setFiles((prev) => [...prev, ...picked].slice(0, 8));
        setStatus(undefined);
    }

    function removeFile(index: number) {
        uploaded.current = [];
        setFiles((prev) => prev.filter((_, i) => i !== index));
    }

    function insertEmoji(emoji: string) {
        setText((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${emoji} `);
        setMenuOpen(null);
        requestAnimationFrame(() => {
            textareaRef.current?.focus();
            syncTextareaHeight(textareaRef.current);
        });
    }

    async function submitMessage() {
        if (running.current || pending) return;
        const content = text.trim();
        if (!content && files.length === 0) return;
        if (files.length > 8) {
            setStatus({
                message: "Choose up to eight files per message.",
                failed: true,
            });
            return;
        }

        running.current = true;
        setPending(true);
        setMenuOpen(null);
        setStatus(undefined);
        try {
            for (const file of files.slice(uploaded.current.length)) {
                const query = new URLSearchParams({ filename: file.name });
                const response = await fetch(
                    `${path}/message-attachment?${query}`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type":
                                file.type || "application/octet-stream",
                            "x-csrf-token": csrfToken,
                        },
                        body: file,
                    },
                );
                const reply: MessageReply = await response.json();
                if (!response.ok || !reply.success || !reply.attachment) {
                    setStatus({
                        message:
                            reply.error ||
                            `Couldn’t upload ${file.name}. Try again.`,
                        failed: true,
                    });
                    return;
                }
                uploaded.current.push(reply.attachment);
            }

            const response = await fetch(`${path}/message`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({
                    content,
                    attachments: uploaded.current,
                    ...(replyTo?.messageId
                        ? { replyToMessageId: replyTo.messageId }
                        : {}),
                }),
            });
            const reply: MessageReply = await response.json();
            if (!response.ok || !reply.success) {
                setStatus({
                    message:
                        reply.error || "Couldn’t send your message. Try again.",
                    failed: true,
                });
                return;
            }
            uploaded.current = [];
            setText("");
            setFiles([]);
            onClearReply?.();
            requestAnimationFrame(() => {
                if (textareaRef.current) textareaRef.current.style.height = "auto";
            });
            onSent();
        } catch {
            setStatus({
                message: "Couldn’t reach VinDevs. Try again.",
                failed: true,
            });
        } finally {
            running.current = false;
            setPending(false);
        }
    }

    function onSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void submitMessage();
    }

    function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void submitMessage();
        }
    }

    return (
        <form
            ref={composerRootRef}
            onSubmit={onSubmit}
            aria-label="Send a message"
            className="relative grid gap-2"
        >
            <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleFilesPicked}
            />

            {replyTo && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line-subtle bg-canvas-subtle px-3 py-2 text-xs">
                    <div className="min-w-0 truncate text-ink-muted">
                        Replying to{" "}
                        <strong className="text-ink">{replyTo.authorName}</strong>
                        : {replyTo.excerpt}
                    </div>
                    <button
                        type="button"
                        aria-label="Cancel reply"
                        onClick={onClearReply}
                        className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface hover:text-ink"
                    >
                        <svg
                            viewBox="0 0 24 24"
                            width={12}
                            height={12}
                            aria-hidden="true"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2.25}
                            strokeLinecap="round"
                        >
                            <path d="M18 6 6 18" />
                            <path d="m6 6 12 12" />
                        </svg>
                    </button>
                </div>
            )}

            {files.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                    {files.map((file, index) => (
                        <span
                            key={`${file.name}-${index}`}
                            className="inline-flex max-w-full items-center gap-2 rounded-full border border-line-subtle bg-canvas-subtle px-3 py-1 text-xs text-ink"
                        >
                            <VdIcon name="clipboard" size={13} />
                            <span className="max-w-[14rem] truncate">
                                {file.name}
                            </span>
                            <span className="text-ink-muted">
                                {formatFileSize(file.size)}
                            </span>
                            <button
                                type="button"
                                aria-label={`Remove ${file.name}`}
                                onClick={() => removeFile(index)}
                                className="inline-flex size-4 items-center justify-center rounded-full text-ink-muted hover:text-(--vd-danger-text)"
                            >
                                <svg
                                    viewBox="0 0 24 24"
                                    width={11}
                                    height={11}
                                    aria-hidden="true"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth={2.25}
                                    strokeLinecap="round"
                                >
                                    <path d="M18 6 6 18" />
                                    <path d="m6 6 12 12" />
                                </svg>
                            </button>
                        </span>
                    ))}
                </div>
            )}

            {/* Plus Popover */}
            {menuOpen === "plus" && (
                <div
                    role="menu"
                    aria-label="Message attachments and tools"
                    className="absolute bottom-full left-0 z-20 mb-2 grid w-60 gap-1 rounded-2xl border border-line bg-surface p-1.5 shadow-2xl"
                >
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => openFilePicker()}
                        className="flex min-h-9 items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-ink transition hover:bg-surface-hover"
                    >
                        <VdIcon name="upload" size={15} />
                        <span>Upload files or images</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => openFilePicker(MODEL_ACCEPT)}
                        className="flex min-h-9 items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-ink transition hover:bg-surface-hover"
                    >
                        <VdIcon name="model3d" size={15} />
                        <span>Attach 3D model (.glb / .obj / .fbx)</span>
                    </button>
                    <a
                        href={`/workspaces/documents/new?w=${encodeURIComponent(caseId)}`}
                        role="menuitem"
                        onClick={() => setMenuOpen(null)}
                        className="flex min-h-9 items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-ink transition hover:bg-surface-hover"
                    >
                        <VdIcon name="clipboard" size={15} />
                        <span>New freeform document</span>
                    </a>
                </div>
            )}

            {/* Emoji Popover */}
            {menuOpen === "emoji" && (
                <div
                    role="dialog"
                    aria-label="Pick an emoji"
                    className="absolute bottom-full right-0 z-20 mb-2 grid grid-cols-6 gap-1 rounded-2xl border border-line bg-surface p-2 shadow-2xl"
                >
                    {QUICK_EMOJIS.map((emoji) => (
                        <button
                            key={emoji}
                            type="button"
                            onClick={() => insertEmoji(emoji)}
                            className="inline-flex size-9 items-center justify-center rounded-xl text-base transition hover:bg-surface-hover"
                        >
                            {emoji}
                        </button>
                    ))}
                </div>
            )}

            {/* Discord-style Single-Row Bar */}
            <div className="flex min-h-[52px] items-center gap-1.5 rounded-2xl border border-line bg-canvas-subtle px-2.5 py-1.5 transition focus-within:border-accent-line">
                <button
                    type="button"
                    disabled={pending}
                    aria-label="Open attachment menu"
                    aria-expanded={menuOpen === "plus"}
                    onClick={() =>
                        setMenuOpen((m) => (m === "plus" ? null : "plus"))
                    }
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-ink-muted transition hover:bg-surface-hover hover:text-ink"
                >
                    <VdIcon name="plus" size={18} />
                </button>

                <textarea
                    ref={textareaRef}
                    value={text}
                    rows={1}
                    disabled={pending}
                    onChange={(e) => {
                        setText(e.target.value);
                        syncTextareaHeight(e.target);
                    }}
                    onKeyDown={onKeyDown}
                    placeholder={placeholder}
                    className="max-h-[120px] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2 text-sm leading-snug text-ink outline-none placeholder:text-ink-muted"
                />

                <div className="flex shrink-0 items-center gap-1">
                    <button
                        type="button"
                        disabled={pending}
                        aria-label="Attach files"
                        onClick={() => openFilePicker()}
                        className="inline-flex size-9 items-center justify-center rounded-full text-ink-muted transition hover:bg-surface-hover hover:text-ink"
                    >
                        <VdIcon name="image" size={18} />
                    </button>
                    <button
                        type="button"
                        disabled={pending}
                        aria-label="Insert emoji"
                        aria-expanded={menuOpen === "emoji"}
                        onClick={() =>
                            setMenuOpen((m) => (m === "emoji" ? null : "emoji"))
                        }
                        className="inline-flex size-9 items-center justify-center rounded-full text-ink-muted transition hover:bg-surface-hover hover:text-ink"
                    >
                        <svg
                            viewBox="0 0 24 24"
                            width={18}
                            height={18}
                            aria-hidden="true"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.8}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <circle cx="12" cy="12" r="9" />
                            <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                            <line x1="9" y1="9" x2="9.01" y2="9" />
                            <line x1="15" y1="9" x2="15.01" y2="9" />
                        </svg>
                    </button>
                    <button
                        type="submit"
                        disabled={pending || !hasContent}
                        aria-label={pending ? "Sending…" : "Send message"}
                        className={`inline-flex size-9 items-center justify-center rounded-full transition ${
                            hasContent
                                ? "bg-accent text-(--vd-accent-on-solid) hover:opacity-90 active:scale-95"
                                : "bg-surface text-ink-muted opacity-60"
                        }`}
                    >
                        <svg
                            viewBox="0 0 24 24"
                            width={16}
                            height={16}
                            aria-hidden="true"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2.2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <path d="M12 19V5" />
                            <path d="m5 12 7-7 7 7" />
                        </svg>
                    </button>
                </div>
            </div>

            {status?.failed && (
                <p role="alert" className="text-xs text-(--vd-danger-text)">
                    {status.message}
                </p>
            )}
        </form>
    );
}
