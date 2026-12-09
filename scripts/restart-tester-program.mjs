import { execFileSync } from "node:child_process";
import process from "node:process";

const userId = process.getuid?.();
if (!Number.isInteger(userId)) {
    throw new Error(
        "The tester-program restart command is supported on macOS only.",
    );
}

const service = `gui/${userId}/com.vindevs.testing-program`;
const port = process.env.LOCAL_TEST_PORT?.trim() || "3310";

execFileSync("launchctl", ["kickstart", "-k", service], {
    stdio: "inherit",
});

const sleep = (milliseconds) =>
    new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
    });

let ready = false;
for (let attempt = 0; attempt < 20; attempt++) {
    try {
        const response = await fetch(`http://127.0.0.1:${port}/`);
        if (response.ok) {
            ready = true;
            break;
        }
    } catch {
        // The launch agent is still replacing the previous process.
    }
    await sleep(500);
}

if (!ready) {
    throw new Error(
        `The tester service did not become ready on port ${port}. Check data/tester-program/service-error.log.`,
    );
}

console.log(
    `Tester program restarted on http://127.0.0.1:${port}. The Cloudflare Tunnel remains connected.`,
);
