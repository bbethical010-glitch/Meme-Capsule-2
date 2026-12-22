# Backend traffic capacity — Before vs. after optimization

After implementing the recommended optimizations, **the existing Cloudflare Free plan could support approximately twice as many daily active users initially**, with a substantially greater improvement in long-term capacity.

The most important improvement would be preventing the backend from progressively exhausting its daily read allowance as historical data accumulates.

I ran additional local SQL simulations using the proposed optimizations while keeping the previous usage patterns and daily limits unchanged.

## 1. Executive summary

Using **50 daily Drive imports, 50 AI evaluations, 150 human votes and 20 swipes per app user** as our reference workload:

| Metric | Before | After optimization |
|---|---:|---:|
| First-day maximum DAU | 108 | **186** |
| Day-three maximum DAU | 87 | **182** |
| Maximum daily swipes on day three | 1,740 | **3,640** |
| Maximum DAU after 90 days of growth | 0 | **165** |
| Daily reads with 87 users on day three | 2.59 million | **1.01 million** |
| Daily writes with 87 users on day three | 99,532 | **57,174** |
| Daily read utilization | 51.89% | **20.28%** |
| Daily write utilization | 99.53% | **57.17%** |
| Additional Cloudflare subscription cost | $0 | **$0** |

The optimized figures are projections based on locally tested SQL alternatives. They assume the optimizations work as intended in production, including the removal of four candidate analytics indexes.

## 2. Daily traffic capacity comparison

The same infrastructure limits apply to both scenarios.

| Resource | Daily allowance |
|---|---:|
| D1 reads | 5,000,000 |
| D1 writes | 100,000 |
| Workers requests | 100,000 |
| KV reads | 100,000 |
| KV writes | 1,000 |
| Database storage | 500 MB per database |

