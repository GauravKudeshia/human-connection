import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Stay a Sec — A little human time",
  description:
    "Stay a Sec offers a laugh, a listening ear or a playful break. Explore fictional hosts and simulated payments in the public demo.",
  icons: { icon: "/favicon.svg" },
  openGraph: {
    title: "Stay a Sec — A little human time",
    description: "A laugh, a listening ear or a playful break with a human host. Explore the interactive demo.",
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
