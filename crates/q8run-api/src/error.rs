//! HTTP error handling.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

/// API HTTP error.
pub struct ApiError {
    pub status: StatusCode,
    pub message: String,
}

impl ApiError {
    pub fn bad_request(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: msg.into(),
        }
    }

    pub fn not_found(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            message: msg.into(),
        }
    }

    pub fn internal(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: msg.into(),
        }
    }

    pub fn forbidden(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            message: msg.into(),
        }
    }

    pub fn unauthorized(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            message: msg.into(),
        }
    }

    pub fn unprocessable(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNPROCESSABLE_ENTITY,
            message: msg.into(),
        }
    }

    pub fn conflict(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            message: msg.into(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = json!({
            "error": {
                "code": self.status.as_u16(),
                "message": self.message,
            }
        });
        (self.status, Json(body)).into_response()
    }
}

impl From<q8run_core::Q8Error> for ApiError {
    fn from(e: q8run_core::Q8Error) -> Self {
        Self::internal(e.to_string())
    }
}

impl From<q8run_storage::StorageError> for ApiError {
    fn from(e: q8run_storage::StorageError) -> Self {
        match &e {
            q8run_storage::StorageError::FlowNotFound(_)
            | q8run_storage::StorageError::UserNotFound(_)
            | q8run_storage::StorageError::IntegrationBindingNotFound(_)
            | q8run_storage::StorageError::IntegrationKeyNotFound(_)
            | q8run_storage::StorageError::ResonatePromiseNotFound(_) => {
                Self::not_found(e.to_string())
            }
            q8run_storage::StorageError::Conflict(_) => Self::conflict(e.to_string()),
            _ => Self::internal(e.to_string()),
        }
    }
}
