/** The page a guest link opens. It shows one shared thread to a browser with no T3 session. */
export const GUEST_PAGE_PATH = "/guest";

export const TEAM_PAGE_PATH = "/team";

export function isGuestPage(pathname = window.location.pathname): boolean {
  const path = pathname.replace(/\/+$/, "");
  return path === GUEST_PAGE_PATH || path === TEAM_PAGE_PATH;
}
