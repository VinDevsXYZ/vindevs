export const mediaUrl = (url: string | null | undefined) => {
    const value = url?.trim();
    return value &&
        !value.includes("\\") &&
        (/^https?:\/\//i.test(value) || /^\/[^/]/.test(value))
        ? value
        : null;
};
