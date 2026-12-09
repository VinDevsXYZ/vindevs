type Option = { value: string; label: string };

export type AssetCatalog = {
    presentation: "catalog";
    initial: {
        search: string;
        category: string;
        assetType: string;
        price: string;
        sort: string;
        tag: string;
        sellerId: string;
    };
    paymentStatus: string;
    categories: readonly Option[];
    assetTypes: readonly Option[];
    priceRanges: readonly Option[];
    sortOptions: readonly Option[];
    page: number;
    total: number;
    hasNext: boolean;
    hasPrevious: boolean;
    listings: {
        id: string;
        title: string;
        summary: string;
        priceUsd: number | null;
        category: string | null;
        thumbnailUrl: string | null;
        sellerName: string;
        rating: { average: number | null; count: number };
    }[];
};

export type AssetDetail = {
    listing: {
        id: string;
        title: string | null;
        status: string;
        priceUsd: number | null;
        description: string | null;
        includedItems: string | null;
        requirements: string | null;
        compatibility: string | null;
        importInstructions: string | null;
        licenseTerms: string | null;
        version: string | null;
        buyerReviews: {
            body: string;
            score: number;
            author: { name: string };
        }[];
    };
    viewer: { canInteract: boolean };
    signInUrl: string;
    heroImage: string | null;
    mediaUrls: (string | null)[];
    ratingAverage: number | null;
    sellerName: string;
    sellerHref: string;
    sellerVerified: boolean;
    isOwner: boolean;
    purchase: { id: string; hasReview: boolean } | null;
    downloads: {
        id: string;
        originalName: string | null;
        fileName: string | null;
    }[];
    checkoutToken?: string;
};
