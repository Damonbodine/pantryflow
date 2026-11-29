import type { Metadata, Viewport } from "next";
import { ServiceWorkerRegistrar } from "@/components/checkin/ServiceWorkerRegistrar";

export const metadata: Metadata = {
  title: "Check-in · PantryFlow",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Check-in", statusBarStyle: "black-translucent" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#15181f",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Full-screen layout without the sidebar: the check-in screen is built for a
// tablet on a folding table.
export default function CheckInLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ServiceWorkerRegistrar />
      {children}
    </>
  );
}
