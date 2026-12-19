# 0023: Swagger 2.0 import for the OpenAPI spec library

Status: proposed

## Context

- ADR 0009 accepts only OpenAPI 3.0/3.1 JSON and lists OpenAPI 2.0 as unsupported.
- Many existing APIs publish only Swagger 2.0 documents.

## Decision

- Supersedes ADR 0009's lines "require an `openapi` version beginning with `3.0.` or `3.1.`" and "OpenAPI 2.0 ... unsupported". JSON documents with `"swagger": "2.0"` are also accepted; other versions (for example `1.2`) stay rejected with 422.
- Servers come from `schemes` (default `https`), `host` and `basePath`; no `host` gives no servers.
- Non-body parameters take their schema from inline `type`, `format`, `items` and `enum`. A `body` parameter becomes the request body. `formData` parameters are skipped, like cookie parameters.
- One level of `#/definitions/*` and `#/parameters/*` references is resolved. Size, operation and parameter limits from ADR 0009 apply unchanged. No remote references are fetched.

## Consequences

- Form-encoded and multipart Swagger operations expose no body fields.
- Everything else in ADR 0009 is unchanged; YAML and remote `$ref` stay unsupported.
