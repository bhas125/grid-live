import { lazy, Suspense, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { GridApp } from "@/components/grid-app";
import { releaseStaleWorker } from "@/lib/crime-snap";
import { isRaceHost } from "@/lib/race-host";

const RacePage = lazy(() => import("@/components/race-app").then((mod) => ({ default: mod.RacePage })));

const readForwardedHost = createServerFn({ method: "GET" }).handler(async () => {
  const { getRequestHeader, getRequestHost } = await import("@tanstack/react-start/server");
  const forwarded = getRequestHeader("x-forwarded-host");
  if (forwarded) return forwarded;
  return getRequestHost({ xForwardedHost: true });
});

export const Route = createFileRoute("/")({
  loader: async () => {
    try {
      const host = typeof window !== "undefined" ? window.location.host : await readForwardedHost();
      return { race: isRaceHost(host) };
    } catch {
      return { race: false };
    }
  },
  head: ({ loaderData }) =>
    loaderData?.race
      ? {
          meta: [
            { title: "Race" },
            { name: "description", content: "Tennessee ZIP race and live killings and shootings." },
            { name: "apple-mobile-web-app-title", content: "Race" },
          ],
        }
      : {},
  component: Home,
});

function Home() {
  const { race } = Route.useLoaderData();
  if (race) {
    return (
      <Suspense fallback={<div className="fixed inset-0 bg-bg" />}>
        <RacePage />
      </Suspense>
    );
  }
  return <GridHome />;
}

function GridHome() {
  useEffect(() => {
    try {
      localStorage.removeItem("grid-gate");
      sessionStorage.removeItem("grid-gate");
      localStorage.removeItem("bh_ok");
      sessionStorage.removeItem("bh_ok");
    } catch {
      /* ignore */
    }
    void releaseStaleWorker()
      .then((reload) => {
        if (reload) window.location.reload();
      })
      .catch(() => undefined);
  }, []);
  return <GridApp />;
}
