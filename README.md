# @costnative/n8n-nodes-costnative

[n8n](https://n8n.io) nodes for [Costnative](https://costnative.com), the cloud cost management
platform:

- **Costnative Trigger** starts a workflow when something happens in Costnative: a cost alert fires, a
  budget crosses its threshold, an anomaly is detected, a provider connection fails.
- **Costnative** reads costs, cost reports, budgets, cost alerts, anomalies, provider connections
  and workspaces from the Costnative Public API.

The package has no runtime dependencies. It is MIT licensed.

Guide: <https://docs.costnative.com/developers/n8n>.

## Install

In n8n, open **Instance settings**, **Community nodes**, and select **Install**. Under **Enter npm package
name** enter `@costnative/n8n-nodes-costnative`, check **I understand the risks of installing unverified code from a public source.**, and select **Install**.
On a self-hosted instance you can instead install it into n8n's custom nodes folder:

```bash
mkdir -p ~/.n8n/nodes
cd ~/.n8n/nodes
npm install @costnative/n8n-nodes-costnative
```

Then restart n8n. See n8n's
[community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation-and-management)
for queue mode and Docker.

## Credential

Both nodes use one **Costnative API** credential:

| Field | Meaning |
|---|---|
| **API Token** | A Costnative API token, created in Costnative under **Settings**, **API tokens**. Organization tokens start with `cf_org_`, workspace tokens with `cf_ws_`. |
| **Base URL** | The API to call: `https://api.costnative.com` unless Costnative gave you another. It must use https; plain http is accepted only for `localhost`. With any other address the nodes refuse to run and the token is not sent, so the credential test fails. |

n8n tests the credential by listing workspaces, so the token needs **View workspaces**
(`viewWorkspace`) for the test to pass.

Give the token only what the workflow needs:

- For the **Costnative** node, the **Read only** preset covers every operation. An operation the
  token cannot perform fails with `403` and names the missing capability.
- For the **Costnative Trigger**, an **organization** token that can create, view, update and delete
  notification channels (`createNotificationChannel`, `viewUsers`, `updateNotificationChannel` and
  `deleteNotificationChannel`, in the **Users, teams and channels** group), because the trigger
  registers its own webhook channel.

The [authentication guide](https://docs.costnative.com/api/authentication) explains tokens and
capabilities.

## Quick start

Copy this workflow, paste it into an empty canvas in n8n, choose your credential in the **Cost summary** node
and select **Execute workflow**. It answers the total of the last 30 days, its change and the top services:

```json
{
  "nodes": [
    {
      "name": "Start",
      "type": "n8n-nodes-base.manualTrigger",
      "typeVersion": 1,
      "position": [0, 0],
      "parameters": {}
    },
    {
      "name": "Cost summary",
      "type": "@costnative/n8n-nodes-costnative.costnative",
      "typeVersion": 1,
      "position": [220, 0],
      "parameters": { "resource": "cost", "operation": "getSummary", "dateRange": "last30Days" }
    }
  ],
  "connections": {
    "Start": { "main": [[{ "node": "Cost summary", "type": "main", "index": 0 }]] }
  }
}
```

## Names

A name comes from the operation's address in the [API reference](https://docs.costnative.com/api), so one you
know gives you the others. `GET /v1/costs/summary`, the operation `GetCostSummary`, is:

- Go: `client.GetCostSummary`, the operation itself
- Python, TypeScript: `client.costs.get_summary`, `client.costs.getSummary`, the address's first word, then the rest
- MCP tool: `get_cost_summary`, the operation in snake case
- Command: `costnative cost get-summary`, the Python name in the singular, with hyphens
- Terraform: `costnative_cost_summary`, the operation without its verb

`GET /v1/costs`, the cost by service, region or tag, is `QueryCosts`: `costs.query`, `query_costs`, `cost query`,
`costnative_costs`.

In this node: `cost`, `getSummary`, the TypeScript name in the singular, shown as **Cost** and **Get Summary**. A
list is **Get Many**, as n8n names it.

## Costnative

Every operation reads; none changes anything in Costnative. Listing operations follow the API's
pages for you: turn on **Return All** for every result, or set **Limit**.

| Resource | Operations | API |
|---|---|---|
| Anomaly | Get Many, filtered by workspace, connections, severities, statuses or date range | `GET /v1/anomalies` |
| Budget | Get, Get Many (optionally for one workspace) | `GET /v1/budgets` |
| Connection | Get, Get Many (optionally by categories): the cloud accounts and services you connected | `GET /v1/connections` |
| Cost | Get Summary: the total, the change and the top services over a date range | `GET /v1/costs/summary` |
| Cost | Query: cost rows over a date range, by hour, day, week, month, quarter or cumulative, grouped by up to four dimensions | `GET /v1/costs` |
| Cost Alert | Get, Get Many, List Firings (the times an alert fired) of a workspace | `GET /v1/cost-alerts` |
| Cost Report | Get, Get Many, Get Data (the summary, series and breakdown the report shows) of a workspace | `GET /v1/cost-reports` |
| Workspace | Get, Get Many | `GET /v1/workspaces` |

Pick a budget, connection, cost alert, cost report or workspace **From List**, which you can search by
name, **By URL** with the address of its page in Costnative, or **By ID**. Costnative lists cost alerts
and cost reports one workspace at a time, so choose the **Workspace** above the list first.

Both cost operations read a **Date Range**, such as **Last Month**. Choose **Custom** to give a **Start
Date** and an **End Date** instead. Dates are calendar days: a date picker value or an expression such
as `{{ $today.minus(30, 'days') }}` is read as its `YYYY-MM-DD` day. **Group By** and **Connection
IDs** take comma-separated values, for example `serviceName,tag:team`.

Each object or row is one output item. **Simplify**, which is on in a new node, keeps the fields most
workflows need, at most ten of each object. Turn it off for the whole object, exactly as the
[API reference](https://docs.costnative.com/api) describes it. The two cost operations and a cost
report's **Get Data** always answer everything. Amounts are decimal strings in the item's `currency`.

## Costnative Trigger

Choose the **Events** that should start the workflow. When you publish the workflow, or listen for
a test event, the trigger creates a webhook notification channel in Costnative named
`n8n: <workflow name>`, pointed at the workflow's webhook URL and subscribed to those events, and
keeps the channel's signing secret in the workflow.

The channel stays the same when you publish the workflow again, rename the trigger, choose other events
or move n8n to another address: the trigger updates it. So an alert, a budget or a workspace that names
the channel keeps reaching the workflow. The trigger makes a new channel only when the old one was
deleted or disabled in Costnative or its signing secret was lost. Name the new one in your alerts and
budgets then.

Deactivating the workflow keeps the channel too, and unsubscribes it from every event. While the
workflow is off, Costnative still sends the channel Credits Running Out, Connection Out of Date and the messages of
everything that names it. n8n does not take them, so after a day Costnative shows the channel as
failing. If the workflow is gone for good, delete its channel in Costnative as well. A test listen in
the editor makes a channel of its own and deletes it when the listening ends.

> [!IMPORTANT]
> Costnative delivers only to a public `https` address. An n8n instance on `localhost`, a private
> network address or plain `http` cannot receive events: set n8n's `N8N_WEBHOOK_URL`, before n8n 2.30
> `WEBHOOK_URL`, to its public https address, for example behind a reverse proxy or a tunnel.

| Event | Starts the workflow when |
|---|---|
| Cost Alert (`cost_alert`) | A cost alert fires, whatever its type. |
| Cost Alert Back to Normal (`cost_alert_recovered`) | A cost alert, or some of its groups, is back within its threshold, and the alert has **Tell me when it is back** on. |
| Budget Threshold (`budget_alert`) | A budget or one of its lines crosses a threshold. When one check crosses several thresholds of a budget, only the highest starts the workflow. |
| Anomaly (`anomaly`) | A cost anomaly is detected, at or above the severity its workspace is notified from. |
| Commitment Ending (`commitment_expiry`) | A commitment enters a workspace's lead time, and once more 7 days before it ends if the first came more than 14 days ahead. |
| Credits Running Out (`credit_runway`) | A provider connection's credits run out, or one of its credit grants expires with credit left, within 30 days. |
| Connection Out of Date (`connection_stale`) | A provider connection's data falls behind its schedule, or a Kubernetes cluster's agent stops reporting. |
| Anomaly Status (`anomaly_status`) | A cost anomaly is acknowledged, archived, ignored or reopened, by a person or by Costnative archiving it. |
| Connection Health (`connection_health`) | A provider connection's health changes, its last sync turns from success to failure or back, or it is disabled or enabled again. |
| Connection Imported (`connection_imported`) | A new provider connection's first import finishes: every month its first collection queued has been imported. Sent once per connection. |
| Finding Status (`savings_finding_status`) | A savings finding is accepted, implemented, verified, declined, withdrawn or reopened. |
| Tracked Spend Above the Plan (`tracked_spend_above_plan`) | A completed month's tracked spend is above the plan, or a second such month schedules the move to a larger plan or, on Free, pauses collection. |
| Subscription Status (`subscription_status`) | The subscription's plan or status changes. |

An alert, a budget or a workspace in Costnative can also name the trigger's channel. An event sent that
way that is not selected here does not start the workflow, and n8n logs a warning that names it.
Costnative sends Credits Running Out and Connection Out of Date to every webhook channel, so the warning appears for
them too until you select them.

### What the workflow receives

One item: the body Costnative sent, as it was signed:

```json
{
  "type": "savings_finding_status",
  "schemaVersion": 1,
  "subject": "Finding accepted: Rightsize the build agents",
  "content": "Rightsize the build agents was accepted.",
  "htmlContent": "<p>Rightsize the build agents was accepted.</p>",
  "timestamp": "2026-10-19T08:00:00.0000000Z",
  "notificationChannelId": "app_Xk2pQ9vLr4mN8tY1wZ3aBc",
  "deliveryId": "delivery-0192a3b4c5d67e8f9a0b1c2d3e4f5a6b",
  "eventId": "evt_fioMX0Gdg0um4nHE2LMPlQ",
  "occurredAt": "2026-10-19T07:59:58.1234560Z",
  "isTest": false,
  "data": {
    "savingsFindingId": "sav_Rk7mV2pQx9LnT4wY8cZ1aB",
    "workspaceId": "wsp_Hq3nB8xLm2vK9tR4yP7cWd",
    "title": "Rightsize the build agents",
    "status": "accepted",
    "previousStatus": "open",
    "estimatedMonthlySaving": "120.50000000",
    "currency": "EUR",
    "changedAt": "2026-10-19T07:59:58Z",
    "resourceId": "i-0abc123def4567890",
    "accountId": "111122223333",
    "region": "eu-central-1",
    "type": "rightsizing",
    "recommendationType": "rightsize",
    "provider": "aws",
    "ownerName": "Platform",
    "ownerSegmentName": "Shop"
  },
  "links": {
    "console": "https://app.costnative.com/savings?ws=wsp_Hq3nB8xLm2vK9tR4yP7cWd",
    "api": "https://api.costnative.com/v1/savings-findings/sav_Rk7mV2pQx9LnT4wY8cZ1aB"
  }
}
```

Costnative retries a delivery that failed, so a workflow can start twice for one change.
`deliveryId` is the same on every attempt at one delivery, so drop an item whose `deliveryId` the
workflow already handled. It is `null` for a channel test, which has none.
`eventId` is the same in every delivery of one change, to any webhook, so a workflow two webhooks
reach can handle the change once; it is `null` for a test send.
`occurredAt` is when the change happened, the same on every attempt, so order changes by it rather
than by `timestamp`. `isTest` is `true` for a test send, such as the channel test, which no change
caused: filter on it before acting.

Branch on `type`, and read ids and figures from `data` rather than from the text in
`subject` and `content`, whose wording can change. `links.console` opens the event in the
Costnative console, and `links.api` is the Public API route that reads its object, `null` where
none does. `timestamp` is when this attempt was sent, in UTC. Ids are the ones the Public API uses,
instants are UTC, and the enumerated values below are spelled as shown:

| Event | Fields of `data` |
|---|---|
| `cost_alert` | `costAlertId`, `costAlertName`, `workspaceId`, `costAlertFiringId`, `type` (`cost`, `tagCoverage` or `anomaly`), `threshold` (one of its `amount`, `percent` and `percentagePoints` has a value), `actualValue`, `currency`, `severity`, `firedAt`, `groups`, and [more](https://docs.costnative.com/api/webhooks#event-data) |
| `cost_alert_recovered` | `costAlertId`, `costAlertName`, `workspaceId`, `costAlertFiringId` (of the `cost_alert` that is over), `type`, `threshold`, `actualValue`, `peakValue`, `currency`, `severity`, `firedAt`, `resolvedAt`, `groups`, and [more](https://docs.costnative.com/api/webhooks#event-data) |
| `budget_alert` | `budgetId`, `budgetName`, `workspaceId`, `thresholdPercent`, `budgetAmount`, `currentSpend`, `usedPercent`, `currency`, `measure`, `basis`, `periodStartDate`, `periodEndDate`, `firedAt`, and [more](https://docs.costnative.com/api/webhooks#event-data) |
| `anomaly` | `anomalyId`, `workspaceId`, `type`, `severity`, `serviceName`, `region`, `anomalyDate`, `expectedCost`, `actualCost`, `deviationPercent`, `currency`, `description`, `detectedAt`, and [more](https://docs.costnative.com/api/webhooks#event-data) |
| `commitment_expiry` | `commitmentId`, `type`, `description`, `accountId`, `accountName`, `region`, `connectionId`, `connectionName`, `workspaceId`, `endsAt`, `daysUntilExpiry`, `remainingAmount`, `currency`, `utilizationPercent` |
| `credit_runway` | `connectionId`, `connectionName`, `creditGrantId`, `creditGrantName`, `notice`, `date`, `amount`, `currency` |
| `connection_stale` | `connectionId`, `connectionName`, `dataThroughDate`, `daysOverdue`, `noticeNumber`, `lastSyncStatus`, `lastSyncFailureReason`, `lastSyncErrorMessage`, `lastReportAt` |
| `anomaly_status` | `anomalyId`, `workspaceId`, `status` and `previousStatus` (`open`, `acknowledged`, `archived` or `ignored`), `statusReason` (`expired`, `restated` or `ended` when Costnative archived it, otherwise `null`), `changedAt` |
| `connection_imported` | `connectionId`, `provider`, `connectionName`, `firstMonth` and `lastMonth` (`YYYY-MM`, the first and last month with imported cost, or `null` when the import found none), `recordCount` (the number of cost records imported, `0` when none), `dataThroughDate` (`YYYY-MM-DD`, the last day the imported data covers, or `null` when none), `isDetailPending` (`true` when an AWS period was read from Cost Explorer, so resource and tag detail follows with the AWS export within 24 to 72 hours), `importedAt` |
| `connection_health` | `connectionId`, `provider`, `connectionName`, `credentialStatus` and `previousCredentialStatus` (`unchecked`, `working`, `degraded` or `failed`), `lastSyncStatus` and `previousSyncStatus` (`completed`, `partiallyCompleted`, `failed`, or `null` before the first sync), `lastSyncFailureReason` and `previousSyncFailureReason` (`throttled`, `quotaExceeded`, `restatementRefused`, `collectionStopped` or `processingFailed`, otherwise `null`), `isDisabled`, `lastSyncErrorMessage`, `credentialErrorMessage`, `changedAt` |
| `savings_finding_status` | `savingsFindingId`, `workspaceId`, `title`, `status` and `previousStatus` (`open`, `accepted`, `implemented`, `verified`, `declined` or `withdrawn`), `estimatedMonthlySaving`, `currency`, `changedAt`, `ownerName`, and what a generated savings finding names, `null` otherwise: `resourceId`, `accountId`, `region`, `provider`, `type` (`rightsizing` for example), `recommendationType` and `ownerSegmentName` (the segment that pays) |
| `tracked_spend_above_plan` | `step` (`firstMonthAbove`, `upgradeScheduled`, `salesReferral` or `collectionPaused`), `month` (`YYYY-MM`), `trackedSpend`, `currency`, `planCode`, `spendPlanCode`, `effectiveDate` (`YYYY-MM-DD`, or `null`) |
| `subscription_status` | `planCode`, `previousPlanCode`, `status`, `previousStatus`, `changedAt` |

A new field can appear in `data` without notice, and `schemaVersion` rises only when a field
changes meaning or goes away. Costnative's
[webhook reference](https://docs.costnative.com/api/webhooks) describes the delivery in full.

### Signature verification

Costnative signs every delivery the [Standard Webhooks](https://www.standardwebhooks.com/) way:
`webhook-signature` holds the HMAC-SHA256 of `webhook-id`, `webhook-timestamp` and the raw request
body, keyed with the channel's signing secret. The trigger recomputes it over the bytes n8n
received, before parsing them, and compares the two in constant time:

- A delivery with a missing, malformed or wrong signature is answered `401` and does not start the
  workflow. So is any delivery while the trigger holds no signing secret.
- A correctly signed delivery whose `webhook-timestamp` or `timestamp` is more than 5 minutes before or after the n8n
  host's clock, or is missing or not an ISO 8601 instant with its time zone, is answered `401` too.
  The signature covers both, so a recorded delivery cannot be replayed later; a retry
  carries a new timestamp. Keep the host's clock synchronised.
- A correctly signed delivery of an event you did not choose is answered `200` and does not start
  the workflow.
- A correctly signed delivery of a chosen event is answered `200` and starts the workflow.

The signing secret is generated by Costnative when the trigger creates the channel and is returned
only once, so it is kept in the workflow's static data and never shown in the node. If it is lost, the
next activation replaces the channel with a new one.

## Development

```bash
npm ci
npm run lint
npm run build
npm test
```

`npm run dev` starts a local n8n with the nodes loaded. Releases are published to npm from the
`release` workflow when a `vX.Y.Z` tag is pushed, with an npm provenance statement.

## Versions

Versions are `v0.1.N`, and each release raises the last number. Where a release asks you to change something,
that line of its [release notes](https://github.com/costnative/n8n-nodes-costnative/releases) starts with `Breaking:`.

## Support

Questions, bugs, ideas and vulnerabilities all go to <https://costnative.com/contact>. Name the version you
use and the message you saw, and leave out tokens. [SECURITY.md](https://github.com/costnative/n8n-nodes-costnative/blob/main/SECURITY.md)
says what else a vulnerability report needs.

## Documentation for AI agents

The documentation is Markdown too. The guide to this package is
<https://docs.costnative.com/developers/n8n.md>, and <https://docs.costnative.com/llms.txt> is where an
agent starts. Every guide is Markdown at its address with `.md` at the end, and
<https://docs.costnative.com/llms-full.txt> holds them all in one file to search.

## License

MIT, see [LICENSE](LICENSE).
