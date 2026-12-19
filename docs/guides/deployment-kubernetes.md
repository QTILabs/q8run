---
title: Deploy on Kubernetes
description: Install q8run with the Helm chart, required Secret keys, values reference, PostgreSQL cluster mode and shared-database requirements.
---

# Deploy on Kubernetes

:::warning
The Helm chart has been linted, rendered and validated with kubeconform, but **it has not been run on a live cluster** ([status](../status.md)). Likewise, the Resonate companion, script jobs and the CloudNativePG example are unverified on a real cluster. Test in a non-production namespace first.
:::

The chart lives in `deploy/helm/q8run`. Rationale: [ADR 0003](../decisions/0003-kubernetes-helm-deployment.md).

## Install

1. Create the Secret the chart loads with `envFrom` (placeholders, not real values):

   ```bash
   kubectl create namespace q8run
   kubectl -n q8run create secret generic q8run-secrets \
     --from-literal=Q8_JWT_SECRET='<random-secret>' \
     --from-literal=Q8_VAULT_SECRET='<random-secret>'
   ```

2. Install:

   ```bash
   helm install q8run deploy/helm/q8run -n q8run \
     --set existingSecret=q8run-secrets \
     --set config.publicBaseUrl=https://q8run.example.com \
     --set ingress.enabled=true \
     --set ingress.host=q8run.example.com
   ```

3. Without an ingress, reach the UI with `kubectl -n q8run port-forward svc/<release-fullname> 7700:7700`.

### Secret keys

`existingSecret` is required (the schema rejects an empty value).

| Key | Required | Meaning |
| --- | --- | --- |
| `Q8_JWT_SECRET` | yes | Signs session tokens. |
| `Q8_VAULT_SECRET` | yes | Encrypts the credential vault. |
| `Q8_DB_URL` | for PostgreSQL | PostgreSQL connection URL. Without it the server uses SQLite under `/data`. |
| `Q8_OIDC_CLIENT_SECRET` | for SSO | OIDC client secret ([authentication](authentication-and-workspaces.md)). |

## Values reference

Defaults are from `values.yaml`; constraints from `values.schema.json` and the template checks.

