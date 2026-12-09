# VinStrategy Read API

The VinStrategy integration uses a dedicated server-to-server API key and the
live VinDB model catalog. It has superuser-equivalent read visibility but no
session, write, raw-command, primary-selection, recovery, or administration
capability.

## Authentication

Send the key in one of these headers:

```http
Authorization: Bearer vstr_live_REPLACE_WITH_KEY
```

```http
X-API-Key: vstr_live_REPLACE_WITH_KEY
```

Keep the raw key in VinStrategy's server-side secret store. The VinDevs server
stores only its SHA-256 hash in `VINSTRATEGY_API_KEY_HASHES`. Multiple
comma-separated hashes may be configured during key rotation.

## Discover the model catalog

```bash
curl -sS https://www.vindevs.xyz/api/v1/vinstrategy/models \
  -H "Authorization: Bearer $VINSTRATEGY_API_KEY"
```

The response lists every live Prisma/VinDB model, field, relation, primary key,
and unique field available to the integration.

## Query data

```bash
curl -sS https://www.vindevs.xyz/api/v1/vinstrategy/query \
  -H "Authorization: Bearer $VINSTRATEGY_API_KEY" \
  -H "Content-Type: application/json" \
  --data '{
    "model": "UserProfile",
    "operation": "findMany",
    "args": {
      "where": { "onboardingCompleted": true },
      "orderBy": { "updatedAt": "desc" },
      "skip": 0,
      "take": 100
    }
  }'
```

Supported operations:

- `findUnique`
- `findUniqueOrThrow`
- `findFirst`
- `findFirstOrThrow`
- `findMany`
- `count`
- `aggregate`

All create, update, upsert, and delete operations are rejected by policy before
the VinDB executor is called. `findMany` defaults to 100 records and accepts up
to 1,000 records per page; use `skip` and `take` to retrieve the full dataset.

## Rotation

1. Generate a new random raw key.
2. Add its SHA-256 hex hash to `VINSTRATEGY_API_KEY_HASHES` alongside the old
   hash.
3. Restart/deploy VinDevs and update VinStrategy's secret.
4. Remove the old hash and restart/deploy again.
