use async_stream::stream;
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Json, Response,
    },
    routing::{delete, get, post},
    Router,
};
use futures_util::Stream;
use image::ImageFormat;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::VecDeque,
    convert::Infallible,
    env,
    io::Cursor,
    net::{IpAddr, Ipv4Addr},
    path::{Component, Path as FsPath, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    fs::{self, File},
    io::AsyncWriteExt,
    process::Command,
    sync::{broadcast, Mutex, RwLock, Semaphore},
    time,
};
use tokio_util::io::ReaderStream;
use tower_http::{services::ServeDir, trace::TraceLayer};
use tracing::warn;
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub data_dir: PathBuf,
    pub port: u16,
    pub https_port: u16,
    pub access_token: Option<String>,
    pub max_file_size: u64,
    pub max_request_bytes: u64,
    pub max_files_per_request: usize,
    pub max_total_upload_bytes: u64,
    pub upload_timeout: Duration,
    pub max_concurrent_uploads: usize,
    pub upload_requests_per_minute: usize,
    pub min_free_space_bytes: u64,
    pub auto_expire_days: Option<u64>,
    pub trash_retention_days: u64,
    pub thumbnail_source_limit: u64,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            data_dir: PathBuf::from("data"),
            port: 3000,
            https_port: 3443,
            access_token: None,
            max_file_size: 512 * 1024 * 1024,
            max_request_bytes: 1024 * 1024 * 1024,
            max_files_per_request: 100,
            max_total_upload_bytes: 512 * 1024 * 1024,
            upload_timeout: Duration::from_secs(30 * 60),
            max_concurrent_uploads: 2,
            upload_requests_per_minute: 60,
            min_free_space_bytes: 128 * 1024 * 1024,
            auto_expire_days: None,
            trash_retention_days: 7,
            thumbnail_source_limit: 32 * 1024 * 1024,
        }
    }
}

impl AppConfig {
    pub fn from_env() -> Self {
        let defaults = Self::default();
        Self {
            data_dir: env::var_os("DATA_DIR")
                .map(PathBuf::from)
                .unwrap_or(defaults.data_dir),
            port: env_u16("PORT", defaults.port),
            https_port: env_u16("HTTPS_PORT", defaults.https_port),
            access_token: env::var("ACCESS_TOKEN")
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty()),
            max_file_size: env_u64("MAX_FILE_SIZE", defaults.max_file_size),
            max_request_bytes: env_u64("MAX_REQUEST_SIZE", defaults.max_request_bytes),
            max_files_per_request: env_usize(
                "MAX_FILES_PER_REQUEST",
                defaults.max_files_per_request,
            )
            .max(1),
            max_total_upload_bytes: env_u64(
                "MAX_TOTAL_UPLOAD_SIZE",
                defaults.max_total_upload_bytes,
            ),
            upload_timeout: Duration::from_secs(
                env_u64("UPLOAD_TIMEOUT_SECS", defaults.upload_timeout.as_secs()).max(1),
            ),
            max_concurrent_uploads: env_usize(
                "MAX_CONCURRENT_UPLOADS",
                defaults.max_concurrent_uploads,
            )
            .max(1),
            upload_requests_per_minute: env_usize(
                "UPLOAD_REQUESTS_PER_MINUTE",
                defaults.upload_requests_per_minute,
            ),
            min_free_space_bytes: env_u64("MIN_FREE_SPACE", defaults.min_free_space_bytes),
            auto_expire_days: optional_days("AUTO_EXPIRE_DAYS"),
            trash_retention_days: env_u64("TRASH_RETENTION_DAYS", defaults.trash_retention_days),
            thumbnail_source_limit: env_u64(
                "THUMBNAIL_SOURCE_LIMIT",
                defaults.thumbnail_source_limit,
            ),
        }
    }
}

fn env_u16(name: &str, default: u16) -> u16 {
    env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(default)
}

fn env_u64(name: &str, default: u64) -> u64 {
    env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(default)
}

fn env_usize(name: &str, default: usize) -> usize {
    env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(default)
}

fn optional_days(name: &str) -> Option<u64> {
    let days = env_u64(name, 0);
    if days > 0 {
        Some(days)
    } else {
        None
    }
}

#[derive(Clone)]
pub struct AppState {
    pub storage: Arc<Storage>,
    pub config: Arc<AppConfig>,
}

impl AppState {
    pub fn new(storage: Arc<Storage>, config: AppConfig) -> Self {
        Self {
            storage,
            config: Arc::new(config),
        }
    }
}

