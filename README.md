# 局域网共享

一个单二进制 Rust 局域网文件共享服务。打开网页后可以直接粘贴图片或文件，也可以拖拽上传，上传按钮支持一次选择多个文件。

## 功能

- 粘贴图片、文件或纯文本上传
- 拖拽上传
- 文件选择器多选上传
- 卡片视图和列表视图
- 图片预览
- 下载文件
- 复制图片、纯文本或文件到剪贴板，浏览器不允许时自动复制文件链接
- 浏览器屏幕共享 API 框选截图，支持复制截图或直接上传
- 上传内容持久保存在 `data` 目录

## 运行

需要先安装 Rust 工具链。

```powershell
cd outputs/lan-share
cargo run --release
```

默认监听 `0.0.0.0:3000`。在同一局域网的设备上访问运行服务设备的局域网 IP，例如 `http://192.168.1.20:3000`。

可以通过环境变量修改端口和数据目录。

```powershell
$env:PORT = "8080"
$env:DATA_DIR = "D:\lan-share-data"
cargo run --release
```

## 截图说明

框选截图使用浏览器的 `getDisplayMedia` 能力。浏览器会先弹出屏幕、窗口或标签页选择器，授权后可以拖动框选区域。部分浏览器只允许在 `localhost` 或 HTTPS 页面中使用该能力，因此通过局域网 IP 访问时如果按钮不可用，可以先用 `http://localhost:3000` 测试，或给服务配置 HTTPS。

## 目录

```text
lan-share/
├── src/main.rs
├── web/index.html
├── web/styles.css
├── web/app.js
└── data/                 # 首次上传后生成 manifest.json 和文件内容
```
