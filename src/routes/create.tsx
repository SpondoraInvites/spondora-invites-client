import { createFileRoute, redirect } from "@tanstack/react-router";

import { TEMPLATE_SLUGS } from "@/data/templates";

export const Route = createFileRoute("/create")({
  beforeLoad: ({ location }) => {
    if (location.pathname !== "/create") return;
    throw redirect({ to: "/create/$templateSlug", params: { templateSlug: TEMPLATE_SLUGS[0]! } });
  },
});
