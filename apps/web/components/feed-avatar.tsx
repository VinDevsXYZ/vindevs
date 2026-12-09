/**
 * The one avatar in the product. A photograph when there is one, otherwise the
 * initial on a surface — never a broken image and never a blank square.
 *
 * Round, because this is a person. The shape rule in DESIGN.md allows exactly
 * two fully round things, and an avatar is one of them.
 */
export function FeedAvatar({
    name,
    src,
    size = 48,
    className = "",
}: {
    name: string;
    src?: string | null;
    size?: number;
    className?: string;
}) {
    const shared = `shrink-0 rounded-full border border-line-subtle object-cover ${className}`;
    if (src)
        return (
            <img
                src={src}
                alt=""
                width={size}
                height={size}
                loading="lazy"
                className={shared}
                style={{ width: size, height: size }}
            />
        );
    return (
        <span
            aria-hidden="true"
            className={`${shared} grid place-items-center bg-canvas-subtle font-semibold text-ink-muted`}
            style={{ width: size, height: size, fontSize: size * 0.4 }}
        >
            {name.trim().slice(0, 1).toUpperCase() || "?"}
        </span>
    );
}
