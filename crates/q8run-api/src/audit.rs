//! Workspace audit log (ADR 0027): recording from handlers and the admin read API.
//!
//! Events are appended after the action succeeded. A failed append is logged
//! and does not fail the request. Metadata is built from named fields by the
//! caller; request bodies, tokens, keys and secret values are never passed in.

use std::sync::Arc;

use axum::extract::{Query, State};
use axum::Json;
use chrono::{DateTime, SecondsFormat, Utc};
use q8run_storage::repository::{AuditEvent, AuditEventQuery, NewAuditEvent};
use serde::Deserialize;
use tracing::error;
use uuid::Uuid;

use crate::error::ApiError;
use crate::state::AppState;
use crate::workspace::WorkspaceContext;

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 200;
const MAX_METADATA_BYTES: usize = 2048;

/// What an event is about: a flow, a vault key, a member, an invite.
pub struct Target {
    kind: &'static str,
    id: Option<String>,
    name: Option<String>,
}

impl Target {
    pub fn new(kind: &'static str, id: impl ToString) -> Self {
        Self {
            kind,
            id: Some(id.to_string()),
            name: None,
        }
    }

    pub fn named(mut self, name: impl ToString) -> Self {
        self.name = Some(name.to_string());
        self
    }
}

/// Appends an event for an action done by the authorised member in `ctx`.
pub async fn record(
    state: &AppState,
    ctx: &WorkspaceContext,
    action: &str,
    target: Target,
    metadata: serde_json::Value,
) {
    record_for(
        state,
        ctx.workspace_id,
        Some(ctx.user_id),
        action,
        target,
        metadata,
    )
    .await;
}

/// Appends an event with an explicit workspace and actor (for example when an
/// invitee joins, which has no workspace context yet).
pub async fn record_for(
    state: &AppState,
    workspace_id: Uuid,
    actor_user_id: Option<Uuid>,
    action: &str,
    target: Target,
    metadata: serde_json::Value,
) {
    let metadata = if metadata.to_string().len() > MAX_METADATA_BYTES {
        serde_json::json!({ "truncated": true })
    } else {
        metadata
    };
    let event = NewAuditEvent {
        workspace_id,
        actor_user_id,
        action: action.to_owned(),
        target_type: target.kind.to_owned(),
        target_id: target.id,
        target_name: target.name,
        metadata,
    };
    if let Err(error) = state.workspaces.append_audit_event(event).await {
        error!(%error, action, %workspace_id, "Audit event could not be recorded");
    }
}

#[derive(Debug, Deserialize)]
pub struct AuditListParams {
    limit: Option<i64>,
    before: Option<String>,
    action: Option<String>,
}

/// Cursor of an event: `<created_at, microseconds, UTC>_<event id>`.
fn cursor_of(event: &AuditEvent) -> String {
    format!(
        "{}_{}",
        event
            .created_at
            .to_rfc3339_opts(SecondsFormat::Micros, true),
        event.id
    )
}

fn parse_cursor(cursor: &str) -> Option<(DateTime<Utc>, Uuid)> {
    let (at, id) = cursor.rsplit_once('_')?;
    let at = DateTime::parse_from_rfc3339(at).ok()?.with_timezone(&Utc);
    Some((at, id.parse().ok()?))
}

/// Actions are lowercase words joined by `.` or `_`; a trailing `.` filters by area.
fn valid_action_filter(action: &str) -> bool {
    !action.is_empty()
        && action.len() <= 64
        && action
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b == b'.' || b == b'_')
}

/// GET /api/v1/w/{slug}/audit-events (admin or owner), newest first.
pub async fn list_audit_events(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
    Query(params): Query<AuditListParams>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ctx.require_admin()?;
    let limit = params.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let before = match params.before.as_deref() {
        None => None,
        Some(cursor) => {
            Some(parse_cursor(cursor).ok_or_else(|| ApiError::bad_request("Invalid cursor"))?)
        }
    };
    let action = match params.action {
        Some(action) if valid_action_filter(&action) => Some(action),
        Some(_) => return Err(ApiError::bad_request("Invalid action filter")),
        None => None,
    };
    // One extra row tells whether another page exists.
    let mut events = state
        .workspaces
        .list_audit_events_in_workspace(
            ctx.workspace_id,
            &AuditEventQuery {
                limit: limit + 1,
                before,
                action,
            },
        )
        .await?;
    let has_more = events.len() as i64 > limit;
    events.truncate(limit as usize);
    let next_cursor = if has_more {
        events.last().map(cursor_of)
    } else {
        None
    };
    Ok(Json(serde_json::json!({
        "events": events,
        "next_cursor": next_cursor,
    })))
}