pub struct Storage {
    root: PathBuf,
    trash_root: PathBuf,
    manifest: PathBuf,
    trash_manifest: PathBuf,
    records: RwLock<Vec<FileRecord>>,
    trash: RwLock<Vec<TrashRecord>>,
    mutation: Mutex<()>,
    events: broadcast::Sender<StorageEvent>,
    upload_slots: Semaphore,
    rate_limiter: RateLimiter,
    config: AppConfig,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRecord {
    pub id: String,
    pub name: String,
    pub stored_name: String,
    pub mime: String,
    pub size: u64,
    pub uploaded_at: u64,
    #[serde(default)]
    pub thumbnail_name: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashRecord {
    #[serde(flatten)]
    pub file: FileRecord,
    pub deleted_at: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageEvent {
    kind: String,
    ids: Vec<String>,
}

#[derive(Clone, Debug)]
struct RateLimiter {
    timestamps: Arc<Mutex<VecDeque<Instant>>>,
}

impl RateLimiter {
    fn new() -> Self {
        Self {
            timestamps: Arc::new(Mutex::new(VecDeque::new())),
        }
    }

    async fn allow(&self, limit: usize) -> bool {
        if limit == 0 {
            return true;
        }
        let now = Instant::now();
        let mut timestamps = self.timestamps.lock().await;
        while timestamps
            .front()
            .is_some_and(|timestamp| now.duration_since(*timestamp) >= Duration::from_secs(60))
        {
            timestamps.pop_front();
        }
        if timestamps.len() >= limit {
            return false;
        }
        timestamps.push_back(now);
        true
    }
}

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn bad_request(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: message.into(),
        }
    }

    fn unauthorized() -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            message: "请输入访问令牌".to_string(),
        }
    }

    fn not_found() -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            message: "文件不存在".to_string(),
        }
    }

    fn too_large(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::PAYLOAD_TOO_LARGE,
            message: message.into(),
        }
    }

    fn too_many_requests() -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            message: "上传请求过于频繁，请稍后再试".to_string(),
        }
    }

    fn timeout() -> Self {
        Self {
            status: StatusCode::REQUEST_TIMEOUT,
            message: "上传超时，请重试".to_string(),
        }
    }

    fn insufficient_storage() -> Self {
        Self {
            status: StatusCode::INSUFFICIENT_STORAGE,
            message: "磁盘空间不足".to_string(),
        }
    }

    fn open_failed() -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: "无法调用服务器系统默认程序打开文件，请检查桌面环境".to_string(),
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
    fn not_implemented() -> Self {
        Self {
            status: StatusCode::NOT_IMPLEMENTED,
            message: "当前系统不支持使用默认程序打开文件".to_string(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = self.status;
        let mut response =
            (status, Json(serde_json::json!({ "error": self.message }))).into_response();
        if status == StatusCode::UNAUTHORIZED {
            response
                .headers_mut()
                .insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
        }
        response
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for ApiError {}

impl From<std::io::Error> for ApiError {
    fn from(error: std::io::Error) -> Self {
        warn!(?error, "文件操作失败");
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: "服务器读写文件失败".to_string(),
        }
    }
}

impl From<serde_json::Error> for ApiError {
    fn from(error: serde_json::Error) -> Self {
        warn!(?error, "清单序列化失败");
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: "服务器保存文件清单失败".to_string(),
        }
    }
}

impl From<axum::extract::multipart::MultipartError> for ApiError {
    fn from(error: axum::extract::multipart::MultipartError) -> Self {
        warn!(?error, "multipart 解析失败");
        Self {
            status: StatusCode::BAD_REQUEST,
            message: "上传数据格式不正确".to_string(),
        }
    }
}

impl From<axum::extract::rejection::JsonRejection> for ApiError {
    fn from(error: axum::extract::rejection::JsonRejection) -> Self {
        warn!(?error, "JSON 请求解析失败");
        Self::bad_request("请求数据格式不正确")
    }
}

#[derive(Debug, Deserialize)]
struct DownloadQuery {
    download: Option<u8>,
}

#[derive(Debug, Deserialize)]
struct AuthRequest {
    token: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStatus {
    required: bool,
    authenticated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UploadResponse {
    files: Vec<FileRecord>,
}

#[derive(Debug, Deserialize)]
struct DeleteRequest {
    ids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeleteResponse {
    deleted: Vec<FileRecord>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStats {
    pub file_count: usize,
    pub total_bytes: u64,
    pub trash_count: usize,
    pub available_bytes: u64,
    pub max_total_upload_bytes: u64,
}

impl Storage {
    pub async fn open(root: PathBuf, config: AppConfig) -> Result<Self, ApiError> {
        fs::create_dir_all(&root).await?;
        let trash_root = root.join(".trash");
        fs::create_dir_all(&trash_root).await?;
        let manifest = root.join("manifest.json");
        let trash_manifest = root.join("trash.json");
        let records = load_json_with_recovery(&manifest).await?;
        let trash = load_json_with_recovery(&trash_manifest).await?;
        let (events, _) = broadcast::channel(128);
        Ok(Self {
            root,
            trash_root,
            manifest,
            trash_manifest,
            records: RwLock::new(records),
            trash: RwLock::new(trash),
            mutation: Mutex::new(()),
            events,
            upload_slots: Semaphore::new(config.max_concurrent_uploads),
            rate_limiter: RateLimiter::new(),
            config,
        })
    }

    pub fn subscribe(&self) -> broadcast::Receiver<StorageEvent> {
        self.events.subscribe()
    }

    pub async fn cleanup(&self) -> Result<(), ApiError> {
        if let Some(days) = self.config.auto_expire_days {
            let cutoff = now_unix_seconds().saturating_sub(days.saturating_mul(86_400));
            let ids = self
                .records
                .read()
                .await
                .iter()
                .filter(|record| record.uploaded_at < cutoff)
                .map(|record| record.id.clone())
                .collect::<Vec<_>>();
            if !ids.is_empty() {
                self.delete_records(&ids).await?;
            }
        }
        self.purge_expired_trash().await
    }

    async fn persist_records(&self, records: &[FileRecord]) -> Result<(), ApiError> {
        write_json_atomic(&self.manifest, records).await
    }

    async fn persist_trash(&self, trash: &[TrashRecord]) -> Result<(), ApiError> {
        write_json_atomic(&self.trash_manifest, trash).await
    }

    pub async fn list_files(&self) -> Vec<FileRecord> {
        let mut records = self.records.read().await.clone();
        records.sort_by(|left, right| right.uploaded_at.cmp(&left.uploaded_at));
        records
    }

    pub async fn list_trash(&self) -> Vec<TrashRecord> {
        let mut records = self.trash.read().await.clone();
        records.sort_by(|left, right| right.deleted_at.cmp(&left.deleted_at));
        records
    }

    pub async fn record_by_id(&self, id: &str) -> Option<FileRecord> {
        self.records
            .read()
            .await
            .iter()
            .find(|record| record.id == id)
            .cloned()
    }

    pub async fn add_record(&self, record: FileRecord) -> Result<(), ApiError> {
        let _guard = self.mutation.lock().await;
        let mut records = self.records.write().await;
        records.push(record.clone());
        if let Err(error) = self.persist_records(&records).await {
            records.pop();
            return Err(error);
        }
        drop(records);
        self.publish("uploaded", vec![record.id]);
        Ok(())
    }

    pub async fn delete_records(&self, ids: &[String]) -> Result<Vec<FileRecord>, ApiError> {
        let _guard = self.mutation.lock().await;
        let mut records = self.records.write().await;
        let mut trash = self.trash.write().await;
        let old_records = records.clone();
        let old_trash = trash.clone();
        let removed = records
            .iter()
            .filter(|record| ids.iter().any(|id| id == &record.id))
            .cloned()
            .collect::<Vec<_>>();
        if removed.is_empty() {
            return Err(ApiError::not_found());
        }

        let mut moved = Vec::new();
        if let Err(error) = self.move_records_to_trash(&removed, &mut moved).await {
            self.rollback_moves(&moved).await;
            return Err(error);
        }
        records.retain(|record| !ids.iter().any(|id| id == &record.id));
        trash.extend(removed.iter().cloned().map(|file| TrashRecord {
            file,
            deleted_at: now_unix_seconds(),
        }));
        if let Err(error) = self.persist_records(&records).await {
            *records = old_records;
            *trash = old_trash;
            self.rollback_moves(&moved).await;
            return Err(error);
        }
        if let Err(error) = self.persist_trash(&trash).await {
            *records = old_records;
            *trash = old_trash;
            let _ = self.persist_records(&records).await;
            let _ = self.persist_trash(&trash).await;
            self.rollback_moves(&moved).await;
            return Err(error);
        }
        let removed_ids = removed.iter().map(|record| record.id.clone()).collect();
        drop(trash);
        drop(records);
        self.publish("deleted", removed_ids);
        Ok(removed)
    }

    pub async fn restore_trash(&self, id: &str) -> Result<FileRecord, ApiError> {
        let _guard = self.mutation.lock().await;
        let mut records = self.records.write().await;
        let mut trash = self.trash.write().await;
        let old_records = records.clone();
        let old_trash = trash.clone();
        let position = trash
            .iter()
            .position(|record| record.file.id == id)
            .ok_or_else(ApiError::not_found)?;
        let item = trash[position].clone();
        let mut moved = Vec::new();
        if let Err(error) = self.move_record_from_trash(&item.file, &mut moved).await {
            self.rollback_moves(&moved).await;
            return Err(error);
        }
        trash.remove(position);
        records.push(item.file.clone());
        if let Err(error) = self.persist_records(&records).await {
            *records = old_records;
            *trash = old_trash;
            self.rollback_moves(&moved).await;
            return Err(error);
        }
        if let Err(error) = self.persist_trash(&trash).await {
            *records = old_records;
            *trash = old_trash;
            let _ = self.persist_records(&records).await;
            let _ = self.persist_trash(&trash).await;
            self.rollback_moves(&moved).await;
            return Err(error);
        }
        drop(trash);
        drop(records);
        self.publish("restored", vec![item.file.id.clone()]);
        Ok(item.file)
    }

    pub async fn permanently_delete_trash(&self, id: &str) -> Result<(), ApiError> {
        let _guard = self.mutation.lock().await;
        let mut trash = self.trash.write().await;
        let position = trash
            .iter()
            .position(|record| record.file.id == id)
            .ok_or_else(ApiError::not_found)?;
        let item = trash.remove(position);
        if let Err(error) = self.persist_trash(&trash).await {
            trash.insert(position, item);
            return Err(error);
        }
        if let Some(path) = self.record_path_in_trash(&item.file.stored_name) {
            let _ = fs::remove_file(path).await;
        }
        self.remove_thumbnail_in_trash(&item.file).await;
        drop(trash);
        self.publish("trash-removed", vec![id.to_string()]);
        Ok(())
    }

    async fn purge_expired_trash(&self) -> Result<(), ApiError> {
        if self.config.trash_retention_days == 0 {
            return Ok(());
        }
        let cutoff = now_unix_seconds()
            .saturating_sub(self.config.trash_retention_days.saturating_mul(86_400));
        let _guard = self.mutation.lock().await;
        let mut trash = self.trash.write().await;
        let expired = trash
            .iter()
            .filter(|record| record.deleted_at < cutoff)
            .cloned()
            .collect::<Vec<_>>();
        if expired.is_empty() {
            return Ok(());
        }
        trash.retain(|record| record.deleted_at >= cutoff);
        self.persist_trash(&trash).await?;
        for item in &expired {
            if let Some(path) = self.record_path_in_trash(&item.file.stored_name) {
                let _ = fs::remove_file(path).await;
            }
            self.remove_thumbnail_in_trash(&item.file).await;
        }
        drop(trash);
        self.publish(
            "trash-purged",
            expired.iter().map(|item| item.file.id.clone()).collect(),
        );
        Ok(())
    }

    async fn move_records_to_trash(
        &self,
        records: &[FileRecord],
        moved: &mut Vec<(PathBuf, PathBuf)>,
    ) -> Result<(), ApiError> {
        for record in records {
            if let (Some(source), Some(destination)) = (
                self.record_path(&record.stored_name),
                self.record_path_in_trash(&record.stored_name),
            ) {
                if fs::try_exists(&source).await? {
                    fs::rename(&source, &destination).await?;
                    moved.push((destination, source));
                }
            }
            if let (Some(source), Some(destination)) = (
                self.thumbnail_path(record),
                self.thumbnail_path_in_trash(record),
            ) {
                if fs::try_exists(&source).await? {
                    if let Some(parent) = destination.parent() {
                        fs::create_dir_all(parent).await?;
                    }
                    fs::rename(&source, &destination).await?;
                    moved.push((destination, source));
                }
            }
        }
        Ok(())
    }

    async fn move_record_from_trash(
        &self,
        record: &FileRecord,
        moved: &mut Vec<(PathBuf, PathBuf)>,
    ) -> Result<(), ApiError> {
        if let (Some(source), Some(destination)) = (
            self.record_path_in_trash(&record.stored_name),
            self.record_path(&record.stored_name),
        ) {
            if !fs::try_exists(&source).await? {
                return Err(ApiError::not_found());
            }
            fs::rename(&source, &destination).await?;
            moved.push((destination, source));
        }
        if let (Some(source), Some(destination)) = (
            self.thumbnail_path_in_trash(record),
            self.thumbnail_path(record),
        ) {
            if fs::try_exists(&source).await? {
                if let Some(parent) = destination.parent() {
                    fs::create_dir_all(parent).await?;
                }
                fs::rename(&source, &destination).await?;
                moved.push((destination, source));
            }
        }
        Ok(())
    }

    async fn rollback_moves(&self, moved: &[(PathBuf, PathBuf)]) {
        for (source, destination) in moved.iter().rev() {
            let _ = fs::rename(source, destination).await;
        }
    }

    async fn remove_thumbnail_in_trash(&self, record: &FileRecord) {
        if let Some(path) = self.thumbnail_path_in_trash(record) {
            let _ = fs::remove_file(path).await;
        }
    }

    fn record_path(&self, stored_name: &str) -> Option<PathBuf> {
        safe_join(&self.root, stored_name)
    }

    fn record_path_in_trash(&self, stored_name: &str) -> Option<PathBuf> {
        safe_join(&self.trash_root, stored_name)
    }

    fn thumbnail_path(&self, record: &FileRecord) -> Option<PathBuf> {
        record
            .thumbnail_name
            .as_deref()
            .and_then(|name| safe_join(&self.root, name))
    }

    fn thumbnail_path_in_trash(&self, record: &FileRecord) -> Option<PathBuf> {
        record
            .thumbnail_name
            .as_deref()
            .and_then(|name| safe_join(&self.trash_root, name))
    }

    pub async fn stats(&self) -> Result<StorageStats, ApiError> {
        let records = self.records.read().await;
        let trash = self.trash.read().await;
        let total_bytes = records.iter().map(|record| record.size).sum();
        let available_bytes = fs2::available_space(&self.root)?;
        Ok(StorageStats {
            file_count: records.len(),
            total_bytes,
            trash_count: trash.len(),
            available_bytes,
            max_total_upload_bytes: self.config.max_total_upload_bytes,
        })
    }

    fn publish(&self, kind: &str, ids: Vec<String>) {
        let _ = self.events.send(StorageEvent {
            kind: kind.to_string(),
            ids,
        });
    }
}

async fn load_json_with_recovery<T>(path: &FsPath) -> Result<Vec<T>, ApiError>
where
    T: DeserializeOwned,
{
    let candidates = [
        path.to_path_buf(),
        sibling_path(path, "bak"),
        sibling_path(path, "tmp"),
    ];
    let mut saw_invalid = false;
    for candidate in candidates {
        match fs::read_to_string(&candidate).await {
            Ok(contents) => match serde_json::from_str::<Vec<T>>(&contents) {
                Ok(records) => {
                    if candidate != path {
                        warn!(path = %candidate.display(), "主清单损坏，已从备份恢复读取");
                    }
                    return Ok(records);
                }
                Err(error) => {
                    saw_invalid = true;
                    warn!(path = %candidate.display(), ?error, "清单内容无效");
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    if saw_invalid {
        warn!(path = %path.display(), "没有找到可恢复的有效清单，使用空清单启动");
    }
    Ok(Vec::new())
}

fn sibling_path(path: &FsPath, suffix: &str) -> PathBuf {
    PathBuf::from(format!("{}.{}", path.display(), suffix))
}

async fn write_json_atomic<T: Serialize + ?Sized>(
    path: &FsPath,
    value: &T,
) -> Result<(), ApiError> {
    let temporary = sibling_path(path, "tmp");
    let backup = sibling_path(path, "bak");
    let contents = serde_json::to_vec_pretty(value)?;
    let mut file = File::create(&temporary).await?;
    file.write_all(&contents).await?;
    file.flush().await?;
    file.sync_all().await?;
    drop(file);

    let had_original = fs::try_exists(path).await?;
    if had_original {
        let _ = fs::remove_file(&backup).await;
        fs::rename(path, &backup).await?;
    }
    if let Err(error) = fs::rename(&temporary, path).await {
        if had_original {
            let _ = fs::rename(&backup, path).await;
        }
        let _ = fs::remove_file(&temporary).await;
        return Err(error.into());
    }
    Ok(())
}

pub fn build_router(state: AppState) -> Router {
    let body_limit = usize::try_from(state.config.max_request_bytes).unwrap_or(usize::MAX);
    Router::new()
        .route("/api/session", get(session_status))
        .route("/api/auth", post(authenticate).delete(logout))
        .route(
            "/api/files",
            get(list_files).post(upload_files).delete(delete_files),
        )
        .route("/api/files/:id/thumbnail", get(serve_thumbnail))
        .route("/api/files/:id/open", post(open_file))
        .route("/api/files/:id", get(serve_file).delete(delete_file))
        .route("/api/storage", get(storage_stats))
        .route("/api/trash", get(list_trash))
        .route("/api/trash/:id/restore", post(restore_file))
        .route("/api/trash/:id", delete(permanently_delete_trash))
        .route("/api/events", get(events))
        .fallback_service(ServeDir::new("web").append_index_html_on_directories(true))
        .layer(DefaultBodyLimit::max(body_limit))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

async fn session_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<SessionStatus>, ApiError> {
    Ok(Json(SessionStatus {
        required: state.config.access_token.is_some(),
        authenticated: is_authorized(&headers, &state.config.access_token),
    }))
}

async fn authenticate(
    State(state): State<AppState>,
    Json(request): Json<AuthRequest>,
) -> Result<Response, ApiError> {
    let expected = state
        .config
        .access_token
        .as_deref()
        .ok_or_else(ApiError::unauthorized)?;
    if request.token != expected {
        return Err(ApiError::unauthorized());
    }
    let mut response = Json(SessionStatus {
        required: true,
        authenticated: true,
    })
    .into_response();
    let cookie = format!(
        "lan_share_token={}; Path=/; HttpOnly; SameSite=Lax",
        request.token
    );
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie).map_err(|_| ApiError::bad_request("访问令牌格式不正确"))?,
    );
    Ok(response)
}

async fn logout() -> Response {
    let mut response = Json(serde_json::json!({ "ok": true })).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_static("lan_share_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"),
    );
    response
}

async fn list_files(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<FileRecord>>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    Ok(Json(state.storage.list_files().await))
}

async fn upload_files(
    State(state): State<AppState>,
    headers: HeaderMap,
    multipart: Multipart,
) -> Result<Json<UploadResponse>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    if !state
        .storage
        .rate_limiter
        .allow(state.config.upload_requests_per_minute)
        .await
    {
        return Err(ApiError::too_many_requests());
    }
    let _permit = state
        .storage
        .upload_slots
        .acquire()
        .await
        .map_err(|_| ApiError::too_many_requests())?;
    let result = process_uploads(state.clone(), multipart).await;
    drop(_permit);
    result.map(Json)
}

async fn process_uploads(
    state: AppState,
    mut multipart: Multipart,
) -> Result<UploadResponse, ApiError> {
    let deadline = Instant::now() + state.config.upload_timeout;
    let mut uploaded = Vec::new();
    let mut total_size = 0_u64;

    while let Some(mut field) = next_field(&mut multipart, deadline).await? {
        if uploaded.len() >= state.config.max_files_per_request {
            return Err(ApiError::bad_request(format!(
                "单次最多上传 {} 个文件",
                state.config.max_files_per_request
            )));
        }
        let original_name = field
            .file_name()
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| "未命名文件".to_string());
        let name = sanitize_filename(&original_name);
        let mime = field.content_type().map(normalize_mime).unwrap_or_else(|| {
            mime_guess::from_path(&name)
                .first_or_octet_stream()
                .essence_str()
                .to_string()
        });
        let id = Uuid::new_v4().to_string();
        let extension = safe_extension(&name);
        let stored_name = format!("{id}{extension}");
        let part_path = state.storage.root.join(format!(".upload-{id}.part"));
        let stored_path = state.storage.root.join(&stored_name);
        let mut output = File::create(&part_path).await?;
        let mut size = 0_u64;
        let result = async {
            while let Some(chunk) = next_chunk(&mut field, deadline).await? {
                let chunk_size = chunk.len() as u64;
                if size.saturating_add(chunk_size) > state.config.max_file_size {
                    return Err(ApiError::too_large(format!(
                        "文件超过单文件大小限制 {}",
                        format_bytes(state.config.max_file_size)
                    )));
                }
                if total_size.saturating_add(chunk_size) > state.config.max_total_upload_bytes {
                    return Err(ApiError::too_large(format!(
                        "本次上传超过总大小限制 {}",
                        format_bytes(state.config.max_total_upload_bytes)
                    )));
                }
                let available = fs2::available_space(&state.storage.root)?;
                if available.saturating_sub(state.config.min_free_space_bytes) < chunk_size {
                    return Err(ApiError::insufficient_storage());
                }
                write_with_deadline(&mut output, &chunk, deadline).await?;
                size += chunk_size;
                total_size += chunk_size;
            }
            flush_with_deadline(&mut output, deadline).await?;
            output.sync_all().await?;
            Ok::<(), ApiError>(())
        }
        .await;
        drop(output);
        if let Err(error) = result {
            let _ = fs::remove_file(&part_path).await;
            return Err(error);
        }
        fs::rename(&part_path, &stored_path).await?;

        let thumbnail_name = create_thumbnail(
            &state.storage.root,
            &stored_path,
            &id,
            &mime,
            state.config.thumbnail_source_limit,
        )
        .await;
        let record = FileRecord {
            id,
            name,
            stored_name,
            mime,
            size,
            uploaded_at: now_unix_seconds(),
            thumbnail_name,
        };
        if let Err(error) = state.storage.add_record(record.clone()).await {
            let _ = fs::remove_file(&stored_path).await;
            if let Some(thumbnail_name) = &record.thumbnail_name {
                let _ = fs::remove_file(state.storage.root.join(thumbnail_name)).await;
            }
            return Err(error);
        }
        uploaded.push(record);
    }

    if uploaded.is_empty() {
        return Err(ApiError::bad_request("没有收到可上传的文件"));
    }
    Ok(UploadResponse { files: uploaded })
}

async fn next_field(
    multipart: &mut Multipart,
    deadline: Instant,
) -> Result<Option<axum::extract::multipart::Field<'_>>, ApiError> {
    let remaining = remaining_time(deadline).ok_or_else(ApiError::timeout)?;
    time::timeout(remaining, multipart.next_field())
        .await
        .map_err(|_| ApiError::timeout())?
        .map_err(ApiError::from)
}

async fn next_chunk(
    field: &mut axum::extract::multipart::Field<'_>,
    deadline: Instant,
) -> Result<Option<bytes::Bytes>, ApiError> {
    let remaining = remaining_time(deadline).ok_or_else(ApiError::timeout)?;
    time::timeout(remaining, field.chunk())
        .await
        .map_err(|_| ApiError::timeout())?
        .map_err(ApiError::from)
}

async fn write_with_deadline(
    output: &mut File,
    chunk: &[u8],
    deadline: Instant,
) -> Result<(), ApiError> {
    let remaining = remaining_time(deadline).ok_or_else(ApiError::timeout)?;
    time::timeout(remaining, output.write_all(chunk))
        .await
        .map_err(|_| ApiError::timeout())??;
    Ok(())
}

async fn flush_with_deadline(output: &mut File, deadline: Instant) -> Result<(), ApiError> {
    let remaining = remaining_time(deadline).ok_or_else(ApiError::timeout)?;
    time::timeout(remaining, output.flush())
        .await
        .map_err(|_| ApiError::timeout())??;
    Ok(())
}

fn remaining_time(deadline: Instant) -> Option<Duration> {
    deadline.checked_duration_since(Instant::now())
}

async fn serve_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<DownloadQuery>,
) -> Result<Response, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    let record = state
        .storage
        .record_by_id(&id)
        .await
        .ok_or_else(ApiError::not_found)?;
    let path = state
        .storage
        .record_path(&record.stored_name)
        .ok_or_else(ApiError::not_found)?;
    let file = File::open(path).await.map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ApiError::not_found()
        } else {
            error.into()
        }
    })?;
    let inline = query.download != Some(1) && safe_inline_mime(&record.mime);
    Ok(stream_file(file, &record, inline))
}

