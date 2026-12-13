import { queryOptions } from "@tanstack/react-query";
import { getMe, getNetwork } from "./network.functions";

export const networkQuery = queryOptions({ queryKey: ["network"], queryFn: () => getNetwork() });
export const meQuery = queryOptions({ queryKey: ["me"], queryFn: () => getMe() });
import { getZabbixStatus } from "./network.functions";
export const zabbixQuery = queryOptions({
  queryKey: ["zabbix"],
  queryFn: () => getZabbixStatus(),
  refetchInterval: 60000,
});
import { getAttenuationStatus, getOutagesStatus } from "./network.functions";
export const attenuationQuery = queryOptions({ queryKey: ["attenuation"], queryFn: () => getAttenuationStatus(), refetchInterval: 60000 });
export const outagesQuery = queryOptions({ queryKey: ["outages"], queryFn: () => getOutagesStatus(), refetchInterval: 60000 });
