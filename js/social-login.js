// "Sign in with Google / Microsoft" for pamelding.html. Both end the same
// way: an OpenID Connect ID token that the backend verifies (api/social.py in
// the backend repo) and swaps for our own JWT -- nothing here is trusted, the
// token is only ever passed on.
//
// No SDK: Google's script draws its own official button (and is only loaded
// when the visitor opens the login box, so ordinary visitors never load
// third-party code), and Microsoft uses the standard authorization-code +
// PKCE flow in a popup that lands on microsoft-callback.html.
//
// Exposes window.SocialLogin = { loadProviders, renderGoogleButton,
// microsoftSignIn, errorMessage }.
(function () {
  const API_BASE_URL = window.API_BASE_URL;

  const socialError = (code, message) => {
    const err = new Error(message);
    err.code = code;
    return err;
  };

  // Which providers the backend has switched on, plus their public client
  // IDs. Any failure just means "no social sign-in" -- the form works fine
  // without it.
  const loadProviders = () =>
    fetch(`${API_BASE_URL}/api/auth/social/providers/`)
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => ({}));

  // ---- Google (Google Identity Services) ----

  let googleScript = null;
  const loadGoogleIdentity = () => {
    if (!googleScript) {
      googleScript = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.onload = () => (window.google ? resolve(window.google) : reject(new Error("Google failed to load")));
        script.onerror = () => {
          googleScript = null; // allow a retry
          reject(new Error("Google failed to load"));
        };
        document.head.appendChild(script);
      });
    }
    return googleScript;
  };

  // Draws Google's own button into `el`; onToken(idToken) fires when the
  // visitor completes it. Resolves false if Google's script can't load.
  const renderGoogleButton = async (el, clientId, onToken) => {
    try {
      const google = await loadGoogleIdentity();
      google.accounts.id.initialize({ client_id: clientId, callback: (r) => onToken(r.credential) });
      // Google wants a pixel width (200-400); fit the space we have.
      const width = Math.max(200, Math.min(300, el.parentElement ? el.parentElement.clientWidth : 300));
      google.accounts.id.renderButton(el, {
        theme: "outline",
        size: "large",
        text: "signin_with",
        shape: "rectangular",
        locale: "nb",
        width,
      });
      return true;
    } catch (err) {
      console.error("Google sign-in unavailable", err);
      return false;
    }
  };

  // ---- Microsoft (authorization code + PKCE, in a popup) ----

  const MS_AUTHORIZE = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
  const MS_TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
  const MS_SCOPE = "openid profile email";
  const MS_CALLBACK_PATH = "/microsoft-callback.html";

  const base64Url = (bytes) =>
    btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const randomString = (length) => base64Url(crypto.getRandomValues(new Uint8Array(length)));
  const sha256Base64Url = async (value) =>
    base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
  const jwtPayload = (token) => {
    try {
      return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    } catch (err) {
      return {};
    }
  };

  // Opens Microsoft's sign-in in a popup; resolves with the ID token. Must
  // be called straight from a click or the browser blocks the popup. Rejects
  // with err.code "cancelled" | "popup_blocked" | "failed".
  const microsoftSignIn = async (clientId) => {
    const verifier = randomString(32);
    const state = randomString(16);
    const nonce = randomString(16);
    const redirectUri = window.location.origin + MS_CALLBACK_PATH;

    const url =
      MS_AUTHORIZE +
      "?" +
      new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        redirect_uri: redirectUri,
        response_mode: "query",
        scope: MS_SCOPE,
        state,
        nonce,
        code_challenge: await sha256Base64Url(verifier),
        code_challenge_method: "S256",
        prompt: "select_account",
      });

    const popup = window.open(url, "microsoft-signin", "width=500,height=680");
    if (!popup) throw socialError("popup_blocked", "Innloggingsvinduet ble blokkert.");

    const response = await new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const finish = (fn) => {
        if (settled) return;
        settled = true;
        window.removeEventListener("message", onMessage);
        clearInterval(timer);
        fn();
      };
      const onMessage = (e) => {
        // Only our own callback page, in the window we opened.
        if (e.origin !== window.location.origin || e.source !== popup) return;
        if (!e.data || e.data.type !== "microsoft-auth") return;
        finish(() => resolve(new URLSearchParams(String(e.data.query))));
      };
      window.addEventListener("message", onMessage);
      // Closed without finishing. Give a just-posted message a moment to land.
      timer = setInterval(() => {
        if (popup.closed) setTimeout(() => finish(() => reject(socialError("cancelled", "Avbrutt."))), 400);
      }, 500);
    });

    if (response.get("state") !== state) throw socialError("failed", "Svaret passet ikke til innloggingen.");
    const code = response.get("code");
    if (!code) {
      throw socialError(response.get("error") === "access_denied" ? "cancelled" : "failed", "Innloggingen mislyktes.");
    }

    const res = await fetch(MS_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        scope: MS_SCOPE,
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || !body.id_token) throw socialError("failed", "Kunne ikke fullføre innloggingen.");
    if (jwtPayload(body.id_token).nonce !== nonce) throw socialError("failed", "Svaret passet ikke til innloggingen.");
    return body.id_token;
  };

  // Norwegian text for the backend's error codes (api/social_views.py).
  const errorMessage = (code) => {
    switch (code) {
      case "password_account":
        return "Denne e-postadressen har allerede en konto med passord. Logg inn med e-post og passord her i stedet.";
      case "email_unverified":
        return "Leverandøren har ikke bekreftet e-postadressen din, så vi kan ikke logge deg inn med den. Prøv en annen konto.";
      case "provider_not_configured":
        return "Denne innloggingsmåten er ikke satt opp ennå.";
      case "inactive":
        return "Kontoen er deaktivert.";
      default:
        return "Kunne ikke logge inn. Prøv igjen.";
    }
  };

  window.SocialLogin = { loadProviders, renderGoogleButton, microsoftSignIn, errorMessage };
})();
