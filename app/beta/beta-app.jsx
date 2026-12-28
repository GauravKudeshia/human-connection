"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  bookableExperiences,
  bookableStylesFor,
  experienceChoices,
  experiences,
  stylesFor,
} from "../../lib/catalog.mjs";
import { styleRecommendationMessages } from "../../lib/style-recommendation.mjs";
import { normalizeLanguageTag } from "../../lib/conversation-languages.mjs";
import { BETA_PRICE_POLICY } from "../../lib/marketplace/pricing.mjs";
import { publicDemoUrl } from "../../lib/public-demo.mjs";
import { createBetaApi, human, money } from "./beta-api.mjs";
import { HostWorkspace, OperationsWorkspace, useResource } from "./beta-panels";
import { Enrollment, InvitationManager } from "./beta-access";
import BetaSession from "./beta-session";
import { ConversationSample, CustomerWelcome } from "./beta-conversation";
import BetaHostDiscovery from "./beta-discovery";
import { ScheduledReservations } from "./beta-schedule";
import { WalletClosureNotice, WalletWorkspace } from "./beta-wallet";
import {
  ClosureReceipt,
  PrivacyAccount,
  VisitConsent,
} from "./beta-additions";

const defaults = {
  experience: null,
  style: null,
  duration: 15,
  format: "video",
  language: "en",
};
const staffRoles = ["admin", "host_reviewer", "safety", "finance"];
const workspaceViews = { customer: "choose", host: "host", staff: "operations" };
const independentActions = new Set(["end-session", "wallet-end", "report", "block"]);
const activeBookings = new Set(["REQUESTED", "ACCEPTED", "READY", "LIVE"]);

function storeBookingInUrl(bookingId) {
  const url = new URL(location.href);
  if (bookingId) url.searchParams.set("booking", bookingId);
  else url.searchParams.delete("booking");
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
}

