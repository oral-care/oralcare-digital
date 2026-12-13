import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

// What a page shows while its figures are read (plan 4.3): grey shapes for the
// heading, the filters and the cards. The page checks the address and the
// user's access before this, so a wrong address still answers 404 and a page
// without access still redirects (plan 12): once the grey shapes are sent, the
// answer's status can no longer change.
export async function WhileLoading({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("frame");
  return (
    <Suspense
      fallback={
        <div role="status" aria-busy="true" className="animate-pulse">
          <span className="sr-only">{t("loading")}</span>
          <div aria-hidden="true">
            <div className="mb-6">
              <div className="h-9 w-64 rounded-md bg-secondary" />
              <div className="mt-3 h-4 w-96 rounded-md bg-secondary" />
            </div>
            <div className="mb-8 flex flex-wrap gap-2">
              <div className="h-14 w-55 rounded-md bg-secondary" />
              <div className="h-14 w-55 rounded-md bg-secondary" />
              <div className="h-14 w-55 rounded-md bg-secondary" />
            </div>
            <div className="mb-3 h-6 w-40 rounded-md bg-secondary" />
            <div className="grid grid-cols-2 gap-3 wide:grid-cols-4">
              <div className="h-36 rounded-xl border border-border bg-card" />
              <div className="h-36 rounded-xl border border-border bg-card" />
              <div className="h-36 rounded-xl border border-border bg-card" />
              <div className="h-36 rounded-xl border border-border bg-card" />
            </div>
            <div className="mt-8 h-80 rounded-xl border border-border bg-card" />
          </div>
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
