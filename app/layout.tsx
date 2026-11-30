import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "RunRelay | Incident Triage",
  description: "Diagnose a failed supplier batch and verify whether replay is safe.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
