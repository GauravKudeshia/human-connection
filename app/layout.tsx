import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Stay a Sec — Stories, Games & Conversation",
  description:
    "Choose a story, a game, or a conversation to explore in the free demo. It uses fictional hosts and simulated checkout.",
  icons: { icon: "/favicon.svg" },
  openGraph: {
    title: "Stay a Sec — Stories, Games & Conversation",
    description: "Explore stories, games, and conversation styles in the free Stay a Sec demo. Hosts and checkout are simulated.",
  },
  twitter: { card: "summary" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