async fn serve_thumbnail(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    let record = state
        .storage
        .record_by_id(&id)
        .await
        .ok_or_else(ApiError::not_found)?;
    let path = state
        .storage
        .thumbnail_path(&record)
        .ok_or_else(ApiError::not_found)?;
    let file = File::open(path).await.map_err(|_| ApiError::not_found())?;
    let mut response = Response::new(Body::from_stream(ReaderStream::new(file)));
    set_safe_file_headers(&mut response, "image/webp", "inline", "缩略图.webp", None);
    Ok(response)
}

async fn open_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    let record = state
        .storage
        .record_by_id(&id)
        .await
        .ok_or_else(ApiError::not_found)?;
    let path = state
        .storage
        .record_path(&record.stored_name)
        .ok_or_else(ApiError::not_found)?;
    let metadata = fs::metadata(&path).await.map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ApiError::not_found()
        } else {
            error.into()
        }
    })?;
    if !metadata.is_file() {
        return Err(ApiError::not_found());
    }
    open_with_system(&path)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

fn spawn_system_command(mut command: Command) -> Result<(), ApiError> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| {
            warn!(?error, "调用系统默认程序失败");
            ApiError::open_failed()
        })
}

#[cfg(target_os = "windows")]
fn open_with_system(path: &FsPath) -> Result<(), ApiError> {
    let mut command = Command::new("explorer.exe");
    command.arg(path);
    spawn_system_command(command)
}

