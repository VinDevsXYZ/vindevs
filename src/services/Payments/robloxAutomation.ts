import crypto from "node:crypto";
import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";

const ACTIVE_CREDENTIAL_ID = "active";
const CIPHER = "aes-256-gcm";
const OPEN_CLOUD_BASE_URL = "https://apis.roblox.com";
const ROTATION_INTERVAL_DAYS = 14;
const REQUEST_TIMEOUT_MS = 12_000;
const prismaAny = Prisma as any;

export const ROBLOX_PAYOUT_UNIVERSE_ID = 9030236608;
export const ROBLOX_PAYOUT_GAMEPASS_CLEANUP_DELAY_DAYS = 7;
const GAMEPASS_CLEANUP_SWEEP_LIMIT = 25;
let gamepassCleanupRunning = false;

export const ROBLOX_AUTOMATION_REQUIRED_PERMISSIONS = [
    {
        scopeName: "game-pass",
        operation: "read",
        universeId: ROBLOX_PAYOUT_UNIVERSE_ID,
        label: "Read payout gamepasses",
    },
    {
        scopeName: "game-pass",
        operation: "write",
        universeId: ROBLOX_PAYOUT_UNIVERSE_ID,
        label: "Create and disable payout gamepasses",
    },
] as const;

type EncryptedSecret = {
    cipher: string;
    iv: string;
    tag: string;
};

type RobloxAutomationRow = EncryptedSecret & {
    id: string;
    credentialType: "open_cloud_api_key";
    accountLabel: string;
    keyFingerprint: string;
    enabled: boolean;
    updatedById: string;
    updatedAt: Date | string;
    createdAt: Date | string;
    rotationIntervalDays: number;
    rotationDueAt: Date | string;
    validatedAt?: Date | string | null;
    authorizedUserId?: number | null;
    scopes?: Array<Record<string, unknown>>;
    permissionSnapshot?: RobloxPermissionSnapshot | null;
    previousKeys?: Array<Record<string, unknown>>;
};

type RobloxApiKeyIntrospection = {
    name?: string;
    authorizedUserId?: number;
    scopes?: Array<Record<string, unknown>>;
    enabled?: boolean;
    expired?: boolean;
    expirationTimeUtc?: string;
};

type RobloxGamePassConfig = {
    gamePassId?: number | string;
    name?: string;
    description?: string;
    isForSale?: boolean;
    price?: number;
    iconAssetId?: number | string;
    createdTimestamp?: string;
};

type RobloxPermissionScope = {
    name: string;
    operations: string[];
    resources: string;
};

type RobloxPermissionCheck = {
    label: string;
    scopeName: string;
    operation: string;
    universeId: number;
    present: boolean;
    resources: string;
};

type RobloxPermissionSnapshot = {
    checkedAt: string;
    required: RobloxPermissionCheck[];
    scopes: RobloxPermissionScope[];
    ready: boolean;
};

const asObject = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

const asFiniteNumber = (value: unknown) => {
    const numeric = typeof value === "number" ? value : Number(value);
    return Number.isFinite(numeric) ? numeric : null;
};

const normalizeScopeName = (value: unknown) =>
    typeof value === "string" ? value.trim().toLowerCase() : "";

const normalizeOperations = (value: unknown) =>
    Array.isArray(value)
        ? value
              .map((operation) =>
                  typeof operation === "string"
                      ? operation.trim().toLowerCase()
                      : "",
              )
              .filter(Boolean)
        : [];

const stringifyResourceValue = (value: unknown) => {
    if (typeof value === "string" || typeof value === "number") {
        return String(value);
    }
    if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        const universeId = record.universeId ?? record.id;
        if (universeId != null) return String(universeId);
        return JSON.stringify(record);
    }
    return "";
};

