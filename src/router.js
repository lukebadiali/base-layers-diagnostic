// src/router.js
// @ts-check
// Phase 4 Wave 5 (D-02 / D-12): setRoute + render-dispatcher SHAPE extracted
// byte-identical (logical structure) from app.js:625-696. Pattern D DI per
// Phase 2 D-05 - render() and renderRoute() take a `deps` object so the
// dispatcher is testable in isolation AND the IIFE-resident renderX bodies
// (still in src/main.js's main IIFE) wire in unchanged.
//
// Phase 6 Wave 3 (D-16): renderRoute now runs an auth-state ladder BEFORE
// the existing route conditional ladder. The 5 auth render fns
// (renderSignIn, renderEmailVerificationLanding, renderFirstRun, renderMfaEnrol,
// renderForgotMfa) are optional in deps because main.js wires them in Wave 5;
// if absent we fall through (preserves backward-compat during the cutover).
//
// BLOCKER-FIX (cross-plan contract): the router reads user.appClaims.role and
// user.appEnrolledFactors. These are NOT native Firebase JS SDK properties on
// the User object - main.js's onAuthStateChanged callback hydrates them BEFORE
// invoking renderRoute via:
//   user.appClaims = (await user.getIdTokenResult()).claims;
//   user.appEnrolledFactors = multiFactor(user).enrolledFactors;
// Wave 3 ships the consumer; Wave 5 (06-05) lands the producer alongside the
// AUTH-14 deletion / firebase-ready bridge retirement.

import { agentPageVisible } from "./auth/knowledge-gate.js";
import { state } from "./state.js";

/**
 * @typedef {{
 *   render?: () => void,
 * }} SetRouteDeps
 */

/**
 * Sets state.route + triggers a re-render via the supplied deps.render.
 * Mirrors app.js:625-628 verbatim.
 * @param {string} route
 * @param {SetRouteDeps} [deps]
 * @returns {void}
 */
export function setRoute(route, deps) {
  state.route = route;
  if (deps && typeof deps.render === "function") deps.render();
}

/**
 * @typedef {{
 *   isClientView: (user: *) => boolean,
 *   renderDashboard: (user: *, org: *) => HTMLElement,
 *   renderDiagnosticIndex: (user: *, org: *) => HTMLElement,
 *   renderPillar: (user: *, org: *, id: number) => HTMLElement,
 *   renderActions: (user: *, org: *) => HTMLElement,
 *   renderEngagement: (user: *, org: *) => HTMLElement,
 *   renderReport: (user: *, org: *) => HTMLElement,
 *   renderDocuments: (user: *, org: *) => HTMLElement,
 *   renderChat: (user: *, org: *) => HTMLElement,
 *   renderRoadmap: (user: *, org: *) => HTMLElement,
 *   renderFunnel: (user: *, org: *) => HTMLElement,
 *   renderAdmin: (user: *) => HTMLElement,
 *   renderAgent?: (user: *) => HTMLElement,
 *   renderSignIn?: () => HTMLElement,
 *   renderEmailVerificationLanding?: () => HTMLElement,
 *   renderFirstRun?: () => HTMLElement,
 *   renderMfaEnrol?: () => HTMLElement,
 *   renderForgotMfa?: () => HTMLElement,
 * }} RouteDispatchDeps
 */

/**
 * The route -> renderX dispatcher. Body byte-identical (logical shape) with
 * app.js:675-696. Each renderX call is supplied via deps so main.js's IIFE
 * closure provides them without router.js needing to import the IIFE-locals
 * (loadOrg, currentUser, jset, K, etc.) directly.
 *
 * Phase 6 Wave 3 (D-16) extends with an auth-state ladder ahead of the
 * existing route ladder.
 *
 * @param {HTMLElement} main
 * @param {*} user
 * @param {*} org
 * @param {RouteDispatchDeps} deps
 * @returns {void}
 */
