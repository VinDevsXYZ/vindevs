export type SkillsDirectoryData = {
    roleCount: number;
    canApply: boolean;
    servers: Array<{ name: string; href: string; isMainServer: boolean }>;
};
