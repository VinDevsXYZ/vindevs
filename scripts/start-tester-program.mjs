import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const rootDirectory = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);
const storageDirectory =
    process.env.TESTER_PROGRAM_STORAGE_DIR?.trim() ||
    path.join(rootDirectory, "data", "tester-program");
const accessFile = path.join(storageDirectory, "access.json");

const loadStoredInviteCode = async () => {
    try {
        const parsed = JSON.parse(await fs.readFile(accessFile, "utf8"));
        return typeof parsed?.inviteCode === "string" &&
            parsed.inviteCode.trim()
            ? parsed.inviteCode.trim()
            : null;
    } catch {
        return null;
    }
};

const persistGeneratedInviteCode = async (inviteCode) => {
    await fs.mkdir(storageDirectory, { recursive: true, mode: 0o700 });
    const temporaryFile = `${accessFile}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(
        temporaryFile,
        `${JSON.stringify({ inviteCode, generatedAt: new Date().toISOString() }, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
    );
    await fs.rename(temporaryFile, accessFile);
};

let inviteCode = process.env.TESTER_PROGRAM_INVITE_CODE?.trim() || "";
let generatedInviteCode = false;
if (!inviteCode) {
    inviteCode = (await loadStoredInviteCode()) || "";
}
if (!inviteCode) {
    inviteCode = crypto.randomBytes(18).toString("base64url");
    await persistGeneratedInviteCode(inviteCode);
    generatedInviteCode = true;
}

Object.assign(process.env, {
    TESTER_PROGRAM_MODE: "1",
    TESTER_PROGRAM_HOST:
        process.env.TESTER_PROGRAM_HOST?.trim() ||
        "testing-program.vindevs.xyz",
    TESTER_PROGRAM_INVITE_CODE: inviteCode,
    LOCAL_TEST_SAFE_PROFILES_ONLY: "1",
    LOCAL_TEST_DISABLE_AUTH: "1",
    LOCAL_TEST_PORT: process.env.LOCAL_TEST_PORT?.trim() || "3210",
});

console.log(
    [
        `[tester-program] Local service: http://127.0.0.1:${process.env.LOCAL_TEST_PORT}`,
        `[tester-program] Public host: ${process.env.TESTER_PROGRAM_HOST}`,
        `[tester-program] Invite code: ${inviteCode}`,
        generatedInviteCode
            ? `[tester-program] The invite code was generated and saved in ${accessFile}.`
            : "[tester-program] Reusing the configured or stored invite code.",
        "[tester-program] Safe profiles only: visitor, buyer, creator, creator + buyer. Staff and superuser are blocked.",
    ].join("\n"),
);

await import("./start-localhost.mjs");
