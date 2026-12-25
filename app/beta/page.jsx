import BetaApp from "./beta-app";
import "./beta.css";

export const metadata = {
  title: "Stay a Sec — Your moment, your way",
  description:
    "Choose a story, game, or relaxed conversation. Explore a simulated Stay a Sec experience.",
  robots: { index: false, follow: false },
};

export default function BetaPage() {
  return <BetaApp />;
}
