"use client";
import React, { useState } from "react";
import { useResource } from "./beta-resource";

export function Enrollment({ api, version, onAccepted }) {
  const [error, setError] = useState("");
  const [busy,setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api.accept({ adult: form.has("adult"), us: form.has("us"), policyVersion: version });
      onAccepted();
    } catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }
  return (
    <section className="beta-card">
      <p className="beta-eyebrow">Invitation confirmed</p>
      <h1>Before your first visit</h1>
      <p>This private beta has simulated calls and funds. You can leave at any time.</p>
      <form onSubmit={submit}>
        <label className="beta-checkbox"><input type="checkbox" required name="adult" /> I’m at least 18 years old.</label>
        <label className="beta-checkbox"><input type="checkbox" required name="us" /> I live in the United States and I’m currently in the US.</label>
        <p className="beta-small">We check your connection’s country and save your confirmation. We don’t need your birth date or street address.</p>
        <p><a href="https://gauravkudeshia.github.io/human-connection/policies/terms.html" target="_blank" rel="noreferrer">Review participation requirements</a></p>
        {error && <p role="alert">{error}</p>}
        <button className="beta-primary" disabled={busy}>{busy ? "Checking…" : "Enter the private beta"}</button>
      </form>
    </section>
  );
}

export function InvitationManager({ api, run, busy, revision }) {
  const [open,setOpen] = useState(false);
  const [page,setPage] = useState(0);
  const [confirm,setConfirm] = useState("");
  const [saved,setSaved] = useState("");
  const { data, error, loading } = useResource(api, open ? "beta-invites" : null, null, revision, { page }, 30000, true);
  async function grant(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await run("beta-invite",{ email: form.elements.email.value });
    if (result) {
      form.reset();
      setPage(0);
      setSaved(result.id.slice(0,8));
    }
  }
  return <details className="beta-card ops-invitations" onToggle={event=>{
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) { setConfirm(""); setSaved(""); }
  }}>
    <summary>Manage private beta invitations</summary>
    <p>Use the exact email your tester will verify. Unclaimed invitations expire after seven days. Share the workspace link yourself. No email is sent.</p>
    <form onSubmit={grant}>
      <label>Tester email<input type="email" name="email" autoComplete="off" required maxLength={254}/></label>
      <button className="beta-primary" disabled={busy}>Allow this email</button>
    </form>
    <p role="status">{saved && <>Invitation reference <strong>{saved}</strong>. Share <a href="/beta">the customer workspace</a> or <a href="/host/login">the host studio</a>. Enter the address again to look up its current reference.</>}</p>
    {loading && <p role="status">Loading invitations…</p>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      <p>Safety contact · {data.safetyContact}</p>
      <h3>Current invitations</h3>
      {!data.entries.length && <p>No invitations on this page.</p>}
      {data.entries.map(entry=><div className="beta-actions" key={entry.id}>
        <span>{entry.id.slice(0,8)} · {entry.accepted_at ? "Joined" : "Expires"} {new Date(entry.accepted_at || entry.expires_at).toLocaleDateString()}</span>
        {confirm===entry.id ? <>
          <button disabled={busy} onClick={async()=>{
            if (await run("beta-revoke",{id:entry.id},"Access revoked.")) { setConfirm(""); setSaved(""); }
          }}>Confirm revocation</button>
          <button onClick={()=>setConfirm("")}>Cancel</button>
        </> : <button disabled={busy} onClick={()=>setConfirm(entry.id)}>Revoke {entry.id.slice(0,8)}</button>}
      </div>)}
      <div className="beta-actions">
        <button disabled={!page} onClick={()=>setPage(page-1)}>Previous invitations</button>
        <button disabled={!data.more} onClick={()=>setPage(page+1)}>Next invitations</button>
      </div>
    </>}
  </details>;
}