#[cfg(target_os = "macos")]
fn open_with_system(path: &FsPath) -> Result<(), ApiError> {
    let mut command = Command::new("open");
    command.arg(path);
    spawn_system_command(command)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_with_system(path: &FsPath) -> Result<(), ApiError> {
    let mut command = Command::new("xdg-open");
    command.arg(path);
    spawn_system_command(command)
}

#[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
fn open_with_system(_path: &FsPath) -> Result<(), ApiError> {
    Err(ApiError::not_implemented())
}

fn stream_file(file: File, record: &FileRecord, inline: bool) -> Response {
    let disposition = if inline { "inline" } else { "attachment" };
    let mut response = Response::new(Body::from_stream(ReaderStream::new(file)));
    set_safe_file_headers(
        &mut response,
        &record.mime,
        disposition,
        &record.name,
        Some(record.size),
    );
    response
}

fn set_safe_file_headers(
    response: &mut Response,
    mime: &str,
    disposition: &str,
    name: &str,
    size: Option<u64>,
) {
    let content_type = HeaderValue::from_str(mime)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    let content_disposition = format!(
        "{disposition}; filename*=UTF-8''{}",
        urlencoding::encode(name)
    );
    let content_disposition = HeaderValue::from_str(&content_disposition)
        .unwrap_or_else(|_| HeaderValue::from_static("attachment"));
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, content_type);
    response
        .headers_mut()
        .insert(header::CONTENT_DISPOSITION, content_disposition);
    response.headers_mut().insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    response.headers_mut().insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_static(
            "default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'",
        ),
    );
    response.headers_mut().insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("no-referrer"),
    );
    response.headers_mut().insert(
        HeaderName::from_static("cache-control"),
        HeaderValue::from_static("no-store"),
    );
    if let Some(size) = size {
        if let Ok(value) = HeaderValue::from_str(&size.to_string()) {
            response.headers_mut().insert(header::CONTENT_LENGTH, value);
        }
    }
}

