import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
const periodSchema = z.union([z.literal(2880), z.literal(1440), z.literal(720), z.literal(360), z.literal(60), z.literal(30)]).default(2880);
export const getSpanAttenuation = createServerFn({ method: "GET" })
  .inputValidator(z.object({ linkIds: z.array(z.number().int().positive()).min(1).max(80), minutes: periodSchema }))
  .handler(async ({ data }) => {
    await (await import("@/server/auth.server")).requireViewer();
    const { getDb } = await import("@/server/db.server");
    return (await import("@/server/span-attenuation.server")).readSpanAttenuation(await getDb(), data.linkIds, data.minutes);
  });
