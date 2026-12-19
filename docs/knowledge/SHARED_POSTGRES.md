# Shared PostgreSQL with CloudNativePG

Verified: 2026-12-18 for the chart's Secret names and keys (source anchors below). The CloudNativePG manifests are an example; not validated against a live cluster.

## Source anchors

- `deploy/helm/q8run/values.yaml`: `existingSecret`, `resonate.existingSecret`.
- `deploy/helm/q8run/templates/resonate-deployment.yaml`: reads `RESONATE_STORAGE__POSTGRES__URL` from `resonate.existingSecret`.
- `bins/q8run-cli/src/main.rs`: `Q8_DB_URL` selects PostgreSQL.

## Example

One CloudNativePG `Cluster` can serve q8run, Resonate and Flyte with a database and a login role each (no superuser).

```yaml
apiVersion: postgresql.cnpg.io/v1
kind: Cluster
metadata:
  name: shared-pg
  namespace: q8run
spec:
  instances: 3
  storage:
    size: 20Gi
  managed:
    roles:
      - name: q8run_app
        ensure: present
        login: true
        passwordSecret:
          name: q8run-db-role
      - name: resonate_app
        ensure: present
        login: true
        passwordSecret:
          name: resonate-db-role
      - name: flyte_app
        ensure: present
        login: true
        passwordSecret:
          name: flyte-db-role
---
apiVersion: postgresql.cnpg.io/v1
kind: Database
metadata:
  name: q8run
  namespace: q8run
spec:
  name: q8run
  owner: q8run_app
  cluster:
    name: shared-pg
---
apiVersion: postgresql.cnpg.io/v1
kind: Database
metadata:
  name: resonate
  namespace: q8run
spec:
  name: resonate
  owner: resonate_app
  cluster:
    name: shared-pg
---
apiVersion: postgresql.cnpg.io/v1
kind: Database
metadata:
  name: flyte
  namespace: q8run
spec:
  name: flyte
  owner: flyte_app
  cluster:
    name: shared-pg
```

The `passwordSecret` Secrets are `kubernetes.io/basic-auth` Secrets with `username` and `password` keys.

## Secrets the chart reads

- q8run: the Secret named by chart `existingSecret` holds `Q8_JWT_SECRET`, `Q8_VAULT_SECRET` and `Q8_DB_URL`, for example `postgres://q8run_app:<password>@shared-pg-rw.q8run.svc:5432/q8run`. `Q8_DB_URL` makes the chart run PostgreSQL cluster mode (see [ADR 0003](../decisions/0003-kubernetes-helm-deployment.md)).
- Resonate: the Secret named by `resonate.existingSecret` holds `RESONATE_STORAGE__POSTGRES__URL`, for example `postgres://resonate_app:<password>@shared-pg-rw.q8run.svc:5432/resonate`.

The Flyte database belongs to the Flyte deployment, outside this chart: point Flyte's own configuration at the `flyte` database and the `flyte_app` role.

## Row-level security

q8run enforces workspace isolation with PostgreSQL row-level security ([ADR 0019](../decisions/0019-postgres-row-level-security.md), proposed). The role in `Q8_DB_URL` (for example `q8run_app`) must be `NOSUPERUSER NOBYPASSRLS`; q8run refuses to start otherwise. Owning the database is fine because policies are forced. To run the PostgreSQL tests locally, connect as such a role:

```sql
CREATE ROLE q8run_app LOGIN PASSWORD '<password>' NOSUPERUSER NOBYPASSRLS;
ALTER DATABASE q8run_test OWNER TO q8run_app;
ALTER SCHEMA public OWNER TO q8run_app;
```
