import BetaApp from "../../beta/beta-app";
import "../../beta/beta.css";

export const metadata = {
  title: "Staff sign-in · Stay a Sec",
  robots: { index: false, follow: false },
};

export default function SignInPage() {
  return <BetaApp workspace="staff" />;
}
