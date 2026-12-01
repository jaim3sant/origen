import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Solicitudes de entrega · Origen Logistics",
    template: "%s · Origen Logistics",
  },
  description: "Solicita y controla entregas de última milla con Origen Logistics.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
