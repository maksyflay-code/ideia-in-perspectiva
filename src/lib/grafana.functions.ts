import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
export const getGrafanaSummary = createServerFn({ method: "GET" }).handler(async () => {
  await (await import("@/server/auth.server")).requireViewer();
  return (await import("@/server/grafana-summary.server")).readGrafanaSummary();
});
export const getGrafanaHistory = createServerFn({ method: "GET" })
  .inputValidator(z.object({ id: z.string().regex(/^\d+$/).max(10) }))
  .handler(async ({ data }) => {
    await (await import("@/server/auth.server")).requireViewer();
    return (await import("@/server/grafana-summary.server")).readGrafanaHistory(data.id);
  });
