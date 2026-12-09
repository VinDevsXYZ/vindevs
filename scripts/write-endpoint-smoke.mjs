#!/usr/bin/env node
// Proves every ported write path answers, on both surfaces.
//
// Phase 3 of docs/frontend-rebuild-plan.md says: "Confirm every one of the
// ported POST endpoints answers before deleting anything. Miss one and the
// corresponding form silently 404s after Phase 3, with no test to catch it,
// because no test covers the page layer." This is that confirmation.
//
// Every request below is DELIBERATELY refused: sent with an empty body, no
// CSRF token, and (for the org endpoints) a profile that is not a member of the
// org. So it proves three things without writing anything:
//
//   1. the route is registered         — the status is not 404
//   2. the guard survived the port     — the status is the expected refusal
//   3. the two surfaces agree          — page and API refuse the same way
//
// A 404 here after Phase 3 deletes the page layer means a form lost its
// endpoint. Usage: node scripts/write-endpoint-smoke.mjs

const ORIGIN = process.env.SMOKE_ORIGIN ?? "http://127.0.0.1:3100";

// Orgs that exist in the local VinDB, and the profiles that do and do not own
// them. The org endpoints are driven by a NON-member so nothing is written.
const ORG_SLUG = process.env.SMOKE_ORG_SLUG ?? "aweaew";
const NON_MEMBER = "buyer";

/**
 * `page` and `api` carry their own expected statuses, because the two surfaces
 * answer the same outcome differently ON PURPOSE: a form POST lands on a
 * redirect, and the JSON surface names the destination in a 200 body instead,
 * so the Next.js app can decide whether to navigate. Where they are expected to
 * MATCH, they match — every refusal below does.
 *
 * Sets rather than single values, because "not a member", "bad token" and
 * "nothing submitted" are different refusals and which one a profile gets
 * depends on what it is.
 *
 * One request here does write: signing out ends the `both` profile's session.
 * Local-test mode issues a fresh one on the next request, so it is not a
 * lasting change, and it is the only way to prove that path answers.
 */
const CASES = [
    // --- auth / session -------------------------------------------------
    { label: "sign out", page: "/login/logout", api: "/api/auth/logout", profile: "both", expectPage: [302], expectApi: [200] },
    { label: "vinauth sign in", page: "/vinauth/login", api: "/api/vinauth/login", profile: "visitor", expectPage: [400], expectApi: [400] },
    { label: "vinauth register", page: "/vinauth/register", api: "/api/vinauth/register", profile: "visitor", expectPage: [400], expectApi: [400] },
    { label: "vinauth reset request", page: "/vinauth/reset", api: "/api/vinauth/reset", profile: "visitor", expectPage: [200], expectApi: [200] },
    { label: "vinauth reset complete", page: "/vinauth/reset/not-a-real-token", api: "/api/vinauth/reset/not-a-real-token", profile: "visitor", expectPage: [400], expectApi: [400] },

    // --- organizations --------------------------------------------------
    { label: "switch active org", page: "/organizations/switch", api: "/api/orgs/switch", profile: NON_MEMBER, expectPage: [200], expectApi: [200] },
    { label: "respond to invite", page: "/organizations/respond", api: "/api/orgs/respond", profile: NON_MEMBER, expectPage: [400], expectApi: [400] },
    { label: "create org", page: "/organizations/new", api: "/api/orgs/create", profile: NON_MEMBER, expectPage: [400], expectApi: [400] },
    { label: "accept invite link", page: "/join/org/not-a-real-token", api: "/api/orgs/join/not-a-real-token", profile: NON_MEMBER, expectPage: [400], expectApi: [400] },
    { label: "org settings", page: `/organizations/${ORG_SLUG}/settings`, api: `/api/orgs/${ORG_SLUG}/settings`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "org members", page: `/organizations/${ORG_SLUG}/members`, api: `/api/orgs/${ORG_SLUG}/members`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "org invite", page: `/organizations/${ORG_SLUG}/invite`, api: `/api/orgs/${ORG_SLUG}/invite`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "org documents", page: `/organizations/${ORG_SLUG}/documents`, api: `/api/orgs/${ORG_SLUG}/documents`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "org assets", page: `/organizations/${ORG_SLUG}/assets`, api: `/api/orgs/${ORG_SLUG}/assets`, profile: NON_MEMBER, expectPage: [402, 403], expectApi: [402, 403] },
    { label: "org projects", page: `/organizations/${ORG_SLUG}/projects`, api: `/api/orgs/${ORG_SLUG}/projects`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "org project detail", page: `/organizations/${ORG_SLUG}/projects/nope`, api: `/api/orgs/${ORG_SLUG}/projects/nope`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "org portfolio", page: `/organizations/${ORG_SLUG}/portfolio`, api: `/api/orgs/${ORG_SLUG}/portfolio`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "org billing", page: `/organizations/${ORG_SLUG}/billing`, api: `/api/orgs/${ORG_SLUG}/billing`, profile: NON_MEMBER, expectPage: [403], expectApi: [403] },

    // --- network --------------------------------------------------------
    { label: "network application", page: "/network/apply", api: "/api/network/apply", profile: NON_MEMBER, expectPage: [400, 409], expectApi: [400, 409] },

    // --- staff ----------------------------------------------------------
    { label: "staff setup", page: "/staff/setup", api: "/api/staff/setup", profile: NON_MEMBER, expectPage: [403], expectApi: [403] },
    { label: "staff workspace", page: "/staff/workspace", api: "/api/staff/workspace", profile: NON_MEMBER, expectPage: [302], expectApi: [200] },
];

