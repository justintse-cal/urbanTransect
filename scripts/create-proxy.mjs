#!/usr/bin/env node
/**
 * Create the ArcGIS hosted proxy service for the Landsat Collection 2 Level-2
 * image service using the REST "createProxies" operation:
 *
 *   POST {portal}/sharing/rest/content/users/{user}/items/{itemId}/createProxies
 *
 * The app item must be a registered app (type keyword "Registered App") and the
 * caller must be the item owner or an organization administrator. The temporary
 * user token is read from ARCGIS_TOKEN and is never written to disk.
 *
 * On success the proxy URL is printed and written to .env.local as
 * LANDSAT_LEVEL_2_PROXY_SERVICE_URL.
 *
 * Usage:
 *   ARCGIS_TOKEN="<temporary token>" npm run proxy:create
 *   ARCGIS_TOKEN="<temporary token>" npm run proxy:create -- --no-write-env
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const DEFAULT_PORTAL_URL = "https://jtsedemo.maps.arcgis.com/";
const DEFAULT_APP_ITEM_ID = "a0d936228d784c89b0fcf00b20fae472";
const DEFAULT_SOURCE_URL =
  "https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer";
const DEFAULT_REFERRERS = ["http://localhost:5173"];
const DEFAULT_HITS_PER_INTERVAL = 1000;
const DEFAULT_INTERVAL_SECONDS = 60;
const ENV_KEY = "LANDSAT_LEVEL_2_PROXY_SERVICE_URL";
const ENV_FILE = ".env.local";

const USAGE = `Create the ArcGIS hosted proxy for the Landsat Level-2 image service (createProxies).

Usage:
  ARCGIS_TOKEN="<temporary ArcGIS user token>" npm run proxy:create [-- --no-write-env]

Required environment variable:
  ARCGIS_TOKEN  Temporary token for the registered app item owner (or an organization administrator).

Optional environment variables:
  ARCGIS_APP_ITEM_ID                   Registered app item ID (default: ${DEFAULT_APP_ITEM_ID})
  ARCGIS_PORTAL_URL                    ArcGIS portal URL (default: ${DEFAULT_PORTAL_URL})
  ARCGIS_PROXY_REFERRERS               Comma-separated allowed referrers (default: ${DEFAULT_REFERRERS.join(",")})
  ARCGIS_PROXY_HITS_PER_INTERVAL       Requests allowed per interval (default: ${DEFAULT_HITS_PER_INTERVAL})
  ARCGIS_PROXY_INTERVAL_SECONDS        Rate-limit interval in seconds (default: ${DEFAULT_INTERVAL_SECONDS})
  LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL Source service URL (default: ${DEFAULT_SOURCE_URL})

Options:
  --no-write-env  Do not write ${ENV_KEY} to ${ENV_FILE}
  --help          Show this help`;

class ArcGisError extends Error {
  constructor(details) {
    const code = details?.code;
    const message = details?.message || "ArcGIS request failed.";
    let extra = "";
    if (Array.isArray(details?.details)) {
      extra = ` (${details.details.join("; ")})`;
    } else if (typeof details?.details === "string") {
      extra = ` (${details.details})`;
    }
    super(`${message}${code ? ` [code ${code}]` : ""}${extra}`);
    this.name = "ArcGisError";
    this.code = code;
  }
}

function normalizeUrl(value) {
  return value.trim().replace(/\/+$/, "");
}

function parsePositiveInteger(raw, name, fallback) {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function parseReferrers(raw) {
  if (raw === undefined || raw.trim() === "") return [...DEFAULT_REFERRERS];
  const referrers = raw
    .split(",")
    .map((value) => normalizeUrl(value))
    .filter(Boolean);
  if (referrers.length === 0) {
    throw new Error("ARCGIS_PROXY_REFERRERS must list at least one URL.");
  }
  for (const referrer of referrers) {
    if (!/^https?:\/\/[^/\s]+/i.test(referrer)) {
      throw new Error(
        `Invalid referrer "${referrer}". Use an http(s) origin such as https://example.com.`,
      );
    }
  }
  return referrers;
}

function withToken(url, token) {
  const requestUrl = new URL(url);
  requestUrl.searchParams.set("token", token);
  return requestUrl.toString();
}

async function requestJson(url, init) {
  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not reach ${new URL(url).origin}: ${reason}`);
  }

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      `Expected JSON from ${new URL(url).pathname}, received HTTP ${response.status}.`,
    );
  }

  if (data && typeof data === "object" && data.error) {
    throw new ArcGisError(data.error);
  }
  if (!response.ok) {
    throw new Error(`ArcGIS request failed with HTTP ${response.status}.`);
  }
  return data;
}

function extractAppProxies(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.appProxies)) return data.appProxies;
  if (Array.isArray(data?.item?.appProxies)) return data.item.appProxies;
  return [];
}

function findProxyForSource(appProxies, sourceUrl) {
  return appProxies.find(
    (proxy) =>
      proxy &&
      typeof proxy.sourceUrl === "string" &&
      normalizeUrl(proxy.sourceUrl).toLowerCase() === sourceUrl.toLowerCase(),
  );
}

async function upsertEnvValue(filePath, key, value) {
  let existing = "";
  try {
    existing = await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const line = `${key}=${value}`;
  const pattern = new RegExp(`^[ \\t]*${key}[ \\t]*=[^\\r\\n]*`, "m");
  let updated;
  if (pattern.test(existing)) {
    updated = existing.replace(pattern, line);
  } else {
    const withoutTrailingSpace = existing.replace(/\s*$/, "");
    updated = withoutTrailingSpace
      ? `${withoutTrailingSpace}\n${line}\n`
      : `${line}\n`;
  }

  if (updated !== existing) {
    await writeFile(filePath, updated, "utf8");
  }
  return updated === existing ? "already up to date" : "updated";
}

async function probeProxy(proxyUrl, referrer) {
  let refererHeader;
  try {
    refererHeader = `${new URL(referrer).origin}/`;
  } catch {
    refererHeader = undefined;
  }

  try {
    const response = await fetch(`${proxyUrl}?f=json`, {
      headers: refererHeader ? { Referer: refererHeader } : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (response.ok && !data?.error) {
      const label = data?.name || data?.serviceDescription || "service metadata";
      console.log(`Proxy check: HTTP ${response.status} (${label}).`);
      return;
    }

    const detail = data?.error?.message || `HTTP ${response.status}`;
    console.warn(
      `Proxy check warning: ${detail}. The proxy exists; if it rejects app requests, check the allowed referrers and rate limits.`,
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`Proxy check warning: ${reason}. The proxy exists.`);
  }
}

function formatError(error) {
  if (error instanceof ArcGisError) {
    const lines = [error.message];
    if (error.code === 498 || error.code === 499) {
      lines.push(
        "ARCGIS_TOKEN must be a valid, unexpired token for the app item owner (or an organization administrator). Generate a new temporary token and run again.",
      );
    } else if (error.code === 403) {
      lines.push(
        'Check that the token user owns the app item (or is an organization administrator) and that the item has the "Registered App" type keyword.',
      );
    }
    return lines.join("\n");
  }
  return error instanceof Error ? error.message : String(error);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--help") || args.has("-h")) {
    console.log(USAGE);
    return;
  }

  const token = (process.env.ARCGIS_TOKEN || "").trim();
  if (!token) {
    console.error(
      `ARCGIS_TOKEN is not set. Provide a temporary ArcGIS user token:\n\n${USAGE}`,
    );
    process.exitCode = 1;
    return;
  }

  const writeEnvFile = !args.has("--no-write-env");
  const portalUrl = normalizeUrl(
    process.env.ARCGIS_PORTAL_URL || DEFAULT_PORTAL_URL,
  );
  const itemId = (
    process.env.ARCGIS_APP_ITEM_ID || DEFAULT_APP_ITEM_ID
  ).trim();
  const sourceUrl = normalizeUrl(
    process.env.LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL || DEFAULT_SOURCE_URL,
  );
  const referrers = parseReferrers(process.env.ARCGIS_PROXY_REFERRERS);
  const hitsPerInterval = parsePositiveInteger(
    process.env.ARCGIS_PROXY_HITS_PER_INTERVAL,
    "ARCGIS_PROXY_HITS_PER_INTERVAL",
    DEFAULT_HITS_PER_INTERVAL,
  );
  const intervalSeconds = parsePositiveInteger(
    process.env.ARCGIS_PROXY_INTERVAL_SECONDS,
    "ARCGIS_PROXY_INTERVAL_SECONDS",
    DEFAULT_INTERVAL_SECONDS,
  );

  const sharingRoot = `${portalUrl}/sharing/rest`;
  console.log(`Portal: ${portalUrl}`);

  const self = await requestJson(
    withToken(`${sharingRoot}/community/self?f=json`, token),
  );
  const username =
    typeof self?.username === "string" ? self.username : null;
  if (!username) {
    const appInfo =
      self && typeof self === "object" && !Array.isArray(self)
        ? self.appInfo
        : undefined;
    if (appInfo && typeof appInfo === "object") {
      const appOwner =
        typeof appInfo.appOwner === "string" && appInfo.appOwner
          ? appInfo.appOwner
          : "unknown";
      const appTitle =
        typeof appInfo.appTitle === "string" && appInfo.appTitle
          ? ` ("${appInfo.appTitle}")`
          : "";
      throw new Error(
        "ARCGIS_TOKEN is not a user token. " +
          `The portal returned app credentials info${appTitle} owned by ${appOwner} instead of a signed-in user profile. ` +
          "API keys and OAuth app tokens (client_credentials) cannot call createProxies. " +
          `Create a temporary user token by signing in as the owner of item ${itemId} (or an organization administrator) on ${portalUrl}, then run again.`,
      );
    }
    const fields =
      self && typeof self === "object" && !Array.isArray(self)
        ? Object.keys(self)
        : [];
    throw new Error(
      "Could not determine the signed-in ArcGIS username from ARCGIS_TOKEN. " +
        `The ${portalUrl} /community/self response had no "username" field` +
        (fields.length > 0
          ? ` (fields returned: ${fields.join(", ")}).`
          : " (the response was empty).") +
        " Make sure ARCGIS_TOKEN is a user token for this portal, not an API key or app token.",
    );
  }
  console.log(`Signed in as ${username}.`);

  const item = await requestJson(
    withToken(
      `${sharingRoot}/content/items/${encodeURIComponent(itemId)}?f=json`,
      token,
    ),
  );
  const typeKeywords = Array.isArray(item?.typeKeywords)
    ? item.typeKeywords.map((keyword) => String(keyword).toLowerCase())
    : [];
  if (!typeKeywords.includes("registered app")) {
    throw new Error(
      `Item "${item?.title || itemId}" is not a registered app (missing the "Registered App" type keyword).\n` +
        `Register it first with POST ${sharingRoot}/oauth2/registerApp ` +
        `(itemId=${itemId}, appType=browser, and the item owner's token), then run this script again.`,
    );
  }
  const owner =
    typeof item.owner === "string" && item.owner ? item.owner : username;
  if (owner !== username) {
    console.log(
      `Note: ${username} is not the item owner (${owner}); continuing as organization administrator.`,
    );
  }
  console.log(`App item: ${item.title || itemId} (${itemId})`);

  const itemContentUrl = `${sharingRoot}/content/users/${encodeURIComponent(owner)}/items/${encodeURIComponent(itemId)}`;

  let appProxies = extractAppProxies(
    await requestJson(withToken(`${itemContentUrl}/proxies?f=json`, token)),
  );
  let proxy = findProxyForSource(appProxies, sourceUrl);
  let created = false;

  if (proxy) {
    console.log(
      `Found an existing proxy for the Landsat service${proxy.proxyId ? ` (ID ${proxy.proxyId})` : ""}; reusing it.`,
    );
  } else {
    const body = new URLSearchParams({
      f: "json",
      token,
      proxies: JSON.stringify([
        { sourceUrl, hitsPerInterval, intervalSeconds },
      ]),
      serviceProxyParams: JSON.stringify({
        referrers,
        hitsPerInterval,
        intervalSeconds,
      }),
    });
    const createdResponse = await requestJson(
      `${itemContentUrl}/createProxies`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      },
    );
    appProxies = extractAppProxies(createdResponse);
    proxy = findProxyForSource(appProxies, sourceUrl);

    if (!proxy) {
      appProxies = extractAppProxies(
        await requestJson(
          withToken(`${itemContentUrl}/proxies?f=json`, token),
        ),
      );
      proxy = findProxyForSource(appProxies, sourceUrl);
    }
    if (!proxy?.proxyUrl) {
      throw new Error(
        `The createProxies request succeeded but no proxy URL was returned for ${sourceUrl}.`,
      );
    }
    created = true;
  }

  const proxyUrl = normalizeUrl(String(proxy.proxyUrl));
  console.log(`Source:  ${sourceUrl}`);
  console.log(`Proxy:   ${proxyUrl}`);
  if (created) {
    console.log(`Referrers: ${referrers.join(", ")}`);
    console.log(
      `Rate limit: ${hitsPerInterval} requests per ${intervalSeconds} s`,
    );
  } else {
    console.log(
      "No changes were made to the existing proxy. To change its referrers or rate limits, edit the app item's Limit Usage settings in the ArcGIS portal.",
    );
  }

  if (writeEnvFile) {
    const envPath = path.resolve(process.cwd(), ENV_FILE);
    const outcome = await upsertEnvValue(envPath, ENV_KEY, proxyUrl);
    console.log(`${ENV_FILE}: ${ENV_KEY} ${outcome}.`);
  } else {
    console.log(
      `Skipped writing ${ENV_FILE} (--no-write-env). Set ${ENV_KEY}=${proxyUrl} manually if needed.`,
    );
  }

  await probeProxy(proxyUrl, referrers[0]);
  console.log(
    `Next: run "npm run dev" and open http://localhost:5173. With ${ENV_KEY} set, visitors do not need to sign in.`,
  );
}

main().catch((error) => {
  console.error(formatError(error));
  process.exitCode = 1;
});
