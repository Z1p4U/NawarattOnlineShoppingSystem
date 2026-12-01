import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Syntax Studio POS",
    short_name: "SS POS",
    description: "Sales, warehouse, purchasing, delivery and finance in Syntax Studio POS.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#07162c",
    theme_color: "#0b2d58",
    orientation: "any",
    categories: ["business", "productivity"],
    icons: [
      { src: "/app-icon-192.png?v=2", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon-512.png?v=2", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon-maskable-512.png?v=2", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