async fn storage_stats(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<StorageStats>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    Ok(Json(state.storage.stats().await?))
}

async fn delete_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<DeleteResponse>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    let deleted = state.storage.delete_records(&[id]).await?;
    Ok(Json(DeleteResponse { deleted }))
}

async fn delete_files(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<DeleteRequest>,
) -> Result<Json<DeleteResponse>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    if request.ids.is_empty() {
        return Err(ApiError::bad_request("没有选择文件"));
    }
    let deleted = state.storage.delete_records(&request.ids).await?;
    Ok(Json(DeleteResponse { deleted }))
}

async fn list_trash(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<TrashRecord>>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    Ok(Json(state.storage.list_trash().await))
}

async fn restore_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<FileRecord>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    Ok(Json(state.storage.restore_trash(&id).await?))
}

async fn permanently_delete_trash(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    state.storage.permanently_delete_trash(&id).await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn events(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, ApiError> {
    require_auth(&headers, &state.config.access_token)?;
    let mut receiver = state.storage.subscribe();
    let output = stream! {
        loop {
            match receiver.recv().await {
                Ok(change) => {
                    let data = serde_json::to_string(&change).unwrap_or_else(|_| "{}".to_string());
                    yield Ok(Event::default().event("change").data(data));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    };
    Ok(Sse::new(output).keep_alive(KeepAlive::default()))
}

fn require_auth(headers: &HeaderMap, expected: &Option<String>) -> Result<(), ApiError> {
    if is_authorized(headers, expected) {
        Ok(())
    } else {
        Err(ApiError::unauthorized())
    }
}

fn is_authorized(headers: &HeaderMap, expected: &Option<String>) -> bool {
    let Some(expected) = expected else {
        return true;
    };
    if let Some(value) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
    {
        if let Some(token) = value.strip_prefix("Bearer ") {
            if token == expected {
                return true;
            }
        }
    }
    headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
        .map(|value| {
            value.split(';').any(|cookie| {
                let mut parts = cookie.trim().splitn(2, '=');
                parts.next() == Some("lan_share_token") && parts.next() == Some(expected)
            })
        })
        .unwrap_or(false)
}

async fn create_thumbnail(
    root: &FsPath,
    source_path: &FsPath,
    id: &str,
    mime: &str,
    source_limit: u64,
) -> Option<String> {
    if !mime.starts_with("image/") || mime == "image/svg+xml" {
        return None;
    }
    let metadata = fs::metadata(source_path).await.ok()?;
    if metadata.len() > source_limit {
        return None;
    }
    let bytes = fs::read(source_path).await.ok()?;
    let thumbnail_name = format!("thumbnails/{id}.webp");
    let thumbnail_path = root.join(&thumbnail_name);
    if let Some(parent) = thumbnail_path.parent() {
        fs::create_dir_all(parent).await.ok()?;
    }
    let encoded = tokio::task::spawn_blocking(move || {
        let image = image::load_from_memory(&bytes).ok()?;
        let thumbnail = image.thumbnail(480, 320);
        let mut output = Cursor::new(Vec::new());
        thumbnail.write_to(&mut output, ImageFormat::WebP).ok()?;
        Some(output.into_inner())
    })
    .await
    .ok()??;
    fs::write(thumbnail_path, encoded).await.ok()?;
    Some(thumbnail_name)
}

fn safe_join(root: &FsPath, relative: &str) -> Option<PathBuf> {
    let path = FsPath::new(relative);
    if path.is_absolute()
        || path.components().any(|component| {
            matches!(
                component,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return None;
    }
    Some(root.join(path))
}

fn safe_inline_mime(mime: &str) -> bool {
    if mime == "image/svg+xml" || mime == "text/html" || mime == "application/xhtml+xml" {
        return false;
    }
    mime == "text/plain"
        || mime.starts_with("image/")
        || mime.starts_with("audio/")
        || mime.starts_with("video/")
}

fn normalize_mime(value: &str) -> String {
    let candidate = value
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    if candidate.contains('/')
        && !candidate
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        candidate
    } else {
        "application/octet-stream".to_string()
    }
}

fn safe_extension(name: &str) -> String {
    FsPath::new(name)
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            let extension = extension
                .chars()
                .filter(|character| character.is_ascii_alphanumeric())
                .take(16)
                .collect::<String>();
            if extension.is_empty() {
                String::new()
            } else {
                format!(".{extension}")
            }
        })
        .unwrap_or_default()
}

pub fn sanitize_filename(input: &str) -> String {
    let mut last_segment = input.rsplit(|character| character == '/' || character == '\\');
    let mut name = last_segment
        .next()
        .unwrap_or("未命名文件")
        .chars()
        .filter(|character| !character.is_control())
        .collect::<String>();
    name = name.trim().to_string();
    if name.is_empty() {
        "未命名文件".to_string()
    } else {
        name.chars().take(180).collect()
    }
}

fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut value = bytes as f64;
    let mut index = 0;
    while value >= 1024.0 && index < UNITS.len() - 1 {
        value /= 1024.0;
        index += 1;
    }
    format!("{value:.1} {}", UNITS[index])
}

pub fn now_unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn detect_local_ips() -> Vec<IpAddr> {
    let mut addresses = vec![IpAddr::V4(Ipv4Addr::LOCALHOST)];
    if let Ok(interfaces) = local_ip_address::list_afinet_netifas() {
        for (_, address) in interfaces {
            if !address.is_unspecified() && !addresses.contains(&address) {
                addresses.push(address);
            }
        }
    }
    addresses
}

pub fn create_local_certificate(addresses: &[IpAddr]) -> Result<(Vec<u8>, Vec<u8>), rcgen::Error> {
    let subject_alt_names = addresses
        .iter()
        .map(ToString::to_string)
        .chain(std::iter::once("localhost".to_string()))
        .collect::<Vec<_>>();
    let certified_key = rcgen::generate_simple_self_signed(subject_alt_names)?;
    Ok((
        certified_key.cert.pem().into_bytes(),
        certified_key.key_pair.serialize_pem().into_bytes(),
    ))
}

#[cfg(test)]
mod tests {
    use super::{normalize_mime, safe_inline_mime, sanitize_filename};

    #[test]
    fn sanitizes_paths_and_control_characters() {
        assert_eq!(sanitize_filename("..\\\\secret/ok.txt\n"), "ok.txt");
        assert_eq!(sanitize_filename("   "), "未命名文件");
    }

    #[test]
    fn normalizes_mime_and_blocks_active_documents() {
        assert_eq!(normalize_mime("TEXT/PLAIN; charset=utf-8"), "text/plain");
        assert!(!safe_inline_mime("text/html"));
        assert!(!safe_inline_mime("image/svg+xml"));
        assert!(safe_inline_mime("image/png"));
    }
}
