import { grafanaPeriod } from "./grafana-summary";
import { queryOptions } from "@tanstack/react-query";
import { getGrafanaSummary, getGrafanaHistory } from "./grafana.functions";
export const grafanaSummaryQuery = (minutes = 2880) => queryOptions({ queryKey: ["grafana-summary", minutes], queryFn: () => getGrafanaSummary({ data: { minutes: grafanaPeriod(minutes).minutes } }), staleTime: 30000, refetchInterval: 60000, retry: false });
export const grafanaHistoryQuery = (id: string, minutes = 2880) => queryOptions({ queryKey: ["grafana-history", id, minutes], queryFn: () => getGrafanaHistory({ data: { id, minutes: grafanaPeriod(minutes).minutes } }), enabled: !!id, staleTime: 60000, retry: false });