export default function BetaApp({ request = fetch, workspace = "customer" } = {}) {
  const [session, setSession] = useState(null);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [accessError, setAccessError] = useState(false);
  const [me, setMe] = useState(null);
  const [view, setView] = useState(workspaceViews[workspace]);
  const [preferences, setPreferences] = useState(defaults);
  const [selected, setSelected] = useState(null);
  const [preferredHost, setPreferredHost] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [measureVisit, setMeasureVisit] = useState(false);
  const lock = useRef(false);
  const independent = useRef(new Set());
  const identityRequests = useRef(0);
  const main = useRef(null);
  const previousNavigation = useRef({ view, bookingId: selected?.id });
  const clearIdentity = useCallback(() => {
    setAccessError(false);
    setSession(current => ({ authenticated: false, configured: true, publicConfig: current?.publicConfig }));
    setMe(null);
    setSelected(null);
    storeBookingInUrl(null);
    setPreferredHost(null);
    setView(workspaceViews[workspace]);
    setNotice("");
  }, [workspace]);
  const [api] = useState(() => createBetaApi(request, clearIdentity));
  useEffect(() => {
    if (!session?.staffSession) return;
    const { expiresAt, serverNow } = session.staffSession;
    const end = Date.now() + Math.max(0, expiresAt - serverNow);
    function expire() {
      if (Date.now() < end) return;
      identityRequests.current++;
      clearIdentity();
      setNotice("Your staff session ended. Sign in with a fresh authenticator code.");
    }
    const timer = setTimeout(expire, Math.max(0, end - Date.now()) + 1);
    document.addEventListener("visibilitychange", expire);
    window.addEventListener("pageshow", expire);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", expire);
      window.removeEventListener("pageshow", expire);
    };
  }, [session?.staffSession, clearIdentity]);
  const refresh = useCallback(async () => {
    const version = ++identityRequests.current;
    const identity = await api.read("me");
    if (!identity?.id) throw new Error("Your account could not be loaded.");
    if (version === identityRequests.current) setMe(identity);
  }, [api]);
  const openBooking = useCallback((booking) => {
    setSelected(booking);
    storeBookingInUrl(booking?.id);
  }, []);
  useEffect(() => {
    let active = true;
    api
      .session()
      .then(async (next) => {
        if (!active) return;
        setSession(next);
        if (next.authenticated && !next.needsAcceptance) {
          const returned = new URL(location.href);
          const bookingId = returned.searchParams.get("booking");
          if (bookingId) setSelected({ id: bookingId });
          for (const parameter of [
            "payment_intent",
            "payment_intent_client_secret",
            "redirect_status",
          ])
            returned.searchParams.delete(parameter);
          history.replaceState(
            history.state,
            "",
            returned.pathname + returned.search + returned.hash,
          );
          await refresh();
        }
      })
      .catch((issue) => {
        if (active) setAccessError(issue.code === "US_ONLY" ? "country" : true);
      });
    return () => {
      active = false;
    };
  }, [api, refresh, sessionAttempt]);
  const profileLoaded = Boolean(me);
  useEffect(() => {
    if (!session?.authenticated || !profileLoaded || view === "account") return;
    function updateProfile() {
      if (view === "operations" && document.hidden) return;
      void refresh().catch((issue) => setError(issue.message));
    }
    const timer = setInterval(updateProfile, 10000);
    if (view === "operations") document.addEventListener("visibilitychange", updateProfile);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", updateProfile);
    };
  }, [session?.authenticated, profileLoaded, refresh, view]);
  const hostAvailable = me?.hostAvailable === true;
  useEffect(() => {
    if (!hostAvailable) return;
    let current = true;
    let renewing = false;
    async function renew() {
      if (renewing) return;
      renewing = true;
      try {
        const presence = await api.act("heartbeat", {
          available: true,
          renew: true,
        });
        if (current && !presence?.available) await refresh();
      } catch {
        // The server's lease expires if the tab cannot renew it.
      } finally {
        renewing = false;
      }
    }
    const timer = setInterval(renew, 15000);
    document.addEventListener("visibilitychange", renewWhenVisible);
    function renewWhenVisible() {
      if (document.visibilityState === "visible") void renew();
    }
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", renewWhenVisible);
    };
  }, [api, hostAvailable, refresh]);
  useEffect(() => {
    const previous = previousNavigation.current;
    if (previous.view === view && previous.bookingId === selected?.id) return;
    previousNavigation.current = { view, bookingId: selected?.id };
    main.current?.focus();
  }, [view, selected?.id]);
  async function run(action, payload, message, { onError } = {}) {
    const priority = independentActions.has(action);
    const actionKey = action + "|" + (payload?.bookingId || "");
    if (priority) {
      if (independent.current.has(actionKey)) return null;
      independent.current.add(actionKey);
    } else {
      if (lock.current) return null;
      lock.current = true;
      setBusy(true);
    }
    setError("");
    try {
      const result = await api.act(action, payload);
      if (message) setNotice(message);
      if (action === "heartbeat" && typeof result?.available === "boolean")
        setMe((current) =>
          current ? { ...current, hostAvailable: result.available } : current,
        );
      setRevision((value) => value + 1);
      void refresh().catch((issue) => setError(issue.message));
      return result;
    } catch (issue) {
      if (!onError?.(issue)) setError(issue.message);
      return null;
    } finally {
      if (priority) independent.current.delete(actionKey);
      else {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  function navigate(next) {
    setView(next);
    openBooking(null);
    setPreferredHost(null);
    setError("");
    setNotice("");
  }
  function repeat(booking) {
    const experience = bookableExperiences.find(
      ({ id }) => id === booking.experience,
    );
    if (me?.walletSimulation && experience)
      void api.act("track", { name: "rebook_started", experience: experience.id }).catch(() => {});
    const style =
      experience &&
      stylesFor(experience.id).find(
        ({ id }) => id === booking.quote?.style,
      );
    setPreferences({
      experience: experience?.id ?? null,
      style: style?.id ?? null,
      duration: booking.duration,
      format: booking.format,
      language: booking.language,
    });
    navigate("choose");
  }
  const roles = me?.roles || [];
  const customerWallet = me?.walletSimulation && roles.includes("customer");
  const configured = session?.configured === true;
  const signedIn = session?.authenticated === true && me;
  const accessFailed = accessError && (!session || session.authenticated);
  const staffAccess = roles.some((role) => staffRoles.includes(role));
  const staffWorkspace = workspace === "staff";
  const operations = view === "operations" && signedIn && staffAccess;
  const welcome = workspace === "customer" && !session?.authenticated && configured &&
    session.publicConfig?.inviteOnly && session.publicConfig?.walletSimulation && !accessFailed;
  const signIn = "/api/marketplace/auth/login?workspace=" + workspace;
  if (staffWorkspace && signedIn && (!staffAccess || !me.staffStepUp))
    return (
      <main className="beta-shell">
        <section className="beta-card">
          <h1>Staff workspace</h1>
          <p>
            {staffAccess
              ? "A recent multi-factor sign-in is required."
              : "This account has no staff permissions."}
          </p>
          {staffAccess && (
            <a className="beta-primary" href={signIn}>Verify your sign-in</a>
          )}
          <Link className="beta-secondary" href="/beta">Customer workspace</Link>
        </section>
      </main>
    );
  return (
    <div className={operations ? "beta-shell ops-shell" : "beta-shell"}>
      <a className="beta-skip" href="#beta-main">
        Skip to content
      </a>
      <header className="beta-header">
        <Link className="beta-brand" href="/beta">
          stay a sec<span>.</span>
        </Link>
        {signedIn && (
          <nav aria-label="Your workspace">
            <button
              aria-current={view === "choose" ? "page" : undefined}
              onClick={() => navigate("choose")}
            >
              Find a moment
            </button>
            <button
              aria-current={view === "history" ? "page" : undefined}
              onClick={() => navigate("history")}
            >
              My sessions
            </button>
            {customerWallet && (
              <button aria-current={view === "wallet" ? "page" : undefined} onClick={() => navigate("wallet")}>
                Wallet
              </button>
            )}
            <button
              aria-current={view === "saved" ? "page" : undefined}
              onClick={() => navigate("saved")}
            >
              Saved hosts
            </button>
            <button
              aria-current={view === "updates" ? "page" : undefined}
              onClick={() => navigate("updates")}
            >
              Updates
            </button>
            <button
              aria-current={view === "account" ? "page" : undefined}
              onClick={() => navigate("account")}
            >
              Account
            </button>
            <button
              aria-current={view === "host" ? "page" : undefined}
              onClick={() => navigate("host")}
            >
              {roles.includes("host") ? "Host studio" : "Become a host"}
            </button>
            {staffAccess && (
              <button
                aria-current={view === "operations" ? "page" : undefined}
                onClick={() => navigate("operations")}
              >
                Operations
              </button>
            )}
          </nav>
        )}
        {session?.authenticated && (
          <button
            className="beta-text"
            disabled={busy}
            onClick={async () => {
              const signingOut = api.logout();
              clearIdentity();
              try {
                await signingOut;
              } catch {
                setError(
                  "Your page has been cleared. Sign-out could not be confirmed by the server. Reload and try signing out again.",
                );
              }
            }}
          >
            Sign out
          </button>
        )}
        {welcome && <span className="intro-badge">Private beta · US only</span>}
      </header>
      {operations ? <div className="beta-service-note">
        {me.walletSimulation ? "Private beta · Simulated wallet and calls" : "Staging · Test payments only · Live calls disabled"}
        {session.staffSession && <span>Staff session ends {new Date(session.staffSession.expiresAt).toLocaleTimeString()}</span>}
      </div> : !welcome && (
        <div className="beta-service-note">
          {me?.walletSimulation || session?.publicConfig?.walletSimulation
            ? "Private beta · Simulated wallet and calls · No real charges"
            : "Test workspace · Live calls and payments are disabled"}
        </div>
      )}
      <main id="beta-main" tabIndex={-1} ref={main}>
        {error && (
          <div className="beta-alert" role="alert">
            <span>{error}</span>
            <button onClick={() => setError("")} aria-label="Dismiss error">
              ×
            </button>
          </div>
        )}
        {notice && (
          <p className="beta-notice" role="status">
            {notice}
          </p>
        )}
        {signedIn && hostAvailable && (view !== "host" || selected) && (
          <HostRequestBanner
            api={api}
            revision={revision}
            hostId={me.id}
            openId={selected?.id}
            onOpen={openBooking}
          />
        )}
        {accessFailed ? (
          <section className="beta-card" aria-labelledby="beta-access-error">
            <h1 id="beta-access-error">We couldn’t open your workspace</h1>
            <p role="alert">{accessError === "country" ?
              "The private beta is available within the United States. We couldn’t confirm a US connection." :
              "Try again to check your account and permissions."}</p>
            <div className="beta-welcome-actions">
              <button
                className="beta-primary"
                onClick={() => {
                  setAccessError(false);
                  setSessionAttempt((attempt) => attempt + 1);
                }}
              >
                Try again
              </button>
              {workspace === "customer" && (
                <a className="beta-secondary" href={publicDemoUrl}>Try the interactive demo</a>
              )}
            </div>
          </section>
        ) : session?.authenticated && session.needsAcceptance ? (
          <Enrollment api={api} version={session.publicConfig.betaPolicy} onAccepted={()=>location.reload()}/>
        ) : !session || (session.authenticated && !me) ? (
          <section className="beta-card" aria-busy="true">
            <h1>Opening your space…</h1>
            <p>Your account and permissions are being checked.</p>
          </section>
        ) : welcome ? (
          <CustomerWelcome signIn={signIn}/>
        ) : !signedIn ? (
          <section className="beta-welcome">
            <div>
              <p className="beta-eyebrow">YOUR MOMENT, YOUR WAY</p>
              <h1>
                {staffWorkspace
                  ? "Staff sign-in"
                  : workspace === "host"
                    ? "Host studio"
                    : <>What sounds good<br /><em>right now?</em></>}
              </h1>
              <p>
                {staffWorkspace
                  ? session.publicConfig?.staffAuthenticator
                    ? "Use your assigned email and password. On your first visit, choose Sign up if needed and verify that email before connecting Google Authenticator. Google social sign-in is unavailable for staff."
                    : "Use your assigned staff account and multi-factor sign-in."
                  : workspace === "host"
                    ? "Sign in to apply or manage your hosting workspace."
                    : "Choose a story, try a game, or talk through your day. Set the pace and explore with a host who fits the moment."}
              </p>
              {session.publicConfig?.inviteOnly && (
                <p className="beta-small">Private beta · Use the verified email on your invitation. Access is limited to the United States.</p>
              )}
              {workspace === "customer" && session.publicConfig?.walletSimulation && (
                <p>Explore proposed rates with simulated funds. No real payment or call is available here.</p>
              )}
              {configured ? (
                <>
                  <div className="beta-welcome-actions">
                    <button
                      className="beta-primary"
                      onClick={() =>
                        location.assign(
                          new URL(signIn, location.origin).href,
                        )
                      }
                    >
                      {staffWorkspace ? "Staff sign-in" : "Sign in or create an account"}
                    </button>
                    {workspace === "customer" && (
                      <a className="beta-secondary" href={publicDemoUrl}>
                        Try the interactive demo
                      </a>
                    )}
                  </div>
                  {workspace === "customer" && (
                    <p className="beta-small">
                      The demo uses fictional hosts and simulated sessions. It
                      does not place real calls or charge you.
                    </p>
                  )}
                  <p className="beta-small">
                    {staffWorkspace && session.publicConfig?.staffAuthenticator
                      ? "Keep your recovery codes somewhere safe in case you change phones."
                      : "Your sign-in provider also handles account recovery."}
                    Participation requirements are listed in the{" "}
                    <a href="https://gauravkudeshia.github.io/human-connection/policies/terms.html" target="_blank" rel="noreferrer">
                      draft Terms of Service
                    </a>.
                  </p>
                </>
              ) : (
                <>
                  <p className="beta-notice">
                    The account service is awaiting configuration. You can
                    explore the interactive demo while this workspace is
                    prepared.
                  </p>
                  <a className="beta-primary" href={publicDemoUrl}>
                    Explore the demo
                  </a>
                </>
              )}
            </div>
            <div className="beta-scene">
              <Image
                unoptimized
                src="/moments/laugh.webp"
                alt="Two people sharing a laugh"
                width={640}
                height={640}
              />
              <span>Make room for a good moment.</span>
            </div>
          </section>
        ) : selected ? (
          <BetaSession
            key={selected.id}
            api={api}
            run={run}
            busy={busy}
            me={me}
            bookingId={selected.id}
            revision={revision}
            onBack={() => openBooking(null)}
            onRepeat={repeat}
            onOpen={openBooking}
            publicConfig={session.publicConfig || session}
          />
        ) : (
          <>
            {view === "choose" && (
              <CustomerChoice
                api={api}
                run={run}
                me={me}
                preferences={preferences}
                onChange={setPreferences}
                preferredHost={preferredHost}
                onClearPreferredHost={() => setPreferredHost(null)}
                busy={busy}
                revision={revision}
                onSelect={openBooking}
                onExperienceSelected={() => {
                  if (measureVisit)
                    void request("/api/marketplace/visitor", {
                      method: "POST",
                      credentials: "same-origin",
                      headers: {
                        "Content-Type": "application/json",
                        "Idempotency-Key": crypto.randomUUID(),
                      },
                      body: JSON.stringify({ action: "select" }),
                    }).catch(() => {});
                }}
              />
            )}
            {view === "history" && (
              <BookingHistory
                api={api}
                run={run}
                busy={busy}
                revision={revision}
                onSelect={openBooking}
                onRepeat={repeat}
              />
            )}
            {view === "wallet" && customerWallet && (
              <WalletWorkspace api={api} run={run} busy={busy} revision={revision} />
            )}
            {view === "account" && (
              <>
                {customerWallet && <WalletClosureNotice api={api} revision={revision} onWallet={() => navigate("wallet")} />}
                <PrivacyAccount api={api} />
                <section className="beta-card" aria-labelledby="beta-account-host-heading">
                  <h2 id="beta-account-host-heading">{roles.includes("host") ? "Your host studio" : "Interested in hosting?"}</h2>
                  <button
                    type="button"
                    className="beta-secondary"
                    onClick={() => {
                      if (!roles.includes("host"))
                        void api.act("track", { name: "host_application_started" }).catch(() => {});
                      navigate("host");
                    }}
                  >
                    {roles.includes("host") ? "Open host studio" : "Become a host"}
                  </button>
                </section>
              </>
            )}
            {view === "updates" && (
              <PersonalUpdates
                api={api}
                revision={revision}
                onOpen={openBooking}
              />
            )}
            {view === "saved" && (
              <SavedHosts
                api={api}
                revision={revision}
                run={run}
                busy={busy}
                onChoose={(host) => {
                  navigate("choose");
                  setPreferredHost(host);
                }}
              />
            )}
            {view === "host" && (
              <HostWorkspace
                api={api}
                run={run}
                busy={busy}
                revision={revision}
                me={me}
                onSelect={openBooking}
              />
            )}
            {view === "operations" && (
              <OperationsWorkspace
                key={[me.id, ...roles, me.staffStepUp].join(":")}
                invitations={roles.includes("admin") && me.staffStepUp && session.publicConfig?.inviteOnly &&
                  <InvitationManager api={api} run={run} busy={busy} revision={revision}/>}
                api={api}
                run={run}
                busy={busy}
                revision={revision}
                roles={roles}
                walletSimulation={me.walletSimulation}
              />
            )}
          </>
        )}
      </main>
      <footer className="beta-footer">
        <span>Platonic, non-clinical conversations · Participation requirements are in the Terms</span>
        <span>
          A product of InsightBridge Ventures LLC ·{" "}
          <a href="mailto:admin@insightbridge.app">admin@insightbridge.app</a> ·{" "}
          <a href="tel:+12342829936">234-282-9936</a>
        </span>
        <a href={publicDemoUrl}>Interactive demo</a>
        <a href="https://gauravkudeshia.github.io/human-connection/pricing.html">Pricing preview</a>
        {workspace === "customer" && <Link href="/become-a-host">Become a host</Link>}
        <a href="https://gauravkudeshia.github.io/human-connection/policies/terms.html">Terms draft</a>
        <a href="https://gauravkudeshia.github.io/human-connection/policies/privacy.html">Privacy draft</a>
        <a href="https://gauravkudeshia.github.io/human-connection/policies/refunds.html">Refund draft</a>
        <span>
          {me?.walletSimulation || session?.publicConfig?.walletSimulation
            ? "This preview uses no camera or microphone for conversations."
            : "Private calls use participant access. Recording is off by default."}
        </span>
      </footer>
      <ClosureReceipt request={request} />
      {configured && (
        <VisitConsent request={request} onChange={setMeasureVisit} />
      )}
    </div>
  );
}
export function CustomerChoice({
  api,
  run,
  me,
  preferences,
  onChange,
  preferredHost,
  onClearPreferredHost,
  busy,
  revision,
  onSelect,
  onExperienceSelected,
}) {
  const walletSimulation = me.walletSimulation === true;
  const { data: eligibility, error: eligibilityError } = useResource(
    api,
    "eligibility",
    null,
    revision,
  );
  const [languageRetry, setLanguageRetry] = useState(0);
  const {
    data: languages,
    error: languageError,
    loading: loadingLanguages,
  } = useResource(
    api,
    "languages",
    null,
    revision + ":" + languageRetry,
    {
      ...(preferences.experience ? { experience: preferences.experience } : {}),
      format: preferences.format,
      duration: preferences.duration,
      ...(preferredHost ? { hostId: preferredHost.user_id } : {}),
    },
    12000,
  );
  const [consent, setConsent] = useState(false);
  const [showDiscovery, setShowDiscovery] = useState(null);
  const [hosts, setHosts] = useState(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [noMatch, setNoMatch] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState(null);
  const [suggestionNotice, setSuggestionNotice] = useState("");
  const choicesRef = useRef(null);
  const formatRef = useRef(null);
  const previousExperience = useRef(preferences.experience);
  const searchVersion = useRef(0);
  const suggestionVersion = useRef(0);
  const experience = bookableExperiences.find(
    ({ id }) => id === preferences.experience,
  );
  const styles = experience ? bookableStylesFor(experience.id) : [];
  const selectedStyle = experience && stylesFor(experience.id).find(({ id }) => id === preferences.style);
  const preferredLanguage = normalizeLanguageTag(preferences.language);
  const selectedLanguage = languages?.find(
    ({ tag }) => tag === preferredLanguage,
  );
  const noLanguageSupply = !loadingLanguages && !languageError && languages?.length === 0;
  const alternateFormat = preferences.format === "video" ? "audio" : "video";
  const canMatchLanguage = selectedLanguage?.availableNow === true;
  const languagePrompt = noLanguageSupply ? "No languages available" : "Choose a language";
  let languageStatus = languageError;
  if (loadingLanguages) {
    languageStatus = "Checking which languages hosts offer…";
  } else if (noLanguageSupply) {
    languageStatus = `No approved hosts list a language for this ${preferences.format} experience. Try a different format or experience.`;
  } else if (!languageError && selectedLanguage && !canMatchLanguage) {
    languageStatus = "Hosts who speak this language are unavailable right now.";
  }
  const eligible = me.eligible === true || eligibility?.eligible === true;
  const canBrowse =
    eligible &&
    !languageError && Boolean(selectedLanguage) &&
    !searching &&
    !suggesting &&
    !busy;
  const canRequest = canBrowse && canMatchLanguage;
  useEffect(
    () => () => {
      suggestionVersion.current++;
    },
    [],
  );
  useEffect(() => {
    if (previousExperience.current === preferences.experience) return;
    previousExperience.current = preferences.experience;
    choicesRef.current?.focus();
  }, [preferences.experience]);
  function resetSearch() {
    setShowDiscovery(null);
    clearHostResults();
  }
  function clearHostResults() {
    searchVersion.current++;
    setSearching(false);
    setHosts(null);
    setNoMatch(false);
    setSearchError("");
  }
  function change(next) {
    onChange(next);
    resetSearch();
  }
  function clearSuggestion() {
    suggestionVersion.current++;
    setSuggesting(false);
    setSuggestion(null);
    setSuggestionNotice("");
  }
  function trackChoice(name, experienceId) {
    void api.act("track", { name, experience: experienceId }).catch(() => {});
  }
  function selectExperience(experienceId) {
    clearSuggestion();
    change({ ...preferences, experience: experienceId, style: null });
    if (experienceId) {
      onExperienceSelected?.();
      trackChoice("experience_selected", experienceId);
    }
  }
  async function suggestStyle(requestedExperience) {
    const version = ++suggestionVersion.current;
    setSuggesting(true);
    setSuggestionNotice("Finding a style…");
    resetSearch();
    try {
      const pick = await api.read("style-recommendation", null, {
        experience: requestedExperience,
      });
      if (version !== suggestionVersion.current) return;
      const pickedExperience = bookableExperiences.find(
        ({ id }) => id === pick?.experience,
      );
      const style =
        pickedExperience &&
        stylesFor(pickedExperience.id).find(({ id }) => id === pick?.style);
      if (!style || pickedExperience.id !== requestedExperience) {
        setSuggestionNotice(styleRecommendationMessages["no-fit"]);
        return;
      }
      onChange((current) => ({
        ...current,
        experience: pickedExperience.id,
        style: style.id,
      }));
      setSuggestion(style.id);
      trackChoice("style_selected", pickedExperience.id);
      setSuggestionNotice(
        [`Try ${style.name}.`, styleRecommendationMessages[pick.reason]]
          .filter(Boolean)
          .join(" "),
      );
    } catch {
      if (version === suggestionVersion.current)
        setSuggestionNotice("Surprise Me is unavailable. Try again or choose a style.");
    } finally {
      if (version === suggestionVersion.current) setSuggesting(false);
    }
  }
  async function findHosts(choice = preferences, query = "") {
    const version = ++searchVersion.current;
    setSearching(true);
    setSearchError("");
    setNoMatch(false);
    setHosts(null);
    try {
      const result = await api.read("hosts", null, {
        ...choice,
        style: choice.style || "",
        ...(query ? { query } : {}),
        ...(preferredHost ? { hostId: preferredHost.user_id } : {}),
      });
      if (version !== searchVersion.current) return;
      const matches = preferredHost
        ? result.filter((host) => host.user_id === preferredHost.user_id)
        : result;
      setHosts(matches);
    } catch (issue) {
      if (version === searchVersion.current) setSearchError(issue.message);
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  }
  function openDiscovery() {
    if (!canBrowse) return;
    const period = canMatchLanguage ? "now" : "later";
    setShowDiscovery(period);
    trackChoice("browse_hosts_opened", experience.id);
    if (period === "now") void findHosts();
    else clearHostResults();
  }
  function searchDiscovery(choice, query, period) {
    if (choice.language !== preferences.language)
      trackChoice("language_filter_applied", experience.id);
    onChange(choice);
    if (period === "now") void findHosts(choice, query);
    else clearHostResults();
  }
  async function reserve(hostId) {
    if (!canRequest) return;
    resetSearch();
    const version = searchVersion.current;
    const result = await run(
      "reserve",
      { ...preferences, ...(hostId ? { hostId } : {}) },
      undefined,
      {
        onError(issue) {
          if (issue.code !== "NO_MATCH") return false;
          if (version === searchVersion.current) {
            setNoMatch(true);
            choicesRef.current?.focus();
          }
          return true;
        },
      },
    );
    if (result?.booking) onSelect(result.booking);
  }
  if (!experience)
    return (
      <section>
        <h1 ref={choicesRef} tabIndex={-1}>
          What do you feel like?
        </h1>
        {walletSimulation && <p>Explore proposed rates with simulated funds. No real payment or call is available here.</p>}
        <div
          className="beta-experience-grid"
          role="group"
          aria-label="Experience choices"
        >
          {experienceChoices.map((choice) => (
            <button
              className="beta-experience"
              key={choice.id}
              type="button"
              onClick={() => selectExperience(choice.id)}
            >
              <Image
                unoptimized
                src={"/moments/" + choice.id + ".webp"}
                alt=""
                width={640}
                height={640}
              />
              <span>
                <strong>{choice.name}</strong>
                <small>{choice.note}</small>
              </span>
            </button>
          ))}
        </div>
        <p className="beta-style-result beta-small" role="status">
          {suggestionNotice}
        </p>
      </section>
    );
  return (
    <section>
      <h1
        ref={choicesRef}
        tabIndex={-1}
        aria-describedby={suggestionNotice ? "beta-style-recommendation" : undefined}
      >
        {experience.name}
      </h1>
      <button
        className="beta-text"
        type="button"
        onClick={() => selectExperience(null)}
      >
        Change experience
      </button>
      <div className="beta-choice-layout">
        <form
          className="beta-card"
          onSubmit={(event) => event.preventDefault()}
        >
          <h2>Make it your kind of time.</h2>
          {preferredHost && (
            <div className="beta-notice">
              Looking for {preferredHost.display_name}
              <button
                type="button"
                className="beta-text"
                onClick={() => {
                  onClearPreferredHost();
                  resetSearch();
                }}
              >
                Search all hosts
              </button>
            </div>
          )}
          <fieldset className="beta-style-picker">
            <legend>Conversation style (optional)</legend>
            <div className="beta-style-options">
              {styles.map((style) => (
                <button
                  className="beta-style-choice"
                  type="button"
                  key={style.id}
                  aria-pressed={selectedStyle?.id === style.id && !suggestion}
                  onClick={() => {
                    clearSuggestion();
                    const next = selectedStyle?.id === style.id && !suggestion
                      ? null
                      : style.id;
                    change({ ...preferences, style: next });
                    if (next) trackChoice("style_selected", experience.id);
                  }}
                >
                  <strong>{style.name}</strong>
                  <span>{style.note}</span>
                </button>
              ))}
              <button
                className="beta-style-choice beta-style-surprise"
                type="button"
                aria-pressed={Boolean(suggestion)}
                disabled={suggesting}
                onClick={() => suggestStyle(experience.id)}
              >
                <strong>Surprise Me</strong>
                <span>
                  Suggest a style from your past completed sessions and feedback.
                </span>
              </button>
            </div>
            <p
              id="beta-style-recommendation"
              className="beta-style-result beta-small"
              role="status"
            >
              {suggestionNotice}
            </p>
          </fieldset>
          <div className="beta-form-grid">
            <label>
              {walletSimulation ? "Availability window" : "Time"}
              <select
                value={preferences.duration}
                onChange={(event) =>
                  change({
                    ...preferences,
                    duration: Number(event.target.value),
                  })
                }
              >
                <option value={15}>{walletSimulation ? "Up to 15 minutes" : "15 minutes"}</option>
                <option value={30}>{walletSimulation ? "Up to 30 minutes" : "30 minutes"}</option>
              </select>
            </label>
            <label>
              Format
              <select
                ref={formatRef}
                value={preferences.format}
                onChange={(event) =>
                  change({ ...preferences, format: event.target.value })
                }
              >
                <option value="video">Video</option>
                <option value="audio">Audio</option>
              </select>
            </label>
            <label>
              Conversation language
              <select
                value={selectedLanguage?.tag || ""}
                disabled={loadingLanguages || !languages?.length}
                aria-describedby="beta-language-status"
                onChange={(event) => {
                  change({ ...preferences, language: event.target.value });
                  trackChoice("language_filter_applied", experience.id);
                }}
              >
                <option value="" disabled>
                  {loadingLanguages ? "Checking languages…" : languagePrompt}
                </option>
                {languages?.map(({ tag, label, availableNow }) => (
                  <option key={tag} value={tag}>
                    {label}
                    {availableNow ? "" : " · unavailable now"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="beta-small">
            Conversation language matches you with a host. The beta interface
            and shared prompts are in English.
          </p>
          <div id="beta-language-status" className="beta-small" role="status">
            {languageStatus}
          </div>
          {languageError && (
            <button type="button" className="beta-secondary"
              onClick={() => setLanguageRetry(n => n + 1)}>Retry language check</button>
          )}
          {noLanguageSupply && (
            <button
              type="button"
              className="beta-secondary"
              onClick={() => {
                formatRef.current?.focus();
                change({ ...preferences, format: alternateFormat });
              }}
            >
              Try {alternateFormat}
            </button>
          )}
          {walletSimulation && (noLanguageSupply || (selectedLanguage && !canMatchLanguage)) && (
            <div className="intro-while-waiting">
              <p>While you wait, try a sample on your own. No booking or wallet balance needed.</p>
              <ConversationSample key={experience.id} experience={experience.id}/>
            </div>
          )}
        </form>
        <div className="beta-card beta-choice-summary">
          <h2>Your session details</h2>
          <p>
            {walletSimulation && "Up to "}{preferences.duration} minutes · {human(preferences.format)} ·{" "}
            {selectedLanguage?.label || languagePrompt}
          </p>
          <p className="beta-small">
            {selectedStyle?.name ?? "Conversation style is optional."}
          </p>
          {!eligible && (
            <div className="beta-eligibility">
              <h3>Before your first moment</h3>
              <label className="beta-checkbox">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                <span>
                  I meet the eligibility requirements in the{" "}
                  <a href="https://gauravkudeshia.github.io/human-connection/policies/terms.html" target="_blank" rel="noreferrer">
                    draft Terms of Service
                  </a>{" "}
                  and accept the platonic, non-clinical beta boundaries.
                </span>
              </label>
              <button
                className="beta-secondary"
                disabled={busy || !consent}
                onClick={() =>
                  run(
                    "customer-eligibility",
                    {
                      adult: true,
                      us: true,
                      accepted: true,
                      policyVersion: "beta-2026-11",
                    },
                    "Your eligibility acknowledgement is saved.",
                  )
                }
              >
                Save acknowledgement
              </button>
              {eligibilityError && (
                <p className="beta-small">{eligibilityError}</p>
              )}
            </div>
          )}
          <button
            className="beta-primary"
            disabled={!canBrowse}
            onClick={preferredHost || !canMatchLanguage ? openDiscovery : () => reserve()}
          >
            {selectedLanguage && !canMatchLanguage && !languageError
              ? "Check future times"
              : preferredHost
              ? searching
                ? "Checking availability…"
                : "Check saved host availability"
              : "Match me now"}
          </button>
          {!preferredHost && (!selectedLanguage || canMatchLanguage) && (
            <button
              className="beta-secondary"
              disabled={!canBrowse}
              onClick={openDiscovery}
            >
              {searching ? "Checking availability…" : "I’ll choose a host"}
            </button>
          )}
          <p className="beta-small">
            {walletSimulation
              ? "Review the simulated rate before you begin. This preview counts connected time only; no real payment or call is available."
              : `${money(BETA_PRICE_POLICY.prices[preferences.duration])} test price. You’ll confirm the total after a host accepts. Searching and declines create no charge.`}
          </p>
        </div>
      </div>
      {noMatch && (
        <div className="beta-card" role="status">
          <h2>No host fits just now.</h2>
          <p>
            {preferredHost
              ? `${preferredHost.display_name} is unavailable for these choices. You can search all hosts or check again later.`
              : "Keep your choices and check again later, or try a different format, language or experience."}
          </p>
          <button
            className="beta-secondary"
            onClick={() => {
              choicesRef.current?.focus();
              choicesRef.current?.scrollIntoView({
                block: "center",
                behavior: "instant",
              });
            }}
          >
            Adjust my choices
          </button>
          <button className="beta-text" disabled={!canBrowse} onClick={openDiscovery}>
            Browse hosts
          </button>
        </div>
      )}
      {showDiscovery && (
        <BetaHostDiscovery
          key={showDiscovery}
          initialPeriod={showDiscovery}
          api={api}
          run={run}
          busy={busy}
          revision={revision}
          hosts={hosts}
          searching={searching}
          error={searchError}
          preferences={preferences}
          languages={languages}
          walletSimulation={walletSimulation}
          preferredHost={preferredHost}
          canRequest={canRequest}
          onSearch={searchDiscovery}
          onTrack={(name) => trackChoice(name, experience.id)}
          onReserve={reserve}
        />
      )}
    </section>
  );
}
function BookingHistory({ api, run, busy, revision, onSelect, onRepeat }) {
  const { data, error, loading } = useResource(api, "bookings", null, revision);
  return (
    <section>
      <p className="beta-eyebrow">YOUR HUMAN TIME</p>
      <h1>My sessions</h1>
      <ScheduledReservations api={api} run={run} busy={busy} revision={revision} onSelect={onSelect} />
      {error && <p className="beta-alert">{error}</p>}
      {loading && !data && <p>Loading your sessions…</p>}
      {data?.length === 0 && (
        <p className="beta-card">Your first moment is still ahead.</p>
      )}
      <div className="beta-booking-list">
        {data?.map((booking) => (
          <article className="beta-card beta-booking-row" key={booking.id}>
            <div>
              <span className="beta-status">{human(booking.status)}</span>
              <h2>
                {
                  experiences.find((item) => item.id === booking.experience)
                    ?.name
                }
              </h2>
              <p>
                {new Date(booking.created_at).toLocaleString()} ·{" "}
                {booking.pricing_model === "metered-wallet" && "Up to "}{booking.duration} minutes · {human(booking.format)}
              </p>
              <strong>{booking.pricing_model === "metered-wallet" ? `${money(booking.rate_cents)} per minute · Simulated` : money(booking.amount_cents)}</strong>
            </div>
            <div className="beta-actions">
              <button
                className="beta-primary"
                onClick={() => onSelect(booking)}
              >
                {activeBookings.has(booking.status)
                  ? "Resume session"
                  : booking.review_saved
                    ? "View session review"
                    : booking.review_eligible
                      ? "Review this session"
                      : "Session details"}
              </button>
              {[
                "COMPLETED",
                "CANCELLED",
                "PARTIAL_DELIVERY",
                "FAILED_SERVICE",
                "SAFETY_ENDED",
                "EXPIRED",
                "DECLINED",
              ].includes(booking.status) && (
                <button
                  className="beta-secondary"
                  onClick={() => onRepeat(booking)}
                >
                  {bookableExperiences.some(({ id }) => id === booking.experience)
                    ? "Repeat experience"
                    : "Find a new moment"}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function HostRequestBanner({ api, revision, hostId, openId, onOpen }) {
  const { data } = useResource(api, "bookings", null, revision, undefined, 4000);
  const request = data?.find(
    (entry) => entry.status === "REQUESTED" && entry.host_id === hostId,
  );
  if (!request || request.id === openId) return null;
  return (
    <div className="beta-service-note">
      <span role="status">You have a new session request.</span>{" "}
      <button className="beta-text" onClick={() => onOpen(request)}>
        View request
      </button>
    </div>
  );
}

const updateLabels = {
  host_request: "New session request",
  accept: "Session request accepted",
  decline: "Session request declined",
  cancel: "Session cancelled",
  booking_expired: "Session request or quote expired",
  session_ready: "Ready to join",
  payment_confirmed: "Test payment confirmed",
  refund_approved: "Refund approved",
  refund_declined: "Refund request declined",
  refund_confirmed: "Test refund confirmed",
  tip_refund_confirmed: "Test tip refund confirmed",
  host_verification: "Host verification updated",
  operations_alert: "Staff alert",
};

function PersonalUpdates({ api, revision, onOpen }) {
  const notifications = useResource(api, "notifications", null, revision);
  const reports = useResource(api, "my-reports", null, revision);
  const appeals = useResource(api, "my-appeals", null, revision);
  return (
    <section>
      <h1>Your updates</h1>
      <UpdateList
        title="Booking and account"
        resource={notifications}
        empty="New booking and account updates will appear here."
      >
        {(item) => (
          <>
            <strong>{updateLabels[item.kind] || human(item.kind)}</strong>
            {item.booking_id && (
              <button
                className="beta-text"
                onClick={() => onOpen({ id: item.booking_id })}
              >
                View session
              </button>
            )}
          </>
        )}
      </UpdateList>
      <UpdateList
        title="Safety reports"
        resource={reports}
        empty="You have no submitted safety reports."
      >
        {(item) => (
          <>
            <strong>{human(item.category)}</strong>
            <span className="beta-status">{human(item.status)}</span>
          </>
        )}
      </UpdateList>
      {(appeals.data?.length > 0 || appeals.error) && (
        <UpdateList title="Host appeals" resource={appeals}>
          {(item) => (
            <>
              <span className="beta-status">{human(item.status)}</span>
              <p>{item.reason}</p>
              {item.resolution && <p>{item.resolution}</p>}
            </>
          )}
        </UpdateList>
      )}
    </section>
  );
}

function UpdateList({ title, resource, empty, children }) {
  const { data, error, loading } = resource;
  return (
    <section className="beta-card">
      <h2>{title}</h2>
      {error && <p className="beta-alert" role="alert">{error}</p>}
      {loading && <p>Loading updates…</p>}
      {data?.length === 0 && <p>{empty}</p>}
      {data?.length > 0 && (
        <ul className="beta-booking-list">
          {data.map((item) => (
            <li className="beta-booking-row" key={item.id}>
              <div>{children(item)}</div>
              <time
                className="beta-small"
                dateTime={new Date(item.created_at).toISOString()}
              >
                {new Date(item.created_at).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SavedHosts({ api, revision, run, busy, onChoose }) {
  const { data, error } = useResource(api, "favourites", null, revision);
  return (
    <section>
      <h1>Your saved hosts</h1>
      {error && <p className="beta-alert">{error}</p>}
      {!data?.length && !error && (
        <p className="beta-card">
          Save a host after a good moment so you can find them again.
        </p>
      )}
      <div className="beta-host-grid">
        {data?.map((host) => (
          <article className="beta-card" key={host.user_id || host.host_id}>
            <h2>{host.display_name}</h2>
            <p>{host.biography}</p>
            <button
              className="beta-primary"
              onClick={() =>
                onChoose({ ...host, user_id: host.user_id || host.host_id })
              }
            >
              Choose a moment
            </button>
            <button
              className="beta-text"
              disabled={busy}
              onClick={() =>
                run(
                  "favourite",
                  { hostId: host.user_id || host.host_id, saved: false },
                  "Host removed from saved.",
                )
              }
            >
              Remove saved host
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