const collectScopeResourceValues = (
    scope: Record<string, unknown>,
    keys: string[],
) => {
    const values: string[] = [];
    for (const key of keys) {
        const value = scope[key];
        if (Array.isArray(value)) {
            values.push(...value.map(stringifyResourceValue).filter(Boolean));
        } else {
            const rendered = stringifyResourceValue(value);
            if (rendered) values.push(rendered);
        }
    }
    return Array.from(new Set(values));
};

const describeScopeResources = (scope: Record<string, unknown>) => {
    const resourceEntries = Object.entries(scope).filter(
        ([key]) => key !== "name" && key !== "operations",
    );
    if (!resourceEntries.length) return "All eligible resources";
    return resourceEntries
        .map(([key, value]) => {
            const values = Array.isArray(value)
                ? value.map(stringifyResourceValue).filter(Boolean)
                : [stringifyResourceValue(value)].filter(Boolean);
            return `${key}: ${values.length ? values.join(", ") : "set"}`;
        })
        .join(" - ");
};

const scopeAllowsUniverse = (
    scope: Record<string, unknown>,
    universeId: number,
) => {
    const universeValues = collectScopeResourceValues(scope, [
        "universeIds",
        "universeId",
        "universes",
    ]);
    if (!universeValues.length) return true;
    return (
        universeValues.includes("*") ||
        universeValues.includes(String(universeId))
    );
};

export const buildRobloxPermissionSnapshot = (
    scopes: Array<Record<string, unknown>> = [],
): RobloxPermissionSnapshot => {
    const normalizedScopes = scopes.map((scope) => ({
        name: normalizeScopeName(scope.name),
        operations: normalizeOperations(scope.operations),
        resources: describeScopeResources(scope),
    }));
    const required = ROBLOX_AUTOMATION_REQUIRED_PERMISSIONS.map(
        (requiredScope) => {
            const match = scopes.find((scope) => {
                const name = normalizeScopeName(scope.name);
                const operations = normalizeOperations(scope.operations);
                return (
                    name === requiredScope.scopeName &&
                    (operations.includes(requiredScope.operation) ||
                        operations.includes("*")) &&
                    scopeAllowsUniverse(scope, requiredScope.universeId)
                );
            });
            return {
                label: requiredScope.label,
                scopeName: requiredScope.scopeName,
                operation: requiredScope.operation,
                universeId: requiredScope.universeId,
                present: Boolean(match),
                resources: match ? describeScopeResources(match) : "Missing",
            };
        },
    );
    return {
        checkedAt: new Date().toISOString(),
        required,
        scopes: normalizedScopes,
        ready: required.every((check) => check.present),
    };
};

// Persistence goes through the model delegate (NOT $runCommandRaw): in VinDB
// primary mode raw Mongo commands are silently skipped, which used to make
// key saves report success while persisting nothing.
const credentialDelegate = () => prismaAny.robloxAutomationCredential;

const findActiveCredential = async (): Promise<RobloxAutomationRow | null> =>
    (await credentialDelegate().findUnique({
        where: { id: ACTIVE_CREDENTIAL_ID },
    })) as RobloxAutomationRow | null;

const addDays = (date: Date, days: number) =>
    new Date(date.getTime() + days * 24 * 60 * 60 * 1000);

const resolveEncryptionMaterial = () => {
    const dedicated =
        process.env.ROBLOX_OPEN_CLOUD_KEY_ENCRYPTION_KEY ||
        process.env.ROBLOX_SECURITY_ENCRYPTION_KEY;
    const configured = dedicated || Configuration.webApp.sessionSecret;
    return {
        configured,
        dedicated: Boolean(dedicated),
    };
};

const encryptionStatus = () => {
    const material = resolveEncryptionMaterial();
    return {
        configured: Boolean(material.configured),
        dedicated: material.dedicated,
    };
};

