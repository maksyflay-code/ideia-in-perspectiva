import { createFileRoute, redirect } from "@tanstack/react-router";
import { meQuery, networkQuery } from "@/lib/network.queries";
import MapPage from "@/components/MapPage";

export const Route = createFileRoute("/rota")({
  head: () => ({
    meta: [
      { title: "Rede IVI Telecom · Rota DWDM" },
      { name: "description", content: "Switches por onde passa o DWDM, com alerta de atenuação óptica." },
      { property: "og:title", content: "Rede IVI Telecom · Rota DWDM" },
      { property: "og:description", content: "Switches por onde passa o DWDM, com alerta de atenuação óptica." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.fetchQuery(meQuery);
    if (!me.viewer) throw redirect({ to: "/login" });
  },
  loader: ({ context }) => context.queryClient.ensureQueryData(networkQuery),
  component: () => <MapPage kind="rota" />,
});
