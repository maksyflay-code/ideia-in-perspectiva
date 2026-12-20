## Traffic metrics
- Keep traffic discovery and history on the read-only Zabbix connection, independent from map status polling, to avoid changing operational alarms.
- Persist only admin-confirmed port selections in local SQLite; separate external and customer totals and never auto-classify interfaces, because names do not prove boundaries or LAG membership.
- Treat incomplete or stale traffic as unavailable, not zero, and derive charts from Zabbix history rather than browser-generated samples.
## Grafana summary
- Resumo Grafana resolves the fixed exported optical query definitions against the existing read-only Zabbix connection, with viewer authorization and per-item bounded history; never send Grafana credentials or change map monitoring.
