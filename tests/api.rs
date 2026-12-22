use axum::{
    body::Body,
    http::{header, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use lan_share::{build_router, AppConfig, AppState, FileRecord, Storage};
use serde_json::Value;
use std::{path::PathBuf, sync::Arc};
use tempfile::TempDir;
use tower::ServiceExt;

async fn test_app() -> (Router, TempDir) {
    let directory = tempfile::tempdir().expect("创建临时目录失败");
    let mut config = AppConfig::default();
    config.data_dir = directory.path().to_path_buf();
    config.min_free_space_bytes = 0;
    config.max_file_size = 1024;
    config.max_total_upload_bytes = 4096;
    config.max_request_bytes = 16 * 1024;
    let storage = Arc::new(
        Storage::open(PathBuf::from(directory.path()), config.clone())
            .await
            .expect("打开存储失败"),
    );
    (build_router(AppState::new(storage, config)), directory)
}

fn upload_request() -> Request<Body> {
    let boundary = "lan-share-test";
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"hello.txt\"\r\nContent-Type: text/plain\r\n\r\nhello lan share\r\n--{boundary}--\r\n"
    );
    Request::builder()
        .method("POST")
        .uri("/api/files")
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .expect("创建上传请求失败")
}

fn unsafe_upload_request() -> Request<Body> {
    let boundary = "lan-share-unsafe-test";
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"page.html\"\r\nContent-Type: text/html\r\n\r\n<script>alert(1)</script>\r\n--{boundary}--\r\n"
    );
    Request::builder()
        .method("POST")
        .uri("/api/files")
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .expect("创建危险 MIME 上传请求失败")
}

async fn response_json(response: axum::response::Response) -> Value {
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("读取响应失败")
        .to_bytes();
    serde_json::from_slice(&bytes).expect("解析 JSON 响应失败")
}

#[tokio::test]
async fn uploads_lists_deletes_and_restores_files() {
    let (app, _directory) = test_app().await;
    let response = app.clone().oneshot(upload_request()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let upload = response_json(response).await;
    let id = upload["files"][0]["id"]
        .as_str()
        .expect("上传响应缺少文件 ID")
        .to_string();

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/files")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let files = response_json(response).await;
    assert_eq!(files.as_array().unwrap().len(), 1);

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/files/{id}/open"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let open_response = response_json(response).await;
    assert_eq!(open_response["url"], format!("/api/files/{id}"));

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!("/api/files/{id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/trash")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let trash = response_json(response).await;
    assert_eq!(trash.as_array().unwrap().len(), 1);

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/trash/{id}/restore"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/files")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let restored = response_json(response).await;
    assert_eq!(restored.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn protects_api_when_access_token_is_configured() {
    let directory = tempfile::tempdir().expect("创建临时目录失败");
    let mut config = AppConfig::default();
    config.data_dir = directory.path().to_path_buf();
    config.access_token = Some("secret-token".to_string());
    config.min_free_space_bytes = 0;
    let storage = Arc::new(
        Storage::open(directory.path().to_path_buf(), config.clone())
            .await
            .expect("打开存储失败"),
    );
    let app = build_router(AppState::new(storage, config));

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/files")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/auth")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"token":"secret-token"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let cookie = response
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/files")
                .header(header::COOKIE, cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn recovers_from_manifest_backup() {
    let directory = tempfile::tempdir().expect("创建临时目录失败");
    let record = FileRecord {
        id: "backup-id".to_string(),
        name: "backup.txt".to_string(),
        stored_name: "backup-id.txt".to_string(),
        mime: "text/plain".to_string(),
        size: 6,
        uploaded_at: 1,
        thumbnail_name: None,
    };
    tokio::fs::write(directory.path().join("manifest.json"), b"{invalid json")
        .await
        .unwrap();
    tokio::fs::write(
        directory.path().join("manifest.json.bak"),
        serde_json::to_vec(&vec![record]).unwrap(),
    )
    .await
    .unwrap();
    let mut config = AppConfig::default();
    config.data_dir = directory.path().to_path_buf();
    let storage = Storage::open(directory.path().to_path_buf(), config)
        .await
        .expect("打开存储失败");
    assert_eq!(storage.list_files().await.len(), 1);
}

#[tokio::test]
async fn unsafe_files_are_downloaded_with_security_headers() {
    let (app, _directory) = test_app().await;
    let response = app.clone().oneshot(unsafe_upload_request()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let upload = response_json(response).await;
    let id = upload["files"][0]["id"].as_str().unwrap();
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/files/{id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers().get(header::CONTENT_DISPOSITION).unwrap(),
        "attachment; filename*=UTF-8''page.html"
    );
    assert_eq!(
        response.headers().get("x-content-type-options").unwrap(),
        "nosniff"
    );
    assert!(response.headers().contains_key("content-security-policy"));
}

#[tokio::test]
async fn opening_missing_file_returns_not_found() {
    let (app, _directory) = test_app().await;
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/files/missing/open")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}
