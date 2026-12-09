# VinDevs Tester Program

The tester program is an invite-gated sandbox at `testing-program.vindevs.xyz`.
It runs on this Mac and is published only through Cloudflare Tunnel.

## What it provides

- A tester agreement with confidentiality, safe-use, feedback-license, and sandbox-reset terms.
- Scenario launchers for visitor, buyer, creator, and creator-buyer perspectives.
- Free and Premium variants for every signed-in perspective.
- A local report desk for bugs, feedback, test notes, accessibility concerns, and documentation corrections.
- Synthetic tester identities only. Staff and superuser profiles are rejected server-side when the tester program is running.

## Local state

The invite code, tester-agreement records, and reports are stored under `data/tester-program/`, which is ignored by Git. The instance creates a high-entropy invite code if `TESTER_PROGRAM_INVITE_CODE` is not supplied.

The tester runtime uses a local VinDB database. It does not use the production database, live billing, or Discord staff access.

## Start and monitor

The macOS user service `com.vindevs.testing-program` runs this command and restarts it after login:

```sh
LOCAL_TEST_PORT=3310 npm run start:tester-program
```

Its logs are in `data/tester-program/service.log` and `data/tester-program/service-error.log`.

### Restart the tester server

From the project root, run:

```sh
npm run restart:tester-program
```

This restarts the local tester app on port `3310`, waits until it responds, and leaves the Cloudflare Tunnel running. Use it after changing tester-program code or local configuration.

## Cloudflare Tunnel

After the Cloudflare account login has completed, create a named tunnel and route its public hostname to `http://localhost:3310`:

```sh
cloudflared tunnel create vindevs-tester-program
cloudflared tunnel route dns vindevs-tester-program testing-program.vindevs.xyz
```

The tunnel configuration must include a final `http_status:404` catch-all rule. Validate rules with `cloudflared tunnel ingress validate` before starting the connector.