Sources include [Cloudflare D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [KV limits](https://developers.cloudflare.com/kv/platform/limits/).

### Maximum daily active users after three days of activity

| Daily Drive imports | AI evaluations | Human votes | Before | After | Improvement |
|---:|---:|---:|---:|---:|---:|
| 10 | 10 | 30 | 95 | **194** | 104% |
| 30 | 30 | 90 | 91 | **188** | 107% |
| 50 | 50 | 150 | 87 | **182** | 109% |
| 100 | 100 | 300 | 78 | **168** | 115% |

These are D1 capacity ceilings. The 100-import scenario also depends on successfully reducing KV invalidations.

### Visual comparison

Each block represents approximately 10 daily active users.

```text
10 daily imports
Before  ██████████            95
After   ███████████████████  194

30 daily imports
Before  █████████             91
After   ███████████████████  188

50 daily imports
Before  █████████             87
After   ██████████████████   182

100 daily imports
Before  ████████              78
After   █████████████████    168
```

## 3. Traffic capacity by user behaviour

Keeping ingestion fixed at 50 memes daily, with AI evaluation and all three human judges participating:

| User type | Daily swipes | Analytics events per user | Before | After |
|---|---:|---:|---:|---:|
| Light user | 10 | 25 | 154 DAU | **320 DAU** |
| Regular user | 20 | 45 | 87 DAU | **182 DAU** |
| Heavy user | 50 | 105 | 38 DAU | **80 DAU** |

These figures assume one session per user daily, analytics consent enabled and approximately the same API request and event batching behaviour as the previous simulation.

A user opening the app multiple times daily would consume additional resources.

## 4. Where will the savings come from?

### A. Android analytics ingestion

This is the biggest opportunity for increasing user capacity.

The current raw analytics table contains 11 indexes. Every incoming analytics event requires maintaining several database records and indexes.

I tested a reduced-index configuration that removes four timestamp-based composite indexes while retaining the primary timestamp, event deduplication, user and receipt-time indexes.

| Metric | Before | After |
|---|---:|---:|
| Raw analytics indexes | 11 | 7 |
| Raw event insertion writes | 13 | 9 |
| Ingestion writes per regular user | 619 | 439 |
| Daily ingestion writes for 87 users | 53,853 | 38,193 |
| **Daily writes saved** | | **15,660** |

The four candidate indexes require regression testing against reporting and analytics queries before removal. Their removal is included in the higher-capacity projection.

### B. Analytics background processing

Currently, the analytics worker repeatedly updates historical records, including records whose values have not changed.

The optimized simulation uses conditional updates, avoids unnecessary replacements and prevents unchanged summary records from generating additional writes.

| Operation | Before | After | Daily savings |
|---|---:|---:|---:|
| Legacy analytics and scheduled maintenance writes | 21,604 | 11,244 | 10,360 |
| Android summary writes | 17,382 | 744 | 16,638 |
| **Combined** | **38,986** | **11,988** | **26,998** |

This alone recovers approximately **27% of the entire daily D1 write allowance** under the reference workload.

### C. Drive ingestion and duplicate detection

The current backend repeatedly searches the meme catalog and ingestion history when processing new files.

The optimized test uses indexed filename-prefix and checksum lookups, along with targeted consensus queries.

| 50 imports and associated decisions | Before | After |
|---|---:|---:|
| Daily reads on day three | 846,305 | 24,975 |
| Daily reads after 90 days of growth | 2,848,305 | 24,975 |
| Daily writes | 6,013 | 6,313 |

The additional indexes introduce approximately 300 more writes daily for this workload, in exchange for substantial read savings.

**After 90 days of growth, the modeled read reduction for this workflow is approximately 99.1%.**

### D. Curation maintenance

The existing hourly maintenance process repeatedly scans historic votes, including votes associated with already settled memes.

The optimized simulation restricts aggregation to relevant archive candidates and shares the vote calculation between settlement checks.

| Metric | Before | After |
|---|---:|---:|
| Hourly maintenance reads on day three | 17,806 | 7,055 |
| Daily maintenance reads on day three | 427,344 | 169,320 |
| Daily maintenance reads after 90 days | 2,011,344 | 169,320 |
| Long-term read reduction | | **91.6%** |

The projected workflow preserves three-human-judge consensus and advisory-only AI evaluation.

### E. Android analytics expiry

This is the most important optimization for long-term sustainability.

The existing cleanup process can scan the entire analytics history every 30 minutes to determine whether any records need deletion.

Using the existing timestamp index and ordering cleanup by event time substantially reduces that work.

| Retained events | Before — daily reads | After — daily reads |
|---:|---:|---:|
| 10,000 | 480,048 | 96 |
| 50,000 | 2,400,048 | 96 |
| 90,000 | 4,320,048 | 96 |
| 100,000 | 4,800,048 | 96 |

These figures represent days when no events qualify for deletion. Actual expired records still consume reads and writes during removal.

## 5. Complete daily consumption at the same traffic

Let's compare both systems with exactly the same workload.

- 87 daily active users
- 1,740 daily swipes
- 3,915 Android analytics events
- 50 Drive uploads
- 50 AI evaluations
- 150 human votes
- All existing scheduled workers

### D1 writes

| Feature | Before | After |
|---|---:|---:|
| Scheduled legacy analytics and maintenance | 21,604 | 11,244 |
| Drive ingestion and curation | 6,013 | 6,313 |
| Android event ingestion | 53,853 | 38,193 |
| Android summary calculation | 17,382 | 744 |
| Live analytics cleanup | 680 | 680 |
| **Total** | **99,532** | **57,174** |
| **Remaining allowance** | **468** | **42,826** |

### D1 reads

| Feature | Before | After |
|---|---:|---:|
| Drive, curation and scheduled processing | 1,367,327 | 287,973 |
| Android summary calculation | 707,032 | 706,890 |
| Android expiry | 500,703 | 96 |
| Event ingestion and live cleanup | 6,827 | 6,827 |
| Meme delivery | 12,450 | 12,450 |
| **Total** | **2,594,339** | **1,014,236** |
| **Remaining allowance** | **2,405,661** | **3,985,764** |

### Daily resource utilization

```text
D1 READS

Before  ██████████░░░░░░░░░░  51.89%
After   ████░░░░░░░░░░░░░░░░  20.28%

D1 WRITES

Before  ████████████████████  99.53%
After   ███████████░░░░░░░░░  57.17%
```

At identical traffic, the optimized model saves approximately **61% of reads and 43% of writes**.

## 6. Long-term capacity after 90 days

This is where the difference becomes considerably more significant.

The simulation accounts for continued Drive imports, accumulated curation votes, 90-day analytics retention and removal of expired analytics events.

| Daily imports | Additional memes | Additional human votes | Before maximum DAU | After maximum DAU |
|---:|---:|---:|---:|---:|
| 10 | 900 | 2,700 | 19 | **176** |
| 30 | 2,700 | 8,100 | 11 | **170** |
| 50 | 4,500 | 13,500 | 0 | **165** |
| 100 | 9,000 | 27,000 | 0 | **152** |

A zero in the current system means the modeled internal workload already consumes the available read allowance before accommodating app users.

### Reference scenario at 165 daily active users

With the optimized backend, 50 daily Drive imports and 90 days of accumulated activity:

| Metric | Projected usage | Limit utilization |
|---|---:|---:|
| Daily active users | 165 | — |
| Daily swipes | 3,300 | — |
| Daily Android events | 7,425 | — |
| Retained Android events | 668,250 | — |
| Daily D1 reads | 1,748,404 | 34.97% |
| Daily D1 writes | 99,598 | 99.60% |
| Estimated database storage | ~422 MB | ~84% |

The storage estimate uses a synthetic SQLite database with representative event field lengths and projected corpus growth. Production payload sizes and fragmentation could change it substantially.

At this scale, **D1 writes remain the first limiting resource**, followed by database storage.

## 7. What if we keep all existing analytics indexes?

Because removing indexes can affect other query performance, I also tested a more conservative optimization strategy.

| Capacity with 50 daily imports | Current backend | Optimized, existing indexes retained | Optimized, four indexes removed |
|---|---:|---:|---:|
| Day-three maximum DAU | 87 | **130** | **182** |
| Day-90 maximum DAU | 0 | **121** | **165** |

This gives us a more defensible planning range.

- **Conservative optimized capacity:** approximately 120–130 regular daily users.
- **Fully optimized projected capacity:** approximately 165–182 regular daily users.

The second scenario requires validating that the four candidate indexes can be removed without introducing expensive regressions elsewhere.

## 8. Can we support 500 or 1,000 daily users?

With the same analytics collection behaviour, the existing Free plan would still be insufficient.

Keeping 50 daily imports and the optimized 90-day workload:

| Daily active users | Estimated daily writes | Free write allowance used |
|---:|---:|---:|
| 50 | 43,018 | 43% |
| 100 | 67,618 | 68% |
| 125 | 79,918 | 80% |
| 150 | 92,218 | 92% |
| 165 | 99,598 | 99.6% |
| 250 | 141,418 | 141% |
| 500 | 264,418 | 264% |
| 1,000 | 510,418 | 510% |

Supporting 500–1,000 daily users on the same free allowances would require additional architectural changes, particularly around analytics collection, storage and aggregation.

Potential approaches include:

- Aggregating repetitive swipe events on the Android client.
- Storing session-level engagement summaries.
- Moving suitable raw analytics workloads to a dedicated analytics service.
- Archiving older raw events outside D1 while retaining required summaries.
- Reducing unnecessary per-event database operations.

These would go beyond the SQL optimizations modeled above.

## 9. My recommended operating capacity

Although you asked for 100% utilization, I would reserve some capacity for traffic spikes, retries, additional dashboard activity, notification delivery and moderation actions.

| Operating level | Recommended regular DAU | Daily Drive imports |
|---|---:|---:|
| Conservative launch | 75 | 50 |
| Comfortable operation | 100 | 50 |
| Recommended upper target | **125** | **50** |
| Aggressive operation | 150 | 50 |
| Theoretical long-term D1 ceiling | 165 | 50 |
| Theoretical initial D1 ceiling | 182 | 50 |

## Final verdict

| Parameter | Before | After |
|---|---:|---:|
| Maximum regular DAU initially | 87 | **182** |
| Maximum regular DAU after 90 days | 0 | **165** |
| Maximum light-user DAU initially | 154 | **320** |
| Maximum heavy-user DAU initially | 38 | **80** |
| Daily read savings at identical traffic | — | **61%** |
| Daily write savings at identical traffic | — | **43%** |
| Sustainable launch target under modeled assumptions | Limited | **100–125 DAU** |
| Additional Cloudflare subscription cost | $0 | **$0** |

**I recommend completing the optimizations before upgrading Cloudflare.** They should provide enough capacity to launch, collect meaningful usage data and validate the product with an initial audience.

All results are conditional estimates based on local SQL replay, simulated traffic and projected database growth. Live account usage, actual KV consumption, deployment behaviour and production query plans remain unverified. Dashboard activity, exceptional moderation, retries and external automation overhead can reduce these ceilings.

No repository code, production database or deployment settings were changed.
