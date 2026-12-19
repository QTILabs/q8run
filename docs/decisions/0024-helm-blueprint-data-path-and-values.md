# 0024: Helm data path `/data` and `oidc.issuerUrl`

Status: accepted

## Context

The deployment blueprint mounts the plugin PVC at `/data` and names the OIDC value `oidc.issuerUrl`. ADR 0003 chose `/app/data` for `Z8_DATA_DIR`, and the chart used `oidc.issuer`.

## Decision

- Supersedes the `/app/data` lines of ADR 0003 (the `Z8_DATA_DIR` secrets/plugins line and the writable-paths line). The data directory is `/data`: the image creates it owned by UID/GID 10001 and sets `Z8_DATA_DIR=/data`; the chart env, PVC `mountPath`, NOTES.txt and `docker-compose.yml` use it.
- Renames the Helm value `oidc.issuer` to `oidc.issuerUrl` in `values.yaml`, `values.schema.json` and templates. The rendered env var `Z8_OIDC_ISSUER` is unchanged.
- ADR 0003 stays unedited; its other decisions still apply.

## Consequences

- Existing installs that set `oidc.issuer` must rename it; the schema rejects the old key.
- Existing SQLite/plugin data under `/app/data` is not moved. Copy it into the new `/data` volume before upgrading, or reinstall plugins. PostgreSQL deployments keep only plugins and generated keys there.
