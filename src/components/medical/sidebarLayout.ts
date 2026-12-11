const collapsedStorageKey = "gptdoc.sidebar.collapsed";

export function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(collapsedStorageKey) === "true";
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(collapsedStorageKey, String(collapsed));
  } catch {
    // Keep the in-memory choice when the browser disallows storage.
  }
}

export function desktopSidebarWidth(collapsed: boolean) {
  return collapsed ? "w-[4.5rem]" : "w-56 xl:w-64";
}
