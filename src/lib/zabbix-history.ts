/** Public frontend address only: never expose URL credentials or API query parameters. */
export function zabbixFrontendUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    url.pathname = url.pathname.replace(/\/api_jsonrpc\.php\/?$/, "").replace(/\/+$/, "") + "/";
    return url.toString();
  } catch { return null; }
}

/** Open this port's optical item, never the operational alarm or a neighbouring port. */
export function zabbixRxHistoryUrl(base: string | undefined, itemId: string): string | null {
  const frontend = base ? zabbixFrontendUrl(base) : null;
  if (!frontend || !/^\d+$/.test(itemId)) return null;
  const url = new URL("history.php", frontend);
  url.searchParams.set("action", "showgraph");
  url.searchParams.set("itemids[]", itemId);
  url.searchParams.set("from", "now-2d");
  url.searchParams.set("to", "now");
  return url.toString();
}
