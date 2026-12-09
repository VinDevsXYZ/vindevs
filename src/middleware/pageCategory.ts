import type { Express, RequestHandler } from "express";
import { resolvePageCategory } from "@/utils/pageCategory";
import { runWithRequestContext } from "@/utils/requestContext";

const pageCategoryMiddleware: RequestHandler = (req, res, next) => {
    const pageCategory = resolvePageCategory(req.path);
    res.locals.pageCategory = pageCategory;
    runWithRequestContext({ pageCategory, path: req.path }, () => next());
};

export const installPageCategoryMiddleware = (app: Express) => {
    app.use(pageCategoryMiddleware);
};
