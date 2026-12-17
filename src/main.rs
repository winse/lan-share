use lan_share::{
    build_router, create_local_certificate, detect_local_ips, AppConfig, AppState, Storage,
};
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::Arc,
};
use tracing::{info, warn};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt::init();
    let config = AppConfig::from_env();
    let storage = Arc::new(Storage::open(config.data_dir.clone(), config.clone()).await?);
    storage.cleanup().await?;
    let cleanup_storage = Arc::clone(&storage);
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(3600));
        loop {
            interval.tick().await;
            if let Err(error) = cleanup_storage.cleanup().await {
                warn!(?error, "定期清理失败");
            }
        }
    });
    let state = AppState::new(storage, config.clone());
    let app = build_router(state);

    let address = SocketAddr::from(([0, 0, 0, 0], config.port));
    info!(%address, "局域网共享服务已启动");
    println!("局域网共享服务已启动：http://0.0.0.0:{}", config.port);
    println!(
        "同一局域网设备请使用本机局域网 IP 访问，例如：http://192.168.x.x:{}",
        config.port
    );

    let local_ips = detect_local_ips();
    let primary_local_ip = local_ips
        .iter()
        .copied()
        .find(|address| matches!(address, IpAddr::V4(address) if address.is_private()))
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
    let (certificate, private_key) = create_local_certificate(&local_ips)?;
    let https_config =
        axum_server::tls_rustls::RustlsConfig::from_pem(certificate, private_key).await?;
    let https_address = SocketAddr::from(([0, 0, 0, 0], config.https_port));
    let https_app = app.clone();
    tokio::spawn(async move {
        if let Err(error) = axum_server::bind_rustls(https_address, https_config)
            .serve(https_app.into_make_service())
            .await
        {
            warn!(?error, "HTTPS 服务已停止");
        }
    });
    println!(
        "截图安全入口：https://{}:{}",
        primary_local_ip, config.https_port
    );
    println!("浏览器首次访问自签名证书时，请允许继续访问");
    if let Some(token) = &config.access_token {
        println!("已启用访问令牌保护，令牌长度：{}", token.chars().count());
    }

    let listener = tokio::net::TcpListener::bind(address).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