| Value | Default | Meaning |
| --- | --- | --- |
| `image.repository` | `ghcr.io/qtilabs/q8run-api` | Image repository. |
| `image.tag` | `""` | Empty means the chart `appVersion` (`0.1.0`). |
| `image.pullPolicy` | `IfNotPresent` | `Always`, `IfNotPresent` or `Never`. |
| `imagePullSecrets` | `[]` | Registry pull secrets. |
| `replicaCount` | `1` | Integer ≥ 1. More than 1 needs PostgreSQL, see [below](#replicas-and-cluster-mode). |
| `cluster.postgres` | `false` | Operator declaration; must be `true` when `replicaCount > 1`. Startup verifies the real DB URL. |
| `existingSecret` | `""` | Required Secret name (see above). |
| `config.logLevel` | `info` | `Q8_LOG_LEVEL`. |
| `config.publicBaseUrl` | `""` | `Q8_PUBLIC_BASE_URL`, e.g. `https://q8run.example.com`. Required with OIDC. |
| `config.corsOrigins` | `""` | `Q8_CORS_ORIGINS`. |
| `config.cookieSecure` | `true` | `Q8_COOKIE_SECURE`. |
| `config.trustProxy` | `true` | `Q8_TRUST_PROXY`. |
| `config.trustedProxies` | `""` | `Q8_TRUSTED_PROXIES`. |
| `config.egressPolicy` | `strict` | `Q8_EGRESS_POLICY`. |
| `config.egressAllow` | `""` | `Q8_EGRESS_ALLOW`. In-cluster targets (hosts/IPs/CIDRs) must be listed. Resonate and Duckle hosts are added automatically. |
| `config.resonateUrl` | `""` | `Q8_RESONATE_URL`, default for Resonate nodes. Defaults to the in-chart Service when `resonate.enabled`. |
| `config.duckleUrl` | `""` | `Q8_DUCKLE_URL`, default server URL for Duckle nodes. |
| `oidc.enabled` | `false` | Requires `config.publicBaseUrl`, `oidc.issuerUrl`, `oidc.clientId`. |
| `oidc.issuerUrl` | `""` | `Q8_OIDC_ISSUER`. |
| `oidc.clientId` | `""` | `Q8_OIDC_CLIENT_ID`. The secret comes from `existingSecret`. |
| `oidc.autoProvision` | `true` | `Q8_OIDC_AUTO_PROVISION`. |
| `oidc.only` | `false` | `Q8_OIDC_ONLY`: disables password login/registration. No break-glass. |
| `oidc.buttonLabel` | `""` | Login button text, max 64 chars. |
| `oidc.scopes` | `""` | Extra space-separated scopes after `openid email`. |
| `oidc.groupsClaim` | `""` | ID-token groups claim, max 64 chars (default `groups`). |
| `resonate.enabled` | `false` | Deploy the Resonate companion (one replica, image `resonatehqio/resonate:v0.9.8`). |
| `resonate.existingSecret` | `""` | Required when enabled; Secret with key `RESONATE_STORAGE__POSTGRES__URL`. |
| `resonate.publicKeySecret` | `""` | Required when enabled; Secret holding `public.pem`. |
| `scripts.enabled` | `false` | Enable isolated script jobs ([ADR 0011](../decisions/0011-isolated-script-jobs.md)). |
| `scripts.images.typescript` / `python` / `bash` | `""` | Required when enabled; each must match `^.+@sha256:[a-f0-9]{64}$`. |
| `extraEnv` | `[]` | Extra container env. `Q8_CLUSTER_MODE` and the script-job variables are chart-managed and rejected. |
| `persistence.enabled` | `true` | Mounts a volume at `/data`. |
| `persistence.size` | `5Gi` | PVC size. |
| `persistence.storageClass` | `""` | Storage class. |
| `persistence.accessMode` | `ReadWriteOnce` | PVC access mode. |
| `persistence.existingClaim` | `""` | Use an existing PVC instead of creating one. |
| `resources` | requests 100m CPU / 256Mi, limit 1Gi memory | Container resources. |
| `service.type` / `service.port` | `ClusterIP` / `7700` | `ClusterIP`, `NodePort` or `LoadBalancer`; port 1–65535. |
| `ingress.enabled` | `false` | Requires `ingress.host`. |
| `ingress.className`, `ingress.annotations`, `ingress.host` | empty | Ingress class, annotations, host. Path `/` (Prefix) routes to the Service. |
| `ingress.tls.secretName` | `""` | When set, the ingress terminates TLS for `ingress.host` with that Secret. |
| `podSecurityContext`, `securityContext` | non-root UID/GID 10001, read-only root FS, drop ALL | Pod and container security context. |
| `nodeSelector`, `tolerations`, `affinity` | empty | Scheduling. |
| `serviceAccount.create` / `.name` | `true` / `""` | Service account. |

## Persistence and SQLite

The server's data directory is `/data` ([ADR 0024](../decisions/0024-helm-blueprint-data-path-and-values.md)). With no `Q8_DB_URL` the server uses SQLite there, so keep `persistence.enabled=true`. The root filesystem is read-only; only `/tmp` and `/data` are writable.

## Replicas and cluster mode

- One replica uses a `Recreate` strategy; more use `RollingUpdate`.
- `replicaCount > 1` **requires** `cluster.postgres=true` **and** `persistence.enabled=false`; the chart fails to render otherwise.
- With more than one replica the chart sets `Q8_CLUSTER_MODE=true`. PostgreSQL then coordinates execution ownership, global hook limits and cancellation, cross-pod events and advisory presence ([status](../status.md)).
- Put a PostgreSQL URL in `Q8_DB_URL` in the Secret.

```bash
helm upgrade --install q8run deploy/helm/q8run -n q8run \
  --set existingSecret=q8run-secrets \
  --set replicaCount=3 --set cluster.postgres=true --set persistence.enabled=false
```

### Plugins in cluster mode

Approved plugins are stored in PostgreSQL and loaded at pod start ([ADR 0015](../decisions/0015-cluster-plugin-store.md)). The chart notes print this procedure:

```bash
kubectl cp <dir> <pod>:/tmp/<dir>
kubectl exec <pod> -- q8run plugin install /tmp/<dir> --approve
kubectl rollout restart deployment/<release-fullname>
```

See [plugins](plugins.md).

## Shared PostgreSQL and row-level security

q8run isolates workspaces with PostgreSQL row-level security ([ADR 0019](../decisions/0019-postgres-row-level-security.md)). The role in `Q8_DB_URL` must be `NOSUPERUSER NOBYPASSRLS`; q8run refuses to start with a superuser or `BYPASSRLS` role. Owning the database is fine.

```sql
CREATE ROLE q8run_app LOGIN PASSWORD '<password>' NOSUPERUSER NOBYPASSRLS;
```

[SHARED_POSTGRES.md](../knowledge/SHARED_POSTGRES.md) has a CloudNativePG example that serves q8run and Resonate from one cluster with a database and role each (example only, not validated on a live cluster). The Resonate role's URL goes in the `resonate.existingSecret` Secret.

## Health and readiness

| Probe | Path | Notes |
| --- | --- | --- |
| startup, liveness | `/api/v1/health` | Startup allows 30 × 5 s. |
| readiness | `/api/v1/ready` | Checked every 10 s; the API readiness check pings storage. |

## Resonate companion

Set `resonate.enabled=true` with `resonate.existingSecret` and `resonate.publicKeySecret`. The chart runs one `resonate` pod (port 8001) and points `Q8_RESONATE_URL` at `http://<release>-resonate:8001` unless `config.resonateUrl` overrides it. Design: [ADR 0010](../decisions/0010-resonate-bridge.md). No live Resonate smoke has been run.

## Script jobs

`scripts.enabled=true` lets the API create Kubernetes Jobs for `script` nodes. It mounts the service-account token, creates RBAC and a deny-all NetworkPolicy for runner pods (labelled `q8run.io/script-runner`). All three images must be pinned by digest. Cluster scheduling and policy enforcement are unverified ([ADR 0011](../decisions/0011-isolated-script-jobs.md)).

## Outbound requests

With `config.egressPolicy: strict`, flow nodes cannot reach in-cluster services unless the host, IP or CIDR is in `config.egressAllow`.

See also [configuration](configuration.md) and [authentication and workspaces](authentication-and-workspaces.md).
