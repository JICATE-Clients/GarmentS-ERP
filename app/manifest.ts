import type { MetadataRoute } from "next";
import { ALLOWED_MIME } from "@/lib/comms/types";
import { SHARE_RECEIVE_PATH } from "@/lib/comms/share-inbox";

// Web app manifest. Next serves this at /manifest.webmanifest and auto-links it
// from every page, so no <link rel="manifest"> is needed in the layout.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Garment ERP",
    // "Raagam Pulse" (user 2026-11-20, artifact "Raagam Pulse in the Share
    // sheet"): Android labels the Share-sheet tile with this, so people sharing
    // from WhatsApp or the gallery find Pulse by name. Android has ONE label per
    // installed app, so the home-screen icon reads the same.
    short_name: "Garment Pulse",
    description: "Garment ERP — demo garment export system",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    // Follows --primary (the brand blue, darkened for contrast). Not the
    // logo GREEN: this paints the status bar behind the app chrome, and the
    // chrome is blue. The green is the icon's, in generate-pwa-icons.mjs.
    theme_color: "#037bb8",
    background_color: "#f6f7f9",
    categories: ["business", "productivity"],
    lang: "en",
    dir: "ltr",
    // SHARE FROM WHATSAPP / ANY APP INTO PULSE (user 2026-11-19, artifact
    // "Pulse – Share files from WhatsApp and other apps"). Android lists an
    // installed Raagam in its Share sheet; app/sw.ts catches the POST and the
    // person picks the chats on /comms/share. Accepts exactly what Pulse may
    // send (ALLOWED_MIME, plus extensions for apps that send no type).
    share_target: {
      action: SHARE_RECEIVE_PATH,
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [
          {
            name: "files",
            accept: [
              ...ALLOWED_MIME,
              ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".pptx", ".csv", ".txt",
              ".png", ".jpg", ".jpeg", ".webp", ".gif",
              ".mp4", ".webm", ".mov", ".mp3", ".m4a", ".aac", ".ogg", ".wav",
            ],
          },
        ],
      },
    },
    icons: [
      { src: "/icons/icon-192x192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-192x192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
