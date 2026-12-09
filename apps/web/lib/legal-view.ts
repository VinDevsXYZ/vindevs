import type {
    ImprintViewData,
    PrivacyViewData,
    TermsViewData,
} from "@contracts/legal";
import { getView } from "./view-api";

type LegalViews = {
    "/legal/terms": TermsViewData;
    "/legal/privacy": PrivacyViewData;
    "/legal/imprint": ImprintViewData;
};
export type LegalPath = keyof LegalViews;

export const getLegalView = <P extends LegalPath>(path: P) =>
    getView<LegalViews[P]>(path);
