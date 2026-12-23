import type { Plugin } from "vite-plus";

import { APP_NAME } from "../src/branding.logic";
import english from "../src/i18n/translations/en.json" with { type: "json" };

// Kept where the text means the original product: its own apps, its team, or a link label it creates.
const ORIGINAL_NAME =
  /(?<!(?:Based on|Enjoying|Get|Install|fork of|helps|about|report) )T3 Code(?! (?:·|collects|GNOME|SnapShots|app for|desktop app|on your phone|problem))/g;

const rebrand = (text: string) => text.replace(ORIGINAL_NAME, APP_NAME);

// Translations word things differently, so the English text decides which ones keep the name.
const renamedMessages = Object.entries(english).filter(([, message]) => {
  const text = JSON.stringify(message);
  return rebrand(text) !== text;
});

// How gt-react derives the key of a plain message from its text.
async function messageKey(source: string): Promise<string> {
  const text = JSON.stringify({ dataFormat: "MESSAGE_TREE", source });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Buffer.from(digest).toString("hex").slice(0, 16);
}

/** Plain messages are looked up by their text, so a renamed one needs its translation under a new key. */
async function renamedKeys(): Promise<ReadonlyMap<string, string>> {
  const keys = new Map<string, string>();
  for (const [key, message] of renamedMessages) {
    // A message with a context gets its key at build time and keeps it.
    if (typeof message !== "string" || (await messageKey(message)) !== key) continue;
    keys.set(key, await messageKey(rebrand(message)));
  }
  if (keys.size === 0) throw new Error("gt-react no longer derives message keys this way");
  return keys;
}

/**
 * This is a fork under its own name. Renaming the built text instead of the source keeps every
 * message key, so the translations still match and upstream changes merge without conflicts.
 */
export function rebrandPlugins(): Plugin[] {
  return [
    {
      name: "threadcrew:rebrand-translations",
      apply: "build",
      enforce: "pre",
      transform: {
        filter: { id: /\/apps\/web\/src\/i18n\/translations\/[^/]+\.json$/ },
        async handler(code) {
          const catalog: Record<string, unknown> = JSON.parse(code);
          const keys = await renamedKeys();
          for (const [key] of renamedMessages) {
            if (!(key in catalog)) continue;
            const text = JSON.stringify(catalog[key]).replaceAll("T3 Code", APP_NAME);
            catalog[key] = JSON.parse(text);
            const renamedKey = keys.get(key);
            if (renamedKey) catalog[renamedKey] = catalog[key];
          }
          return { code: JSON.stringify(catalog), map: null };
        },
      },
    },
    {
      name: "threadcrew:rebrand-text",
      apply: "build",
      enforce: "post",
      transform: {
        order: "post",
        filter: {
          id: /\/(?:apps\/web|packages\/(?:client-runtime|contracts|shared))\/src\/.*\.tsx?(?:\?|$)/,
          code: "T3 Code",
        },
        handler: (code) => ({ code: rebrand(code), map: null }),
      },
      transformIndexHtml: { order: "post", handler: rebrand },
    },
  ];
}
