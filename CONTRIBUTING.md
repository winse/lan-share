# Contributing to lan-share

Thank you for considering contributing to **lan-share**! Bug reports, feature ideas, and pull requests are all welcome.

感谢你关注并参与 **lan-share**！欢迎提交问题反馈、功能建议以及 Pull Request。

## Bug Reports / 问题反馈

- Use the [Bug Report](.github/ISSUE_TEMPLATE/bug_report.yml) template.
- Please include clear reproduction steps, OS/network environment, and relevant logs or screenshots.

- 请使用 [Bug Report](.github/ISSUE_TEMPLATE/bug_report.yml) 模板。
- 请尽量提供复现步骤、操作系统/网络环境以及相关日志或截图。

## Feature Proposals / 功能建议

- Open a [Feature Request](.github/ISSUE_TEMPLATE/feature_request.yml) issue describing the problem and proposed solution.
- For larger changes, please discuss in an issue before submitting a PR.

- 请通过 [Feature Request](.github/ISSUE_TEMPLATE/feature_request.yml) 模板说明问题背景与建议方案。
- 涉及较大改动时，建议先在 Issue 中沟通后再提交 PR。

## Pull Request Workflow / PR 流程

1. Fork the repository and create a new branch from `main`.
2. Make focused, minimal changes following the existing project conventions.
3. Run the checks and tests below locally before opening a PR.
4. Submit a Pull Request with a clear description of the changes.

1. Fork 本仓库并基于 `main` 创建新分支。
2. 遵循现有代码风格，保持改动聚焦且精简。
3. 提交 PR 前在本地运行下方检查与测试。
4. 创建 Pull Request，清晰说明改动内容。

## Checks Before Submitting / 提交前检查

This project uses **Rust** for the backend and **Web** frontend assets.

本项目后端使用 **Rust**，前端为 **Web** 资源。

```bash
cargo fmt --check
cargo clippy
cargo test
```

If you modify files under `web/` or frontend scripts, also run the configured `npm` build/test scripts in `package.json`.
如修改了 `web/` 或前端脚本，请一并运行 `package.json` 中配置的 `npm` 构建或测试脚本。
