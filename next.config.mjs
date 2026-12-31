import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // A check build can run beside the dev server: NEXT_DIST_DIR=.next-check npm run build
  distDir: process.env.NEXT_DIST_DIR || ".next",
  eslint: {
    ignoreDuringBuilds: true,
  },
  // `npm run dev:phone`: the dev server is opened from this machine's Wi-Fi address.
  ...(process.env.CC_LAN_HOST ? { allowedDevOrigins: [process.env.CC_LAN_HOST] } : {}),
  // Dev only: keep pages built for 20 minutes, not one. Otherwise a page not
  // opened lately is rebuilt on the next visit, and a button that moves there
  // (an order guide's Submit → Purchase orders) seems to do nothing for seconds.
  // Not longer or more: the dev server then runs out of memory and restarts.
  onDemandEntries: { maxInactiveAge: 20 * 60 * 1000, pagesBufferLength: 30 },
  // Old addresses (roadmap 4.7): chat moved to its own workspace (4.4), and the
  // feed page was only ever a placeholder. Links in old notifications and
  // bookmarks still land somewhere useful (the ?c= of a chat is kept).
  async redirects() {
    return [
      { source: "/chat", destination: "/messages", permanent: false },
      { source: "/branch-chat", destination: "/messages", permanent: false },
      { source: "/feeds", destination: "/", permanent: false },
    ];
  },
  // The kiosk's own address installs as its own app: "Cash Curry Kiosk", opening
  // on the clock (lib/shell/kioskAddress.js, 1 Jan 2027).
  async rewrites() {
    return {
      beforeFiles: [{ source: "/manifest.webmanifest", has: [{ type: "host", value: "kiosk\\..*" }], destination: "/kiosk.webmanifest" }],
    };
  },
  // The dev server watches code only. `npm run dev:local` rewrites .local/
  // (the emulator data) every 5 minutes; on Windows watching that churn
  // stopped the watcher, and edits no longer reloaded.
  webpack(config, { dev }) {
    // The kiosk's face library (12 Nov 2026): always its browser build. Its
    // package points Next at the Node build, which needs @tensorflow/tfjs-node.
    config.resolve.alias = {
      ...config.resolve.alias,
      "@vladmandic/human$": path.join(root, "node_modules/@vladmandic/human/dist/human.esm.js"),
    };
    if (dev) {
      config.watchOptions = {
        ...config.watchOptions,
        ignored: ["**/node_modules/**", "**/.git/**", "**/.local/**", "**/.next*/**", "**/firebase-export-*/**", "**/android/**", "**/functions/**", "**/*.log"],
      };
    }
    return config;
  },
};

export default nextConfig;