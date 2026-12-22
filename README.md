# ReResume

ReResume 是一个本地优先的桌面简历工作台。资料、岗位、对话、简历和版本保存在本机，
不需要注册账号或自行部署服务器。使用助手时，由用户选择外部模型服务或本机兼容服务。

## 第一次使用

1. 打开桌面应用，进入 **设置 → 模型服务**。选择服务商，填写 API Key，确认模型 ID 后保存。测试连接会发送一条短消息，服务商可能计费。
2. 默认仅本次使用密钥。需要跨启动保留时选择加密保存并设置独立密码，下次在模型服务页面解锁。
3. 在 **素材与匹配** 添加笔记，或导入 TXT、Markdown、DOCX 和带文字层的 PDF。先在本机查看文字，再决定是否发送片段提取经历。
4. 在 **岗位库** 保存招聘原文，查看本地关键词对照，选择本地组装草稿或交给助手。输入区可选择编辑目标、岗位、语言和修改权限。
5. 在 **变更审阅** 对照提案和原稿。保存版本不会锁住草稿；在版本历史中可恢复、取回导出原件或标记已投递。

浏览器开发预览使用内存和脚本化模型，不接收真实密钥。首次使用或升级前，建议先导出整库备份。

![ReResume 工作台（浅色）](docs/screenshots/workbench-light.png)

## 功能

- **简历信息库**：个人、求职意向、教育、实习、项目、技能、奖项、自我评价与自定义模块；
  条目增删改查、搜索、排序、多模块视图，按模块类型校验字段。
- **简历创作**：多份简历互不影响；章节与条目组合、12 套可视化模板（8 套单栏、4 套双栏）、强调色/字号/行高/间距/页面设置；
  支持纯净、线描和徽章三种章节图形。画布和 PDF 共用图形与文字位置，空章节不显示标题；双栏模板可调整章节所在栏。修订链支持撤销/重做，定稿生成不可变快照。
- **简历配图**：先从「组合」添加内容，再到「图片」选择本地 JPG、PNG 或 WebP（单张不超过 5 MB）。证件照居中裁为 3:4，作品图保留比例，二维码使用已有图片并补白。可预览、寻找空白、调整位置、替换与移除；插图不会自动加入模型对话。
- **简历助手**：流式回答、工具调用卡片、失败重试与取消；可把条目、简历加入对话上下文；
  支持粘贴/拖拽/选择图片，岗位截图与 JD 文本都能进入对话。
- **Agent 写入可追溯**：库变更与简历修订都记录来源；写操作卡片可单独撤销，并在右侧面板定位。
- **PDF 导出**：中文字体嵌入、矢量文字、分页与溢出检查；草稿导出当前内容，定稿导出快照；
  保存对话框由用户选择路径。
- **本地数据**：SQLite + 附件目录；API 密钥默认仅本次使用，可用口令加密保存；
  支持 JSON 备份导出/校验导入、清空数据与孤儿附件清理。
- **界面**：浅色/深色/跟随系统主题、80%–140% 界面缩放、两档密度、减少动效、键盘快捷键。

## 截图

| 工作台（浅色） | 简历创作（浅色） |
| --- | --- |
| ![浅色主题工作台](docs/screenshots/workbench-light.png) | ![简历创作面板](docs/screenshots/studio-light.png) |

| PDF 导出检查 | 工作台（深色） |
| --- | --- |
| ![PDF 导出对话框](docs/screenshots/export-dialog.png) | ![深色主题工作台](docs/screenshots/workbench-dark.png) |

## 技术栈

| 层次 | 选型 |
| --- | --- |
| 语言 | TypeScript 5.9、Rust 1.90+ |
| 界面 | React 19、Zustand 5、原生 CSS 设计系统（CSS 自定义属性），无 UI 框架 |
| 容器 | Tauri 2（窗口、插件、打包；不承载业务逻辑） |
| 持久化 | SQLite（Tauri SQL 插件，参数化 SQL，手写迁移 1–11） |
| 密钥 | Tauri Stronghold（Argon2 派生口令） |
| 出站请求 | Tauri HTTP 插件（Rust 侧发起流式 SSE 与多模态请求） |
| Agent | TypeScript 工具调用循环，工具带风险等级，26 个工具，无 Agent 框架 |
| 画布 | Konva / React Konva |
| PDF | `@react-pdf/renderer` + fontkit 测量，内嵌 Noto Sans SC 子集 |
| 校验 | Zod |
| 测试 | Vitest（jsdom + 真实 Chromium）、Playwright（端到端与视觉）、架构依赖方向测试 |

### 架构

源码按依赖方向分层，由 `test/architecture/dependencyDirection.test.ts` 强制：

```text
domain/          纯领域模型与端口，不依赖任何包
application/     用例与端到端编排，只依赖 domain 与 zod
infrastructure/  SQLite、HTTP、Stronghold、附件文件、字体测量、PDF 渲染
presentation/    React 界面、Zustand store、CSS 设计系统
bootstrap/       组合根、Tauri 装配、浏览器预览装配
src-tauri/       原生容器：窗口、插件注册、迁移注册、附件/备份/导出命令
```

- 迁移版本只增不改；已应用的占位迁移正文有 sha256 守卫。当前版本 11，可导入版本 10 的整库备份。
- 浏览器预览用内存仓储装配与桌面相同的界面，`?preview` 仅在开发模式可用，生产构建不包含。
- 领域/应用逻辑不依赖 DOM 或 Tauri，可在 jsdom 中直接测试。

## 快速开始

