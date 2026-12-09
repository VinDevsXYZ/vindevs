export type NetworkTier = "GUILD" | "PARTNER";

export type NetworkTerm = {
    key: string;
    title: string;
    detail: string;
};

export type NetworkDirectoryCounts =
    | { available: false }
    | {
          available: true;
          total: number;
          guilds: number;
          partners: number;
          empty: boolean;
      };

export type NetworkViewData = {
    directory: NetworkDirectoryCounts;
    rules: NetworkTerm[];
    rulesVersion: string;
    commitments: NetworkTerm[];
    partnerStandards: NetworkTerm[];
    partnerGraceDays: number;
    partnerEventSupportUsdPerMonth: number;
};

export type NetworkQuestion = {
    key: string;
    label: string;
    help?: string;
    long?: boolean;
    required: boolean;
    maxLength: number;
    partnerOnly?: boolean;
};

export type NetworkApplyData = {
    kind: NetworkTier;
    csrfToken?: string;
    hasOpenApplication: boolean;
    kinds: Record<NetworkTier, string>;
    limits: Record<
        "communityName" | "inviteUrl" | "rulesUrl" | "rulesSummary",
        number
    >;
    questions: NetworkQuestion[];
    partnerQuestions?: NetworkQuestion[];
    rules: NetworkTerm[];
    rulesVersion: string;
    commitments: NetworkTerm[];
    partnerStandards: NetworkTerm[];
};

export type PublicNetworkMember<DateValue = string> = {
    slug: string;
    name: string;
    tier: NetworkTier;
    tierLabel: string;
    verified: boolean;
    verifiedAt: DateValue | null;
    status: string;
    tagline: string | null;
    about: string | null;
    focusAreas: string[];
    inviteMemberCount: number | null;
    createdAt: DateValue;
    joinUrl: string | null;
    rulesSummary: string | null;
    rulesUrl: string | null;
    links: { label: string; url: string }[];
    highlights: string[];
};

export type PublicNetworkViewData<DateValue = string> =
    | { state: "not_found" }
    | { state: "listed"; member: PublicNetworkMember<DateValue> };

export type NetworkDirectoryEntry<DateValue = string> = {
    slug: string;
    name: string;
    tagline: string | null;
    logoUrl: string | null;
    inviteMemberCount: number | null;
    focusAreas: string[];
    createdAt: DateValue;
    tier: NetworkTier;
    status: string;
    verified: boolean;
};

export type NetworkDirectoryViewData<DateValue = string> = {
    query: string;
    tierKey: string;
    filtered: boolean;
    queryLimit: number;
    tierLabels: Readonly<Record<NetworkTier, string>>;
    filters: readonly {
        key: string;
        label: string;
        tier: NetworkTier | "ALL";
    }[];
    members: NetworkDirectoryEntry<DateValue>[];
};
