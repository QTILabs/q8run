//! `q8run migrate-from-z8run`: moves a z8run database and env file to q8run.
//!
//! Migrations V1-V22 are already recorded in a z8run database, so the only
//! schema difference (`integration_bindings.z8_binding_id`, ADR 0025) must be
//! renamed by hand before the first q8run start. PostgreSQL V23 recreates the
//! row-level security policies on that first start.

use anyhow::{bail, Context};
use sqlx::{Connection, PgConnection, SqliteConnection};
use std::path::{Path, PathBuf};

const RENAME: &str =
    "ALTER TABLE integration_bindings RENAME COLUMN z8_binding_id TO q8_binding_id";

/// Renames every `Z8_` variable prefix to `Q8_`; `XZ8_` and similar are kept.
pub fn rename_env(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut prev_word = false;
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        if !prev_word && rest.starts_with("Z8_") {
            out.push_str("Q8_");
            rest = &rest[3..];
            prev_word = true;
            continue;
        }
        prev_word = c.is_ascii_alphanumeric() || c == '_';
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out
}

fn write_env(path: &Path, dry_run: bool) -> anyhow::Result<()> {
    let text =
        std::fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    let mut name = path.as_os_str().to_owned();
    name.push(".q8");
    let target = PathBuf::from(name);
    if target.exists() {
        bail!("{} already exists; refusing to overwrite", target.display());
    }
    if dry_run {
        println!("[dry-run] would write {}", target.display());
        return Ok(());
    }
    std::fs::write(&target, rename_env(&text))?;
    println!(
        "wrote {} (review it; the original is unchanged)",
        target.display()
    );
    Ok(())
}

/// Resolves a data directory, plain path or `sqlite:` URL to the z8run file.
fn sqlite_source(input: &str) -> PathBuf {
    let path = input
        .strip_prefix("sqlite://")
        .or_else(|| input.strip_prefix("sqlite:"))
        .unwrap_or(input);
    let path = path.split('?').next().unwrap_or(path);
    let path = PathBuf::from(path);
    if path.is_dir() {
        path.join("z8run.db")
    } else {
        path
    }
}

async fn migrate_sqlite(input: &str, dry_run: bool) -> anyhow::Result<()> {
    let src = sqlite_source(input);
    if !src.is_file() {
        bail!("{} not found", src.display());
    }
    let dest = src.with_file_name("q8run.db");
    if dest == src {
        bail!(
            "{} is already named q8run.db; point at the z8run database",
            src.display()
        );
    }
    if dest.exists() {
        bail!("{} already exists; refusing to overwrite", dest.display());
    }
    let url = format!("sqlite://{}?mode=ro", src.display());
    let mut conn = SqliteConnection::connect(&url).await?;
    let has: Option<(String,)> = sqlx::query_as(
        "SELECT name FROM pragma_table_info('integration_bindings') WHERE name = 'z8_binding_id'",
    )
    .fetch_optional(&mut conn)
    .await?;
    if has.is_none() {
        bail!("no integration_bindings.z8_binding_id in {}: not a z8run database, or already migrated", src.display());
    }
    if dry_run {
        println!(
            "[dry-run] would copy {} to {} and rename the column",
            src.display(),
            dest.display()
        );
        return Ok(());
    }
    // VACUUM INTO writes a consistent copy even when a WAL file exists; the z8run file stays as the backup.
    sqlx::query("VACUUM INTO ?")
        .bind(dest.to_string_lossy().into_owned())
        .execute(&mut conn)
        .await?;
    conn.close().await?;

    let mut conn = SqliteConnection::connect(&format!("sqlite://{}", dest.display())).await?;
    sqlx::query(RENAME).execute(&mut conn).await?;
    let broken: Vec<(String,)> = sqlx::query_as("SELECT \"table\" FROM pragma_foreign_key_check")
        .fetch_all(&mut conn)
        .await?;
    if !broken.is_empty() {
        bail!("foreign key check failed on {}", dest.display());
    }
    println!(
        "{} is ready; {} is untouched. Point Q8_DB_URL or Q8_DATA_DIR at the new file.",
        dest.display(),
        src.display()
    );
    Ok(())
}

async fn migrate_postgres(url: &str, dry_run: bool, yes: bool) -> anyhow::Result<()> {
    let mut conn = PgConnection::connect(url).await?;
    let has: Option<(i32,)> = sqlx::query_as(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'integration_bindings' AND column_name = 'z8_binding_id'",
    )
    .fetch_optional(&mut conn)
    .await?;
    if has.is_none() {
        bail!("no integration_bindings.z8_binding_id: not a z8run database, or already migrated");
    }
    if dry_run {
        println!("[dry-run] would run: {RENAME}");
        return Ok(());
    }
    if !yes {
        bail!("PostgreSQL is changed in place and q8run cannot back it up: run pg_dump, then repeat with --yes");
    }
    let mut tx = conn.begin().await?;
    sqlx::query(RENAME).execute(&mut *tx).await?;
    tx.commit().await?;
    println!("column renamed. Start q8run with a NOSUPERUSER NOBYPASSRLS role; migration V23 runs on the first start.");
    Ok(())
}

pub async fn run(
    db_url: &str,
    env_file: Option<&Path>,
    dry_run: bool,
    yes: bool,
) -> anyhow::Result<()> {
    if db_url.starts_with("postgres://") || db_url.starts_with("postgresql://") {
        migrate_postgres(db_url, dry_run, yes).await?;
    } else {
        migrate_sqlite(db_url, dry_run).await?;
    }
    if let Some(path) = env_file {
        write_env(path, dry_run)?;
    }
    println!("Also: keep the same vault/JWT secret values, rebuild and re-approve plugins (q8 ABI), and rename x-z8-* connector headers to x-q8-*.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_prefix_is_renamed_only_at_word_start() {
        let input = "Z8_PORT=1\n# Z8_OIDC_ONLY=false\nXZ8_KEEP=1\nA=Z8_x\n";
        assert_eq!(
            rename_env(input),
            "Q8_PORT=1\n# Q8_OIDC_ONLY=false\nXZ8_KEEP=1\nA=Q8_x\n"
        );
    }

    #[tokio::test]
    async fn sqlite_copy_gets_renamed_column_and_original_is_kept() {
        let dir = std::env::temp_dir().join(format!("q8-migrate-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("z8run.db");
        let mut c = SqliteConnection::connect(&format!("sqlite://{}?mode=rwc", src.display()))
            .await
            .unwrap();
        for sql in [
            "CREATE TABLE integration_bindings(z8_binding_id TEXT PRIMARY KEY, workspace_id TEXT)",
            "CREATE TABLE integration_keys(binding_id TEXT NOT NULL REFERENCES integration_bindings(z8_binding_id) ON DELETE CASCADE)",
            "INSERT INTO integration_bindings VALUES('b1','w1')",
        ] {
            sqlx::query(sql).execute(&mut c).await.unwrap();
        }
        c.close().await.unwrap();

        migrate_sqlite(dir.to_str().unwrap(), false).await.unwrap();

        let mut n =
            SqliteConnection::connect(&format!("sqlite://{}", dir.join("q8run.db").display()))
                .await
                .unwrap();
        let row: (String,) = sqlx::query_as("SELECT q8_binding_id FROM integration_bindings")
            .fetch_one(&mut n)
            .await
            .unwrap();
        assert_eq!(row.0, "b1");
        assert!(src.exists());
        // a second run must refuse instead of overwriting
        assert!(migrate_sqlite(dir.to_str().unwrap(), false).await.is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
