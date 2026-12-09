// GET /api/view — the view model for the home page.
//
// The catch-all next door cannot answer this one. Express 5's `*path` needs at
// least one segment after the prefix, so `/api/view` and `/api/view/` fall
// through it and 404 at the router rather than at the dispatcher — which is
// exactly the home page, the one path most likely to be asked for first.
//
// It is the same handler, not a copy: the dispatcher derives its view path
// from req.path and already folds the empty remainder to "/".
//
// Phase 2 of docs/frontend-rebuild-plan.md.

export { GET } from "./[...path]";
