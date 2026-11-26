# KuroCat Typecho 插件分支

本分支在 [KuroCat](https://github.com/chanke17/KuroCat) 上游 `main` 的基础上，增加 Typecho 1.3.0 的网页桌宠插件适配层。仓库根目录仍是 KuroCat 原生桌面版（macOS / Windows / Linux）；Typecho 插件只位于 `typecho/`。

> 这是 KuroCat 的 Typecho 适配层，不是 KuroCat 官方仓库的一部分；渲染器、皮肤规范与皮肤数据来自 KuroCat（MIT），适配层同样以 MIT 发布。

## 截图

![弹出消息](artifacts/18-greeting-dialog.png)

![换猫提示](artifacts/20-switch-message.png)

![白色猫爪按钮](artifacts/22-white-paw.png)

![移动端缩放](artifacts/21-mobile-scale.png)

![载入默认文案](artifacts/24-load-defaults-button.png)

## 功能

- Pio 风格的弹出消息：欢迎语、外部来源提示、时间段小贴士、摸头回应、换猫提示；后台可编辑，也可一键载入默认文案。
- 访客换猫按钮（白色猫爪 SVG）：循环官方与额外 `.kurocat` 皮肤，额外皮肤按需加载；手动选择在当前浏览器会话内优先。
- 访问随机皮肤：每次页面加载从全部可用皮肤随机选择，新会话恢复随机。
- 常规/小屏双档缩放：视口 ≥500px 用 `scale`，<500px 用 `scale_mobile`，跨断点即时切换。
- 可配置眩晕阈值（1–10 秒，默认 3.6 秒）。
- 可编辑按键计数文案（默认 `KEYS`；留空只显示数字）。
- 资源全部由本站 `usr/plugins/KuroCat/` 加载，不使用 CDN。

## 目录

- `KuroCat/` — Typecho 插件源码，上传到 `usr/plugins/KuroCat/`
- `demo/` — 模拟 Typecho 前台输出的独立演示页
- `artifacts/` — 验证截图
- `build.sh` — 构建可上传的 `KuroCat.zip`

## 安装

环境：Typecho **1.3.0+**，PHP **7.4+**。

1. 将 `typecho/KuroCat` 目录上传到 Typecho 的 `usr/plugins/KuroCat/`；或运行 `build.sh` 生成 zip 后上传解压。
2. 登录 Typecho 后台 → 控制台 → 插件 → 启用 **KuroCat**。
3. 点击 **设置**，按需配置 15 项选项。
4. 打开前台查看左下角/右下角的桌宠。

详细设置、交互与限制见 [`KuroCat/README.md`](KuroCat/README.md)。

## 构建

```bash
cd typecho
./build.sh
```

生成 `KuroCat.zip`，解压后根目录直接是 `KuroCat/Plugin.php`。

## 本地演示

```bash
cd typecho
python3 -m http.server 8080
# 浏览器打开 http://localhost:8080/demo/
```

## 版本

插件版本 **1.1.2**。已在 Typecho 1.3.0 + SQLite 实测启用、15 项设置、旧设置升级、随机皮肤、换猫、双档缩放、载入默认文案按钮与前台渲染。

## 许可证

KuroCat 上游与 Typecho 适配层均为 MIT。完整许可见 [`KuroCat/LICENSE`](KuroCat/LICENSE)。
