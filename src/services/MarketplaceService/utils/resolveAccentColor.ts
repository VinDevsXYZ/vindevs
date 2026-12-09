export const resolveAccentColor = (value?: string | null) => {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const normalized = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
    if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(normalized)) {
        return null;
    }
    const expanded =
        normalized.length === 3
            ? normalized
                  .split("")
                  .map((char) => char + char)
                  .join("")
            : normalized;
    return parseInt(expanded, 16);
};
