"use client";
import React, { useId, useRef, useState } from "react";
import { useResource } from "./beta-resource";
import { reportingDates } from "./operations-model.mjs";

const indicators = [
  ["safety", "Open safety cases", "M12 3 4 6v6q0 5 8 9 8-4 8-9V6L12 3ZM12 8v5m0 3v.1"],
  ["applications", "Pending hosts", "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0m3 3 2 2 5-5"],
  ["privacy", "Open privacy requests", "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3"],
  ["refunds", "Pending provider refunds", "M8 4 3 9l5 5M3 9h12a5 5 0 0 1 0 10H9"],
];
const countLabel = n => n > 100 ? "100+" : String(n);
const clockLabel = ms => new Date(ms).toLocaleTimeString([], { hour:"numeric", minute:"2-digit", second:"2-digit" });

function QueueSummary({ api, revision, sections, select }) {
  const { data, error } = useResource(api, "operations-summary", null, revision, undefined, 60000, true);
  if (error) return <p className="ops-summary-error" role="status">Queue counts unavailable. Open a section directly or refresh.</p>;
  return <div className="ops-summary" aria-label="Work awaiting review" role="group">
    {indicators.filter(([key]) => sections.some(entry => entry.key === key)).map(([key, label, path]) => {
      const value = data?.counts?.[key];
      const urgent = key === "safety" && data?.counts?.urgent;
      return <button type="button" key={key} className={urgent ? "is-urgent" : ""} onClick={() => select(key)}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>
        <span>{label}</span>
        <strong>{Number.isInteger(value) ? countLabel(value) : "–"}</strong>
        {!!urgent && <small>{countLabel(urgent)} urgent</small>}
      </button>;
    })}
  </div>;
}

export function OperationsFrame({ api, revision, sections, active, select, reload, invitations, state, children }) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const navId = useId();
  const heading = useRef(null);
  const visible = sections.filter(item => (item.label + " " + item.group).toLowerCase().includes(query.trim().toLowerCase()));
  function choose(key) {
    select(key);
    setQuery("");
    setExpanded(false);
    // Keep focus on the work, especially after closing the mobile menu.
    requestAnimationFrame(() => heading.current?.focus());
  }
  const { error, errorCode, requestId, loading, updatedAt } = state;
  const verify = ["STEP_UP_REQUIRED", "OWNER_MFA_REQUIRED", "UNAUTHENTICATED"].includes(errorCode);
  return <section className="ops">
    <div className="ops-head">
      <div><p className="beta-eyebrow">Staff workspace</p><h1>Operations</h1></div>
      <button className="ops-refresh" disabled={loading} onClick={reload}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20 11a8 8 0 1 0-1 5M20 5v6h-6"/></svg>
        Refresh
      </button>
    </div>
    <QueueSummary api={api} revision={revision} sections={sections} select={choose} />
    {invitations}
    <div className="ops-layout">
      <div className="ops-sidebar">
        <button type="button" className="ops-toggle" aria-expanded={expanded} aria-controls={navId}
          onClick={() => setExpanded(!expanded)}>{expanded ? "Close sections" : "Browse sections"} <span aria-hidden="true">{expanded ? "−" : "+"}</span></button>
        <div className="ops-nav" id={navId} data-open={expanded} role="group" aria-label="Operations sections">
          <label className="ops-search">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="Find a section" placeholder="Find a section" />
          </label>
          {!visible.length && <p role="status">No matching sections. <button className="beta-text" onClick={() => setQuery("")}>Clear search</button></p>}
          {[...new Set(visible.map(entry => entry.group))].map(group =>
            <div key={group} className="ops-group">
              <p>{group}</p>
              {visible.filter(entry => entry.group === group).map(({ key, label }) =>
                <button type="button" key={key} aria-pressed={active.key === key} onClick={() => choose(key)}>{label}</button>
              )}
            </div>
          )}
        </div>
      </div>
      <section className="ops-content" aria-label={active.label}>
        <div className="ops-section-head">
          <h2 ref={heading} tabIndex={-1}>{active.label}</h2>
          {updatedAt && <span>Updated {clockLabel(updatedAt)}</span>}
        </div>
        {loading && <p role="status">Loading {active.label.toLowerCase()}…</p>}
        {error && <div className="beta-alert" role="alert">
          <span>{error}</span>
          {requestId && <small>Request reference {requestId}</small>}
          {verify ? <button type="button" className="beta-text"
            onClick={() => location.assign(new URL("/api/marketplace/auth/login?workspace=staff&step_up=1", location.origin).href)}>Verify your sign-in</button>
            : errorCode !== "FORBIDDEN" && <button type="button" className="beta-text" onClick={reload}>Try again</button>}
        </div>}
        {children}
      </section>
    </div>
  </section>;
}

export function ReportDates({ dates, apply, validation }) {
  const today = reportingDates().to;
  return <div className="ops-dates">
    <div className="beta-form-grid">
      {["from", "to"].map(key => <label key={key}>
        {key === "from" ? "From date, UTC" : "To date, UTC"}
        <input type="date" value={dates[key]} max={today} required
          aria-describedby="ops-window-note" aria-invalid={!!validation}
          onChange={event => apply({ ...dates, [key]: event.target.value })} />
      </label>)}
    </div>
    <div className="beta-actions">
      {[1, 7, 30].map(days => <button type="button" className="beta-secondary" key={days} onClick={() => apply(reportingDates(days))}>
        {days === 1 ? "Today" : "Last " + days + " days"}
      </button>)}
    </div>
    <p className="beta-small" id="ops-window-note" role={validation ? "alert" : undefined}>
      {validation || "Both dates are included. Today covers activity up to the latest refresh."}
    </p>
  </div>;
}
