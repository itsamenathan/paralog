export type ListedEntry = { date: string; excerpt: string; words: number };

// What the server tells a page when it loads. It travels inside the HTML, not in
// a second request, so the service worker's offline copy of a page opens whole.
export type PageData =
  | { page: "login"; password: boolean; oidc: string | null }
  | { page: "journal" }
  | { page: "attachments" }
  | { page: "tag" | "person"; name: string; entries: ListedEntry[] }
  | { page: "not-found" };

export const PAGE_DATA_ID = "page-data";
