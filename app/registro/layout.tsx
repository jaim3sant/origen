import type { Metadata } from "next";

export const metadata: Metadata = { title: "Registro de cliente" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