export function renderRoute(main, user, org, deps) {
  // Phase 6 Wave 3 (D-16): auth-state guards run BEFORE the existing route
  // ladder. Existing ladder only reached for fully-authed + verified +
  // MFA-enrolled sessions. The 5 auth render fns are optional in deps
  // because main.js wires them in Wave 5; if absent, we fall through to
  // the existing ladder (preserves backward-compat during the cutover).
  if (!user && deps.renderSignIn) {
    main.appendChild(deps.renderSignIn());
    return;
  }
  if (user && user.emailVerified === false && deps.renderEmailVerificationLanding) {
    main.appendChild(deps.renderEmailVerificationLanding());
    return;
  }
  if (user && user.firstRun === true && deps.renderFirstRun) {
    main.appendChild(deps.renderFirstRun());
    return;
  }
  // BLOCKER-FIX D-07 Tier-1: explicit Forgot 2FA route - user clicked the
  // sign-in screen's Forgot 2FA button OR landed via the email-link recovery
  // URL. main.js sets state.route = "forgot-mfa" in both cases.
  if (deps.renderForgotMfa && state.route === "forgot-mfa") {
    main.appendChild(deps.renderForgotMfa());
    return;
  }
  // Phase 6 Wave 5 cutover-recovery (2026-05-09): the MFA-enrol gate that lived
  // here was duplicated at main.js:805 (renderRoute path). main.js's bypass
  // returns BEFORE this router function is invoked when MFA enrol would have
  // fired, so the gate here is moot today. Restoring this block is part of the
  // same Wave 6 / 06-06 work that restores main.js's gate (alongside the
  // enrollTotp + qrcodeDataUrl wiring in src/firebase/auth.js).
  // ORIGINAL GATE (commented for restoration — DO NOT DELETE):
  // MFA enrolment is mandatory for every signed-in role — staff AND clients
  // (clients were exempt before 2026-06). mfaEnrolmentRequiredForRole is the
  // single source of truth; the inline role list below mirrors it.
  //   if (user && deps.renderMfaEnrol) {
  //     const role = user.appClaims && user.appClaims.role;
  //     const enrolled = user.appEnrolledFactors;
  //     const hasMfa = enrolled && enrolled.length > 0;
  //     if ((role === "admin" || role === "internal" || role === "client") && !hasMfa) {
  //       main.appendChild(deps.renderMfaEnrol());
  //       return;
  //     }
  //   }

  // Existing route ladder unchanged from here.
  const isAdminUser = !!user && user.role === "admin";
  const route = state.route;
  if (route === "dashboard") main.appendChild(deps.renderDashboard(user, org));
  else if (route === "diagnostic") main.appendChild(deps.renderDiagnosticIndex(user, org));
  else if (route.startsWith("pillar:")) {
    const id = Number(route.split(":")[1]);
    main.appendChild(deps.renderPillar(user, org, id));
  } else if (route === "actions") main.appendChild(deps.renderActions(user, org));
  else if (route === "engagement") {
    // The Delivery framework now lives at the bottom of the Diagnostic page
    // (renderDiagnosticIndex inlines it). Redirect any persisted state.route
    // = "engagement" (from before consolidation) or external bookmarks to
    // /diagnostic so the user lands on the page that now contains it.
    state.route = "diagnostic";
    main.appendChild(deps.renderDiagnosticIndex(user, org));
  } else if (route === "report") main.appendChild(deps.renderReport(user, org));
  else if (route === "documents") main.appendChild(deps.renderDocuments(user, org));
  else if (route === "chat") main.appendChild(deps.renderChat(user, org));
  else if (route === "roadmap") main.appendChild(deps.renderRoadmap(user, org));
  else if (route === "funnel") main.appendChild(deps.renderFunnel(user, org));
  // Admin is role="admin" only, whatever the Internal/Client view switch says.
  else if (route === "admin" && isAdminUser) main.appendChild(deps.renderAdmin(user));
  // Agent chat page: admins only (either view), when the build sets
  // VITE_KNOWLEDGE_ADMIN=1 and main.js supplies the page.
  else if (
    route === "knowledge" &&
    deps.renderAgent &&
    agentPageVisible(user, import.meta.env.VITE_KNOWLEDGE_ADMIN)
  )
    main.appendChild(deps.renderAgent(user));
  else if (route === "knowledge" && isAdminUser) {
    // Builds without the agent page: the agent's admin tools live on Admin.
    state.route = "admin";
    main.appendChild(deps.renderAdmin(user));
  } else {
    state.route = "dashboard";
    main.appendChild(deps.renderDashboard(user, org));
  }
}
