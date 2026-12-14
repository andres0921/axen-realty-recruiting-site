/**
 * Calendly popup + booked-call conversion.
 *
 * Any click on a link to calendly.com opens Calendly as a popup on the page
 * instead of a new tab, so we can see when the call is actually booked. When
 * it is, we push { event: "booked_call" } to the dataLayer; Google Tag Manager
 * fires the Google Ads conversion from that event.
 *
 * The ad's UTM tags (and gclid) are saved on landing and passed into Calendly,
 * so each booking in Calendly shows which campaign and keyword it came from.
 *
 * If the widget script errors, times out, or the popup never opens, the click
 * falls through to that same scheduling URL with the same UTM params, and we
 * push { event: "calendly_fallback" }. An off-site booking only counts if the
 * Calendly event type redirects back to /booked (see trackRedirectBooking).
 */

const WIDGET_JS = "https://assets.calendly.com/assets/external/widget.js";
const WIDGET_CSS = "https://assets.calendly.com/assets/external/widget.css";
const STORAGE_KEY = "axen_utm";
const POPUP_KEY = "axen_booked_popup";
const REDIRECT_KEY = "axen_booked_redirect";
/** How long a popup booking suppresses the /booked hit that follows it. */
const POPUP_CLAIM_MS = 10 * 60 * 1000;
const SCRIPT_TIMEOUT_MS = 6000;
const POPUP_TIMEOUT_MS = 1500;
/** Backstop so a same-tab fallback still leaves if GTM never calls eventCallback. */
const FALLBACK_NAV_MS = 1200;

/** Confirmation route. Calendly's event type must redirect here after booking. */
export const BOOKED_PATH = "/booked";
export const BOOKED_URL = "https://www.levelupwithaxen.com/booked";

const UTM_KEYS = {
  utm_source: "utmSource",
  utm_medium: "utmMedium",
  utm_campaign: "utmCampaign",
  utm_content: "utmContent",
  utm_term: "utmTerm",
};

const UTM_QUERY = {
  utmSource: "utm_source",
  utmMedium: "utm_medium",
  utmCampaign: "utm_campaign",
  utmContent: "utm_content",
  utmTerm: "utm_term",
};

function push(data) {
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push(data);
}

/** Save UTM tags from the landing URL for this visit; return what we have. */
function captureUtm() {
  let saved = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    /* storage can be unavailable */
  }
  const params = new URLSearchParams(window.location.search);
  const fresh = {};
  for (const [param, key] of Object.entries(UTM_KEYS)) {
    const v = params.get(param);
    if (v) fresh[key] = v;
  }
  // A gclid with no utm_content still tells us it was a Google ad click.
  const gclid = params.get("gclid");
  if (gclid && !fresh.utmContent) fresh.utmContent = `gclid:${gclid}`.slice(0, 255);

  if (Object.keys(fresh).length) {
    saved = fresh;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      /* ignore */
    }
  }
  return saved;
}

/** Scheduling URL the popup would open, including this visit's UTM params. */
function withUtm(url, utm) {
  const next = new URL(url);
  for (const [key, param] of Object.entries(UTM_QUERY)) {
    const value = utm?.[key];
    if (value && !next.searchParams.has(param)) next.searchParams.set(param, value);
  }
  return next.toString();
}

function isBookedPath(pathname) {
  const path = pathname.replace(/\/index\.html$/, "").replace(/\.html$/, "").replace(/\/$/, "");
  return path === BOOKED_PATH;
}

function navigationType() {
  try {
    const entry = performance.getEntriesByType("navigation")[0];
    if (entry?.type) return entry.type;
  } catch {
    /* ignore */
  }
  try {
    if (performance.navigation?.type === 1) return "reload";
    if (performance.navigation?.type === 2) return "back_forward";
  } catch {
    /* ignore */
  }
  return "navigate";
}

function cookieValue(name) {
  const prefix = `${name}=`;
  const found = (document.cookie || "").split("; ").find((part) => part.startsWith(prefix));
  return found ? decodeURIComponent(found.slice(prefix.length)) : "";
}

/** Remember that the popup already pushed booked_call, including across a redirect. */
function rememberPopupBooking() {
  const stamp = String(Date.now());
  try {
    sessionStorage.setItem(POPUP_KEY, stamp);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${POPUP_KEY}=${encodeURIComponent(stamp)}; path=/; SameSite=Lax`;
  } catch {
    /* ignore */
  }
}

function clearPopupBooking() {
  try {
    sessionStorage.removeItem(POPUP_KEY);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${POPUP_KEY}=; path=/; max-age=0; SameSite=Lax`;
  } catch {
    /* ignore */
  }
}

/** True when this /booked load is the redirect after a popup booking we already counted. */
function consumePopupBooking() {
  let stamp = "";
  try {
    stamp = sessionStorage.getItem(POPUP_KEY) || "";
  } catch {
    /* ignore */
  }
  if (!stamp) {
    try {
      stamp = cookieValue(POPUP_KEY);
    } catch {
      stamp = "";
    }
  }
  if (!stamp) return false;
  clearPopupBooking();
  const age = Date.now() - Number(stamp);
  return Number.isFinite(age) && age >= 0 && age < POPUP_CLAIM_MS;
}