const resolveEncryptionKey = () => {
    const material = resolveEncryptionMaterial();
    if (!material.configured || material.configured.length < 32) {
        throw new Error(
            "Set ROBLOX_OPEN_CLOUD_KEY_ENCRYPTION_KEY to a 32+ character secret before saving Roblox automation keys.",
        );
    }
    return crypto
        .createHash("sha256")
        .update("vindevs:roblox-open-cloud:v1")
        .update(material.configured)
        .digest();
};

const encryptSecret = (plainText: string): EncryptedSecret => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(CIPHER, resolveEncryptionKey(), iv);
    const encrypted = Buffer.concat([
        cipher.update(plainText, "utf8"),
        cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return {
        cipher: encrypted.toString("base64"),
        iv: iv.toString("base64"),
        tag: tag.toString("base64"),
    };
};

const decryptSecret = (record: EncryptedSecret) => {
    const decipher = crypto.createDecipheriv(
        CIPHER,
        resolveEncryptionKey(),
        Buffer.from(record.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(record.tag, "base64"));
    return Buffer.concat([
        decipher.update(Buffer.from(record.cipher, "base64")),
        decipher.final(),
    ]).toString("utf8");
};

const fingerprintKey = (apiKey: string) =>
    crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 16);

const cleanApiKey = (apiKey: string) => {
    let key = apiKey.trim();
    key = key.replace(/^x-api-key\s*:\s*/i, "");
    key = key.replace(/^api[-_ ]?key\s*[:=]\s*/i, "");
    key = key.replace(/^bearer\s+/i, "");
    if (
        (key.startsWith('"') && key.endsWith('"')) ||
        (key.startsWith("'") && key.endsWith("'"))
    ) {
        key = key.slice(1, -1).trim();
    }
    return key;
};

const assertApiKeyShape = (apiKey: string) => {
    const key = cleanApiKey(apiKey);
    if (key.length < 24 || /\s/.test(key)) {
        throw new Error(
            "Provide the full Roblox Open Cloud API key only. Do not include comments, line breaks, or extra text.",
        );
    }
    return key;
};

export const formatMissingRobloxAutomationPermissions = (
    snapshot: RobloxPermissionSnapshot,
) => {
    const missing = snapshot.required.filter((check) => !check.present);
    if (!missing.length) return "";
    return missing
        .map(
            (check) =>
                `${check.scopeName}:${check.operation} for universe ${check.universeId}`,
        )
        .join(", ");
};

const safeJson = async <T>(res: Response): Promise<T | null> => {
    const text = await res.text().catch(() => "");
    if (!text) return null;
    try {
        return JSON.parse(text) as T;
    } catch {
        return null;
    }
};

const withTimeout = async <T>(task: (signal: AbortSignal) => Promise<T>) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        return await task(controller.signal);
    } finally {
        clearTimeout(timeout);
    }
};

const robloxFetch = async (
    path: string,
    init: RequestInit & { apiKey: string },
) => {
    const headers = new Headers(init.headers ?? {});
    headers.set("x-api-key", init.apiKey);
    const res = await withTimeout((signal) =>
        fetch(`${OPEN_CLOUD_BASE_URL}${path}`, {
            ...init,
            headers,
            signal,
        }),
    );
    return res;
};

export const introspectRobloxOpenCloudApiKey = async (apiKey: string) => {
    const key = assertApiKeyShape(apiKey);
    const res = await withTimeout((signal) =>
        fetch(`${OPEN_CLOUD_BASE_URL}/api-keys/v1/introspect`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ apiKey: key }),
            signal,
        }),
    );
    const body = await safeJson<
        RobloxApiKeyIntrospection & { errors?: unknown }
    >(res);
    if (!res.ok) {
        throw new Error(
            res.status === 401 || res.status === 403
                ? "Roblox rejected this Open Cloud API key."
                : "Could not validate this Roblox Open Cloud API key.",
        );
    }
    if (body?.enabled === false || body?.expired === true) {
        throw new Error(
            "This Roblox Open Cloud API key is disabled or expired.",
        );
    }
    return body ?? {};
};

