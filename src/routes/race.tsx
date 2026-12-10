import { createFileRoute } from "@tanstack/react-router";
import { RacePage } from "@/components/race-app";

export const Route = createFileRoute("/race")({
  head: () => ({
    meta: [
      { title: "Race" },
      { name: "description", content: "Tennessee ZIP race and live killings and shootings." },
      { name: "apple-mobile-web-app-title", content: "Race" },
      { name: "theme-color", content: "#020308" },
    ],
  }),
  component: RaceRoute,
});

function RaceRoute() {
  return <RacePage />;
}
