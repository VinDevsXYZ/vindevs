import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import tls, { type SecureContext, type TlsOptions, type SecureVersion } from "tls";
import https, { type AgentOptions } from "https";

type MtlsCertificateBundle = {
    cert: string;
    key: string;
    ca?: string;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const resolvePem = (relativePath: string) =>
    fs.readFileSync(path.resolve(__dirname, "../../..", relativePath), "utf8");
  
const CLOUDFLARE_BUNDLE: MtlsCertificateBundle = {
    cert: resolvePem("certs/cloudflare-client.pem"),
    key: resolvePem("certs/cloudflare-client-key.pem"),
};

let cachedContext: SecureContext | null = null;

type SniCallback = (
    servername: string,
    callback: (error: Error | null, context?: SecureContext) => void
) => void;

/* variable: string     */
/*    */

const buildSecureContext = (bundle: MtlsCertificateBundle): SecureContext =>
    tls.createSecureContext({
        cert: bundle.cert,
        key: bundle.key,
        ca: bundle.ca,
        minVersion: "TLSv1.2" satisfies SecureVersion,
    } satisfies TlsOptions);

const getSecureContext = () => {
    if (!cachedContext) {
        cachedContext = buildSecureContext(CLOUDFLARE_BUNDLE);
    }
    return cachedContext;
};

export const resolveCloudflareCertificate = (): MtlsCertificateBundle => ({
    ...CLOUDFLARE_BUNDLE,
});

export const resolveCloudflareSecureContext = (): SecureContext => getSecureContext();

export const cloudflareSniCallback: SniCallback = (_servername, callback) => {
    try {
        const context = getSecureContext();
        callback(null, context);
    } catch (error) {
        callback(error as Error);
    }
};

export const createCloudflareMtlsAgent = (
    options: AgentOptions = {}
): https.Agent => {
    const bundle = resolveCloudflareCertificate();
    return new https.Agent({
        keepAlive: true,
        minVersion: "TLSv1.2",
        ...options,
        cert: options.cert ?? bundle.cert,
        key: options.key ?? bundle.key,
        ca: options.ca ?? bundle.ca,
    });
};

export type CloudflareMtlsAgentFactory = ReturnType<typeof createCloudflareMtlsAgent>;
