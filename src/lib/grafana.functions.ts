import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
const periodSchema = z.union([z.literal(2880), z.literal(1440), z.literal(720), z.literal(360), z.literal(60), z.literal(30)]).default(2880);
export const getGrafanaSummary = createServerFn({ method: "GET" }).inputValidator(z.object({ minutes: periodSchema }).default({})).handler(async ({ data }) => {
  await (await import("@/server/auth.server")).requireViewer();
  return (await import("@/server/grafana-summary.server")).readGrafanaSummary(data.minutes);
});
export const getGrafanaHistory = createServerFn({ method: "GET" })
  .inputValidator(z.object({ id: z.string().regex(/^\d+$/).max(10), minutes: periodSchema }))
  .handler(async ({ data }) => {
    await (await import("@/server/auth.server")).requireViewer();
    return (await import("@/server/grafana-summary.server")).readGrafanaHistory(data.id, data.minutes);
  });