export const upsertRobloxOpenCloudApiKey = async (input: {
    apiKey: string;
    accountLabel?: string | null;
    updatedById: string;
    validate?: boolean;
}) => {
    const apiKey = assertApiKeyShape(input.apiKey);
    const now = new Date();
    const previous = await findActiveCredential();
    const introspection =
        input.validate === false
            ? null
            : await introspectRobloxOpenCloudApiKey(apiKey);
    const introspectionScopes = Array.isArray(introspection?.scopes)
        ? introspection.scopes
        : [];
    const permissionSnapshot =
        buildRobloxPermissionSnapshot(introspectionScopes);
    if (input.validate !== false && !permissionSnapshot.ready) {
        const missing =
            formatMissingRobloxAutomationPermissions(permissionSnapshot);
        throw new Error(
            missing
                ? `Roblox key validated, but cannot be activated. Missing ${missing}.`
                : "Roblox key validated, but cannot be activated because required game-pass permissions were not returned.",
        );
    }
    const encrypted = encryptSecret(apiKey);
    const keyFingerprint = fingerprintKey(apiKey);
    const previousKey =
        previous?.keyFingerprint && previous.keyFingerprint !== keyFingerprint
            ? {
                  keyFingerprint: previous.keyFingerprint,
                  accountLabel: previous.accountLabel,
                  replacedAt: now.toISOString(),
                  replacedById: input.updatedById,
              }
            : null;
    const previousKeys = [
        ...(Array.isArray(previous?.previousKeys) ? previous.previousKeys : []),
        ...(previousKey ? [previousKey] : []),
    ].slice(-12);

    const persisted = {
        credentialType: "open_cloud_api_key",
        ...encrypted,
        accountLabel:
            input.accountLabel?.trim().slice(0, 120) ||
            introspection?.name ||
            "VinDevs Roblox Open Cloud",
        keyFingerprint,
        updatedById: input.updatedById,
        updatedAt: now,
        enabled: true,
        rotationIntervalDays: ROTATION_INTERVAL_DAYS,
        rotationDueAt: addDays(now, ROTATION_INTERVAL_DAYS),
        validatedAt: introspection ? now : null,
        authorizedUserId: introspection?.authorizedUserId ?? null,
        scopes: introspectionScopes,
        permissionSnapshot,
        expirationTimeUtc: introspection?.expirationTimeUtc ?? null,
        previousKeys,
    };
    await credentialDelegate().upsert({
        where: { id: ACTIVE_CREDENTIAL_ID },
        create: {
            id: ACTIVE_CREDENTIAL_ID,
            createdAt: now,
            ...persisted,
        },
        update: persisted,
    });

    return {
        id: ACTIVE_CREDENTIAL_ID,
        keyFingerprint,
        updatedAt: now,
        rotationDueAt: addDays(now, ROTATION_INTERVAL_DAYS),
        permissionSnapshot,
    };
};

export const disableRobloxAutomation = async (updatedById: string) => {
    const now = new Date();
    // updateMany so a missing credential row is a no-op instead of a throw.
    await credentialDelegate().updateMany({
        where: { id: ACTIVE_CREDENTIAL_ID },
        data: {
            enabled: false,
            updatedById,
            updatedAt: now,
        },
    });
    return { updatedAt: now };
};

