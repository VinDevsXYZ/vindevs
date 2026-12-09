// VinDevs Guild & Partner Network.
//
// Independent Roblox development communities join the network as free GUILDS;
// communities that qualify on review may subscribe to become PARTNERS. VinDevs
// operates the infrastructure between them, directory, marketplace, protected
// deals, events, creator recognition, without owning or controlling any
// participating community.
//
// Module map:
//   definitions.ts   vocabulary: tiers, statuses, network rules, questions
//   invites.ts       Discord invite parsing + validation (required on apply)
//   applications.ts  the submission pipeline + append-only audit
//   review.ts        SUPERUSER-ONLY review and decisions
//   members.ts       NetworkMember lifecycle + the public directory
//   permissions.ts   NEW LAYER: guild-scoped RBAC ("may this person act")
//   entitlements.ts  NEW LAYER: partner plan gate ("does the plan cover it")
//
// The two new permission layers are independent and a commercial action needs
// both. Neither of them can ever produce staff access: paying for Partner
// status does not make anyone VinDevs staff, and reviewing an application is
// restricted to superusers alone. See review.ts for the full gate write-up.

export * from "./definitions";
export * from "./invites";
export * from "./applications";
export * from "./review";
export * from "./members";
export * from "./permissions";
export * from "./entitlements";
