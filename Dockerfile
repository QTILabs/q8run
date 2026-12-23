# ============================================================
# q8run – Multi-stage Docker build
# Stage 1: Build Solid frontend (embedded into the binary)
# Stage 2: Build Rust backend
# Stage 3: Minimal runtime image
# ============================================================

# ── Stage 1: Frontend build ─────────────────────────────────
FROM oven/bun:1-debian AS frontend-builder

WORKDIR /build/frontend

COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile

COPY frontend/ .
RUN bun run build

# ── Stage 2: Rust build ─────────────────────────────────────
FROM rust:1.95-bookworm AS backend-builder

WORKDIR /build

# The UI is embedded into the binary (crates/q8run-api embed-ui).
ARG Q8_FEATURES=embed-ui
COPY --from=frontend-builder /build/frontend/dist /build/frontend/dist

# Cache dependencies first
COPY Cargo.toml Cargo.lock ./
COPY vendor/ vendor/
COPY crates/q8run-core/Cargo.toml       crates/q8run-core/Cargo.toml
COPY crates/q8run-api/Cargo.toml        crates/q8run-api/Cargo.toml
COPY crates/q8run-storage/Cargo.toml    crates/q8run-storage/Cargo.toml
COPY crates/q8run-runtime/Cargo.toml    crates/q8run-runtime/Cargo.toml
COPY bins/q8run-cli/Cargo.toml          bins/q8run-cli/Cargo.toml

# Create dummy src files so cargo can resolve deps
RUN mkdir -p crates/q8run-core/src      && echo "" > crates/q8run-core/src/lib.rs && \
    mkdir -p crates/q8run-api/src       && echo "" > crates/q8run-api/src/lib.rs && \
    mkdir -p crates/q8run-storage/src   && echo "" > crates/q8run-storage/src/lib.rs && \
    mkdir -p crates/q8run-runtime/src   && echo "" > crates/q8run-runtime/src/lib.rs && \
    mkdir -p bins/q8run-cli/src         && echo "fn main(){}" > bins/q8run-cli/src/main.rs

RUN cargo build --release --bin q8run --features "${Q8_FEATURES}" 2>/dev/null || true

# Now copy real source and build
COPY crates/ crates/
COPY bins/   bins/

# Invalidate cargo cache for ALL crates (dummy libs must be recompiled)
RUN find crates/ bins/ -name "*.rs" -exec touch {} + && \
    cargo build --release --bin q8run --features "${Q8_FEATURES}"

# ── Stage 3: Runtime ────────────────────────────────────────
FROM debian:bookworm-slim AS runtime

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        ca-certificates \
        libssl3 \
        curl \
    && rm -rf /var/lib/apt/lists/*

# Non-root user
RUN groupadd -r -g 10001 q8run && useradd -r -u 10001 -g q8run -m q8run

WORKDIR /app

# Copy binary
COPY --from=backend-builder /build/target/release/q8run /app/q8run

# Data directory
RUN mkdir -p /data/plugins && chown -R 10001:10001 /app /data

USER q8run

# Defaults
ENV Q8_PORT=7700 \
    Q8_BIND=0.0.0.0 \
    Q8_DATA_DIR=/data \
    Q8_LOG_LEVEL=info

EXPOSE 7700

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:7700/api/v1/health || exit 1

ENTRYPOINT ["/app/q8run"]
CMD ["serve"]
