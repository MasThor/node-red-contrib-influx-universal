# Node-RED Influx Universal Connector

Version: 1.0.0
Status: Design Approved
Document Type:

- PRD
- ADR
- TDD

Repository:
node-red-contrib-influx-universal

Target Release:
v1.0

---

# PART 1 — PRODUCT REQUIREMENTS DOCUMENT (PRD)

# 1. Objective

Membangun package Node-RED untuk integrasi InfluxDB yang:

- Production-ready
- Aman
- Cepat
- Stabil
- Konsisten
- Reproducible
- Mendukung InfluxDB v1, v2, v3

Package harus dapat dijalankan pada:

- local deployment
- docker
- kubernetes
- edge gateway
- cloud environment

---

# 2. Success Metrics

| Metric                | Target         |
| --------------------- | -------------- |
| Connection Success    | >99.9%         |
| Write Success         | >99.95%        |
| Average Write Latency | <50ms          |
| Query Latency         | <500ms         |
| Startup Time          | <3s            |
| Memory Usage          | <250MB         |
| Batch Throughput      | 100k point/min |

---

# 3. Scope

IN:

✓ Config Node
✓ Write Node
✓ Query Node
✓ Health Node
✓ Discovery Node
✓ Export/Import

OUT:

✗ Dashboard
✗ Visualization
✗ Alerting

---

# 4. Compatibility

| Component | Version  |
| --------- | -------- |
| Node.js   | ≥20      |
| Node-RED  | ≥4       |
| InfluxDB  | v1 v2 v3 |

---

# 5. Configuration Policy

User wajib memilih:

Connection Version:

- v1
- v2
- v3

Tidak ada auto-switch.

---

# 6. Data Contract

Input:

msg.payload

Supported:

Object

Array

Line Protocol

Table

JSON Stream

Validation:

strict

normalize

permissive

Default:
strict

---

# 7. Migration

Import:

node-red-contrib-influxdb

Export:

json

yaml

encrypted json

---

# 8. UX

Dynamic Dropdown

Inline Validation

Test Connection

Discovery

Export

Import

Secret Management

---

# PART 2 — ARCHITECTURE DECISION RECORD (ADR)

---

ADR-001

Title:
Explicit Version Selection

Status:
Accepted

Decision:

Version dipilih user.

Rejected:

Auto Detect

Reason:

- reproducible
- deterministic
- debugging lebih mudah

---

ADR-002

Title:
Driver Isolation

Status:
Accepted

Decision:

Setiap versi menggunakan adapter sendiri.

Structure:

drivers/

v1/

v2/

v3/

Reason:

Perbedaan API.

---

ADR-003

Title:
Strict Validation

Status:
Accepted

Decision:

Strict default.

Modes:

strict

normalize

permissive

Reason:

menghindari silent corruption.

---

ADR-004

Title:
Connection Ownership

Status:
Accepted

Decision:

Config node memiliki lifecycle koneksi.

Reason:

mengurangi reconnect.

---

ADR-005

Title:
Retry Strategy

Decision:

Exponential Backoff

Policy:

1s

2s

4s

8s

max:
30s

---

ADR-006

Title:
Queue Strategy

Decision:

Memory Queue

Optional Disk Queue

Reason:

throughput.

---

ADR-007

Title:
Credential Storage

Decision:

Node-RED credential storage.

Tidak menyimpan plaintext.

---

ADR-008

Title:
Observability

Decision:

Structured Log.

Format:

JSON

---

# PART 3 — TECHNICAL DESIGN DOCUMENT (TDD)

---

# 1. Package Layout

node-red-contrib-influx-universal/

package.json

README.md

CHANGELOG.md

LICENSE

src/

nodes/

config/

drivers/

core/

validator/

queue/

migration/

security/

cache/

test/

bench/

examples/

---

# 2. Node Architecture

Editor UI

↓

Runtime Node

↓

Validator

↓

Queue

↓

Driver

↓

Influx

---

# 3. Runtime Components

ConnectionManager

Responsibility:

connection lifecycle

Methods:

connect()

disconnect()

health()

---

WriteService

write()

flush()

retry()

---

QueryService

query()

cancel()

---

ValidationService

validate()

normalize()

---

DiscoveryService

discover()

refresh()

---

MigrationService

import()

export()

---

# 4. Interfaces

ConnectionConfig

interface ConnectionConfig {

version

url

auth

tls

timeout

}

---

WritePayload

interface WritePayload {

measurement

tags

fields

timestamp

}

---

# 5. Driver Contract

interface InfluxDriver {

connect()

write()

query()

delete()

discover()

health()

close()

}

---

# 6. Queue

default:

memory

max:
10000

strategy:

FIFO

overflow:

reject

optional:

disk queue

---

# 7. Validation Pipeline

receive

↓

schema

↓

normalize

↓

security

↓

driver

---

# 8. Security

Credential:

encrypted

Secret:

masked

TLS:
required optional

Token:

never logged

---

# 9. Export Import

Formats:

JSON

YAML

Encrypted

checksum

schemaVersion

---

Export Example

{

version:"1.0"

schemaVersion:"1"

config:{}

}

---

# 10. Test Plan

Unit

≥80%

Integration

v1

v2

v3

Benchmark

100k point

Load

10 concurrent

Chaos

disconnect

restart

---

# 11. CI

Trigger:

push

pull request

release

Stages:

lint

test

build

benchmark

publish

---

# 12. Release Process

alpha

