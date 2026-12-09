import { Prisma as PrismaNamespace } from "@/../generated/prisma";
import type {
    VindbCollectionSchema,
    VindbFieldCategory,
    VindbFieldPresentation,
    VindbSchemaGroup,
} from "../../packages/vindb/src/index.ts";

type DmmfField = {
    name: string;
    kind: "scalar" | "enum" | "object";
    type: string;
    isList: boolean;
    isRequired: boolean;
    isUnique: boolean;
    isId: boolean;
};

type DmmfModel = {
    name: string;
    fields: DmmfField[];
};

const MODELS = PrismaNamespace.dmmf.datamodel.models as unknown as DmmfModel[];
const MODEL_MAP = new Map(MODELS.map((model) => [model.name, model]));

const GROUPS: Record<VindbFieldCategory, VindbSchemaGroup> = {
    identity: {
        key: "identity",
        label: "Identity",
        description: "The primary label, owner, and core identifiers for this entity.",
        color: "#67B7FF",
    },
    state: {
        key: "state",
        label: "State",
        description: "Feature flags, workflow state, access level, and current status.",
        color: "#4FD6A2",
    },
    financial: {
        key: "financial",
        label: "Value",
        description: "Balances, prices, fees, payouts, and payment-oriented fields.",
        color: "#FFC857",
    },
    temporal: {
        key: "temporal",
        label: "Timeline",
        description: "Timestamps, windows, schedules, and lifecycle checkpoints.",
        color: "#B88CFF",
    },
    relation: {
        key: "relation",
        label: "Connections",
        description: "Relations to other models, users, guilds, and connected entities.",
        color: "#FF9966",
    },
    content: {
        key: "content",
        label: "Content",
        description: "Readable content, notes, descriptions, and authored text.",
        color: "#6ED8E5",
    },
    trust: {
        key: "trust",
        label: "Trust",
        description: "Moderation, verification, risk, and safety-related indicators.",
        color: "#FF738E",
    },
    system: {
        key: "system",
        label: "System",
        description: "Internal metadata, structured payloads, and lower-level storage fields.",
        color: "#9DAAB8",
    },
};

const humanize = (value: string) =>
    value
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/(^|\s)\S/g, (match) => match.toUpperCase());

const modelToEntityLabel = (modelName: string) => {
    if (/profile$/i.test(modelName)) return "Profile";
    if (/message$/i.test(modelName)) return "Message";
    if (/case$/i.test(modelName)) return "Case";
    if (/log$/i.test(modelName)) return "Log Entry";
    if (/guild$/i.test(modelName)) return "Guild";
    if (/payment$/i.test(modelName)) return "Payment";
    if (/portfolio$/i.test(modelName)) return "Portfolio";
    if (/listing$/i.test(modelName) || /post$/i.test(modelName)) return "Listing";
    return humanize(modelName);
};

const buildModelDescription = (modelName: string, relationCount: number) => {
    const entity = modelToEntityLabel(modelName);
    if (relationCount > 0) {
        return `${entity} model with schema-aware grouping, typed field roles, and ${relationCount} related model connection${relationCount === 1 ? "" : "s"}.`;
    }
    return `${entity} model with schema-aware grouping and typed field roles.`;
};

const isMatch = (fieldName: string, patterns: RegExp[]) =>
    patterns.some((pattern) => pattern.test(fieldName));

const resolveCategory = (field: DmmfField): VindbFieldCategory => {
    const name = field.name;
    if (field.kind === "object") return "relation";
    if (field.type === "DateTime" || isMatch(name, [/(^|_)(created|updated|expires|starts|ends|scheduled)/i, /At$/])) {
        return "temporal";
    }
    if (
        isMatch(name, [
            /flag/i,
            /scam/i,
            /ban/i,
            /mute/i,
            /report/i,
            /violation/i,
            /risk/i,
            /trust/i,
            /verify/i,
            /fraud/i,
            /review/i,
        ])
    ) {
        return "trust";
    }
    if (
        isMatch(name, [
            /amount/i,
            /balance/i,
            /price/i,
            /cost/i,
            /fee/i,
            /payment/i,
            /robux/i,
            /usd/i,
            /token/i,
            /credit/i,
            /debit/i,
            /salary/i,
            /payout/i,
            /rate/i,
            /vinyl/i,
        ])
    ) {
        return "financial";
    }
    if (
        isMatch(name, [
            /^id$/i,
            /Id$/i,
            /^slug$/i,
            /name$/i,
            /title$/i,
            /username$/i,
            /email$/i,
            /handle$/i,
            /tag$/i,
        ])
    ) {
        return "identity";
    }
    if (
        isMatch(name, [
            /status/i,
            /active/i,
            /enabled/i,
            /premium/i,
            /tier/i,
            /role/i,
            /mode/i,
            /phase/i,
            /state/i,
            /visibility/i,
            /approval/i,
        ])
    ) {
        return "state";
    }
    if (
        isMatch(name, [
            /description/i,
            /summary/i,
            /content/i,
            /body/i,
            /note/i,
            /reason/i,
            /tagline/i,
            /bio/i,
            /message/i,
            /caption/i,
            /details/i,
        ])
    ) {
        return "content";
    }
    if (
        field.type === "Json" ||
        isMatch(name, [/metadata/i, /payload/i, /config/i, /settings/i, /cache/i])
    ) {
        return "system";
    }
    return "system";
};

const pickTitleField = (fields: VindbFieldPresentation[]) => {
    const preferred = [
        "title",
        "name",
        "username",
        "slug",
        "discordId",
        "userId",
        "id",
    ];
    for (const key of preferred) {
        const match = fields.find((field) => field.key === key);
        if (match) return match.key;
    }
    return fields[0]?.key ?? null;
};

const pickSubtitleFields = (fields: VindbFieldPresentation[]) =>
    fields
        .filter((field) =>
            ["state", "trust", "financial", "temporal"].includes(field.category)
        )
        .slice(0, 4)
        .map((field) => field.key);

export const buildVindbCollectionSchema = (
    modelName: string
): VindbCollectionSchema | null => {
    const model = MODEL_MAP.get(modelName);
    if (!model) return null;

    const fields: VindbFieldPresentation[] = model.fields.map((field) => {
        const category = resolveCategory(field);
        const group = GROUPS[category];
        return {
            key: field.name,
            label: humanize(field.name),
            type: field.kind === "object" ? `Relation<${field.type}>` : field.type,
            category,
            color: group.color,
            groupKey: group.key,
            groupLabel: group.label,
            groupDescription: group.description,
            isList: Boolean(field.isList),
            isRequired: Boolean(field.isRequired),
            isUnique: Boolean(field.isUnique),
            isId: Boolean(field.isId),
            relationModel: field.kind === "object" ? field.type : null,
        };
    });

    const relationModels = Array.from(
        new Set(
            fields
                .map((field) => field.relationModel)
                .filter((value): value is string => Boolean(value))
        )
    );

    const groups = Array.from(
        new Set(fields.map((field) => field.groupKey))
    )
        .map((key) => GROUPS[key as VindbFieldCategory])
        .filter(Boolean);

    const titleField = pickTitleField(fields);
    const subtitleFields = pickSubtitleFields(fields);
    const identityFields = fields
        .filter((field) => field.category === "identity" || field.isId)
        .slice(0, 6)
        .map((field) => field.key);

    return {
        model: modelName,
        entityLabel: modelToEntityLabel(modelName),
        description: buildModelDescription(modelName, relationModels.length),
        titleField,
        subtitleFields,
        identityFields,
        relationModels,
        groups,
        fields,
    };
};
