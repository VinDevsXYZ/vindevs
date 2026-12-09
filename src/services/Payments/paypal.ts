import Configuration from "@/Configuration";

type PayPalAccessTokenResponse = {
    access_token: string;
    expires_in: number;
    token_type: string;
};

type CreateOrderParams = {
    amountUsd: number;
    referenceId?: string;
    description?: string;
};

let cachedToken: {
    token: string;
    expiresAt: number;
} | null = null;

const getCredentials = () => {
    const { paypal } = Configuration.thirdParty;
    const clientId = paypal.clientId;
    const clientSecret = paypal.clientSecret;

    if (!clientId || !clientSecret) {
        throw new Error("PayPal credentials are not configured. Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET.");
    }

    const baseUrl = paypal.baseUrl?.replace(/\/$/, "") ?? "https://api-m.paypal.com";

    return {
        clientId,
        clientSecret,
        baseUrl,
    };
};

const fetchAccessToken = async () => {
    const { clientId, clientSecret, baseUrl } = getCredentials();

    const response = await fetch(`${baseUrl}/v1/oauth2/token`, {
        method: "POST",
        headers: {
            Authorization:
                "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64"),
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
            grant_type: "client_credentials",
        }).toString(),
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch PayPal access token (${response.status})`);
    }

    const tokenResponse = (await response.json()) as PayPalAccessTokenResponse;
    const expiresAt = Date.now() + (tokenResponse.expires_in - 60) * 1000;
    cachedToken = {
        token: tokenResponse.access_token,
        expiresAt,
    };
    return tokenResponse.access_token;
};

export const getPayPalAccessToken = async () => {
    if (cachedToken && cachedToken.expiresAt > Date.now()) {
        return cachedToken.token;
    }

    return fetchAccessToken();
};

export const createPayPalOrder = async ({
    amountUsd,
    referenceId,
    description,
}: CreateOrderParams) => {
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
        throw new Error("amountUsd must be greater than zero");
    }

    const token = await getPayPalAccessToken();
    const { baseUrl } = getCredentials();

    const response = await fetch(`${baseUrl}/v2/checkout/orders`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            intent: "CAPTURE",
            purchase_units: [
                {
                    reference_id: referenceId,
                    description,
                    amount: {
                        currency_code: "USD",
                        value: amountUsd.toFixed(2),
                    },
                },
            ],
        }),
    });

    if (!response.ok) {
        const errorPayload = await response.text().catch(() => "failed to parse error");
        throw new Error(`Failed to create PayPal order (${response.status}): ${errorPayload}`);
    }

    return response.json();
};

export const findPayPalApprovalUrl = (order: any) => {
    if (!order?.links) return null;
    const approveLink = order.links.find(
        (link: { rel: string }) => link.rel === "approve"
    );
    return approveLink?.href ?? null;
};
