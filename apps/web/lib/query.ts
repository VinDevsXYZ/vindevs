export type PageQuery = Record<string, string | string[] | undefined>;

export const single = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";

export function queryString(values: PageQuery, keys: readonly string[]) {
    const params = new URLSearchParams();
    for (const key of keys) {
        const value = values[key];
        if (typeof value === "string" && value) params.set(key, value);
    }
    return params;
}
