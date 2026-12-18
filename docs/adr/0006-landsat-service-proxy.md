# ADR 0006: Landsat service proxy for public data access

- **Status:** Accepted (live creation pending a temporary user token)
- **Date:** 2026-12-18
- **Deciders:** User, Buffy

## Context

The Landsat C2 L2 ImageServer is Living Atlas subscriber content (anonymous requests return 499 Token Required). ADR 0001 chose OAuth 2.0 user sign-in with a Location Platform account and kept a proxy URL as an environment override. The user now wants to follow the Esri reference app (`Esri/imagery-explorer-apps`) setup: create an ArcGIS hosted service proxy with the REST [`createProxies`](https://developers.arcgis.com/rest/users-groups-and-items/create-proxies/) operation pointing at `https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer`, and use the proxy URL in `.env`.

`createProxies` requirements and behavior:

- `POST {portal}/sharing/rest/content/users/{userName}/items/{itemId}/createProxies`.
- The item must be a registered app with the `Registered App` type keyword (registered via `/oauth2/registerApp`); the caller must be the item owner or an organization administrator.
- Parameters: `proxies` (JSON array of `sourceUrl`, `hitsPerInterval`, `intervalSeconds`) and optional `serviceProxyParams` (`referrers` and rate limits).
- The response returns `appProxies[].proxyUrl` in the form `https://utility.arcgis.com/sharing/appservices/<proxyId>/rest/services/...` and appends the `App Proxy` keyword to the item. `GET .../items/{itemId}/proxies` lists existing proxies.
- The docs describe these as ArcGIS Online hosted proxies attached to registered apps. Whether a Location Platform OAuth credentials item/account can create one is unverified until the live call is made.

User decisions from the clarification round:

1. App item ID: `a0d936228d784c89b0fcf00b20fae472`.
2. Use the recommended CLI script rather than manual API calls or browser setup UI.
3. Authenticate the script with a temporary ArcGIS user token supplied via `ARCGIS_TOKEN` (never saved to disk).
4. Allowed referrer for now: `http://localhost:5173` only; add the GitHub Pages origin later.
5. Rate limit: `1000` requests per `60` seconds, per service and in `serviceProxyParams`.
6. Proxy mode: skip the sign-in gate when a proxy URL is configured; keep OAuth sign-in as the fallback for direct-URL mode.
7. Use the reference repository's env names: `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` (and `LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL` for the direct source).

## Decision

- Add `scripts/create-proxy.mjs`, run as `npm run proxy:create`, using only Node built-ins. Inputs come from environment variables with the agreed defaults. Flow:
  1. `GET /community/self` to identify the token user.
  2. `GET /content/items/{itemId}` to confirm ownership and the `Registered App` keyword.
  3. `GET .../items/{itemId}/proxies` and reuse an existing proxy for the same source URL if present.
  4. Otherwise `POST .../items/{itemId}/createProxies` with the agreed referrer and rate limits.
  5. Print the proxy URL, upsert `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` in `.env.local` (`--no-write-env` skips), and probe the proxy anonymously with the first allowed referrer as a best-effort check.
  - The token is sent only in request parameters/body and is never logged or written to disk.
- Vite config: `envPrefix: ["VITE_", "LANDSAT_LEVEL_2_"]` so the reference-named variables are exposed to the bundle. Both are public URLs; no secret is ever exposed.
- `src/config.ts`:
  - `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` (optional) → proxy URL and `USES_SERVICE_PROXY = true`.
  - `LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL` (optional) → direct source URL, defaulting to the Living Atlas ImageServer.
  - `LANDSAT_SERVICE_URL` = proxy URL if set, otherwise the direct URL. The imagery layer and analysis pipeline consume it unchanged.
- `src/App.tsx`: in proxy mode, do not register OAuth, do not gate drawing/controls/analysis on sign-in, hide sign-in/sign-out controls, and do not append sign-in hints to errors. Direct mode keeps the existing OAuth + sign-in gate.
- The script reuses an existing proxy without modifying it; later referrer or rate-limit changes (for example adding the GitHub Pages origin) are made in the ArcGIS portal item **Settings → Limit Usage**.

## Consequences

- Anonymous visitors can use the app in proxy mode, matching the reference app, subject to the proxy's referrer allowlist and rate limits. The proxy URL is public in the client bundle by design; there is no per-user token or sign-in prompt for Landsat data.
- OAuth sign-in remains available whenever no proxy URL is configured, so the app still runs if `createProxies` is unavailable for this item/account.
- Vite inlines both env values at build time; switching the deployed mode requires rebuilding (e.g. changing the GitHub Actions repository variable).
- Live creation, the returned proxy URL and anonymous proxy access are not yet verified; they require the user's temporary token. If the portal rejects the call, the fallback is sign-in mode or a server-side token proxy.

## Alternatives considered

| Option | Why not chosen |
| --- | --- |
| Documentation-only `curl` steps | User chose the script; the script also validates the item, reuses existing proxies, writes `.env.local` and probes the result. |
| Browser setup helper inside the app | Adds setup-only UI and admin operations to the production bundle. |
| Client secret or PKCE sign-in in the script | Unnecessary for a one-time owner/admin operation; a temporary user token is simpler. |
| Keep sign-in required even with a proxy | Defeats the purpose of creating a public proxy. |
