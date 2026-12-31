# 蜂巢产物收件箱与自动清理指南

用于在 **Codex / DSH / 反重力（Antigravity）/ Claude** 以及 **GitHub Actions** 构建或生成文件后，按需将 `.ipa` / `.tipa` / `.deb` / `.dylib` / `.zip` 以及 **PDF / PPT / Word / Excel / Keynote / Markdown / 图片 / 音视频** 送到手机端 Hermes Bot，并在预览、安装或导出后自动清理临时副本。

## 1. 本地 Agent 一键入箱（适用于 Codex / DSH / 反重力 / Claude）

构建或生成文档后直接执行（无需经过 GitHub）：

```powershell
# 默认按该项目在手机端的策略决定（off=跳过 / inbox=仅入箱 / notify=标记待装提醒）
node "D:\AI Projects\Open-Hermes-Bot\companion\deliver-artifact.cjs" ".\build\App.ipa" --project "MyApp" --note "修复登录闪退"

# 直接送 PDF / PPTX / Word / Excel / 图片 / 音视频到手机（无需 GitHub）
node "D:\AI Projects\Open-Hermes-Bot\companion\deliver-artifact.cjs" ".\docs\季度汇报.pptx" --agent codex --notify
node "D:\AI Projects\Open-Hermes-Bot\companion\deliver-artifact.cjs" ".\reports\分析报告.pdf" --agent claude --notify
node "D:\AI Projects\Open-Hermes-Bot\companion\deliver-artifact.cjs" ".\out\演示视频.mp4" --agent antigravity --notify

# 本次显式要送到手机（即使项目默认策略是仅入箱或关闭，也会强制入箱并标记待安装）
node "D:\AI Projects\Open-Hermes-Bot\companion\deliver-artifact.cjs" ".\build\MyTweak.deb" --agent dsh --notify --force

# 从 GitHub Actions 最新成功构建拉取产物并自动解压其中的 .ipa / .deb / .dylib
node "D:\AI Projects\Open-Hermes-Bot\companion\deliver-artifact.cjs" --github --cwd "D:\AI Projects\MyRepo" --agent codex --notify
```

常用参数：
- `--agent <codex|dsh|antigravity|claude|github>`：标记来源（不填会自动根据环境变量识别）。
- `--notify` / `--silent`：覆盖本次是否标记为「待传手机」。
- `--force`：忽略该项目的 `off` 策略，本次强制入箱。
- `--run <runId>` / `--artifact <artifactId>`：指定拉取某一次 GitHub Run 的产物。
- `--ttl-hours <小时>`：覆盖电脑端中转文件的自动过期时间（默认 72 小时）。
- `--webhook <URL>`（或环境变量 `HERMES_ARTIFACT_NOTIFY_URL`）：当本次产物标记为 `--notify` / `deliver: true` 时，自动向 Bark / ntfy / 任意 Webhook 发送后台提醒（失败不影响入箱）。

如果电脑端 Companion 正在运行，脚本会直接通过 `127.0.0.1:8770` 入箱；如果未启动，会自动离线写入本机 `hive-artifacts.json` 与 `artifacts-staging/`。

## 2. GitHub Actions 按需标记（可选）

在任意仓库的 workflow 中加上手动开关或 commit 标签判断（不会影响平时普通构建）：

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      deliver_to_phone:
        description: "完成后标记送到手机产物收件箱"
        type: boolean
        default: false
```

在提交信息里包含 `[phone]`、`[deliver]`、`[ipa]` 或 `[传手机]`，手机端蜂巢「产物收件箱 → 拉取 GitHub 最新构建」会自动识别并标出提醒标签。

## 3. 手机端安装与自动清理

- **`.ipa` / `.tipa`**：优先点 **「巨魔直链安装」**，Companion 会签发 15 分钟有效的临时 HTTPS 直链唤起 TrollStore 安装，**手机端 Hermes Bot 沙盒零落盘**。
- **PDF / PPT / Word / Excel / Keynote / Pages / Numbers / Markdown / 图片 / 音视频**：在「产物收件箱」或「工作区文件」中直接点 **「快速预览 / 手机预览（保留缓存）」**，调用 iOS 原生 **QuickLook** 即开即看；**直接从「工作区文件」预览不会占用电脑中转空间、也不会污染收件箱**，文件会保留在手机 `Caches/hive-artifacts/` 中方便反复看，需要时由你在 **「设置 → 清理缓存」** 或 **「产物收件箱 → 已缓存 / 清空缓存」** 手动删除。点 **「导出/分享」** 后仍支持自动清理手机临时副本。
- **`.deb` / `.dylib` / `.zip`**：点击 **「下载并导出」**，下载到专属临时目录 `Caches/hive-artifacts/` 并弹出 iOS 原生分享面板交给 **TrollFools / Filza / Sileo**；开启 **「导出后自动删除手机副本」**（默认开启）后，分享完成即自动删除 App 内的临时副本。
- **手动兜底清理**：
  - 在 **设置 → 清理缓存** 中会一并统计并清空已下载的蜂巢产物缓存。
  - 在 **产物收件箱** 内可一键「清空手机缓存」，或「清理电脑端已用中转」。
