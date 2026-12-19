.PHONY: check fmt clippy build test frontend-check frontend-build ci clean \
       setup docker-build docker-up docker-down docker-logs

# ─── Quick checks (run before committing) ───────────────────────────
check: fmt clippy frontend-check
	@echo "✓ All checks passed"

# ─── Full CI pipeline (mirrors .github/workflows/ci.yml) ────────────
ci: fmt clippy build test frontend-check frontend-build
	@echo "✓ Full CI passed"

# ─── Rust ────────────────────────────────────────────────────────────
fmt:
	cargo fmt --all -- --check

fmt-fix:
	cargo fmt --all

clippy:
	cargo clippy --all-targets --all-features -- -D warnings

build:
	cargo build --all

test:
	cargo test --all

# ─── Frontend ────────────────────────────────────────────────────────
frontend-check:
	cd frontend && bun run check

frontend-check-fix:
	cd frontend && bun run check:fix

frontend-build:
	cd frontend && bun run build

frontend-dev:
	cd frontend && bun run dev

# ─── Dev server ──────────────────────────────────────────────────────
serve:
	cargo run --bin q8run -- serve

serve-release:
	cargo run --release --bin q8run -- serve

# ─── Fix everything ─────────────────────────────────────────────────
fix: fmt-fix frontend-check-fix
	@echo "✓ All auto-fixes applied"

# ─── Setup (first time) ─────────────────────────────────────────────
setup:
	@test -f .env || cp .env.example .env
	cd frontend && bun install --frozen-lockfile
	@echo "✓ Setup complete. Run 'make serve' to start the server"

# ─── Docker ─────────────────────────────────────────────────────────
docker-build:
	docker compose -f docker-compose.yml -f docker-compose.build.yml build

docker-up:
	docker compose up -d

docker-down:
	docker compose down

docker-logs:
	docker compose logs -f

# ─── Clean ───────────────────────────────────────────────────────────
clean:
	cargo clean
	rm -rf frontend/dist