export const getRobloxAutomationStatus = async () => {
    const row = await findActiveCredential();
    const now = new Date();
    const rotationDueAt = row?.rotationDueAt
        ? new Date(row.rotationDueAt)
        : null;
    const daysUntilRotation = rotationDueAt
        ? Math.ceil(
              (rotationDueAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
          )
        : null;
    const scopes = Array.isArray(row?.scopes) ? row.scopes : [];
    const permissionSnapshot =
        row?.permissionSnapshot && typeof row.permissionSnapshot === "object"
            ? row.permissionSnapshot
            : buildRobloxPermissionSnapshot(scopes);
    return {
        configured: Boolean(row?.cipher && row?.iv && row?.tag),
        enabled: Boolean(row?.enabled),
        credentialType: row?.credentialType ?? "open_cloud_api_key",
        accountLabel: row?.accountLabel ?? null,
        keyFingerprint: row?.keyFingerprint ?? null,
        updatedAt: row?.updatedAt ?? null,
        validatedAt: row?.validatedAt ?? null,
        authorizedUserId: row?.authorizedUserId ?? null,
        scopes,
        permissionSnapshot,
        requiredPermissions: ROBLOX_AUTOMATION_REQUIRED_PERMISSIONS,
        automationReady: Boolean(
            row?.cipher &&
            row?.iv &&
            row?.tag &&
            row?.enabled &&
            permissionSnapshot.ready,
        ),
        rotationIntervalDays:
            row?.rotationIntervalDays ?? ROTATION_INTERVAL_DAYS,
        rotationDueAt,
        daysUntilRotation,
        rotationState:
            daysUntilRotation == null
                ? "not_configured"
                : daysUntilRotation < 0
                  ? "overdue"
                  : daysUntilRotation <= 3
                    ? "due_soon"
                    : "current",
        previousKeys: Array.isArray(row?.previousKeys) ? row.previousKeys : [],
        liveAutomationEnabled: Boolean(
            Configuration.thirdParty.robuxPayments.liveAutomationEnabled,
        ),
        encryption: encryptionStatus(),
    };
};

const getActiveOpenCloudApiKey = async () => {
    const row = await findActiveCredential();
    if (
        !row?.enabled ||
        row.credentialType !== "open_cloud_api_key" ||
        !row.cipher ||
        !row.iv ||
        !row.tag
    ) {
        return null;
    }
    return decryptSecret(row);
};

const gamePassForm = (input: {
    name?: string;
    description?: string | null;
    priceRobux?: number;
    isForSale?: boolean;
}) => {
    const form = new FormData();
    if (input.name != null) form.set("name", input.name.slice(0, 50));
    if (input.description != null) {
        form.set("description", input.description.slice(0, 1000));
    }
    if (input.priceRobux != null)
        form.set("price", String(Math.max(0, Math.round(input.priceRobux))));
    if (input.isForSale != null)
        form.set("isForSale", input.isForSale ? "true" : "false");
    form.set("isRegionalPricingEnabled", "false");
    form.set("isManagedPricingEnabled", "false");
    return form;
};

export const getRobloxGamePassConfig = async (input: {
    apiKey: string;
    universeId: number;
    gamePassId: number;
}) => {
    const res = await robloxFetch(
        `/game-passes/v1/universes/${encodeURIComponent(String(input.universeId))}/game-passes/${encodeURIComponent(String(input.gamePassId))}/creator`,
        {
            method: "GET",
            apiKey: input.apiKey,
        },
    );
    const body = await safeJson<RobloxGamePassConfig>(res);
    if (!res.ok) {
        throw new Error(
            res.status === 403
                ? "Open Cloud key is missing game-pass:read for this universe."
                : "Could not read Roblox gamepass after automation.",
        );
    }
    return body;
};

export const createRobloxGamePass = async (input: {
    apiKey: string;
    universeId: number;
    name: string;
    priceRobux: number;
    description?: string | null;
}) => {
    const res = await robloxFetch(
        `/game-passes/v1/universes/${encodeURIComponent(String(input.universeId))}/game-passes`,
        {
            method: "POST",
            apiKey: input.apiKey,
            body: gamePassForm({
                name: input.name,
                description: input.description,
                priceRobux: input.priceRobux,
                isForSale: true,
            }),
        },
    );
    const body = await safeJson<RobloxGamePassConfig>(res);
    if (!res.ok) {
        throw new Error(
            res.status === 403
                ? "Open Cloud key is missing game-pass:write for this universe."
                : "Roblox gamepass creation failed.",
        );
    }
    const gamePassId = Number(body?.gamePassId);
    const verified = Number.isFinite(gamePassId)
        ? await getRobloxGamePassConfig({
              apiKey: input.apiKey,
              universeId: input.universeId,
              gamePassId,
          }).catch(() => body)
        : body;
    return { created: body, verified };
};

export const updateRobloxGamePass = async (input: {
    apiKey: string;
    universeId: number;
    gamePassId: number;
    name: string;
    priceRobux: number;
    description?: string | null;
}) => {
    const res = await robloxFetch(
        `/game-passes/v1/universes/${encodeURIComponent(String(input.universeId))}/game-passes/${encodeURIComponent(String(input.gamePassId))}`,
        {
            method: "PATCH",
            apiKey: input.apiKey,
            body: gamePassForm({
                name: input.name,
                description: input.description,
                priceRobux: input.priceRobux,
                isForSale: true,
            }),
        },
    );
    if (!res.ok) {
        await safeJson(res);
        throw new Error(
            res.status === 403
                ? "Open Cloud key is missing game-pass:write for this universe."
                : "Roblox gamepass update failed.",
        );
    }
    const verified = await getRobloxGamePassConfig({
        apiKey: input.apiKey,
        universeId: input.universeId,
        gamePassId: input.gamePassId,
    });
    return { verified };
};

export const deactivateRobloxGamePass = async (input: {
    gamePassId: number;
    universeId?: number | null;
    name?: string | null;
    description?: string | null;
}) => {
    if (!Configuration.thirdParty.robuxPayments.liveAutomationEnabled) {
        return {
            ok: false as const,
            mode: "disabled" as const,
            reason: "Live Roblox automation is disabled.",
        };
    }
    const apiKey = await getActiveOpenCloudApiKey();
    if (!apiKey) {
        return {
            ok: false as const,
            mode: "missing_credential" as const,
            reason: "Encrypted Roblox Open Cloud API key is not configured.",
        };
    }
    const universeId =
        input.universeId && Number.isFinite(input.universeId)
            ? input.universeId
            : ROBLOX_PAYOUT_UNIVERSE_ID;
    const res = await robloxFetch(
        `/game-passes/v1/universes/${encodeURIComponent(String(universeId))}/game-passes/${encodeURIComponent(String(input.gamePassId))}`,
        {
            method: "PATCH",
            apiKey,
            body: gamePassForm({
                name: input.name ?? undefined,
                description:
                    input.description ??
                    "VinDevs protected payout window has ended.",
                priceRobux: 0,
                isForSale: false,
            }),
        },
    );
    if (!res.ok) {
        await safeJson(res);
        throw new Error(
            res.status === 403
                ? "Open Cloud key is missing game-pass:write for this universe."
                : "Roblox gamepass cleanup failed.",
        );
    }
    const verified = await getRobloxGamePassConfig({
        apiKey,
        universeId,
        gamePassId: input.gamePassId,
    }).catch(() => null);
    return {
        ok: true as const,
        mode: "open_cloud_disabled" as const,
        gamePassId: input.gamePassId,
        universeId,
        gamePass: verified,
    };
};

export const configureRobloxGamepassForPayout = async (input: {
    universeId?: number | null;
    name: string;
    priceRobux: number;
    description?: string | null;
}) => {
    if (!Configuration.thirdParty.robuxPayments.liveAutomationEnabled) {
        return {
            ok: false as const,
            mode: "disabled" as const,
            reason: "Live Roblox automation is disabled.",
        };
    }
    const universeId =
        input.universeId && Number.isFinite(input.universeId)
            ? input.universeId
            : ROBLOX_PAYOUT_UNIVERSE_ID;
    const apiKey = await getActiveOpenCloudApiKey();
    if (!apiKey) {
        return {
            ok: false as const,
            mode: "missing_credential" as const,
            reason: "Encrypted Roblox Open Cloud API key is not configured.",
        };
    }

    const result = await createRobloxGamePass({
        apiKey,
        universeId,
        name: input.name,
        priceRobux: input.priceRobux,
        description: input.description,
    });
    return {
        ok: true as const,
        mode: "open_cloud_created" as const,
        gamePassId: Number(result.created?.gamePassId) || null,
        universeId,
        gamePass: result.verified,
    };
};

export const getRobloxPayoutCleanupDueAt = (from = new Date()) =>
    addDays(from, ROBLOX_PAYOUT_GAMEPASS_CLEANUP_DELAY_DAYS);

export const cleanupExpiredRobloxPayoutGamepasses = async () => {
    if (gamepassCleanupRunning) return 0;
    gamepassCleanupRunning = true;
    try {
        const now = new Date();
        const transactions = await prismaAny.paymentTransaction.findMany({
            where: {
                provider: "roblox",
                type: "robux_payout",
                status: "completed",
            },
            orderBy: { updatedAt: "asc" },
            take: 100,
        });
        const dueTransactions = transactions
            .filter((transaction: any) => {
                const metadata = asObject(transaction.metadata);
                if (metadata.source !== "case_robux_gamepass_request")
                    return false;
                if (metadata.robloxGamepassCleanupStatus === "completed")
                    return false;
                const dueAt =
                    typeof metadata.robloxGamepassCleanupDueAt === "string"
                        ? new Date(metadata.robloxGamepassCleanupDueAt)
                        : null;
                return Boolean(
                    dueAt && Number.isFinite(dueAt.getTime()) && dueAt <= now,
                );
            })
            .slice(0, GAMEPASS_CLEANUP_SWEEP_LIMIT);

        let cleaned = 0;
        for (const transaction of dueTransactions) {
            const metadata = asObject(transaction.metadata);
            const gamePassId = asFiniteNumber(metadata.createdGamepassId);
            if (!gamePassId) {
                await prismaAny.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: {
                        metadata: {
                            ...metadata,
                            robloxGamepassCleanupStatus: "skipped",
                            robloxGamepassCleanupSkippedAt: now.toISOString(),
                            robloxGamepassCleanupReason:
                                "No created gamepass id was recorded.",
                        },
                    },
                });
                continue;
            }

            await prismaAny.paymentTransaction.update({
                where: { id: transaction.id },
                data: {
                    metadata: {
                        ...metadata,
                        robloxGamepassCleanupStatus: "running",
                        robloxGamepassCleanupStartedAt: now.toISOString(),
                    },
                },
            });

            try {
                const result = await deactivateRobloxGamePass({
                    gamePassId,
                    universeId: asFiniteNumber(metadata.fixedUniverseId),
                    name: `VinDevs payout ${String(metadata.caseId ?? transaction.id).slice(0, 8)}`,
                    description: "VinDevs protected payout window has ended.",
                });
                if (!result.ok) {
                    throw new Error(result.reason);
                }
                await prismaAny.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: {
                        metadata: {
                            ...metadata,
                            robloxGamepassCleanupStatus: "completed",
                            robloxGamepassCleanedAt: new Date().toISOString(),
                            robloxGamepassCleanupResult: {
                                mode: result.mode,
                                gamePassId: result.gamePassId,
                                universeId: result.universeId,
                            },
                        },
                    },
                });
                cleaned += 1;
            } catch (error: any) {
                await prismaAny.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: {
                        metadata: {
                            ...metadata,
                            robloxGamepassCleanupStatus: "failed",
                            robloxGamepassCleanupFailedAt:
                                new Date().toISOString(),
                            robloxGamepassCleanupError:
                                error?.message ??
                                "Roblox gamepass cleanup failed.",
                        },
                    },
                });
            }
        }
        return cleaned;
    } finally {
        gamepassCleanupRunning = false;
    }
};