前置条件：Windows 10/11（需 WebView2 运行时）或 macOS 10.15+（未在本项目验证）；
Node.js 24、pnpm 12；构建原生壳还需要 Rust 1.90+ 与 MSVC 工具链。

```bash
pnpm install --frozen-lockfile

pnpm dev            # 浏览器预览：http://localhost:1420/?preview
pnpm test           # Vitest：单元 + 浏览器项目
pnpm run test:e2e   # Playwright：真实 Chromium 端到端
pnpm run typecheck
pnpm run lint
pnpm run lint:css
pnpm run build      # 生产前端产物
```

### 桌面构建

```bash
pnpm tauri dev      # 真实 Tauri 窗口（开发）
pnpm tauri build    # Windows 发布构建
```

发布产物（Windows）：

- `src-tauri/target/release/re-resume.exe`
- `src-tauri/target/release/bundle/msi/ReResume_<version>_x64_en-US.msi`
- `src-tauri/target/release/bundle/nsis/ReResume_<version>_x64-setup.exe`

安装包未配置代码签名，首次运行可能触发 Windows SmartScreen 提示。

更多检查项、预览脚本参数与 CDP 真实窗口冒烟方法见 [CONTRIBUTING.md](CONTRIBUTING.md)
（[中文](CONTRIBUTING.zh.md)）。

## 数据与隐私

- 工作数据默认保存在本机，无遥测。调用外部模型时，相关提示、对话、选定图片、授权文本与检索结果会发送至该服务商。联系方式自动遮盖不是完整的匿名化，请在发送前核对。
- 身份隔离是应用层的数据边界，不等同于操作系统账户隔离。默认空间可见同身份非私密条目，也可选择性授权或独立使用。模型配置为设备级设置。
- 本地关键字对照只标示字面证据，不是录用概率或能力评分。单身份资料包仅供查阅，不能作为整库备份还原。
- Windows 数据目录：
  - `%APPDATA%\com.reresume.app\re-resume.db`：SQLite 数据库（会话、信息库、简历、设置）。
  - `%APPDATA%\com.reresume.app\attachments\`：图片附件与岗位截图文件。
  - `%APPDATA%\com.reresume.app\credentials.hold`：Stronghold 加密凭据快照。
  - `%LOCALAPPDATA%\com.reresume.app\stronghold-salt.bin`：密钥派生盐（与快照一起备份，丢失将无法解密凭据）。
- 数据库、附件、导出归档和 JSON 备份未加密；密钥默认只在内存中，可选保存到 `credentials.hold.protected.hold`，不进入数据库和备份。
- 出站模型请求限定在 `src-tauri/capabilities/default.json5` 列出的 OpenAI、Anthropic、DeepSeek、通义千问和本机接口。
- 备份为 JSON 文件，包含数据库行与附件字节，可选择导出位置；导入前会校验文档版本与行形状。
- 安全模型与漏洞报告见 [SECURITY.md](SECURITY.md)（[中文](SECURITY.zh.md)）。

## 目录结构

```text
src/
  domain/          领域模型、端口、模板、布局与校验规则
  application/     用例（信息库、简历、会话、Agent 工具、导出、备份）
  infrastructure/  SQLite 仓储、HTTP 适配器、Stronghold、附件、PDF、测量
  presentation/    React 界面、store、画布、设置、主题与 CSS
  bootstrap/       组合根、Tauri 与预览装配、启动流程
src-tauri/
  src/             窗口入口、迁移注册、附件/备份/连接/导出命令
  capabilities/    最小权限声明
  tauri.conf.json  CSP、窗口与打包配置
test/              单元、浏览器、架构与持久化测试
e2e/               Playwright 端到端用例
docs/screenshots/  最终界面截图
```

## 已知限制

- **macOS 未验证**：代码与配置按 macOS 10.15+ 编写，但只在 Windows 上完成构建与真机验证。
- **DOCX**：以可编辑的单栏文字为主，画布定位和分页不等同于 PDF。扫描件不自动识别。
- **模型端点**：预设服务之外，本机 OpenAI 兼容服务限 `127.0.0.1` 或 `localhost` 的 11434、1234、8080 端口，路径 `/v1`。不支持任意远程地址。
- **Agent 需要用户自备模型服务**：应用不附带密钥或代理；未配置模型服务时只能使用本地信息库、
  简历创作与导出。
- **安装包未签名**：发布构建未配置代码签名与自动更新。
- **单窗口**：不提供多窗口并排；面板分栏只在窗口足够宽（≥1560 CSS 像素）时并排，否则以
  标签页切换单个面板。
- **性能边界**：单会话消息预算 2000 条、修订活链 200、变更记录 1000 行；超出后按既定策略
  提示或清理。图片缩略图读取原图字节后缩放显示，超大图片的读取与解码耗时取决于机器。
- **自由画布**：图片按页绝对定位，不会随文字重排自动移动。更换模板或调整正文后请检查是否遮挡，必要时用「寻找空白」重新定位。二维码需要导入现有图片，不会自动生成。
- **中文字体**：PDF 固定使用 Noto Sans SC；未提供第二套衬线中文字体。
- **浏览器预览**：`?preview` 只在开发模式可用，生产包不暴露演示模式。

## 开发与贡献

开发流程、检查项、预览与发布步骤见 [CONTRIBUTING.md](CONTRIBUTING.md)
（[中文](CONTRIBUTING.zh.md)）。
安全策略见 [SECURITY.md](SECURITY.md)（[中文](SECURITY.zh.md)）。

## 许可证

[Apache License 2.0](LICENSE)。
