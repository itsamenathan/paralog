import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { LoadBoundary } from "@/components/load-boundary";
import Login from "@/components/login";
import PwaRegister from "@/components/pwa-register";
import { isRealDate } from "@/lib/iso-date";
import { PAGE_DATA_ID, type PageData } from "@/lib/page-data";
import { EntryListPage, NotFoundPage, PageFailedPage } from "./pages";
import "@/app/globals.css";

const Journal = lazy(() => import("@/components/journal"));
const AttachmentLibrary = lazy(() => import("@/components/attachments/attachment-library").then((module) => ({ default: module.AttachmentLibrary })));

function Page({ data }: { data: PageData }) {
  switch (data.page) {
    case "login": return <Login password={data.password} oidc={data.oidc} />;
    case "journal": return <Journal />;
    case "attachments": {
      const entry = new URLSearchParams(location.search).get("entry") ?? "";
      return <AttachmentLibrary initialEntry={isRealDate(entry) ? entry : ""} />;
    }
    case "tag":
    case "person": return <EntryListPage kind={data.page} name={data.name} entries={data.entries} />;
    case "not-found": return <NotFoundPage />;
  }
}

const data: PageData = JSON.parse(document.getElementById(PAGE_DATA_ID)!.textContent!);
createRoot(document.getElementById("root")!).render(<StrictMode><LoadBoundary fallback={<PageFailedPage />}><Suspense><Page data={data} /></Suspense></LoadBoundary><PwaRegister /></StrictMode>);
