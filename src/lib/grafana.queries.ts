import { queryOptions } from "@tanstack/react-query";
import { getGrafanaSummary, getGrafanaHistory } from "./grafana.functions";
export const grafanaSummaryQuery = queryOptions({ queryKey: ["grafana-summary"], queryFn: () => getGrafanaSummary(), staleTime: 30000, refetchInterval: 60000, retry: false });
export const grafanaHistoryQuery = (id: string) => queryOptions({ queryKey: ["grafana-history", id], queryFn: () => getGrafanaHistory({ data: { id } }), enabled: !!id, staleTime: 60000, retry: false });
