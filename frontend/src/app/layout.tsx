import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "WorkSphere",
    template: "%s · WorkSphere",
  },
  description: "Your Projects. Your Team. One Workspace",
  /*
   * `favicon.ico` in this directory is picked up automatically; the explicit
   * entries add the PNG fallbacks modern browsers prefer (192/512 for install
   * manifests) and the Apple touch icon, which iOS ignores unless named.
   */
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      {/*
        `suppressHydrationWarning` guards against browser extensions that inject
        attributes onto <body> before hydration (e.g. `cz-shortcut-listen`).
        React cannot reconcile these because they never existed on the server.
        This affects attributes only — children are still fully hydrated.
      */}
      <body className="min-h-full font-sans" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