// The five redirect shims. They carry no logic — they forward to the matching
// /staff/workspace tab — so Next.js reproduces them as redirects, not routes.
// Checked anyway: a 307 here is the whole contract.
const SHIMS = [
    { label: "staff quota shim", page: "/staff/quota", expect: [307] },
    { label: "staff punishments shim", page: "/staff/punishments", expect: [307] },
    { label: "staff promotions shim", page: "/staff/promotions", expect: [307] },
    { label: "staff profile shim", page: "/staff/profile", expect: [307] },
    { label: "staff leave shim", page: "/staff/leave", expect: [307] },
];

const post = async (path, profile) => {
    try {
        const response = await fetch(`${ORIGIN}${path}`, {
            method: "POST",
            redirect: "manual",
            headers: {
                cookie: `vindevs_test_profile=${profile}`,
                "content-type": "application/x-www-form-urlencoded",
                // Required to get PAST the global guard. Express applies
                // enforceAuthenticatedMutationProtection to every authenticated
                // mutation, and verifySessionMutationRequest accepts either a
                // valid token OR a same-origin Origin header. Without this
                // header every request below answers 403 from the middleware
                // and none of the handlers is reached — which is a real guard
                // working, but it proves nothing about the ported endpoints.
                origin: ORIGIN,
                referer: `${ORIGIN}${path}`,
            },
            body: "",
        });
        return response.status;
    } catch (error) {
        return `ERR ${error.message}`;
    }
};

const pad = (value, width) => String(value).padEnd(width);
let failures = 0;

console.log(`${pad("endpoint", 24)} ${pad("page", 26)} ${pad("st", 4)} ${pad("api", 30)} st   verdict`);
console.log("-".repeat(104));

for (const entry of CASES) {
    const pageStatus = await post(entry.page, entry.profile);
    const apiStatus = await post(entry.api, entry.profile);
    const problems = [];
    if (pageStatus === 404) problems.push("page 404 (route missing)");
    if (apiStatus === 404) problems.push("api 404 (route missing)");
    if (!entry.expectPage.includes(pageStatus) && pageStatus !== 404) {
        problems.push(`page ${pageStatus} not in {${entry.expectPage}}`);
    }
    if (!entry.expectApi.includes(apiStatus) && apiStatus !== 404) {
        problems.push(`api ${apiStatus} not in {${entry.expectApi}}`);
    }
    if (problems.length) failures += 1;
    console.log(
        `${pad(entry.label, 24)} ${pad(entry.page, 26)} ${pad(pageStatus, 4)} ${pad(entry.api, 30)} ${pad(apiStatus, 4)} ${
            problems.length ? `FAIL: ${problems.join("; ")}` : "ok"
        }`,
    );
}

console.log("-".repeat(104));
for (const entry of SHIMS) {
    const status = await post(entry.page, "both");
    const ok = entry.expect.includes(status);
    if (!ok) failures += 1;
    console.log(`${pad(entry.label, 24)} ${pad(entry.page, 26)} ${pad(status, 4)} ${pad("(redirect shim)", 30)} ${pad("-", 4)} ${ok ? "ok" : "FAIL"}`);
}

console.log(
    `\n${CASES.length} write paths x 2 surfaces + ${SHIMS.length} shims — ${
        failures ? `${failures} FAILED` : "all answered as expected"
    }`,
);
process.exitCode = failures ? 1 : 0;
