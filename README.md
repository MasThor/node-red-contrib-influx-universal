# node-red-contrib-influx-universal

A premium, high-performance, and robust InfluxDB connector for Node-RED supporting InfluxDB v1 (InfluxQL), v2 (Flux), and v3 (Apache Arrow Flight SQL / REST) with structured error reporting, exponential backoff retries, and offline caching.

[![npm version](https://img.shields.io/npm/v/node-red-contrib-influx-universal.svg)](https://www.npmjs.com/package/node-red-contrib-influx-universal)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

---

## Features

- **Multi-Version Coexistence**: Full support for InfluxDB v1, v2, and v3 in a single package.
- **Dynamic Schema Discovery**: Auto-discover buckets, databases, measurements, tag keys, and field keys directly from the editor.
- **Fail-Safe Offline Queueing**: Built-in memory queue with TTL and overflow strategies (`reject`, `drop-oldest`) to prevent data loss.
- **Smart Retries**: Automatic write retries using exponential backoff with randomized jitter.
- **Structured Error Handling**: All nodes output errors in standard `InfluxError` formats, routing to a dedicated second output port.
- **Performance Optimized**: Write batching, auto-flush timers, concurrency controls, and LRU result caching.
- **Prometheus Telemetry**: Integrated Prometheus-compatible metrics out of the box.

---

## Installation

Run the following command in your Node-RED user directory (typically `~/.node-red`):

```bash
npm install node-red-contrib-influx-universal
```

---

## Available Nodes

### 1. Influx Config Node
Creates and manages connection pools, health states, and TLS credentials. Credentials (token, username, password) are securely stored using Node-RED's encrypted credentials API.

### 2. Influx Write Node
Writes time-series data to InfluxDB. Supports:
- Single data points, arrays of points, Line Protocol strings, Flux tables, and NDJSON streams.
- Strict payload validation before transmission.
- Direct tag/field/timestamp merges and overrides via incoming message properties.

### 3. Influx Query Node
Executes queries against InfluxDB using:
- **Flux** (InfluxDB v2)
- **InfluxQL** (InfluxDB v1)
- **SQL** (InfluxDB v3 via Flight SQL)
Exposes an option to cache query results via LRU Cache with configurable TTLs.

### 4. Influx Health Node
Monitors connection health and latency. Emits structured `HealthStatus` payloads either periodically (polling mode) or when triggered by incoming messages.

### 5. Influx Discovery Node
Programmatically discovers schema metadata (buckets, measurements, tag keys, and field keys) for downstream dynamic processing.

---

## Output Formats

### Write Node Success (Port 1)
```json
{
  "result": {
    "success": true,
    "written": 1,
    "duration": 12,
    "batched": false
  }
}
```

### Write Node Error (Port 2)
```json
{
  "error": {
    "code": "INF-NET-001",
    "message": "Connection refused",
    "retryable": true,
    "retriesLeft": 4,
    "details": {
      "httpStatus": null,
      "influxResponse": "ECONNREFUSED 8086"
    }
  }
}
```

---

## License

MIT License.
