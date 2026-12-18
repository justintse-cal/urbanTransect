import esriConfig from "@arcgis/core/config.js";
import esriId from "@arcgis/core/identity/IdentityManager.js";
import OAuthInfo from "@arcgis/core/identity/OAuthInfo.js";

let configured = false;

export type OAuthConfig = {
  appId: string;
  portalUrl?: string;
  popupCallbackUrl?: string;
};

/**
 * Register the Location Platform OAuth credentials for user authentication.
 * The SDK defaults to authorization code + PKCE for ArcGIS Online.
 * The registered redirect URL must match the resolved popupCallbackUrl
 * (e.g. http://localhost:5173/oauth-callback.html).
 */
export function configureOAuth({
  appId,
  portalUrl = "https://www.arcgis.com",
  popupCallbackUrl = "oauth-callback.html",
}: OAuthConfig): void {
  if (configured) return;
  configured = true;

  esriConfig.portalUrl = portalUrl;

  const info = new OAuthInfo({
    appId,
    portalUrl,
    popup: true,
    popupCallbackUrl,
  });

  esriId.registerOAuthInfos([info]);
}

/** Trigger the OAuth popup (or reuse the stored credential) for the Landsat service. */
export async function signIn(serviceUrl: string) {
  return esriId.getCredential(serviceUrl, {
    oAuthPopupConfirmation: false,
  });
}

export function signOut(): void {
  esriId.destroyCredentials();
}

export { esriId };
