# Node-RED Influx Universal Connector

**PRD + ADR + TDD — Master Document**

| Field          | Value                                |
| -------------- | ------------------------------------ |
| Version        | 2.0.0                                |
| Status         | Draft — Review Required              |
| Document Types | PRD · ADR · TDD · RFC · API Contract |
| Repository     | `node-red-contrib-influx-universal`  |
| Target Release | v1.0                                 |
| Last Updated   | 2026-06-18                           |

---

## Table of Contents

- [PART 1 — Product Requirements Document (PRD)](#part-1)
- [PART 2 — Architecture Decision Records (ADR)](#part-2)
- [PART 3 — Technical Design Document (TDD)](#part-3)
- [PART 4 — Request for Comments (RFC)](#part-4)
- [PART 5 — Public API Contract](#part-5)
- [PART 6 — Configuration Spec](#part-6)
- [PART 7 — Security Model](#part-7)
- [PART 8 — Rate Limiting](#part-8)
- [PART 9 — Cache Strategy](#part-9)
- [PART 10 — Error Specification](#part-10)
- [PART 11 — Telemetry](#part-11)
- [PART 12 — Benchmark Protocol](#part-12)
- [PART 13 — Test Strategy](#part-13)
- [PART 14 — Operability](#part-14)
- [PART 15 — Observability Contract](#part-15)
- [PART 16 — Development Standard](#part-16)
- [PART 17 — Package Governance](#part-17)
- [PART 18 — Open Source Policy](#part-18)
- [PART 19 — Documentation Standard](#part-19)
- [PART 20 — Future Extensions (Roadmap)](#part-20)
- [PART 21 — Non-Negotiable Rules](#part-21)

---

<a name="part-1"></a>

# PART 1 — PRODUCT REQUIREMENTS DOCUMENT (PRD)

## 1.1 Latar Belakang & Problem Statement

Node-RED digunakan luas di IoT, industri, dan monitoring sistem. InfluxDB adalah time-series database yang paling umum digunakan bersama Node-RED. Namun, node resmi (`node-red-contrib-influxdb`) memiliki sejumlah masalah:

- Tidak mendukung InfluxDB v1, v2, v3 dalam satu package
- Tidak ada batch write yang fleksibel
- Error handling minimal — tidak ada retry, tidak ada structured error output
- Tidak ada health check bawaan
- Konfigurasi tersebar, sulit di-maintain di production
- Tidak ada migration path dari versi lama

> **Problem Statement:** Developer dan engineer yang menggunakan Node-RED + InfluxDB saat ini terpaksa mengelola koneksi secara manual, tidak memiliki mekanisme retry/backoff, dan tidak mendapatkan feedback terstruktur ketika terjadi error — menyebabkan data loss yang tidak terdeteksi.

---

## 1.2 Objective

Membangun Node-RED package yang memenuhi semua kriteria berikut secara **terukur dan verifiable**:

| Kriteria         | Verifiable Requirement                                                   |
| ---------------- | ------------------------------------------------------------------------ |
| Production-ready | Lulus semua benchmark PART 12, zero known critical bug                   |
| Aman             | Credential tidak pernah muncul di log, TLS by option, audit log tersedia |
| Cepat            | Write latency p99 < 50ms (lokal), throughput > 100k point/min            |
| Stabil           | Connection success rate > 99.9% dalam 24-hour test                       |
| Konsisten        | Hasil write identik untuk input identik, tidak ada silent conversion     |
| Reproducible     | Build + test identik di environment berbeda (lihat PART 3.14)            |
| Multi-version    | Support InfluxDB v1, v2, v3 via driver isolation                         |

---

## 1.3 Target User

| Persona           | Deskripsi                      | Kebutuhan Utama                                     |
| ----------------- | ------------------------------ | --------------------------------------------------- |
| **OT Engineer**   | Pakai Node-RED di pabrik/plant | Koneksi stabil, auto-reconnect, minimal konfigurasi |
| **IoT Developer** | Kirim sensor data ke Influx    | Batch write, timestamp handling, error visibility   |
| **DevOps/SRE**    | Monitor sistem + alerting      | Health endpoint, structured logs, observability     |
| **Data Engineer** | Query + transform time-series  | Flux/InfluxQL/v3 SQL support, output fleksibel      |

---

## 1.4 Goals & Non-Goals

### Goals

- Support InfluxDB v1 (InfluxQL), v2 (Flux + HTTP), v3 (Flight SQL / HTTP v3 API)
- Batch write dengan auto-flush dan retry + backoff
- Health Check Node bawaan
- Discovery Node: auto-discover buckets, measurements, tag keys
- Structured error output — selalu ke output port 2
- Zero data loss pada disconnect (queue + restore)
- Migration import dari `node-red-contrib-influxdb` (config lama)
- Observable (metrics, logs, tracing)

### Non-Goals

- Bukan pengganti Grafana / Chronograf (tidak ada visualisasi)
- Bukan ORM / query builder tingkat tinggi
- Tidak menyediakan InfluxDB server — hanya connector
- Tidak ada alerting / notification built-in
- Tidak ada mobile / browser runtime

---

## 1.5 Success Metrics

| Metric                | Target           | Cara Ukur                                                    |
| --------------------- | ---------------- | ------------------------------------------------------------ |
| Connection Success    | > 99.9%          | 24-hour long-run test, count connect/disconnect              |
| Write Success         | > 99.95%         | Integration test, inject 1M points, hitung yang masuk Influx |
| Average Write Latency | < 50ms           | Benchmark PART 12, p99 bukan rata-rata                       |
| Query Latency         | < 500ms          | Benchmark, query 1M rows                                     |
| Startup Time          | < 3 detik        | Timer dari node deploy hingga status `connected`             |
| Memory Usage          | < 250MB          | Ukur setelah 24 jam continuous write, tidak ada leak         |
| Batch Throughput      | ≥ 100k point/min | Benchmark PART 12, dataset: medium                           |
| npm package size      | < 5MB            | `npm pack` + `du -sh`                                        |
| Unit Test Coverage    | ≥ 80% lines      | Jest coverage report di CI                                   |

---

## 1.6 Scope

**IN:**

- ✅ Config Node (`influx-config`)
- ✅ Write Node
- ✅ Query Node
- ✅ Health Node
- ✅ Discovery Node
- ✅ Export / Import Config (migration dari package lama)

**OUT:**

- ❌ Dashboard / Visualization
- ❌ Alerting / Notification
- ❌ InfluxDB server management
- ❌ Support database selain InfluxDB

---

## 1.7 Compatibility

| Component   | Minimum Version | Keterangan              |
| ----------- | --------------- | ----------------------- |
| Node.js     | ≥ 20            | LTS only                |
| Node-RED    | ≥ 4             |                         |
| InfluxDB v1 | ≥ 1.8           | InfluxQL over HTTP      |
| InfluxDB v2 | ≥ 2.0           | Flux + HTTP v2 API      |
| InfluxDB v3 | ≥ 3.0           | Apache Arrow Flight SQL |

---

## 1.8 Configuration Policy

User **wajib** memilih Connection Version: `v1`, `v2`, atau `v3`.

**Tidak ada auto-detect, tidak ada auto-switch.** (→ lihat ADR-001)

---

## 1.9 Data Contract

**Input `msg.payload`** — format yang didukung:

| Format        | Contoh                                           | Keterangan                                  |
| ------------- | ------------------------------------------------ | ------------------------------------------- |
| Object        | `{ measurement, fields, tags, timestamp }`       | Satu point                                  |
| Array         | `[{ ... }, { ... }]`                             | Multiple points, batch                      |
| Line Protocol | `"cpu,host=A value=0.5 1623..."`                 | InfluxDB native format                      |
| Table         | `[{ _time, _measurement, _field, _value, ... }]` | Hasil query Flux dikembalikan sebagai write |
| JSON Stream   | NDJSON: satu JSON object per baris, dipisah `\n` | Untuk streaming large dataset               |

**Validation mode:**

| Mode               | Behavior                                                                   |
| ------------------ | -------------------------------------------------------------------------- |
| `strict` (default) | Field invalid → reject seluruh payload, kirim error ke port 2              |
| `normalize`        | Field invalid → coba konversi otomatis (string → number, dll), log warning |
| `permissive`       | Skip field invalid, tulis yang valid, log warning                          |

---

## 1.10 Migration

Import config dari:

- `node-red-contrib-influxdb` (node resmi lama)

Export format:

- `JSON` — plain
- `YAML`
- `Encrypted JSON` — dengan checksum + schemaVersion

---

## 1.11 UX Requirements

| Fitur             | Behavior                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Dynamic Dropdown  | Bucket / database / measurement di-populate dari Discovery Node                                                                   |
| Inline Validation | Config invalid di-highlight real-time di Node-RED editor, error message muncul di bawah field                                     |
| Test Connection   | Tombol "Test" di config node: sukses → status hijau + latency; gagal → pesan error spesifik                                       |
| Discovery         | Discovery Node auto-fetch: bucket list, measurement list, tag keys, field keys per measurement                                    |
| Export Config     | Export seluruh config node ke file (JSON/YAML/Encrypted)                                                                          |
| Import Config     | Import + validasi schema sebelum apply                                                                                            |
| Secret Management | Credential disimpan via Node-RED credential API (encrypted at rest). Tidak pernah tampil di UI setelah disimpan — diganti `●●●●`. |

---

<a name="part-2"></a>

# PART 2 — ARCHITECTURE DECISION RECORDS (ADR)

---

### ADR-001 — Explicit Version Selection

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |
| Date   | 2026-06-18  |

**Decision:** User memilih versi Influx secara eksplisit. Tidak ada auto-detect.

**Rejected alternatives:**

- Auto-detect via API ping — rejected karena v1/v2/v3 bisa punya endpoint sama tapi behavior berbeda

**Reason:** Reproducible, deterministic, debugging lebih mudah. Auto-detect menyembunyikan konfigurasi nyata.

---

### ADR-002 — Driver Isolation per Version

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:** Setiap versi Influx punya adapter/driver sendiri.

```
src/drivers/
├── v1/    ← InfluxQL over HTTP/UDP
├── v2/    ← Flux + HTTP v2 API (@influxdata/influxdb-client)
└── v3/    ← Apache Arrow Flight SQL + HTTP v3 API
```

**Semua driver implement interface `InfluxDriver` yang sama** (→ lihat TDD PART 3.5).

**Reason:** API v1, v2, v3 berbeda secara fundamental. Satu driver untuk semua = fragile coupling.

---

### ADR-003 — Strict Validation Default

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:** Default mode = `strict`. User bisa override ke `normalize` atau `permissive`.

**Rejected alternatives:**

- Default `permissive` — rejected karena silent data corruption tidak terdeteksi

**Reason:** Menghindari silent corruption. Fail fast = lebih mudah debug.

---

### ADR-004 — Config Node Owns Connection Lifecycle

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:** Config node bertanggung jawab atas:

- Membuka dan menutup koneksi
- Retry dan reconnect
- Health state
- Sharing connection ke Write/Query/Health node yang menggunakannya

**Reason:** Mencegah banyak node membuka koneksi sendiri → mengurangi reconnect overhead, single source of truth.

---

### ADR-005 — Exponential Backoff Retry Strategy

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:** Retry menggunakan exponential backoff dengan jitter.

```
Attempt 1: 1s
Attempt 2: 2s
Attempt 3: 4s
Attempt 4: 8s
...
Max delay: 30s
Max attempts: configurable (default: 5)
```

**Jitter:** ±20% dari delay untuk menghindari thundering herd.

**Rejected:** Fixed interval retry — rejected karena membebani server saat recovery.

---

### ADR-006 — Memory Queue dengan Optional Disk Queue

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:**

- Default: in-memory queue (FIFO, max 10.000 entries)
- Optional: disk queue untuk persistence across restart (future extension)

**Reason:** Memory queue memberikan throughput tinggi tanpa I/O overhead. Disk queue tersedia sebagai opt-in untuk use case yang butuh durability.

**Trade-off:** Memory queue hilang saat restart Node-RED. Didokumentasikan di README.

---

### ADR-007 — Node-RED Credential Storage

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:** Semua credential (token, password, key) disimpan via Node-RED built-in credential API yang melakukan enkripsi at-rest. Tidak pernah disimpan sebagai plaintext di flow JSON.

**Rejected:** OS keychain / external vault — rejected untuk v1 (complexity). Masuk roadmap PART 20.

---

### ADR-008 — Structured JSON Logging

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:** Semua log output dalam format JSON structured (→ lihat PART 15). Level: `info`, `warn`, `error`, `fatal`.

**Rejected:** Plain text log — rejected karena sulit di-parse oleh log aggregator (ELK, Loki, Datadog).

---

### ADR-009 — InfluxDB v3 Client/Query Engine

| Field  | Value       |
| ------ | ----------- |
| Status | ✅ Accepted |

**Decision:** Driver v3 menggunakan **@influxdata/influxdb3-client** (REST-based client) untuk write dan query (SQL syntax). Client ini menggunakan HTTP REST API v3 secara default, sehingga menghindari ketergantungan wajib pada gRPC/Flight SQL native yang sering bermasalah saat kompilasi/instalasi di environment Node-RED (seperti Raspberry Pi).

**Implikasi:**

- Dependency: `@influxdata/influxdb3-client` (yang menggunakan standard fetch/HTTP). `apache-arrow` tetap didukung sebagai opsi jika user memproses format binary record batch, tetapi default query output dikonversi menjadi baris objek JSON standar.
- Query v3 menggunakan SQL syntax, bukan Flux.
- Fleksibilitas deployment: node dapat di-install dengan mudah di semua OS tanpa memerlukan setup toolchain kompilasi C++ untuk gRPC/Flight SQL.

**Rejected:** Mewajibkan gRPC Flight SQL untuk query — rejected karena dependency gRPC native (seperti `@grpc/grpc-js` dengan native bindings) memicu tingginya isu instalasi di berbagai hardware IoT.

---

<a name="part-3"></a>

# PART 3 — TECHNICAL DESIGN DOCUMENT (TDD)

## 3.1 Package Layout

```
node-red-contrib-influx-universal/
├── package.json
├── README.md
├── CHANGELOG.md
├── CONTRIBUTING.md
├── LICENSE
├── SECURITY.md
├── src/
│   ├── nodes/
│   │   ├── config/          ← Config Node
│   │   ├── write/           ← Write Node
│   │   ├── query/           ← Query Node
│   │   ├── health/          ← Health Node
│   │   └── discovery/       ← Discovery Node
│   ├── drivers/
│   │   ├── v1/              ← InfluxDB v1 adapter
│   │   ├── v2/              ← InfluxDB v2 adapter
│   │   └── v3/              ← InfluxDB v3 adapter (Arrow Flight)
│   ├── core/
│   │   ├── ConnectionManager.ts
│   │   ├── WriteService.ts
│   │   ├── QueryService.ts
│   │   └── DiscoveryService.ts
│   ├── validator/
│   │   └── ValidationService.ts
│   ├── queue/
│   │   └── MemoryQueue.ts
│   ├── cache/
│   │   └── LRUCache.ts
│   ├── migration/
│   │   └── MigrationService.ts
│   ├── security/
│   │   └── CredentialManager.ts
│   └── telemetry/
│       └── MetricsCollector.ts
├── test/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── bench/
└── examples/
    ├── v1/
    ├── v2/
    ├── v3/
    ├── batch/
    ├── error-handling/
    ├── docker/
    └── k8s/
```

---

## 3.2 Node Architecture (Data Flow)

```
msg masuk ke Write Node
       │
       ▼
  ValidationService.validate()
       │
  ┌────┴────────┐
  valid?       invalid?
  │             │
  ▼             ▼
MemoryQueue   msg.error → output port 2
  │
  ▼
WriteService.flush()  ← triggered by: batch full | flush interval | manual
  │
  ▼
InfluxDriver.write()
  │
  ├─ success → msg.result → output port 1
  └─ error   → RetryManager
                   │
               retry habis → msg.error → output port 2
```

---

## 3.3 Runtime Components

### ConnectionManager

```typescript
class ConnectionManager {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  health(): Promise<HealthStatus>;
  getDriver(): InfluxDriver;
  getStatus(): ConnectionStatus;
}
```

### WriteService

```typescript
class WriteService {
  write(points: InfluxPoint[]): Promise<void>;
  flush(): Promise<WriteResult>;
  retry(batch: InfluxPoint[], attempt: number): Promise<void>;
}
```

### QueryService

```typescript
class QueryService {
  query(params: QueryParams): Promise<QueryResult>;
  cancel(queryId: string): void;
}
```

### ValidationService

```typescript
class ValidationService {
  validate(payload: unknown, mode: ValidationMode): ValidationResult;
  normalize(payload: unknown): InfluxPoint[];
}
```

### DiscoveryService

```typescript
class DiscoveryService {
  discoverBuckets(): Promise<string[]>;
  discoverMeasurements(bucket: string): Promise<string[]>;
  discoverTagKeys(bucket: string, measurement: string): Promise<string[]>;
  discoverFieldKeys(bucket: string, measurement: string): Promise<FieldKey[]>;
  refresh(): Promise<void>;
}
```

### MigrationService

```typescript
class MigrationService {
  importFromLegacy(config: unknown): MigrationResult;
  exportConfig(format: "json" | "yaml" | "encrypted"): string;
  importConfig(data: string, format: string): ImportResult;
}
```

---

## 3.4 Core Interfaces

```typescript
// Konfigurasi koneksi
interface ConnectionConfig {
  version: 1 | 2 | 3; // required
  url: string; // required, format: "http://host:port"
  auth: {
    type: "token" | "basic" | "none";
    token?: string; // v2, v3
    username?: string; // v1
    password?: string; // v1
    org?: string; // v2, v3
  };
  tls: {
    enabled: boolean; // default: false
    rejectUnauthorized: boolean; // default: true
    ca?: string; // path to CA cert
    cert?: string; // path to client cert
    key?: string; // path to client key
  };
  timeout: number; // ms, default: 5000
  keepAlive: boolean; // default: true
}

// Satu data point
interface InfluxPoint {
  measurement: string; // required
  fields: Record<string, number | string | boolean>; // required, min 1
  tags?: Record<string, string>; // optional
  timestamp?: number | string; // optional, epoch ns atau ISO8601
}

// Output write
interface WriteResult {
  success: boolean;
  written: number;
  duration: number; // ms
  batched: boolean;
}

// Output health
interface HealthStatus {
  healthy: boolean;
  status: "healthy" | "degraded" | "critical" | "offline";
  latency: number; // ms
  version: string;
  uptime: number; // detik
  lastWrite: string | null; // ISO8601
  lastError: string | null;
  queue: { pending: number; failed: number };
  connection: { pool: number; maxPool: number };
}
```

---

## 3.5 Driver Contract

```typescript
interface InfluxDriver {
  connect(config: ConnectionConfig): Promise<void>;
  write(points: InfluxPoint[], options?: WriteOptions): Promise<WriteResult>;
  query(params: QueryParams): Promise<QueryResult>;
  delete(params: DeleteParams): Promise<void>;
  discover(): Promise<DiscoveryResult>;
  health(): Promise<HealthStatus>;
  close(): Promise<void>;
}

// Semua driver (v1, v2, v3) implement interface ini.
// Perbedaan internal (Arrow Flight, InfluxQL, Flux) tersembunyi di dalam driver.
```

---

## 3.6 Queue

```typescript
interface QueueConfig {
  type: "memory"; // v1: memory only
  maxSize: number; // default: 10000 entries
  strategy: "FIFO"; // selalu FIFO
  overflow: "reject" | "drop-oldest"; // default: reject
  entryTtl: number; // ms, default: 60000
}
```

---

## 3.7 Validation Pipeline

```
receive msg
    │
    ▼
type check (object/array/string/stream?)
    │
    ▼
schema validation (measurement exist? fields valid?)
    │
    ▼
normalize (jika mode = normalize)
    │
    ▼
security check (payload size limit, injection pattern)
    │
    ▼
send to driver
```

---

## 3.8 Security Implementation

| Layer              | Implementasi                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| Credential storage | Node-RED credential API (AES-256 encrypted)                                                      |
| Secret masking     | `maskSecret: true` → token/password tidak pernah di-serialize ke JSON, diganti `[MASKED]` di log |
| TLS                | Configurable, `rejectUnauthorized: true` default                                                 |
| Token logging      | Token tidak pernah masuk log field manapun                                                       |
| Query injection    | Parameter binding wajib untuk dynamic value                                                      |

---

## 3.9 Export / Import Format

```json
{
  "version": "2.0.0",
  "schemaVersion": "1",
  "exportedAt": "2026-06-18T00:00:00Z",
  "checksum": "sha256:...",
  "config": {
    "version": 2,
    "url": "http://localhost:8086",
    "auth": { "type": "token", "org": "myorg" }
  }
}
```

Credential tidak disertakan dalam export (security policy).

---

## 3.10 Test Plan

| Layer       | Coverage                  | Tool                    | Keterangan                             |
| ----------- | ------------------------- | ----------------------- | -------------------------------------- |
| Unit        | ≥ 80% lines, ≥ 75% branch | Jest + ts-jest          | Per service/class                      |
| Integration | ≥ 70% lines               | Jest + Testcontainers   | Spin up real Influx v1/v2/v3           |
| E2E         | Critical paths 100%       | Custom Node-RED harness | Full flow test                         |
| Benchmark   | —                         | k6 / custom bench       | Lihat PART 12                          |
| Chaos       | —                         | Manual + script         | disconnect, restart, network partition |
| Mutation    | ≥ 50% score               | Stryker                 | Modul inti saja                        |

---

## 3.11 CI Pipeline

**Trigger:** `push`, `pull_request`, `release`

**Stages:**

```
lint → unit test → integration test → build → benchmark → publish (release only)
```

**CI Gate:**

- Build gagal jika coverage < threshold
- Build gagal jika benchmark regression > 20% dari baseline
- Tidak boleh merge jika ada lint error

---

## 3.12 Release Process

```
alpha → beta → rc → stable
```

| Stage  | Gate                                                |
| ------ | --------------------------------------------------- |
| alpha  | Build green, basic test pass                        |
| beta   | Integration test pass, benchmark documented         |
| rc     | All test pass, docs complete, no known critical bug |
| stable | rc sign-off + tag signed                            |

---

## 3.13 Definition of Done

- ✅ Build success (no error, no warning)
- ✅ Lint pass
- ✅ Unit + integration test pass
- ✅ Benchmark pass (lihat acceptance threshold PART 12)
- ✅ Migration tested (import dari node lama)
- ✅ Docs complete (README, INSTALL, ARCHITECTURE)
- ✅ Package publish-ready (`npm pack` clean)
- ✅ No credential in log (security test)

---

## 3.14 Reproducibility Requirements

Semua benchmark **wajib** menyimpan metadata:

```json
{
  "environment": { "cpu": "", "ram": "", "os": "" },
  "nodeVersion": "",
  "influxVersion": "",
  "packageVersion": "",
  "commitHash": "",
  "packageLockHash": "",
  "dataset": "",
  "seed": ""
}
```

Tidak boleh ada benchmark tanpa metadata. Build harus reproducible:

```bash
npm ci && npm run build && npm test && npm run bench
# Harus menghasilkan output identik di environment yang sama.
```

---

<a name="part-4"></a>

# PART 4 — REQUEST FOR COMMENTS (RFC)

## RFC-001 — Configuration Model

**Decision:** Config dipisah tiga layer:

```
Connection Config  → siapa yang dihubungi (host, auth, tls)
      ↓
Operation Config   → bagaimana operasi dilakukan (batch, retry, timeout)
      ↓
Runtime Config     → resource allocation (worker, cache, queue)
```

**Reason:** Mengurangi duplikasi. Connection bisa dishare banyak node. Operation bisa di-override per-node.

---

## RFC-002 — Backward Compatibility

| Release Type | Rule                                                           |
| ------------ | -------------------------------------------------------------- |
| Patch        | No breaking change. Bugfix only.                               |
| Minor        | Backward compatible. Field optional boleh ditambah.            |
| Major        | Breaking change diperbolehkan. Wajib sertakan migration guide. |

Breaking change wajib: announce 1 minor version sebelumnya dengan deprecation warning + entry di CHANGELOG sebagai `BREAKING:`.

---

## RFC-003 — Feature Flags

| State                 | Behavior                             |
| --------------------- | ------------------------------------ |
| `experimental: false` | Tidak terekspos di UI Node-RED       |
| `supported: true`     | Aktif dan documented                 |
| `deprecated: warn`    | Warning di deploy, masuk log         |
| `removed: block`      | Flow gagal deploy dengan pesan jelas |

---

## RFC-004 — Schema Versioning

Format: `MAJOR.MINOR`

| Version | Keterangan                            |
| ------- | ------------------------------------- |
| `1.0`   | Initial stable config schema          |
| `1.1`   | Field optional `compression` ditambah |
| `2.0`   | Breaking — struktur `auth` berubah    |

`schemaVersion` wajib ada di setiap config. Jika tidak ada → default `1.0` + warning.

---

<a name="part-5"></a>

# PART 5 — PUBLIC API CONTRACT

## Config Node

**Type:** `influx-config`

**Output:** Connection context (shared ke semua node yang menggunakannya)

```typescript
connect(): Promise<void>
// Buka koneksi. Throw jika gagal setelah retry habis.

disconnect(): Promise<void>
// Graceful shutdown: flush queue → tunggu in-flight → close.

health(): Promise<HealthStatus>
// Tidak throw. Selalu return HealthStatus object.

refresh(): Promise<void>
// Force reconnect. Berguna setelah credential diupdate.
```

## Write Node

### Input

```typescript
// msg.payload — required (bisa berupa object tunggal, array of objects, atau string line protocol)
interface InfluxPoint {
  measurement?: string                                  // Opsional jika diset di properti node
  fields: Record<string, number | string | boolean>    // Wajib, minimal 1 field
  tags?: Record<string, string>                        // Opsional
  timestamp?: number | string                           // Opsional, epoch ns/us/ms/s atau ISO8601
}
msg.payload: InfluxPoint | InfluxPoint[] | string

// Opsi overriding konfigurasi per-message (bisa langsung di root msg atau di msg.options)
msg.measurement?: string     // Override measurement name
msg.database?: string        // Override database name (v1 & v3)
msg.bucket?: string          // Override bucket name (v2)
msg.precision?: 'ns' | 'us' | 'ms' | 's' // Override precision

msg.options?: {
  measurement?: string
  database?: string
  bucket?: string
  precision?: 'ns' | 'us' | 'ms' | 's'
  retentionPolicy?: string   // v1 only
}
```

### Output Port 1 — Success

```typescript
msg.result: {
  success: true,
  written: number,    // Jumlah points yang berhasil ditulis
  duration: number,   // Durasi penulisan dalam ms
  batched: boolean    // True jika dikirim secara batch
}
```

### Output Port 2 — Error

```typescript
msg.error: {
  code: string,           // Format "INF-{CATEGORY}-{NNN}" (lihat PART 10)
  message: string,        // Pesan error deskriptif
  retryable: boolean,     // True jika error transient dan bisa di-retry
  retriesLeft: number,    // Sisa percobaan retry (0 jika retry habis atau non-retryable)
  details: {
    originalPayload?: unknown,
    influxResponse?: string,
    httpStatus?: number
  }
}
```

### Contoh

```javascript
// Input
msg.payload = {
  measurement: "temperature",
  fields: { value: 23.5 },
  tags: { sensor_id: "SEN-001", location: "line-A" },
  timestamp: Date.now() * 1e6,
};

// Output sukses (port 1)
msg.result = { success: true, written: 1, duration: 12, batched: false };

// Output error (port 2)
msg.error = {
  code: "INF-NET-001",
  message: "Connection refused",
  retryable: true,
  retriesLeft: 2,
  details: { influxResponse: "ECONNREFUSED 8086" },
};
```

---

## Query Node

### Input

```typescript
msg.query: {
  language: 'flux' | 'influxql' | 'sql'  // sql = v3 only
  statement: string
  params?: Record<string, unknown>         // parameter binding, anti-injection
  database?: string                        // required untuk influxql
  options?: {
    timeout?: number     // ms, default: 30000
    useCache?: boolean   // default: false
  }
}
```

### Contoh

```javascript
// InfluxDB v2 — Flux
msg.query = {
  language: "flux",
  statement: `from(bucket: "sensors")
    |> range(start: -1h)
    |> filter(fn: (r) => r["_measurement"] == "temperature")`,
};

// InfluxDB v1 — InfluxQL
msg.query = {
  language: "influxql",
  database: "iot_db",
  statement:
    "SELECT mean(value) FROM temperature WHERE time > now() - 1h GROUP BY time(5m)",
};

// InfluxDB v3 — SQL
msg.query = {
  language: "sql",
  statement: "SELECT * FROM temperature WHERE time > now() - interval '1 hour'",
};
```

### Output Port 1 — Success

```typescript
msg.payload: Array<Record<string, unknown>>  // rows hasil query

msg.queryMeta: {
  rowCount: number,
  duration: number,    // ms
  fromCache: boolean
}
```

### Output Port 2 — Error

```typescript
msg.error: {
  code: string,
  message: string,
  retryable: boolean,
  details: { query: string, influxResponse?: string }
}
```

---

## Health Node

### Output (interval configurable, default: 30s)

```typescript
msg.payload: HealthStatus  // lihat interface di TDD 3.4
```

---

## Discovery Node

### Input

```typescript
msg.discover: {
  type: 'buckets' | 'measurements' | 'tagKeys' | 'fieldKeys'
  bucket?: string       // required jika type = measurements, tagKeys, fieldKeys
  measurement?: string  // required jika type = tagKeys, fieldKeys
}
```

### Output Port 1 — Success

```typescript
msg.payload: {
  type: string,
  items: string[] | FieldKey[],
  fromCache: boolean,
  duration: number
}
```

---

<a name="part-6"></a>

# PART 6 — CONFIGURATION SPEC

## connection

Konfigurasi koneksi disimpan pada `influx-config` node dengan pemetaan field UI sebagai berikut:

| UI Field / Property | Node-RED Property | Credential / Config | Versi Target | Deskripsi / Pemetaan |
| :--- | :--- | :--- | :--- | :--- |
| **Version** | `version` | Config | Semua | `1` (v1 - InfluxQL), `2` (v2 - Flux), `3` (v3 - SQL REST client) |
| **URL** | `url` | Config | Semua | URL server InfluxDB, contoh: `http://localhost:8086` |
| **Organization** | `org` | Config | v1, v2, v3 | **v1**: Berfungsi sebagai nama Database.<br>**v2 & v3**: Berfungsi sebagai nama Organization. |
| **Bucket / DB** | `bucket` | Config | v2, v3 | **v2**: Berfungsi sebagai Default Bucket.<br>**v3**: Berfungsi sebagai nama Database/Bucket default. |
| **Token** | `token` | Credential | v2, v3 | API Token untuk autentikasi (disimpan terenkripsi). |
| **Username** | `username` | Credential | v1 | Username InfluxDB v1 (opsional, disimpan terenkripsi). |
| **Password** | `password` | Credential | v1 | Password InfluxDB v1 (opsional, disimpan terenkripsi). |

### TLS Configuration (Enterprise / Secure mode)

| Field | Type | Default | Required | Keterangan |
| :--- | :--- | :--- | :--- | :--- |
| `tls.enabled` | `boolean` | `false` | ❌ | Aktifkan komunikasi TLS aman |
| `tls.rejectUnauthorized` | `boolean` | `true` | ❌ | Tolak sertifikat self-signed jika true |
| `tls.ca` | `string` | — | ❌ | Path ke file certificate authority (CA) cert |
| `tls.cert` | `string` | — | ❌ | Path ke file client certificate |
| `tls.key` | `string` | — | ❌ | Path ke file client key |

*Catatan: TLS properties dapat diisi melalui flow json configuration atau via properti lanjutan di UI editor.*

## performance

| Field                 | Type          | Default | Required | Keterangan                 |
| --------------------- | ------------- | ------- | -------- | -------------------------- |
| `batch.size`          | `number`      | `1000`  | ❌       | Max points per batch       |
| `batch.flushInterval` | `number` (ms) | `1000`  | ❌       | Force flush interval       |
| `batch.maxRetries`    | `number`      | `5`     | ❌       | Retry per batch            |
| `batch.retryDelay`    | `number` (ms) | `1000`  | ❌       | Initial delay, exp backoff |
| `worker.concurrency`  | `number`      | `2`     | ❌       | Parallel write workers     |
| `compression`         | `boolean`     | `false` | ❌       | Gzip request body          |

## validation

| Field        | Type                                      | Default         | Required | Keterangan         |
| ------------ | ----------------------------------------- | --------------- | -------- | ------------------ |
| `mode`       | `'strict' \| 'normalize' \| 'permissive'` | `'strict'`      | ❌       |                    |
| `maxPayload` | `number` (bytes)                          | `1048576` (1MB) | ❌       | Max ukuran payload |
| `maxBatch`   | `number`                                  | `5000`          | ❌       | Max points per msg |

## security

| Field                    | Type      | Default | Required | Keterangan             |
| ------------------------ | --------- | ------- | -------- | ---------------------- |
| `tls.enabled`            | `boolean` | `false` | ❌       |                        |
| `tls.rejectUnauthorized` | `boolean` | `true`  | ❌       | Reject self-signed     |
| `tls.ca`                 | `string`  | —       | ❌       | Path CA cert           |
| `tls.cert`               | `string`  | —       | ❌       | Path client cert       |
| `tls.key`                | `string`  | —       | ❌       | Path client key        |
| `maskSecret`             | `boolean` | `true`  | ❌       | Mask credential di log |

## cache

| Field                 | Type           | Default | Required | Keterangan          |
| --------------------- | -------------- | ------- | -------- | ------------------- |
| `cache.discovery.ttl` | `number` (sec) | `300`   | ❌       |                     |
| `cache.metadata.ttl`  | `number` (sec) | `60`    | ❌       |                     |
| `cache.query.enabled` | `boolean`      | `false` | ❌       |                     |
| `cache.query.ttl`     | `number` (sec) | `30`    | ❌       |                     |
| `cache.maxSize`       | `number`       | `100`   | ❌       | Max entry per cache |

---

<a name="part-7"></a>

# PART 7 — SECURITY MODEL

## Threat & Control Matrix

| Threat                        | Control                                                | Level    |
| ----------------------------- | ------------------------------------------------------ | -------- |
| Credential leak di log        | `maskSecret: true` default, never serialize credential | standard |
| Token exposure di debug panel | Masked dengan `●●●●` di Node-RED editor                | standard |
| Query injection               | Parameter binding wajib, string concat dilarang        | standard |
| DoS via payload besar         | `maxPayload` limit + reject ke port 2                  | standard |
| Memory exhaustion via queue   | Queue max size + drop policy configurable              | standard |
| Replay attack                 | TLS + token rotation (documented di SECURITY.md)       | strict   |
| MITM                          | `tls.rejectUnauthorized: true` default                 | strict   |
| Unauthorized discovery        | Read-only mode untuk health/discovery                  | strict   |

## Security Levels

| Level          | Rules                                                                         |
| -------------- | ----------------------------------------------------------------------------- |
| **standard**   | Default. TLS optional, credential masked, input validated                     |
| **strict**     | TLS required, read-only discovery, full validation, audit log enabled         |
| **enterprise** | All strict + mTLS, credential dari external vault, audit log ke external SIEM |

---

<a name="part-8"></a>

# PART 8 — RATE LIMITING

## Scope

Rate limit berlaku **per Config Node** (per koneksi).

## Default Limits

| Operation      | Limit            | Scope           |
| -------------- | ---------------- | --------------- |
| Write          | 1.000 points/sec | Per config node |
| Query          | 100 req/sec      | Per config node |
| New Connection | 20/min           | Per process     |

## Queue Policy

```
Request masuk
    │
    ▼
Rate limit check
    │
  over limit?
    │
    ▼
Queue (max: 10.000 entries, TTL per entry: 60s)
    │
  queue penuh / TTL expired?
    │
    ▼
Exponential backoff: 100ms → 200ms → 400ms → max 5s
    │
  masih over limit?
    │
    ▼
Reject → error code INF-RL-001 → output port 2
```

## Rate Limit Config

```typescript
rateLimit: {
  write: { perSecond: 1000 },
  query: { perSecond: 100 },
  connection: { perMinute: 20 },
  queue: {
    maxSize: 10000,
    entryTtl: 60000,          // ms
    backoff: {
      initial: 100,           // ms
      multiplier: 2,
      maxDelay: 5000          // ms
    }
  }
}
```

---

<a name="part-9"></a>

# PART 9 — CACHE STRATEGY

| Cache                               | TTL                                  | Max Size    | Eviction |
| ----------------------------------- | ------------------------------------ | ----------- | -------- |
| Discovery (bucket/measurement list) | 300 sec                              | 100 entries | LRU      |
| Metadata (tag keys, field keys)     | 60 sec                               | 100 entries | LRU      |
| Query result                        | Off default (30 sec jika diaktifkan) | 100 entries | LRU      |

Cache invalidasi manual: panggil `refresh()` di config node → clear semua cache.

---

<a name="part-10"></a>

# PART 10 — ERROR SPECIFICATION

## Error Object

```typescript
interface InfluxError {
  code: string; // Format: "INF-{CATEGORY}-{NNN}"
  message: string; // Human-readable
  retryable: boolean;
  severity: "INFO" | "WARN" | "ERROR" | "FATAL";
  details: {
    originalPayload?: unknown;
    influxResponse?: string;
    httpStatus?: number;
    retriesLeft?: number;
  };
}
```

## Error Code Registry

| Code           | Category   | Retryable | Severity | Deskripsi                  |
| -------------- | ---------- | --------- | -------- | -------------------------- |
| `INF-AUTH-001` | AUTH       | ❌        | ERROR    | Token/credential invalid   |
| `INF-AUTH-002` | AUTH       | ❌        | ERROR    | Token expired              |
| `INF-CFG-001`  | CONFIG     | ❌        | FATAL    | Config schema invalid      |
| `INF-CFG-002`  | CONFIG     | ❌        | ERROR    | Required field missing     |
| `INF-VAL-001`  | VALIDATION | ❌        | WARN     | Payload terlalu besar      |
| `INF-VAL-002`  | VALIDATION | ❌        | WARN     | Field type tidak valid     |
| `INF-VAL-003`  | VALIDATION | ❌        | WARN     | Measurement name invalid   |
| `INF-NET-001`  | NETWORK    | ✅        | ERROR    | Connection refused         |
| `INF-NET-002`  | NETWORK    | ✅        | ERROR    | Connection timeout         |
| `INF-NET-003`  | NETWORK    | ✅        | WARN     | Connection pool exhausted  |
| `INF-SRV-001`  | SERVER     | ✅        | ERROR    | Influx 5xx error           |
| `INF-SRV-002`  | SERVER     | ❌        | ERROR    | Influx 4xx error           |
| `INF-RL-001`   | RATE_LIMIT | ✅        | WARN     | Rate limit exceeded        |
| `INF-UNK-001`  | UNKNOWN    | ✅        | ERROR    | Error tidak terklasifikasi |

---

<a name="part-11"></a>

# PART 11 — TELEMETRY

## Metrics (Prometheus-compatible)

```
influx_write_total{node_id, status}
influx_write_duration_ms{node_id, quantile}    # p50, p95, p99
influx_query_total{node_id, status}
influx_query_duration_ms{node_id, quantile}
influx_queue_size{node_id}
influx_queue_dropped_total{node_id}
influx_connection_pool_active{node_id}
influx_retry_total{node_id, error_code}
influx_cache_hit_total{node_id, cache_type}
influx_cache_miss_total{node_id, cache_type}
```

## Health States

| State      | Kondisi                                 |
| ---------- | --------------------------------------- |
| `healthy`  | Koneksi OK, latency normal, queue < 50% |
| `degraded` | Ada retry atau latency tinggi           |
| `critical` | Retry habis, queue > 80%                |
| `offline`  | Tidak bisa reach Influx                 |

---

<a name="part-12"></a>

# PART 12 — BENCHMARK PROTOCOL

## Environment (wajib dicatat)

| Item                   | Nilai |
| ---------------------- | ----- |
| CPU                    |       |
| RAM                    |       |
| OS                     |       |
| Node.js version        |       |
| InfluxDB version       |       |
| Network (local/remote) |       |
| batch.size             |       |
| worker.concurrency     |       |
| commitHash             |       |

## Dataset

| Dataset | Points               | Fields | Tags |
| ------- | -------------------- | ------ | ---- |
| small   | 1.000                | 3      | 2    |
| medium  | 100.000              | 5      | 3    |
| large   | 1.000.000            | 10     | 5    |
| burst   | 10.000 dalam 1 detik | 5      | 2    |

## Scenarios & Acceptance Threshold

| Scenario                   | Metric        | Acceptance Threshold |
| -------------------------- | ------------- | -------------------- |
| Single write (no batch)    | Latency p99   | < 50ms               |
| Batch write (1000 points)  | Throughput    | ≥ 100.000 points/min |
| Parallel write (8 workers) | Throughput    | > 300.000 points/min |
| Long query (1M rows)       | Duration      | < 500ms              |
| Disconnect + reconnect     | Recovery time | < 5 detik            |
| 24-hour continuous write   | Memory growth | < 50MB               |
| Burst (10k in 1 sec)       | Drop rate     | 0% (queue enabled)   |
| 10 concurrent query        | Latency p99   | < 500ms              |

## Output Format

Simpan di `./bench/results/`:

- `result.json` — raw metrics + environment metadata
- `result.csv` — per-scenario summary
- `report.html` — grafik latency/throughput

---

<a name="part-13"></a>

# PART 13 — TEST STRATEGY

## Tooling

| Layer       | Tool                     | Keterangan                        |
| ----------- | ------------------------ | --------------------------------- |
| Unit        | Jest                     | Per function/class                |
| Integration | Jest + Testcontainers    | Real InfluxDB v1/v2/v3 via Docker |
| E2E         | Custom Node-RED harness  | Full flow test                    |
| Mutation    | Stryker (JavaScript)     | Modul inti saja                   |
| Snapshot    | Jest `toMatchSnapshot()` | Config schema, error format       |
| Load        | k6                       | Benchmark di CI                   |

## Coverage Target

| Layer       | Metric            | Minimum |
| ----------- | ----------------- | ------- |
| Unit        | Line coverage     | 80%     |
| Unit        | Branch coverage   | 75%     |
| Unit        | Function coverage | 85%     |
| Integration | Line coverage     | 70%     |
| E2E         | Critical paths    | 100%    |
| Mutation    | Score             | 50%     |

**CI gate:** Build gagal jika coverage turun di bawah threshold.

## Critical Paths (100% coverage wajib)

- Write sukses (single + batch)
- Write retry logic
- Write: queue penuh → reject
- Config: koneksi gagal → structured error
- Config: reconnect setelah disconnect
- Query: hasil valid (v1, v2, v3)
- Query: injection attempt → ditolak
- Credential: tidak muncul di log/output

---

<a name="part-14"></a>

# PART 14 — OPERABILITY

## Startup

- Target: < 3 detik dari deploy hingga status `connected`
- Sequence: load config → validate → open connection → health check → ready

## Shutdown

- Graceful: flush queue → tunggu in-flight → close connection
- Max: 30 detik, lalu force close + log warning

## Recovery

- Auto-reconnect dengan exponential backoff (lihat ADR-005)
- Queue restore dari memory setelah reconnect

## Logging

Format JSON structured:

```json
{
  "timestamp": "2026-06-18T00:00:00.000Z",
  "level": "info",
  "nodeId": "abc123",
  "version": "2.0.0",
  "event": "write.success",
  "duration": 12,
  "written": 1000
}
```

- Rotation: harian atau 50MB (whichever first)
- Compression: gzip setelah rotate
- Credential tidak boleh ada di field log manapun

---

<a name="part-15"></a>

# PART 15 — OBSERVABILITY CONTRACT

## Log Fields Wajib

| Field       | Type        | Keterangan                          |
| ----------- | ----------- | ----------------------------------- |
| `timestamp` | ISO8601     | Waktu event                         |
| `level`     | string      | `info/warn/error/fatal`             |
| `nodeId`    | string      | ID node di Node-RED                 |
| `version`   | string      | Versi package                       |
| `event`     | string      | `write.success`, `query.error`, dst |
| `duration`  | number (ms) | Optional, jika ada operasi          |
| `traceId`   | string      | Optional, distributed tracing       |

## Distributed Tracing

```typescript
interface TraceContext {
  traceId: string;
  spanId: string;
  parentId?: string;
  sampled: boolean;
}
```

Sampling rate default: 10% (configurable 0–100%). OpenTelemetry compatible.

---

<a name="part-16"></a>

# PART 16 — DEVELOPMENT STANDARD

| Aspek     | Pilihan                                                     |
| --------- | ----------------------------------------------------------- |
| Language  | JavaScript (Node.js ES6+ dengan JSDoc annotations)          |
| Module    | CommonJS (untuk kompatibilitas penuh dengan Node-RED)       |
| Formatter | Prettier, config di `.prettierrc`                           |
| Linter    | ESLint + `eslint-config-prettier`                           |
| Commit    | Conventional Commits: `feat:`, `fix:`, `breaking:`, `docs:` |
| Changelog | Auto-generate via `conventional-changelog`                  |

## PR Requirements

- Title: conventional commit format
- Description: What + Why + Test evidence
- Minimum 1 reviewer approval
- CI harus hijau (lint + test + coverage)
- Tidak boleh merge jika coverage drop

---

<a name="part-17"></a>

# PART 17 — PACKAGE GOVERNANCE

## Branch Strategy

| Branch      | Purpose             | Protection       |
| ----------- | ------------------- | ---------------- |
| `main`      | Production releases | Locked — PR only |
| `develop`   | Integration branch  | PR only          |
| `feature/*` | Feature development | Developer        |
| `hotfix/*`  | Urgent bugfix       | PR only          |
| `release/*` | Release prep        | PR only          |

## Release

1. Bump version (`npm version patch/minor/major`)
2. Update `CHANGELOG.md`
3. Tag + sign (`git tag -s`)
4. Publish ke npm (`npm publish --access public`)
5. GitHub Release dengan notes

**Review:** Minimum 1 reviewer. Maintainer approval wajib untuk major release.

---

<a name="part-18"></a>

# PART 18 — OPEN SOURCE POLICY

| Aspek               | Detail                                  |
| ------------------- | --------------------------------------- |
| License             | MIT                                     |
| Contribution guide  | `CONTRIBUTING.md`                       |
| Code of Conduct     | `CODE_OF_CONDUCT.md`                    |
| Security disclosure | `SECURITY.md` — private disclosure dulu |

## Issue Template

| Template        | Field Wajib                                        |
| --------------- | -------------------------------------------------- |
| Bug             | Steps to reproduce, expected, actual, environment  |
| Feature request | Problem statement, proposed solution, alternatives |
| Question        | Context + apa yang sudah dicoba                    |

---

<a name="part-19"></a>

# PART 19 — DOCUMENTATION STANDARD

## Required Docs

| Dokumen           | Keterangan                               |
| ----------------- | ---------------------------------------- |
| `README.md`       | Quick start, badges, links               |
| `INSTALL.md`      | Requirements, cara install, troubleshoot |
| `UPGRADE.md`      | Guide upgrade antar versi                |
| `MIGRATION.md`    | Breaking change + langkah migrasi        |
| `SECURITY.md`     | Report vulnerability, security policy    |
| `CHANGELOG.md`    | Auto-generated, conventional changelog   |
| `ARCHITECTURE.md` | Diagram + keputusan desain utama         |
| `CONTRIBUTING.md` | Cara kontribusi, setup dev env           |

## Examples

| Folder                     | Konten                            |
| -------------------------- | --------------------------------- |
| `examples/v1/`             | InfluxDB v1 + InfluxQL            |
| `examples/v2/`             | InfluxDB v2 + Flux                |
| `examples/v3/`             | InfluxDB v3 + SQL + Arrow Flight  |
| `examples/batch/`          | Batch write + flush               |
| `examples/error-handling/` | Handling error di port 2          |
| `examples/docker/`         | Docker Compose: Node-RED + Influx |
| `examples/k8s/`            | Kubernetes manifest               |

---

<a name="part-20"></a>

# PART 20 — FUTURE EXTENSIONS (Roadmap)

## v1.x — Stable Core

Target: ship dengan kualitas tinggi sebelum extend.

- [ ] Write Node (batch + retry)
- [ ] Query Node (Flux, InfluxQL, SQL)
- [ ] Health Node
- [ ] Config Node
- [ ] Discovery Node
- [ ] Migration import dari node lama

## v2.0 — Extended Capability

Target: 3 bulan setelah v1.0 stable.

Depends on: v1.0 API harus stable.

- [ ] Plugin System — custom pre/post processor
- [ ] Custom Driver — interface untuk backend custom (PoC)
- [ ] Streaming Query — hasil query besar via stream

## v3.0 — Enterprise Scale

Target: berdasarkan demand community + maintainer capacity.

Gate: hanya dikerjakan jika ada demand nyata.

- [ ] Multi-Tenant — isolasi per-tenant di satu config node
- [ ] HA / Cluster — koneksi ke multiple Influx instance
- [ ] Edge Mode — operasi offline, sync saat online
- [ ] Offline Buffer — persisten queue ke disk
- [ ] External Vault — credential dari Vault / AWS Secrets Manager

## Won't Do (Explicit Out of Scope)

- Built-in visualization / dashboard
- InfluxDB server management
- Support database selain InfluxDB
- Mobile / browser runtime

---

<a name="part-21"></a>

# PART 21 — NON-NEGOTIABLE RULES

Rules berikut tidak boleh dikompromikan dalam kondisi apapun:

1. **Tidak ada auto-switch** — versi Influx harus eksplisit di config. Tidak ada auto-detect lalu switch diam-diam.
2. **Tidak ada silent data conversion** — field type tidak sesuai → reject dengan error. Jangan konversi diam-diam.
3. **Tidak ada plaintext credential** — token, password, key tidak boleh ada di log, debug output, atau serialized flow JSON.
4. **Tidak ada write tanpa validation** — setiap `msg.payload` wajib divalidasi sebelum dikirim ke Influx.
5. **Tidak ada breaking minor release** — breaking change hanya di major version, diumumkan 1 minor version sebelumnya.
6. **Tidak ada hidden retry** — retry hanya jika `retryable: true`. Jumlah retry selalu visible di `msg.error.retriesLeft`.
7. **Semua error harus terstruktur** — tidak ada throw raw Error ke output Node-RED. Semua error wajib format `InfluxError`.
8. **Tidak ada default yang tidak aman** — semua default harus secure (`maskSecret: true`, `validation: strict`, `tls.rejectUnauthorized: true`).

---

END OF DOCUMENT
Version: 2.0.0 | Node-RED Influx Universal Connector | Last Updated: 2026-06-18
