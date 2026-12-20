//! Workspace authorization: slug-resolving live-membership middleware and the
//! workspace management routes.
//!
//! The workspace is named by the `{slug}` of `/api/v1/w/{slug}/...`. A slug is
//! only a label: every request re-reads the caller's membership, so removing a
//! member takes effect immediately, and an unknown slug and a workspace the
//! caller is not in are both 404. Global `Claims::roles` and request-body ids
//! never authorize anything here.

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::Request;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use q8run_storage::repository::{InviteAcceptOutcome, NewInvite, WorkspaceInvite, WorkspaceRole};
use q8run_storage::slug::is_valid_slug;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

use crate::auth::Claims;
use crate::error::ApiError;
use crate::state::AppState;

/// The caller's live membership in the workspace named by the URL slug.
#[derive(Debug, Clone)]
pub struct WorkspaceContext {
    pub user_id: Uuid,
    pub workspace_id: Uuid,
    pub slug: String,
    pub role: WorkspaceRole,
}

impl WorkspaceContext {
    /// Mutations of flows and vault access need `developer`, `admin` or `owner`.
    pub fn require_developer(&self) -> Result<(), ApiError> {
        if self.role.rank() >= WorkspaceRole::Developer.rank() {
            Ok(())
        } else {
            Err(ApiError::forbidden("Developer role or higher required"))
        }
    }

    /// Member, invite and group-mapping administration needs `admin` or `owner`.
    pub fn require_admin(&self) -> Result<(), ApiError> {
        if self.role.rank() >= WorkspaceRole::Admin.rank() {
            Ok(())
        } else {
            Err(ApiError::forbidden("Admin or owner role required"))
        }
    }
}

/// Resolves `slug` to a workspace the user is a live member of. An unknown
/// slug and a non-member get the same 404, so slugs cannot be enumerated.
pub(crate) async fn resolve_member(
    state: &AppState,
    slug: &str,
    user_id: Uuid,
) -> Result<WorkspaceContext, ApiError> {
    let not_found = || ApiError::not_found("Workspace not found");
    if !is_valid_slug(slug) {
        return Err(not_found());
    }
    let workspace_id = state
        .workspaces
        .workspace_id_by_slug(slug)
        .await?
        .ok_or_else(not_found)?;
    let role = state
        .workspaces
        .get_workspace_role(workspace_id, user_id)
        .await?
        .ok_or_else(not_found)?;
    Ok(WorkspaceContext {
        user_id,
        workspace_id,
        slug: slug.to_owned(),
        role,
    })
}

/// Resolves the URL's workspace slug and inserts a [`WorkspaceContext`]. Must
/// run after `jwt_middleware`.
pub async fn workspace_middleware(
    State(state): State<Arc<AppState>>,
    Path(params): Path<HashMap<String, String>>,
    mut req: Request<Body>,
    next: Next,
) -> Result<Response, ApiError> {
    let claims = req
        .extensions()
        .get::<Claims>()
        .cloned()
        .ok_or_else(|| ApiError::unauthorized("Missing authentication"))?;
    let slug = params
        .get("slug")
        .ok_or_else(|| ApiError::not_found("Workspace not found"))?;
    let ctx = resolve_member(&state, slug, claims.sub).await?;
    req.extensions_mut().insert(ctx);
    Ok(next.run(req).await)
}

/// Routes that only need a user session: the workspace list, creation and the
/// invite links (the invitee is not a member yet).
pub fn user_routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/workspaces", get(list_workspaces).post(create_workspace))
        .route("/invites/{token}", get(invite_preview))
        .route("/invites/{token}/accept", post(accept_invite))
}

/// Workspace administration, mounted under `/w/{slug}` behind
/// `workspace_middleware`.
pub fn scoped_routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/members", get(list_members).post(add_member))
        .route("/members/{user_id}", delete(remove_member))
        .route("/invites", get(list_invites).post(create_invite))
        .route("/invites/{invite_id}", delete(revoke_invite))
        .route(
            "/group-mappings",
            get(list_group_mappings).post(create_group_mapping),
        )
        .route("/group-mappings/{mapping_id}", delete(delete_group_mapping))
}

