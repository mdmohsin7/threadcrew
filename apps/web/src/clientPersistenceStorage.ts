import { ClientSettingsSchema, type ClientSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";

const CLIENT_SETTINGS_STORAGE_KEY = "t3code:client-settings:v1";
const GROUPED_SIDEBAR_KEY = "t3code:grouped-sidebar-default:v1";

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

export function readBrowserClientSettings(): ClientSettings | null {
  if (!hasWindow()) {
    return null;
  }

  return groupSidebarOnce(getLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, ClientSettingsSchema));
}

/**
 * Settings are saved whole, so a browser from before grouping by project became the default kept
 * the old one. This moves it over once; turning grouping off afterwards sticks.
 */
function groupSidebarOnce(settings: ClientSettings | null): ClientSettings | null {
  if (getLocalStorageItem(GROUPED_SIDEBAR_KEY, Schema.Boolean) === true) return settings;
  setLocalStorageItem(GROUPED_SIDEBAR_KEY, true, Schema.Boolean);
  if (settings === null || settings.boringSidebarEnabled) return settings;
  const grouped = { ...settings, boringSidebarEnabled: true };
  writeBrowserClientSettings(grouped);
  return grouped;
}

export function writeBrowserClientSettings(settings: ClientSettings): void {
  if (!hasWindow()) {
    return;
  }

  setLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, settings, ClientSettingsSchema);
}

/** Storage events fire only for other tabs' writes; a null key means storage was cleared. */
export function subscribeBrowserClientSettingsWrites(onChange: () => void): () => void {
  if (!hasWindow()) {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === CLIENT_SETTINGS_STORAGE_KEY || event.key === null) {
      onChange();
    }
  };
  const target = window;
  target.addEventListener("storage", handleStorage);
  return () => target.removeEventListener("storage", handleStorage);
}
