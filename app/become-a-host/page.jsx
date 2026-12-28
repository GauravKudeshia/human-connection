import Link from "next/link";
import "../beta/beta.css";

export const metadata = {
  title: "Become a host · Stay a Sec",
  description: "Share a story, lead a quick game, or host a relaxed conversation through Stay a Sec.",
  robots: { index: false, follow: false },
};

export default function BecomeAHostPage() {
  return (
    <div className="beta-shell">
      <header className="beta-header">
        <Link className="beta-brand" href="/beta">stay a sec<span>.</span></Link>
      </header>
      <main>
        <h1>Become a host</h1>
        <p>Share a funny story, lead a quick game, or make space for a relaxed conversation.</p>
        <section className="beta-card" aria-labelledby="host-application-steps">
          <h2 id="host-application-steps">How to apply</h2>
          <ol>
            <li>Use your invited email to sign in. The private beta is limited to US participants.</li>
            <li>Tell us about your conversation styles, topics and spoken languages.</li>
            <li>Submit your profile, then add a photo and short introduction for review.</li>
          </ol>
          <p>Host participation, location, identity, training and experience requirements are described in the{" "}
            <a href="https://gauravkudeshia.github.io/human-connection/policies/hosts.html" target="_blank" rel="noreferrer">draft Host Participation Terms</a>.
          </p>
          <p>This is a staging preview. Host applications here are for testing; submitting one does not create a live profile or a paid role.</p>
          <Link className="beta-primary" href="/host/login">Open the host application</Link>
        </section>
        <section className="beta-card" aria-labelledby="host-pricing-overview">
          <h2 id="host-pricing-overview">Host compensation preview</h2>
          <p>Host rates, revenue share, tips and payout terms are being finalized. This preview offers no paid sessions or payouts. Approved terms will be shown before live host participation begins.</p>
        </section>
      </main>
    </div>
  );
}
