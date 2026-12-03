import Link from "next/link";
import "../beta/beta.css";
import { WalletHostEconomics } from "../beta/beta-wallet-admin";

export const metadata = {
  title: "Become a host · Stay a Sec",
  description: "Explore hosting short, platonic conversations through Stay a Sec.",
};

export default function BecomeAHostPage() {
  return (
    <div className="beta-shell">
      <header className="beta-header">
        <Link className="beta-brand" href="/beta">stay a sec<span>.</span></Link>
      </header>
      <main>
        <h1>Become a host</h1>
        <p>Share funny stories, listen to someone’s day, or play a short conversation game.</p>
        <section className="beta-card" aria-labelledby="host-application-steps">
          <h2 id="host-application-steps">How to apply</h2>
          <ol>
            <li>Sign in with your Stay a Sec account.</li>
            <li>Tell us about your conversation styles, topics and spoken languages.</li>
            <li>Submit your profile, then add a photo and short introduction for review.</li>
          </ol>
          <p>Host participation, location, identity, training and experience requirements are described in the{" "}
            <a href="https://gauravkudeshia.github.io/human-connection/policies/hosts.html" target="_blank" rel="noreferrer">draft Host Participation Terms</a>.
          </p>
          <p>The marketplace is in a staging preview. Host applications here are for testing.</p>
          <Link className="beta-primary" href="/host/login">Open the host application</Link>
        </section>
        <section className="beta-card" aria-labelledby="host-pricing-overview">
          <h2 id="host-pricing-overview">Proposed host pricing</h2>
          <WalletHostEconomics />
        </section>
      </main>
    </div>
  );
}
