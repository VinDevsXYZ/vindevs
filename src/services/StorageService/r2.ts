import type { S3Client } from "@aws-sdk/client-s3";
import { Readable } from "stream";
import Configuration from "@/Configuration";

const r2Config = Configuration.storage?.r2 ?? null;

export const isR2Configured = () =>
    Boolean(
        r2Config?.endpoint &&
            r2Config?.accessKeyId &&
            r2Config?.secretAccessKey &&
            r2Config?.bucket
    );

let cachedClient: S3Client | null = null;
let cachedRuntime:
    | Promise<
          typeof import("@aws-sdk/client-s3") & {
              Upload: typeof import("@aws-sdk/lib-storage").Upload;
          }
      >
    | null = null;

const getR2Runtime = async () => {
    cachedRuntime ??= Promise.all([
        import("@aws-sdk/client-s3"),
        import("@aws-sdk/lib-storage"),
    ]).then(([s3, storage]) => ({
        ...s3,
        Upload: storage.Upload,
    }));
    return cachedRuntime;
};

const getR2Client = async () => {
    if (!isR2Configured()) {
        throw new Error("R2 storage is not configured.");
    }
    const { S3Client } = await getR2Runtime();
    if (!cachedClient) {
        cachedClient = new S3Client({
            region: "auto",
            endpoint: r2Config!.endpoint!,
            credentials: {
                accessKeyId: r2Config!.accessKeyId!,
                secretAccessKey: r2Config!.secretAccessKey!,
            },
            forcePathStyle: true,
            maxAttempts: 5,
        });
    }
    return cachedClient;
};

const toNodeStream = (body: any): Readable => {
    if (!body) {
        throw new Error("Empty object body.");
    }
    if (body instanceof Readable) {
        return body;
    }
    const readableFromWeb = (Readable as unknown as { fromWeb?: (stream: any) => Readable }).fromWeb;
    if (readableFromWeb && typeof body.getReader === "function") {
        return readableFromWeb(body);
    }
    if (typeof body[Symbol.asyncIterator] === "function") {
        return Readable.from(body);
    }
    if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
        return Readable.from(body);
    }
    throw new Error("Unsupported object body type.");
};

export const putR2Object = async ({
    key,
    body,
    contentType,
    cacheControl,
}: {
    key: string;
    body: Buffer;
    contentType?: string;
    cacheControl?: string;
}) => {
    const [{ PutObjectCommand }, client] = await Promise.all([
        getR2Runtime(),
        getR2Client(),
    ]);
    await client.send(
        new PutObjectCommand({
            Bucket: r2Config!.bucket!,
            Key: key,
            Body: body,
            ContentType: contentType,
            CacheControl: cacheControl,
        })
    );
};

export const putR2Stream = async ({
    key,
    body,
    contentType,
    cacheControl,
    contentLength,
}: {
    key: string;
    body: Readable;
    contentType?: string;
    cacheControl?: string;
    contentLength?: number;
}) => {
    const [{ Upload }, client] = await Promise.all([
        getR2Runtime(),
        getR2Client(),
    ]);
    const upload = new Upload({
        client,
        params: {
            Bucket: r2Config!.bucket!,
            Key: key,
            Body: body,
            ContentType: contentType,
            CacheControl: cacheControl,
            ContentLength: contentLength,
        },
        queueSize: 4,
        partSize: 8 * 1024 * 1024,
        leavePartsOnError: false,
    });
    await upload.done();
};

export const getR2Object = async (key: string) => {
    const [{ GetObjectCommand }, client] = await Promise.all([
        getR2Runtime(),
        getR2Client(),
    ]);
    const response = await client.send(
        new GetObjectCommand({
            Bucket: r2Config!.bucket!,
            Key: key,
        })
    );

    return {
        stream: toNodeStream(response.Body),
        contentType: response.ContentType ?? undefined,
        cacheControl: response.CacheControl ?? undefined,
        contentLength: response.ContentLength ?? undefined,
        lastModified: response.LastModified ?? undefined,
    };
};

export const deleteR2Object = async (key: string) => {
    const [{ DeleteObjectCommand }, client] = await Promise.all([
        getR2Runtime(),
        getR2Client(),
    ]);
    await client.send(
        new DeleteObjectCommand({
            Bucket: r2Config!.bucket!,
            Key: key,
        })
    );
};

export const buildR2Key = (prefix: string, ...parts: string[]) => {
    const cleaned = parts
        .map((part) => String(part ?? "").replace(/^\/*/, "").replace(/\/*$/, ""))
        .filter((part) => part.length > 0);
    return [prefix.replace(/^\/*/, "").replace(/\/*$/, ""), ...cleaned].join("/");
};
