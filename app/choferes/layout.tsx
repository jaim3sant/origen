import type { Metadata } from "next";

export const metadata: Metadata = { title: "Ruta del chofer", robots: { index: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