/// GET /api/v1/workspaces
async fn list_workspaces(
    State(state): State<Arc<AppState>>,
    axum::Extension(claims): axum::Extension<Claims>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let workspaces = state
        .workspaces
        .list_workspaces_for_user(claims.sub)
        .await?;
    Ok(Json(serde_json::json!({ "workspaces": workspaces })))
}

#[derive(Debug, Deserialize)]
struct CreateWorkspaceRequest {
    name: String,
    slug: Option<String>,
}

/// POST /api/v1/workspaces
///
/// Without `slug`, one is derived from the name; an explicit slug must match
/// `^[a-z0-9][a-z0-9-]{0,62}$` (422) and be free (409).
async fn create_workspace(
    State(state): State<Arc<AppState>>,
    axum::Extension(claims): axum::Extension<Claims>,
    Json(payload): Json<CreateWorkspaceRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let name = payload.name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(ApiError::bad_request(
            "Workspace name must be 1-100 characters",
        ));
    }
    if let Some(slug) = payload.slug.as_deref().filter(|s| !is_valid_slug(s)) {
        return Err(ApiError::unprocessable(format!(
            "Invalid slug '{slug}': use 1-63 lowercase letters, digits or '-', starting with a letter or digit"
        )));
    }
    let workspace = state
        .workspaces
        .create_workspace(claims.sub, name, payload.slug.as_deref())
        .await?;
    Ok(Json(serde_json::json!({
        "id": workspace.id,
        "name": workspace.name,
        "slug": workspace.slug,
        "role": WorkspaceRole::Owner,
    })))
}

const GRANTABLE_ROLES: &str = "Role must be 'admin', 'developer' or 'viewer'";

#[derive(Debug, Deserialize)]
struct AddMemberRequest {
    email: String,
    role: WorkspaceRole,
}

/// POST /api/v1/workspaces/{id}/members
///
/// Adds an existing q8run user by email as `admin`, `developer` or `viewer`.
async fn add_member(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
    Json(payload): Json<AddMemberRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ctx.require_admin()?;
    let (workspace_id, caller_role) = (ctx.workspace_id, ctx.role);
    if payload.role == WorkspaceRole::Owner {
        return Err(ApiError::bad_request(GRANTABLE_ROLES));
    }
    let user = state
        .user_storage
        .get_user_by_email(payload.email.trim())
        .await
        .map_err(|error| match error {
            q8run_storage::StorageError::UserNotFound(_) => ApiError::not_found("User not found"),
            error => error.into(),
        })?;
    // Adding an existing member rewrites its role, so an admin must not touch an owner.
    if caller_role != WorkspaceRole::Owner
        && state
            .workspaces
            .get_workspace_role(workspace_id, user.id)
            .await?
            == Some(WorkspaceRole::Owner)
    {
        return Err(ApiError::forbidden("Only an owner can change an owner"));
    }
    state
        .workspaces
        .add_workspace_member(workspace_id, user.id, payload.role)
        .await?;
    crate::audit::record(
        &state,
        &ctx,
        "member.add",
        crate::audit::Target::new("member", user.id).named(&user.username),
        serde_json::json!({ "role": payload.role }),
    )
    .await;
    Ok(Json(serde_json::json!({
        "workspace_id": workspace_id,
        "user_id": user.id,
        "role": payload.role,
    })))
}

