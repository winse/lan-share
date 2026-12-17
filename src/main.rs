use axum::{
    body::Body,
    extract::{Multipart, Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Json, Response},
    routing::{get, post},
    Router,
};
use serde::{Deserialize, Serialize};
use std::{
    env,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::{Path as FsPath, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{
    fs::{self, File},
    io::AsyncWriteExt,
    sync::RwLock,
};
use tokio_util::io::ReaderStream;
use tower_http::{services::ServeDir, trace::TraceLayer};
use tracing::{info, warn};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    storage: Arc<Storage>,
}

struct Storage {
    root: PathBuf,
    manifest: PathBuf,
    records: RwLock<Vec<FileRecord>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileRecord {
    id: String,
    name: String,
    stored_name: String,
    mime: String,
    size: u64,
    uploaded_at: u64,
}

#[derive(Debug)]
struct ApiError {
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

    fn not_found() -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            message: "文件不存在".to_string(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(serde_json::json!({ "error": self.message })),
        )
            .into_response()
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

#[derive(Debug, Deserialize)]
struct DownloadQuery {
    download: Option<u8>,
}

#[derive(Serialize)]
struct UploadResponse {
    files: Vec<FileRecord>,
}

impl Storage {
    async fn open(root: PathBuf) -> Result<Self, ApiError> {
        fs::create_dir_all(&root).await?;
        let manifest = root.join("manifest.json");
        let records = match fs::read_to_string(&manifest).await {
            Ok(contents) => serde_json::from_str(&contents).unwrap_or_default(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error.into()),
        };

        Ok(Self {
            root,
            manifest,
            records: RwLock::new(records),
        })
    }

    async fn save_records(&self, records: &[FileRecord]) -> Result<(), ApiError> {
        let contents = serde_json::to_vec_pretty(records)?;
        fs::write(&self.manifest, contents).await?;
        Ok(())
    }

    async fn record_by_id(&self, id: &str) -> Option<FileRecord> {
        self.records
            .read()
            .await
            .iter()
            .find(|record| record.id == id)
            .cloned()
    }

    async fn add_record(&self, record: FileRecord) -> Result<(), ApiError> {
        let mut records = self.records.write().await;
        records.push(record);
        if let Err(error) = self.save_records(&records).await {
            records.pop();
            return Err(error);
        }
        Ok(())
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt::init();

    let port = env::var("PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(3000);
    let data_dir = env::var("DATA_DIR").unwrap_or_else(|_| "data".to_string());
    let storage = Arc::new(Storage::open(PathBuf::from(data_dir)).await?);
    let state = AppState { storage };

    let app = Router::new()
        .route("/api/files", get(list_files))
        .route("/api/upload", post(upload_files))
        .route("/api/files/:id", get(serve_file))
        .fallback_service(ServeDir::new("web").append_index_html_on_directories(true))
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let address = SocketAddr::from(([0, 0, 0, 0], port));
    info!(%address, "局域网共享服务已启动");
    println!("局域网共享服务已启动：http://0.0.0.0:{port}");
    println!("同一局域网设备请使用本机局域网 IP 访问，例如：http://192.168.x.x:{port}");

    let https_port = env::var("HTTPS_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(3443);
    let local_ips = detect_local_ips();
    let primary_local_ip = local_ips
        .iter()
        .copied()
        .find(|address| matches!(address, IpAddr::V4(address) if address.is_private()))
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
    let (certificate, private_key) = create_local_certificate(&local_ips)?;
    let https_config =
        axum_server::tls_rustls::RustlsConfig::from_pem(certificate, private_key).await?;
    let https_address = SocketAddr::from(([0, 0, 0, 0], https_port));
    let https_app = app.clone();
    tokio::spawn(async move {
        if let Err(error) = axum_server::bind_rustls(https_address, https_config)
            .serve(https_app.into_make_service())
            .await
        {
            warn!(?error, "HTTPS 服务已停止");
        }
    });
    println!("截图安全入口：https://{primary_local_ip}:{https_port}");
    println!("浏览器首次访问自签名证书时，请允许继续访问");

    let listener = tokio::net::TcpListener::bind(address).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

fn detect_local_ips() -> Vec<IpAddr> {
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

fn create_local_certificate(addresses: &[IpAddr]) -> Result<(Vec<u8>, Vec<u8>), rcgen::Error> {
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

async fn list_files(State(state): State<AppState>) -> Result<Json<Vec<FileRecord>>, ApiError> {
    let mut records = state.storage.records.read().await.clone();
    records.sort_by(|left, right| right.uploaded_at.cmp(&left.uploaded_at));
    Ok(Json(records))
}

async fn upload_files(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<Json<UploadResponse>, ApiError> {
    let mut uploaded = Vec::new();

    while let Some(mut field) = multipart.next_field().await? {
        let original_name = field
            .file_name()
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| "未命名文件".to_string());
        let name = sanitize_filename(&original_name);
        let mime = field
            .content_type()
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| {
                mime_guess::from_path(&name)
                    .first_or_octet_stream()
                    .essence_str()
                    .to_string()
            });
        let id = Uuid::new_v4().to_string();
        let extension = FsPath::new(&name)
            .extension()
            .and_then(|extension| extension.to_str())
            .filter(|extension| !extension.is_empty())
            .map(|extension| format!(".{extension}"))
            .unwrap_or_default();
        let stored_name = format!("{id}{extension}");
        let stored_path = state.storage.root.join(&stored_name);
        let mut output = File::create(&stored_path).await?;
        let mut size = 0_u64;

        while let Some(chunk) = match field.chunk().await {
            Ok(chunk) => chunk,
            Err(error) => {
                drop(output);
                let _ = fs::remove_file(&stored_path).await;
                return Err(error.into());
            }
        } {
            if let Err(error) = output.write_all(&chunk).await {
                drop(output);
                let _ = fs::remove_file(&stored_path).await;
                return Err(error.into());
            }
            size += chunk.len() as u64;
        }
        if let Err(error) = output.flush().await {
            drop(output);
            let _ = fs::remove_file(&stored_path).await;
            return Err(error.into());
        }
        drop(output);

        let record = FileRecord {
            id,
            name,
            stored_name,
            mime,
            size,
            uploaded_at: now_unix_seconds(),
        };

        if let Err(error) = state.storage.add_record(record.clone()).await {
            let _ = fs::remove_file(&stored_path).await;
            return Err(error);
        }
        uploaded.push(record);
    }

    if uploaded.is_empty() {
        return Err(ApiError::bad_request("没有收到可上传的文件"));
    }

    Ok(Json(UploadResponse { files: uploaded }))
}

async fn serve_file(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<DownloadQuery>,
) -> Result<Response, ApiError> {
    let record = state
        .storage
        .record_by_id(&id)
        .await
        .ok_or_else(ApiError::not_found)?;
    let path = state.storage.root.join(&record.stored_name);
    let file = File::open(path).await.map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ApiError::not_found()
        } else {
            error.into()
        }
    })?;
    let disposition = if query.download == Some(1) {
        "attachment"
    } else {
        "inline"
    };
    let content_disposition = format!(
        "{disposition}; filename*=UTF-8''{}",
        urlencoding::encode(&record.name)
    );
    let content_type = HeaderValue::from_str(&record.mime)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    let content_disposition = HeaderValue::from_str(&content_disposition)
        .unwrap_or_else(|_| HeaderValue::from_static("inline"));
    let stream = ReaderStream::new(file);

    let mut response = Response::new(Body::from_stream(stream));
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, content_type);
    response
        .headers_mut()
        .insert(header::CONTENT_DISPOSITION, content_disposition);
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&record.size.to_string()).unwrap(),
    );
    Ok(response)
}

fn sanitize_filename(input: &str) -> String {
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

fn now_unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
