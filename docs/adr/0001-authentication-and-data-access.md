# ADR 0001: Authentication and data access — OAuth 2.0 user authentication on ArcGIS Location Platform

- **Status:** Accepted (pending spike verification that a Location Platform user token is accepted by the Landsat service). Proxy mode was added later by ADR 0006; OAuth user sign-in is retained for direct-URL mode.
- **Date:** 2026-12-17
- **Deciders:** User, Buffy

## Context

The Landsat Collection 2 Level-2 image service is Living Atlas **subscriber content**:

`https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer`

An anonymous request returns `{"error":{"code":499,"message":"Token Required"}}`. The Living Atlas item page for Landsat Level-2 (`bd6b545b95654d91a0b7faf7b5e010f5`) states that access requires an ArcGIS Online organizational subscription **or an ArcGIS Developer account** (Location Platform accounts were formerly called ArcGIS Developer accounts), and that a developer can sign in with a developer account or "register an application and use your application's credentials".

The user is on **ArcGIS Location Platform** and has already created an OAuth application item (client ID `PCiGM2uWAuQgRKe8`, redirect URL `http://localhost:5173/oauth-callback.html`).

The Esri reference app (`imagery-explorer-apps`) avoids per-user sign-in by pointing at an ArcGIS Online **utility service proxy** URL (`https://utility.arcgis.com/usrsvcs/servers/<hash>/rest/services/LandsatC2L2/ImageServer`). That mechanism is created inside an ArcGIS Online organization with subscriber access; a Location Platform account has no such utility proxy. The reference app's separate "application ID" is only for saving scenes, not for loading data.

## Decision

Use **OAuth 2.0 user authentication** (authorization code + PKCE, popup flow) in the browser SPA with the user's existing Location Platform OAuth credentials item.

- **No client secret** is used or stored in the app. PKCE is the default SDK flow (`flowType: "auto"` → authorization-code + PKCE against ArcGIS Online).
- Configure the SDK in `src/auth/configureOAuth.ts`:
  ```ts
  import esriConfig from "@arcgis/core/config.js";
  import esriId from "@arcgis/core/identity/IdentityManager.js";
  import OAuthInfo from "@arcgis/core/identity/OAuthInfo.js";

  esriConfig.portalUrl = "https://www.arcgis.com";

  const info = new OAuthInfo({
    appId: import.meta.env.VITE_ARCGIS_CLIENT_ID, // PCiGM2uWAuQgRKe8 in .env.local
    popup: true,
    popupCallbackUrl: "oauth-callback.html", // resolves to http://localhost:5173/oauth-callback.html
  });

  esriId.registerOAuthInfos([info]);
  ```
- Host Esri's standard callback page as a static file `public/oauth-callback.html` (from `Esri/jsapi-resources/oauth/oauth-callback.html`). It receives the OAuth response in the popup and hands it to the opener's `IdentityManager`, then closes itself.
- Copy the source of `Esri/jsapi-resources/oauth/oauth-callback.html` verbatim; it handles both the PKCE authorization-code response (`?code=...&state=...`) and the legacy implicit hash response.
- Trigger sign-in explicitly through a **Sign in** control (`IdentityManager.getCredential(serviceUrl)`), and track signed-in state through IdentityManager events. The same credential is then attached automatically to all SDK requests against `landsat.imagery1.arcgis.com` (query, getSamples, and the map imagery layer) when requests are issued through `@arcgis/core/request` with `esriConfig.request`.
- The direct base URL is configurable via `LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL`, defaulting to the LandsatC2L2 ImageServer URL. Setting `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` to a hosted proxy URL switches the app to public proxy mode instead (ADR 0006).
- The map basemap (light gray canvas) is loaded with the same signed-in session.

### What the user must do in ArcGIS Location Platform

1. Open the OAuth credentials (application) item in the Location Platform portal (`location.arcgis.com` → **My portal** → **Content**, or developer dashboard). It must be **OAuth 2.0 credentials**.
2. Under the item's **Settings → Application → Redirect URLs**, ensure this exact URL is present:
   `http://localhost:5173/oauth-callback.html`
   (scheme, host, port, path and case must match; no trailing slash). Add the production callback URL (HTTPS) when the app is hosted.
3. Copy the **Client ID** into `.env.local` as `VITE_ARCGIS_CLIENT_ID=PCiGM2uWAuQgRKe8`. Do **not** put the client secret in any Vite env variable or browser code.
4. No item-access or token-privilege selection is needed for user authentication: the app inherits the signed-in account's privileges and item access. Sign in with the **ArcGIS Location Platform account** that owns the app (a developer account qualifies per the Living Atlas item license). Every user of the deployed app signs in with their own entitled ArcGIS account (Location Platform or an ArcGIS Online organization with subscriber access).
5. Optionally add the production origin to **Referrers** only if API keys are later used; not required for this OAuth flow.
6. Tell me when the app is runnable so we can perform the sign-in spike together (first launch) to confirm the token opens the service.

If the user later wants **anonymous public visitors**, that is out of scope for v1: it requires either a server-side token component (app authentication with the client secret held on a server) or an ArcGIS Online organization utility service proxy URL. Either can be introduced by changing the deployment/token plumbing without changing the analysis pipeline.

## Access-risk spike (must happen before the pipeline is finalized)

With a real sign-in token from the user's Location Platform account:

1. `GET {serviceUrl}?f=json` → expect HTTP 200 service metadata (not 498/499).
2. `GET {serviceUrl}/query` for the Hong Kong test polyline → expect scenes.
3. `GET {serviceUrl}/getSamples` for one scene → expect band values.

If the token is rejected with 498/499 despite successful sign-in, stop and fall back to one of:
- **App authentication proxy:** a minimal server function (e.g., Vercel/Netlify/Cloudflare function) using the OAuth credentials' client ID + secret to mint app tokens, proxying service requests; or
- **ArcGIS hosted service proxy:** create the proxy with `npm run proxy:create` (`createProxies` REST API) and set `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` to the returned `utility.arcgis.com/sharing/appservices/...` URL (see ADR 0006).

## Consequences

- No backend, no secrets in the bundle, no utility-proxy requirement.
- The app is a private, sign-in-required application. A signed-out visitor sees a sign-in prompt; map basemap and Landsat requests may trigger OAuth automatically, but the UI provides an explicit button.
- Token lifetime/refresh is handled by the SDK (`IdentityManager`) and browser storage for this origin.
- All service calls and the imagery layer must be issued through SDK request plumbing (or with an explicitly obtained token) so the OAuth token is attached. Raw `fetch()` calls without a token will fail with 499.

## Alternatives considered

| Option | Why not chosen |
| --- | --- |
| Service proxy (reference app style) | Previously considered unavailable with a Location Platform account alone; now implemented via `npm run proxy:create` as proxy mode (ADR 0006), pending live verification that the portal accepts the registered app item. |
| In-app API key | Living Atlas subscriber service access is account/entitlement based; API keys are for Location Platform services and would be exposed in the bundle. Not reliable for this layer. |
| App authentication in the browser | Requires a client secret; cannot be safely embedded in a SPA. |
| Server-side proxy from day one | Unneeded if Location Platform user tokens work; adds hosting/secret management. Kept as documented fallback. |
