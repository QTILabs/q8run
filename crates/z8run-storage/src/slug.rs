//! Workspace slugs: the URL label of a workspace (ADR 0021).
//!
//! A slug is a label only; access still comes from live membership (and
//! PostgreSQL row-level security), never from knowing a slug.

use std::collections::HashSet;
use uuid::Uuid;

/// Longest valid slug.
const MAX_LEN: usize = 63;
/// Room kept for `-` plus six id characters when a suffix is appended.
const SUFFIX_ROOM: usize = 7;

/// True for `^[a-z0-9][a-z0-9-]{0,62}$`.
pub fn is_valid_slug(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    (1..=MAX_LEN).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

/// Lowercases `input` and turns every run of characters outside `[a-z0-9]`
/// (including all non-ASCII) into one `-`. Trims `-` at both ends and cuts
/// to 63 characters, so the result is valid or empty.
pub fn slugify(input: &str) -> String {
    let mut slug = String::with_capacity(input.len().min(MAX_LEN));
    for c in input.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    cut(&slug, MAX_LEN)
}

/// Cuts to `max` bytes (the input is ASCII) and trims a trailing `-`.
fn cut(slug: &str, max: usize) -> String {
    slug[..slug.len().min(max)].trim_end_matches('-').to_owned()
}

fn id_suffix(id: Uuid) -> String {
    // Workspace ids are UUIDv7 (time-ordered prefix) or UUIDv5, so the tail
    // is the part that differs between workspaces created together.
    id.simple().to_string()[26..].to_owned()
}

/// Slug of a personal workspace: `u-` plus the slugified username.
pub fn personal_slug(username: &str) -> String {
    cut(&format!("u-{}", slugify(username)), MAX_LEN)
}

/// Slug derived from a workspace name; `w-<6 hex>` when nothing usable remains.
pub fn workspace_slug(name: &str, id: Uuid) -> String {
    match slugify(name) {
        s if s.is_empty() => format!("w-{}", id_suffix(id)),
        s => s,
    }
}

/// Appends `-` and six id characters, the collision fallback.
pub fn with_id_suffix(slug: &str, id: Uuid) -> String {
    format!("{}-{}", cut(slug, MAX_LEN - SUFFIX_ROOM), id_suffix(id))
}

/// A workspace awaiting a slug during backfill. `username` is set for a
/// personal workspace (the owner's username).
pub(crate) struct SlugInput {
    pub id: Uuid,
    pub name: String,
    pub username: Option<String>,
}

/// Slugs for pre-existing workspaces, unique within the batch. Personal
/// workspaces are assigned first so their `u-` slugs are the stable ones.
pub(crate) fn backfill_slugs(mut rows: Vec<SlugInput>) -> Vec<(Uuid, String)> {
    rows.sort_by_key(|row| row.username.is_none());
    let mut taken = HashSet::new();
    rows.into_iter()
        .map(|row| {
            let base = match &row.username {
                Some(username) => personal_slug(username),
                None => workspace_slug(&row.name, row.id),
            };
            let slug = if taken.contains(&base) {
                with_id_suffix(&base, row.id)
            } else {
                base
            };
            taken.insert(slug.clone());
            (row.id, slug)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugify_normalizes_case_spaces_and_symbols() {
        assert_eq!(slugify("  Alice  Smith!! "), "alice-smith");
        assert_eq!(slugify("a_b.c--d"), "a-b-c-d");
        assert_eq!(slugify("---"), "");
    }

    #[test]
    fn slugify_drops_non_ascii_and_empty_results_fall_back_to_the_id() {
        assert_eq!(slugify("Zoë Müller"), "zo-m-ller");
        assert_eq!(slugify("日本語"), "");
        let id = Uuid::now_v7();
        let slug = workspace_slug("日本語", id);
        assert!(slug.starts_with("w-") && is_valid_slug(&slug), "{slug}");
    }

    #[test]
    fn slugify_cuts_to_the_limit_without_a_trailing_dash() {
        let slug = slugify(&format!("{} {}", "a".repeat(62), "b"));
        assert_eq!(slug, "a".repeat(62));
        assert!(is_valid_slug(&slug));
        assert!(is_valid_slug(&with_id_suffix(&slug, Uuid::now_v7())));
    }

    #[test]
    fn validity_matches_the_rule() {
        for ok in ["a", "0", "team-1", "u-alice", &"a".repeat(63)] {
            assert!(is_valid_slug(ok), "{ok}");
        }
        for bad in ["", "-a", "A", "a_b", "a b", "é", &"a".repeat(64)] {
            assert!(!is_valid_slug(bad), "{bad}");
        }
    }

    #[test]
    fn backfill_is_valid_and_unique_for_colliding_names() {
        let (a, b, c) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let slugs = backfill_slugs(vec![
            SlugInput {
                id: a,
                name: "Team".into(),
                username: None,
            },
            SlugInput {
                id: b,
                name: "team".into(),
                username: None,
            },
            SlugInput {
                id: c,
                name: "Personal".into(),
                username: Some("Bob Smith".into()),
            },
        ]);
        let by_id: std::collections::HashMap<_, _> = slugs.into_iter().collect();
        assert_eq!(by_id[&c], "u-bob-smith");
        assert_eq!(by_id[&a], "team");
        assert_eq!(by_id[&b], format!("team-{}", id_suffix(b)));
        assert!(by_id.values().all(|s| is_valid_slug(s)));
    }
}