beta

rc

stable

---

# 13. Definition of Done

✓ build success

✓ lint pass

✓ benchmark pass

✓ migration tested

✓ docs complete

✓ package publish ready

---

# 14. Reproducibility Requirements

Semua benchmark harus menyimpan:

environment

node version

dataset

seed

package lock

commit hash

Tidak boleh ada benchmark tanpa metadata.

Build harus reproducible.

Command:

npm ci

npm run build

npm test

npm run bench

Harus menghasilkan output identik.

END

# Node-RED Influx Universal Connector

Extension Specification
Version: 1.1
Status: Architecture Complete

---

# PART 4 — REQUEST FOR COMMENTS (RFC)

## RFC-001

Configuration Model

Decision:

Config dipisah:

Connection Config
↓

Operation Config
↓

Runtime Config

Reason:
mengurangi duplikasi.

---

Connection

host

auth

tls

version

---

Operation

batch

retry

timeout

---

Runtime

worker

cache

queue

---

## RFC-002

Backward Compatibility

Rule:

Minor:
backward compatible

Major:
migration required

Patch:
no breaking

---

## RFC-003

Feature Flags

experimental:
false

supported:
true

deprecated:
warn

removed:
block

---

## RFC-004

Schema Versioning

Format:

schemaVersion

Example:

1.0

1.1

2.0

---

Import wajib:

schemaVersion

---

# PART 5 — PUBLIC API CONTRACT

## Config Node

Type:

influx-config

Outputs:

connection context

---

Methods

connect()

disconnect()

health()

refresh()

---

## Write Node

Input:

msg.payload

Optional:

msg.tags

msg.fields

msg.timestamp

msg.options

Output:

msg.result

---

Output Example

{

success:true,

written:100,

duration:42

}

---

## Query Node

Input:

msg.query

Output:

msg.payload

---

## Health Node

Output

{

healthy:true,

latency:20

}

---

# PART 6 — CONFIGURATION SPEC

connection:

required

version

url

auth

timeout

---

performance:

batch

worker

compression

---

validation:

mode

maxPayload

maxBatch

---

security:

tls

certificate

maskSecret

---

# PART 7 — SECURITY MODEL

Threat Categories

credential leak

token exposure

query injection

DOS

memory exhaustion

replay

---

Controls

credential encryption

input validation

payload limit

token masking

connection timeout

TLS

audit logs

---

Security Levels

standard

strict

enterprise

---

Strict

TLS only

readonly discovery

full validation

---

# PART 8 — RATE LIMITING

Default

write:
1000/sec

query:
100/sec

connection:
20/min

Policy

queue

↓

delay

↓

reject

---

# PART 9 — CACHE STRATEGY

Discovery Cache

TTL:
300 sec

---

Metadata Cache

TTL:
60 sec

---

Query Cache

default:
off

---

Eviction

LRU

---

# PART 10 — ERROR SPECIFICATION

Error Object

{

code:"INF001",

message:"",

retryable:false,

details:{}

}

---

Categories

AUTH

CONFIG

VALIDATION

NETWORK

SERVER

UNKNOWN

---

Severity

INFO

WARN

ERROR

FATAL

---

# PART 11 — TELEMETRY

Metrics

write_total

write_success

query_total

query_error

queue_size

connection_time

---

Health States

healthy

degraded

critical

offline

---

# PART 12 — BENCHMARK PROTOCOL

Environment

CPU

RAM

OS

Node

Influx Version

---

Dataset

small

medium

large

burst

---

Scenarios

single write

parallel write

long query

restart

disconnect

---

Output

latency

throughput

memory

cpu

---

Benchmark Result

JSON

CSV

HTML

---

# PART 13 — TEST STRATEGY

Unit

80%

Integration

70%

E2E

60%

Critical

100%

---

Mutation Testing

minimum:
50%

---

Snapshot

enabled

---

# PART 14 — OPERABILITY

Startup

<3 sec

Shutdown

graceful

30 sec

---

Recovery

auto reconnect

queue restore

---

Logging

json

rotation

compression

---

# PART 15 — OBSERVABILITY CONTRACT

Logs

timestamp

nodeId

version

traceId

duration

---

Tracing

trace

span

parent

---

Sampling

default:
10%

---

# PART 16 — DEVELOPMENT STANDARD

Language

TypeScript

strict=true

---

Formatting

prettier

---

Lint

eslint

---

Commit

conventional

---

# PART 17 — PACKAGE GOVERNANCE

Branch

main

develop

release

---

PR

required

---

Review

minimum:
1

---

Release

signed

---

# PART 18 — OPEN SOURCE POLICY

License

MIT

---

Contribution

CONTRIBUTING.md

---

Issue Template

bug

feature

question

---

# PART 19 — DOCUMENTATION STANDARD

Required Docs

README

INSTALL

UPGRADE

MIGRATION

SECURITY

CHANGELOG

ARCHITECTURE

---

Examples

v1

v2

v3

docker

k8s

---

# PART 20 — FUTURE EXTENSIONS

Plugin System

Custom Driver

Streaming

Multi Tenant

HA

Cluster

Edge Mode

Offline Buffer

---

# PART 21 — NON NEGOTIABLE RULES

Tidak ada auto-switch.

Tidak ada silent data conversion.

Tidak ada plaintext credential.

Tidak ada write tanpa validation.

Tidak ada breaking minor release.

Tidak ada hidden retry.

Semua error harus terstruktur.

END
