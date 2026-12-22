# 局域网共享

一个用 Rust 编写的简易局域网文件共享服务。启动后，同一网络中的设备打开网页即可互传文件、图片和文本。

当前版本为 `0.1.2`。

## 功能

- 粘贴图片、文件或文本，支持上传区域右键粘贴
- 拖拽上传
- 选择多个文件上传
- 上传进度、取消和失败重试
- 卡片视图和列表视图
- 图片缩略图、预览、下载和复制
- 纯文本和 Markdown 网页查看，保留换行并支持常用 Markdown 格式
- 在浏览器客户端打开共享文件
- 文本复制
- 框选屏幕区域，复制截图或上传截图
- 可选访问令牌
- 删除、批量删除和回收站
- 存储空间统计和自动清理
- 多设备实时刷新

## 启动

先安装 Rust，然后在项目目录运行：

```powershell
cargo run --release
```

启动后会显示两个地址：

- 普通文件传输使用 `http://本机局域网IP:3000`
- 框选截图使用 `https://本机局域网IP:3443`

截图功能需要 HTTPS 或 `localhost`。首次打开 HTTPS 地址时，浏览器会提示证书不受信任，选择继续访问即可。

## 使用

1. 在同一局域网的设备上打开服务地址。
2. 把文件拖到上传区域，或点击“选择文件”并一次选择多个文件。
3. 也可以按 `Ctrl + V` 或 `⌘ + V` 粘贴图片、文件或文本。在 HTTPS 地址上右键上传区域可直接选择“粘贴”，HTTP 地址使用浏览器原生右键菜单中的“粘贴”。
4. 点击“框选截图”，允许浏览器共享屏幕，然后拖动选择区域。
5. 在截图工具栏中点击“复制截图”或“上传截图”。
6. 纯文本或 Markdown 文件点击“查看”可在网页内阅读，Markdown 会保留换行并渲染标题、列表、引用和代码块。
7. 点击“打开”会在访问页面的浏览器客户端打开共享资源。浏览器无法直接预览的文件类型会下载到客户端设备。
8. 文件卡片上的“复制”会复制文本、图片或文件内容。浏览器不支持文件复制时会复制文件链接。
9. 需要删除时可以移入回收站，回收站支持恢复和彻底删除。

## 安全和限制

默认适合可信的家庭或办公局域网。需要更严格的保护时，启动前设置 `ACCESS_TOKEN`。

浏览器页面无法直接启动客户端操作系统的任意程序。打开操作通过浏览器标签页访问共享 URL，或由浏览器将文件下载到客户端设备。

```powershell
$env:ACCESS_TOKEN = "请替换成一段随机令牌"
cargo run --release
```

开启令牌后，网页会先显示登录框。令牌通过 HttpOnly Cookie 保存，接口也支持 `Authorization: Bearer 令牌`。

服务默认提供以下保护：

- 单文件大小、单次总大小、文件数量、并发数、上传超时和请求频率限制
- 上传前检查可用磁盘空间
- 临时文件写入完成后再原子重命名
- 文件清单使用临时文件、备份文件和启动恢复
- HTML、XHTML 和 SVG 默认使用下载方式处理
- 文件响应带 `nosniff`、CSP、禁止缓存和安全的 `Content-Disposition`
- 图片卡片优先使用服务端缩略图，原图只在缩略图不可用时读取

## 配置

所有配置都通过环境变量设置，大小单位是字节。

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 端口 |
| `HTTPS_PORT` | `3443` | HTTPS 端口 |
| `DATA_DIR` | `data` | 文件和清单保存目录 |
| `ACCESS_TOKEN` | 空 | 可选访问令牌 |
| `MAX_FILE_SIZE` | `536870912` | 单个文件最大大小 |
| `MAX_REQUEST_SIZE` | `1073741824` | 单次 HTTP 请求最大大小 |
| `MAX_FILES_PER_REQUEST` | `100` | 单次最多文件数 |
| `MAX_TOTAL_UPLOAD_SIZE` | `536870912` | 单次上传总大小 |
| `UPLOAD_TIMEOUT_SECS` | `1800` | 上传超时时间 |
| `MAX_CONCURRENT_UPLOADS` | `2` | 服务端并发上传数 |
| `UPLOAD_REQUESTS_PER_MINUTE` | `60` | 每分钟上传请求数，设置为 `0` 表示不限制 |
| `MIN_FREE_SPACE` | `134217728` | 保留的最小可用磁盘空间 |
| `AUTO_EXPIRE_DAYS` | 空 | 文件自动进入回收站的天数 |
| `TRASH_RETENTION_DAYS` | `7` | 回收站保留天数，设置为 `0` 表示不自动清理 |
| `THUMBNAIL_SOURCE_LIMIT` | `33554432` | 生成缩略图的原图大小上限 |

PowerShell 示例：

```powershell
$env:PORT = "8080"
$env:HTTPS_PORT = "8443"
$env:DATA_DIR = "D:\lan-share-data"
$env:ACCESS_TOKEN = "请替换成一段随机令牌"
cargo run --release
```

## 开发和测试

```powershell
cargo fmt -- --check
cargo test
cargo build --release
node --check web/app.js
```

GitHub Actions 会自动执行格式检查、Rust 测试、前端语法检查、浏览器冒烟测试和 Release 构建。推送形如 `v0.1.2` 的标签后，还会自动创建 GitHub Release 并附带带版本号的平台压缩包，例如 `lan-share-v0.1.2-windows.zip`。

## 目录

```text
lan-share/
├── src/main.rs             服务启动和 HTTP、HTTPS 监听
├── src/lib.rs              存储、接口、认证、限制和缩略图
├── tests/api.rs            API 集成测试
├── web/index.html          页面结构
├── web/styles.css          页面样式
├── web/app.js              上传、复制、回收站和截图逻辑
├── .github/workflows/ci.yml
└── data/                   默认文件保存目录
```
