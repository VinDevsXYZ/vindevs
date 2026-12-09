import { Prisma as PrismaNamespace } from "@/../generated/prisma";

export const VINSTRATEGY_READ_OPERATIONS = [
    "findUnique",
    "findUniqueOrThrow",
    "findFirst",
    "findFirstOrThrow",
    "findMany",
    "count",
    "aggregate",
] as const;

export type VinStrategyReadOperation =
    (typeof VINSTRATEGY_READ_OPERATIONS)[number];

export const VINSTRATEGY_DEFAULT_PAGE_SIZE = 100;
export const VINSTRATEGY_MAX_PAGE_SIZE = 1_000;
const VINSTRATEGY_MAX_SKIP = 10_000_000;
const VINSTRATEGY_MAX_QUERY_DEPTH = 16;
const VINSTRATEGY_MAX_QUERY_NODES = 5_000;
const READ_OPERATION_SET = new Set<string>(VINSTRATEGY_READ_OPERATIONS);
const BLOCKED_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type DmmfField = {
    name: string;
    kind: "scalar" | "enum" | "object";
    type: string;
    isList: boolean;
    isRequired: boolean;
    isUnique: boolean;
    isId: boolean;
    hasDefaultValue: boolean;
    relationName?: string | null;
    relationFromFields?: string[];
    relationToFields?: string[];
};

type DmmfModel = {
    name: string;
    fields: DmmfField[];
    primaryKey?: { fields: string[] } | null;
    uniqueFields?: string[][];
    uniqueIndexes?: Array<{ fields: string[] }>;
};

export type VinStrategyModelCatalogEntry = {
    name: string;
    delegate: string;
    primaryKey: string[];
    uniqueFields: string[][];
    fields: Array<{
        name: string;
        kind: DmmfField["kind"];
        type: string;
        isList: boolean;
        isRequired: boolean;
        isUnique: boolean;
        isId: boolean;
        hasDefaultValue: boolean;
        relationName: string | null;
        relationFromFields: string[];
        relationToFields: string[];
    }>;
};

export type PreparedVinStrategyQuery = {
    model: string;
    operation: VinStrategyReadOperation;
    args: Record<string, unknown>;
};

export class VinStrategyQueryError extends Error {
    constructor(
        message: string,
        public readonly status: 400 | 404 = 400,
    ) {
        super(message);
        this.name = "VinStrategyQueryError";
    }
}

const lowerFirst = (value: string) =>
    value.length ? value[0]!.toLowerCase() + value.slice(1) : value;

const DMMF_MODELS = PrismaNamespace.dmmf.datamodel
    .models as unknown as DmmfModel[];

const MODEL_CATALOG: VinStrategyModelCatalogEntry[] = DMMF_MODELS.map(
    (model) => ({
        name: model.name,
        delegate: lowerFirst(model.name),
        primaryKey: model.primaryKey?.fields ?? [],
        uniqueFields: [
            ...(model.uniqueFields ?? []),
            ...(model.uniqueIndexes ?? []).map((entry) => entry.fields),
            ...model.fields
                .filter((field) => field.isUnique)
                .map((field) => [field.name]),
        ],
        fields: model.fields.map((field) => ({
            name: field.name,
            kind: field.kind,
            type: field.type,
            isList: field.isList,
            isRequired: field.isRequired,
            isUnique: field.isUnique,
            isId: field.isId,
            hasDefaultValue: field.hasDefaultValue,
            relationName: field.relationName ?? null,
            relationFromFields: field.relationFromFields ?? [],
            relationToFields: field.relationToFields ?? [],
        })),
    }),
);

const MODEL_LOOKUP = new Map<string, VinStrategyModelCatalogEntry>();
for (const model of MODEL_CATALOG) {
    MODEL_LOOKUP.set(model.name.toLowerCase(), model);
    MODEL_LOOKUP.set(model.delegate.toLowerCase(), model);
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype;

const normalizeModel = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) {
        throw new VinStrategyQueryError("Provide a VinDB model name.");
    }
    const model = MODEL_LOOKUP.get(value.trim().toLowerCase());
    if (!model) {
        throw new VinStrategyQueryError(
            `Unknown VinDB model: ${value.trim()}.`,
            404,
        );
    }
    return model.name;
};

const normalizeOperation = (value: unknown): VinStrategyReadOperation => {
    if (typeof value !== "string" || !value.trim()) {
        throw new VinStrategyQueryError("Provide a read operation.");
    }
    const operation = value.trim();
    if (!READ_OPERATION_SET.has(operation)) {
        throw new VinStrategyQueryError(
            `Operation "${operation}" is not permitted. This credential is read-only. Supported operations: ${VINSTRATEGY_READ_OPERATIONS.join(", ")}.`,
        );
    }
    return operation as VinStrategyReadOperation;
};

const sanitizeQueryValue = (
    value: unknown,
    state: { nodes: number },
    depth = 0,
): unknown => {
    if (depth > VINSTRATEGY_MAX_QUERY_DEPTH) {
        throw new VinStrategyQueryError(
            `Query nesting cannot exceed ${VINSTRATEGY_MAX_QUERY_DEPTH} levels.`,
        );
    }

    state.nodes += 1;
    if (state.nodes > VINSTRATEGY_MAX_QUERY_NODES) {
        throw new VinStrategyQueryError("Query structure is too large.");
    }

    if (Array.isArray(value)) {
        return value.map((entry) =>
            sanitizeQueryValue(entry, state, depth + 1),
        );
    }
    if (!isPlainObject(value)) {
        return value;
    }

    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
        if (BLOCKED_OBJECT_KEYS.has(key) || key.startsWith("__")) {
            throw new VinStrategyQueryError(
                `Query key "${key}" is not permitted.`,
            );
        }

        if (key === "take") {
            if (
                typeof entry !== "number" ||
                !Number.isInteger(entry) ||
                entry < 1 ||
                entry > VINSTRATEGY_MAX_PAGE_SIZE
            ) {
                throw new VinStrategyQueryError(
                    `Every take value must be an integer from 1 to ${VINSTRATEGY_MAX_PAGE_SIZE}.`,
                );
            }
            output[key] = entry;
            continue;
        }

        if (key === "skip") {
            if (
                typeof entry !== "number" ||
                !Number.isInteger(entry) ||
                entry < 0 ||
                entry > VINSTRATEGY_MAX_SKIP
            ) {
                throw new VinStrategyQueryError(
                    `Every skip value must be an integer from 0 to ${VINSTRATEGY_MAX_SKIP}.`,
                );
            }
            output[key] = entry;
            continue;
        }

        output[key] = sanitizeQueryValue(entry, state, depth + 1);
    }
    return output;
};

export const listVinStrategyModels = () => MODEL_CATALOG;

export const prepareVinStrategyReadQuery = (
    input: unknown,
): PreparedVinStrategyQuery => {
    if (!isPlainObject(input)) {
        throw new VinStrategyQueryError("Provide a JSON query object.");
    }

    const model = normalizeModel(input.model);
    const operation = normalizeOperation(input.operation);
    const rawArgs = input.args ?? {};
    if (!isPlainObject(rawArgs)) {
        throw new VinStrategyQueryError("Query args must be a JSON object.");
    }

    const args = sanitizeQueryValue(rawArgs, {
        nodes: 0,
    }) as Record<string, unknown>;

    if (operation === "findMany" && args.take === undefined) {
        args.take = VINSTRATEGY_DEFAULT_PAGE_SIZE;
    }

    return {
        model,
        operation,
        args,
    };
};
