import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Home Assistant",
  description: "Appliance advice from your photos, analyzed by a local AI model.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
