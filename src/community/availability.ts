export class FeatureUnavailableError extends Error {
    readonly status = 501;
    readonly code = "FEATURE_UNAVAILABLE";
    constructor(feature: string) {
        super(`${feature} is not included in VinDevs Community.`);
        this.name = "FeatureUnavailableError";
    }
}
export function unavailable(feature: string): never {
    throw new FeatureUnavailableError(feature);
}
export const communityCapabilities = Object.freeze({
    privateSecurity: false,
    managedGrowth: false,
    managedPaywalls: false,
});
