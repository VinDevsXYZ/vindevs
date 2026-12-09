import { AsyncLocalStorage } from "node:async_hooks";
import type { PageCategory } from "@/utils/pageCategory";

type RequestContext = {
    pageCategory: PageCategory;
    /** Request path, used to decide SEO defaults for internal surfaces. */
    path?: string;
};

const requestContextStorage = new AsyncLocalStorage<RequestContext>();

export const runWithRequestContext = <T>(
    context: RequestContext,
    callback: () => T
) => requestContextStorage.run(context, callback);

export const getRequestPageCategory = (): PageCategory =>
    requestContextStorage.getStore()?.pageCategory ?? "neutral";

export const getRequestPath = (): string | null =>
    requestContextStorage.getStore()?.path ?? null;