/**
 * Count an off-site booking once per tab visit.
 *
 * Calendly event type → Confirmation page → "Redirect to an external site"
 * must point at BOOKED_URL. A reload, the back button, or a redirect that
 * follows a popup booking (which already pushed booked_call) does not push
 * again. A redirect that only replaces the popup iframe is ignored too,
 * because the parent page records that booking from calendly.event_scheduled.
 */
function trackRedirectBooking() {
  if (window.top !== window.self) return;
  const type = navigationType();
  if (type === "reload" || type === "back_forward") return;
  if (consumePopupBooking()) {
    try {
      sessionStorage.setItem(REDIRECT_KEY, "1");
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    if (sessionStorage.getItem(REDIRECT_KEY) === "1") return;
    sessionStorage.setItem(REDIRECT_KEY, "1");
  } catch {
    /* storage blocked: still record this load */
  }
  push({ event: "booked_call", source: "calendly_redirect" });
}

let loading = null;
function loadWidget() {
  if (typeof window.Calendly?.initPopupWidget === "function") return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error("timeout")), SCRIPT_TIMEOUT_MS);

    if (!document.querySelector("link[data-axen-calendly-css]")) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = WIDGET_CSS;
      css.dataset.axenCalendlyCss = "1";
      document.head.appendChild(css);
    }

    const s = document.createElement("script");
    s.src = WIDGET_JS;
    s.async = true;
    s.onload = () => finish(typeof window.Calendly?.initPopupWidget === "function" ? null : new Error("script_error"));
    s.onerror = () => finish(new Error("script_error"));
    document.head.appendChild(s);
  }).catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

function openPopup(url, utm) {
  return new Promise((resolve, reject) => {
    try {
      window.Calendly.initPopupWidget({ url, utm });
    } catch {
      reject(new Error("popup_failed"));
      return;
    }
    const started = Date.now();
    const check = () => {
      if (document.querySelector(".calendly-overlay")) {
        resolve();
        return;
      }
      if (Date.now() - started >= POPUP_TIMEOUT_MS) {
        reject(new Error("popup_failed"));
        return;
      }
      window.requestAnimationFrame(check);
    };
    check();
  });
}

function reasonFrom(err) {
  if (err?.message === "timeout") return "timeout";
  if (err?.message === "popup_failed") return "popup_failed";
  return "script_error";
}

function isCalendlyLink(a) {
  try {
    return new URL(a.href).hostname.endsWith("calendly.com");
  } catch {
    return false;
  }
}

/**
 * Leave the popup behind and open the scheduling page itself.
 * A new tab is used when the link asks for one and the browser allows it.
 * Same-tab navigation waits briefly so GTM can read calendly_fallback first.
 */
let leaving = false;

function openCalendlyDirect(url, anchor, reason) {
  if (leaving) return;
  leaving = true;
  let left = false;
  const go = () => {
    if (left) return;
    left = true;
    document.querySelector(".calendly-overlay")?.remove();
    try {
      if (anchor?.getAttribute("target") === "_blank") {
        const opened = window.open(url, "_blank");
        if (opened) {
          try {
            opened.opener = null;
          } catch {
            /* ignore */
          }
          leaving = false;
          return;
        }
      }
    } catch {
      /* A blocked popup throws in some browsers; keep going in this tab. */
    }
    window.location.assign(url);
  };

  push({
    event: "calendly_fallback",
    reason,
    eventCallback: go,
    eventTimeout: 1000,
  });
  window.setTimeout(go, FALLBACK_NAV_MS);
}

export function initCalendly() {
  if (typeof window === "undefined" || window.__axenCalendly) return;
  window.__axenCalendly = true;

  if (isBookedPath(window.location.pathname)) trackRedirectBooking();

  const utm = captureUtm();
  const bookedPage = isBookedPath(window.location.pathname);

  // Load Calendly in the background once the page has settled, so the first
  // click opens instantly without slowing the initial page load.
  if (!bookedPage) {
    const preload = () => loadWidget().catch(() => {});
    if ("requestIdleCallback" in window) window.requestIdleCallback(preload, { timeout: 4000 });
    else setTimeout(preload, 2500);
  }

  let opening = false;
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.("a[href]");
    if (!a || !isCalendlyLink(a)) return;

    e.preventDefault();
    if (opening || leaving) return;
    opening = true;
    const url = a.href;
    const directUrl = withUtm(url, utm);

    loadWidget()
      .then(() => openPopup(url, utm))
      .then(() => {
        push({ event: "calendly_opened" });
      })
      .catch((err) => {
        openCalendlyDirect(directUrl, a, reasonFrom(err));
      })
      .finally(() => {
        opening = false;
      });
  });

  // Calendly reports progress from inside the popup via postMessage.
  window.addEventListener("message", (e) => {
    if (e.origin !== "https://calendly.com") return;
    const name = e.data?.event;
    if (name === "calendly.date_and_time_selected") push({ event: "calendly_time_selected" });
    if (name === "calendly.event_scheduled") {
      rememberPopupBooking();
      push({ event: "booked_call" });
    }
  });
}