/// DELETE /api/v1/workspaces/{id}/members/{user_id}
async fn remove_member(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
    Path((_, user_id)): Path<(String, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ctx.require_admin()?;
    let (workspace_id, caller_role) = (ctx.workspace_id, ctx.role);
    if caller_role != WorkspaceRole::Owner
        && state
            .workspaces
            .get_workspace_role(workspace_id, user_id)
            .await?
            == Some(WorkspaceRole::Owner)
    {
        return Err(ApiError::forbidden("Only an owner can remove an owner"));
    }
    let removed_name = state
        .user_storage
        .get_user_by_id(user_id)
        .await
        .ok()
        .map(|user| user.username);
    state
        .workspaces
        .remove_workspace_member(workspace_id, user_id)
        .await?;
    let mut target = crate::audit::Target::new("member", user_id);
    if let Some(name) = removed_name {
        target = target.named(name);
    }
    crate::audit::record(&state, &ctx, "member.remove", target, serde_json::json!({})).await;
    Ok(Json(serde_json::json!({ "removed": user_id })))
}

/// GET /api/v1/workspaces/{id}/group-mappings
async fn list_group_mappings(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ctx.require_admin()?;
    let workspace_id = ctx.workspace_id;
    let mappings: Vec<_> = state
        .workspaces
        .list_group_mappings(workspace_id)
        .await?
        .into_iter()
        .map(|m| {
            serde_json::json!({
                "id": m.id, "oidc_group": m.oidc_group, "role": m.role, "created_at": m.created_at,
            })
        })
        .collect();
    Ok(Json(serde_json::json!({ "mappings": mappings })))
}

#[derive(Debug, Deserialize)]
struct CreateGroupMappingRequest {
    oidc_group: String,
    role: WorkspaceRole,
}

/// POST /api/v1/workspaces/{id}/group-mappings
///
/// Maps an OIDC group to `admin`, `developer` or `viewer`; ownership is never granted
/// by a group.
async fn create_group_mapping(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
    Json(payload): Json<CreateGroupMappingRequest>,
) -> Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError> {
    ctx.require_admin()?;
    let workspace_id = ctx.workspace_id;
    if payload.role == WorkspaceRole::Owner {
        return Err(ApiError::bad_request(GRANTABLE_ROLES));
    }
    let group = payload.oidc_group.trim();
    if group.is_empty() || group.chars().count() > 256 {
        return Err(ApiError::bad_request("OIDC group must be 1-256 characters"));
    }
    let mapping = state
        .workspaces
        .create_group_mapping(workspace_id, group, payload.role, Some(ctx.user_id))
        .await?;
    state
        .workspaces
        .reconcile_workspace_group_memberships(workspace_id)
        .await?;
    crate::audit::record(
        &state,
        &ctx,
        "group_mapping.create",
        crate::audit::Target::new("group_mapping", mapping.id).named(&mapping.oidc_group),
        serde_json::json!({ "role": mapping.role }),
    )
    .await;
    Ok((
        axum::http::StatusCode::CREATED,
        Json(serde_json::json!({
            "id": mapping.id,
            "oidc_group": mapping.oidc_group,
            "role": mapping.role,
            "created_at": mapping.created_at,
        })),
    ))
}

/// DELETE /api/v1/workspaces/{id}/group-mappings/{mapping_id}
async fn delete_group_mapping(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
    Path((_, mapping_id)): Path<(String, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ctx.require_admin()?;
    let workspace_id = ctx.workspace_id;
    state
        .workspaces
        .delete_group_mapping(workspace_id, mapping_id)
        .await?;
    state
        .workspaces
        .reconcile_workspace_group_memberships(workspace_id)
        .await?;
    crate::audit::record(
        &state,
        &ctx,
        "group_mapping.delete",
        crate::audit::Target::new("group_mapping", mapping_id),
        serde_json::json!({}),
    )
    .await;
    Ok(Json(serde_json::json!({ "removed": mapping_id })))
}

const INVITE_PREFIX: &str = "q8inv_";
const INVALID_INVITE: &str = "Invite is invalid or expired";

/// True for `q8inv_` + 43 base64url characters (a 32-byte token).
pub(crate) fn is_invite_token(token: &str) -> bool {
    token.strip_prefix(INVITE_PREFIX).is_some_and(|rest| {
        rest.len() == 43
            && rest
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

pub(crate) fn invite_token_hash(token: &str) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(token.as_bytes()))
}

fn invite_status(invite: &WorkspaceInvite, now: chrono::DateTime<chrono::Utc>) -> &'static str {
    if invite.revoked_at.is_some() {
        "revoked"
    } else if invite.expires_at <= now {
        "expired"
    } else if invite.max_uses.is_some_and(|max| invite.uses_count >= max) {
        "exhausted"
    } else {
        "active"
    }
}

fn invite_json(invite: &WorkspaceInvite) -> serde_json::Value {
    serde_json::json!({
        "id": invite.id,
        "role": invite.role,
        "invited_email": invite.invited_email,
        "max_uses": invite.max_uses,
        "uses_count": invite.uses_count,
        "expires_at": invite.expires_at,
        "created_at": invite.created_at,
        "status": invite_status(invite, chrono::Utc::now()),
    })
}

/// GET /api/v1/workspaces/{id}/members (any member)
async fn list_members(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let workspace_id = ctx.workspace_id;
    let members = state
        .workspaces
        .list_workspace_members(workspace_id)
        .await?;
    Ok(Json(serde_json::json!({ "members": members })))
}

/// Distinguishes an absent field (`None`) from an explicit `null` (`Some(None)`).
fn present_or_null<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

#[derive(Debug, Deserialize)]
struct CreateInviteRequest {
    role: WorkspaceRole,
    email: Option<String>,
    expires_in_hours: Option<i64>,
    #[serde(default, deserialize_with = "present_or_null")]
    max_uses: Option<Option<i64>>,
}

/// POST /api/v1/workspaces/{id}/invites (admin or owner)
///
/// The token is returned once; only its SHA-256 is stored.
async fn create_invite(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
    Json(payload): Json<CreateInviteRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), ApiError> {
    use base64::Engine;
    use rand::RngCore;

    ctx.require_admin()?;
    let workspace_id = ctx.workspace_id;
    if payload.role == WorkspaceRole::Owner {
        return Err(ApiError::bad_request(GRANTABLE_ROLES));
    }
    let email = match payload.email.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(e) if e.len() <= 254 && e.contains('@') => Some(e.to_owned()),
        Some(_) => return Err(ApiError::bad_request("Invalid email address")),
    };
    let hours = payload.expires_in_hours.unwrap_or(168);
    if !(1..=720).contains(&hours) {
        return Err(ApiError::bad_request(
            "expires_in_hours must be between 1 and 720",
        ));
    }
    let max_uses = match payload.max_uses {
        None => Some(1),
        Some(None) if email.is_none() => None,
        Some(None) => {
            return Err(ApiError::bad_request(
                "Unlimited uses are only allowed for invites without an email",
            ))
        }
        Some(Some(n)) if (1..=1000).contains(&n) => Some(n),
        Some(Some(_)) => return Err(ApiError::bad_request("max_uses must be between 1 and 1000")),
    };

    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let token = format!(
        "{INVITE_PREFIX}{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    );
    let invite = state
        .workspaces
        .create_workspace_invite(NewInvite {
            id: Uuid::now_v7(),
            workspace_id,
            token_hash: invite_token_hash(&token),
            invited_email: email,
            role: payload.role,
            created_by: ctx.user_id,
            max_uses,
            expires_at: chrono::Utc::now() + chrono::Duration::hours(hours),
        })
        .await?;
    // Role and limits only: never the token or the invited address.
    crate::audit::record(
        &state,
        &ctx,
        "invite.create",
        crate::audit::Target::new("invite", invite.id),
        serde_json::json!({
            "role": invite.role,
            "max_uses": invite.max_uses,
            "expires_at": invite.expires_at,
            "for_one_email": invite.invited_email.is_some(),
        }),
    )
    .await;
    let base = std::env::var("Q8_PUBLIC_BASE_URL").unwrap_or_default();
    let url = format!("{}/invite/{token}", base.trim_end_matches('/'));
    let mut body = invite_json(&invite);
    body["token"] = token.into();
    body["url"] = url.into();
    Ok((StatusCode::CREATED, Json(body)))
}

/// GET /api/v1/workspaces/{id}/invites (admin or owner)
async fn list_invites(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ctx.require_admin()?;
    let workspace_id = ctx.workspace_id;
    let invites: Vec<_> = state
        .workspaces
        .list_workspace_invites(workspace_id)
        .await?
        .iter()
        .map(invite_json)
        .collect();
    Ok(Json(serde_json::json!({ "invites": invites })))
}

/// DELETE /api/v1/workspaces/{id}/invites/{invite_id} (admin or owner)
async fn revoke_invite(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<WorkspaceContext>,
    Path((_, invite_id)): Path<(String, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ctx.require_admin()?;
    let workspace_id = ctx.workspace_id;
    if !state
        .workspaces
        .revoke_workspace_invite(workspace_id, invite_id, chrono::Utc::now())
        .await?
    {
        return Err(ApiError::not_found("Invite not found"));
    }
    crate::audit::record(
        &state,
        &ctx,
        "invite.revoke",
        crate::audit::Target::new("invite", invite_id),
        serde_json::json!({}),
    )
    .await;
    Ok(Json(serde_json::json!({ "revoked": invite_id })))
}

/// GET /api/v1/invites/{token}
async fn invite_preview(
    State(state): State<Arc<AppState>>,
    Path(token): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if !is_invite_token(&token) {
        return Err(ApiError::not_found(INVALID_INVITE));
    }
    let preview = state
        .workspaces
        .get_invite_preview(&invite_token_hash(&token), chrono::Utc::now())
        .await?
        .ok_or_else(|| ApiError::not_found(INVALID_INVITE))?;
    Ok(Json(serde_json::json!(preview)))
}

/// POST /api/v1/invites/{token}/accept
async fn accept_invite(
    State(state): State<Arc<AppState>>,
    axum::Extension(claims): axum::Extension<Claims>,
    Path(token): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if !is_invite_token(&token) {
        return Err(ApiError::not_found(INVALID_INVITE));
    }
    let user = state.user_storage.get_user_by_id(claims.sub).await?;
    match state
        .workspaces
        .accept_workspace_invite(
            &invite_token_hash(&token),
            user.id,
            &user.email,
            chrono::Utc::now(),
        )
        .await?
    {
        InviteAcceptOutcome::Accepted { workspace_id, role } => {
            let workspace_slug = state.workspaces.workspace_slug(workspace_id).await?;
            crate::audit::record_for(
                &state,
                workspace_id,
                Some(user.id),
                "invite.accept",
                crate::audit::Target::new("member", user.id).named(&user.username),
                serde_json::json!({ "role": role }),
            )
            .await;
            Ok(Json(serde_json::json!({
                "workspace_id": workspace_id,
                "workspace_slug": workspace_slug,
                "role": role,
            })))
        }
        InviteAcceptOutcome::Invalid => Err(ApiError::not_found(INVALID_INVITE)),
        InviteAcceptOutcome::EmailMismatch => Err(ApiError::forbidden(
            "This invite is for a different email address",
        )),
        InviteAcceptOutcome::AlreadyMember => Err(ApiError::conflict(
            "You are already a member of this workspace",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::is_invite_token;

    #[test]
    fn invite_token_shape() {
        let ok = format!("q8inv_{}", "a".repeat(43));
        assert!(is_invite_token(&ok));
        assert!(!is_invite_token(&format!("q8inv_{}", "a".repeat(42))));
        assert!(!is_invite_token(&format!("q8inv_{}/", "a".repeat(42))));
        assert!(!is_invite_token("../x"));
    }
}
