<h1 align="center">GARY 🐾</h1>

<p align="center">
  <img src="docs/assets/gary-hero.png" alt="GARY — 为你猎取工作的副驾" width="820">
</p>

> **G**uided **A**pplication & **R**ole **Y**ield —— 你的开源桌面副驾，帮你猎取、评估、定制并投递工作。以一只真实的宠物命名。

[English](README.md) · [Español](README.es.md) · [Português](README.pt.md) · [Deutsch](README.de.md) · **中文**

---

## 🐾 用大白话说 —— GARY 是什么？

**GARY 是一款免费的桌面应用，帮你用少得多的手动工作找到工作。**

你只需上传一次简历。之后，GARY 就替你完成找工作中最繁琐的部分：

- 🔎 **同时在多个招聘网站上搜索**。
- ✅ **判断哪些职位真正适合你** —— 它会阅读真实的职位描述，而不只是标题。
- ✍️ **为每个职位定制你的简历**，让你用最有竞争力的版本去投递。
- 📋 **填写申请表单**，一直填到最后一步……**然后停下来。**

**"提交"按钮永远由你自己来按。** GARY 绝不会替你提交申请，也不会替你解验证码 —— 最终的决定和最后一次点击，永远属于你。它的目的是*辅助*你的求职：更少但更契合的职位、少得多的复制粘贴，而你始终掌控全局。

你用自然语言与 GARY 对话，它则在你自己的电脑上安静地在后台工作。

## ✨ 0.1.9 新功能

- **大型搜索最多分到 3 个终端。** 发起*完整*搜索时，GARY 会按连接分块打开更多聊天——主块在第一个，"更多连接"按地区放在其他终端——每个都有自己的智能体。GARY 会按你的电脑性能决定拆分数量，误关的终端会被重新打开。
- **无论几个终端，只有一张职位地图和一行指标**；两个终端同时写入也不会丢数据。
- **令牌是测量的，不是估算的。** 每次搜索都会记录其所有终端实际使用的令牌。
- **旧职位会过期。** 超过 7 天的待处理职位会在每次搜索开始和结束时隐藏（公司官网招聘页上的职位除外）。
- **更快更轻：** 按天读取 Gmail 提醒并缓存；智能体审阅精简摘要而非整个文件；表单中反复出现的问题会在暂停前从你的资料中预先作答。
- **你的风格：** 13 套配色（深色和浅色）、20 个随机播放的哈士奇启动动画，以及可选的"提示中的哈士奇"模式（默认是简单图标）。
- **你的语言：** 无论你在终端启动哪个 AI（Claude、Gemini、OpenCode、Codex……），它都会用 GARY 界面的语言回答。

## ⬇️ 下载与安装（无需编程）

不是开发者？你什么都不用编译。前往 **[Releases 页面](https://github.com/juliannichollsc/gary/releases/latest)**，下载 `GARY_x.y.z_x64-setup.exe` 并双击。目前**仅支持 Windows**。

> 首次启动时 Windows 可能显示 *"Windows 已保护你的电脑"*（安装程序尚未进行代码签名）—— 点击 **更多信息 → 仍要运行**。

---

## 🎬 图解导览 —— GARY 是怎么工作的

这与应用内右上角 **Tutorial（教程）** 按钮展示的流程一致。截图取自西班牙语界面；应用共支持 5 种语言。

### 1. 连接你的来源
Gmail、LinkedIn、Indeed、GetOnBoard、Himalayas、Computrabajo…… 你只需在 GARY 独立隔离的自动化浏览器中登录**一次**（绝不使用你的个人浏览器）。GARY 只会使用**你**在这里登录并验证过的会话。

<p align="center"><img src="docs/assets/screenshots/connections.png" alt="连接面板" width="280"></p>

### 2. 引导设置 —— 一次性告诉 GARY 你的背景
上传简历 → GARY 将其导入你的 NotebookLM 笔记本 → 它会问几个每份申请都会重复的问题（所在地、工作模式、期望薪资、联系方式）。此后这些答案会被自动复用；任何网站提出的*新*问题只会在聊天里问你一次，并被永久记住。

<p align="center"><img src="docs/assets/screenshots/onboarding-questions.png" alt="引导设置 —— 常见问题" width="620"></p>

### 3. 你的角色地图
GARY 读取你的简历，推导出你真正能投递的**角色族**以及每个角色背后的技术栈。你可以随意增删标签 —— 后续每个职位的评分正是基于这张地图。

<p align="center"><img src="docs/assets/screenshots/onboarding-role-map.png" alt="引导设置 —— 角色地图" width="820"></p>

### 4. 职位地图 —— GARY 的核心
你在聊天里发起一次搜索，GARY 会扫描所有已连接的来源，读取每个职位的**真实职位描述**，只把通过筛选的留在这里：公司、职位、渠道、**0–5 匹配分**、状态，以及*为什么*匹配（地区、技术栈、薪资、风险信号）。可按来源、状态或最低分筛选。**准备申请**会把流程推进到最后一步 —— 然后停下：*"GARY no envía — el click final es tuyo"*（GARY 不会提交，最后一次点击属于你）的提示始终在那里。

<p align="center"><img src="docs/assets/screenshots/offers-map.png" alt="职位地图" width="900"></p>

### 5. 指标
每一次搜索都会被记录：所用模型、消耗的 tokens、找到多少职位与其中**真正**符合你画像的有多少，以及它们来自哪个来源 —— 让你看清哪些平台值得投入时间。

<p align="center"><img src="docs/assets/screenshots/metrics.png" alt="指标" width="900"></p>

### 6. 设置
更新简历（会重新导入 NotebookLM）、启动/停止自动化浏览器、根据你的机器调整并行运行的来源数量，以及切换界面语言。

<p align="center"><img src="docs/assets/screenshots/settings.png" alt="设置" width="900"></p>

---

## 🔌 连接与渠道

GARY 只搜索你**在"连接"中已登录**的网站——它从不替你登录，没有会话的网站会被直接跳过。

| 分块 | 网站 |
|---|---|
| **主要连接** | LinkedIn · Gmail（任意网站的职位提醒）· Indeed · GetOnBoard · Himalayas · Computrabajo · Dice · Hireline · Glassdoor · Dover |
| **更多连接 · 全球** | Torre · Wellfound · Welcome to the Jungle · Tecla · VanHack |
| **更多连接 · 拉丁美洲** | OCC Mundial · Bumeran · Laborum · Catho · Magneto · ZonaJobs · Multitrabajos · Chiletrabajos · Trabajando · InfoJobs Brasil |
| **更多连接 · 中美洲、北美、欧洲、亚太** | Konzerta · Tecoloco · ZipRecruiter · InfoJobs · StepStone · SEEK · Naukri |
| **无需登录** | 数千家公司的 ATS 职位板和公共招聘网站（仅标题，零 AI 令牌）· **Web**：你的 AI 在会话中找到的、公司官网招聘页上发布的职位 · **本地 Web**：按需向你所在城市的雇主发送主动求职邮件（有每日上限） |

投递始终由你决定：GARY 填写表单到最后一步就停止。仅有的经批准可自动发送的例外是 Computrabajo、Dice 和 Hireline 站内申请，以及本地 Web 邮件（一半发送，一半留作草稿；3 个月内同一雇主只联系一次）。

## 🧪 测试版

- **更多连接**：大多数在你首次登录映射其会话之前使用通用规则检查（Torre、Wellfound、Magneto 和 Welcome to the Jungle 已映射）。Tecla 和 VanHack 只为你打开职位。
- **并行终端**：本版本新增；已用三个终端实测，仍在调整。
- **本地 Web** 邮件发送和**提示中的哈士奇**模式。

## 🗺️ 未来计划

- 为朋友和家人提供**临时档案**：独立的 NotebookLM 上下文、隔离的文件和标签页、一键删除——绝不使用你的账户投递。
- 在档案中加入**工作类型**（全职、兼职、自由职业），按网站筛选，并接入免费的自由职业来源（仅映射）。
- 部分来源（带会话的 Indeed 搜索、更多国际招聘网站）在退出测试版前仍需实测。
- 在 Pencil 文件中设计所有界面，并提供包含智能体自身策略评估的每周报告。

## 面向开发者

GARY 是一款 **桌面应用（Tauri + Rust）**，在一个友好的聊天界面背后接入了终端级的 AI 智能体。你输入内容；在底层，GARY 驱动你选择的 AI CLI（Gemini / Claude / OpenCode），它加载 GARY 的 skills + engines 来：在多个招聘网站上搜寻职位、通过阅读真实描述验证契合度、按角色定制你的简历，并准备好申请 —— **在提交前停下**（点击仍由人来完成）。

**模型/CLI 无关** —— 后端在聊天中选择；认证使用 CLI 自身的登录或存放在操作系统密钥链中的 API 密钥。所有与候选人相关的内容都是「数据」，因此它对任何人都适用：提交你的基础简历 → GARY 映射你的角色 → 按职位定制。

### 架构（PTY 桥接）
- **Shell：** Tauri（Rust 内核 + webview）—— 本地访问文件 + 启动自动化浏览器。
- **聊天 = 终端：** `xterm.js` + 一个 PTY（`portable-pty`）启动交互式 AI CLI；你输入的内容 → CLI stdin；CLI 输出 → 聊天。
- **大脑：** CLI 加载 `.claude/skills` + `.claude/agents` + `docs/operating-rules.md`（可移植、与用户无关）。
- **确定性引擎：** `engines/*.mjs`（网站抓取、评分、简历生成器）—— 约 0 token。LLM 是**监督者**，仅在需要判断时介入：意外错误、未知的申请问题，以及按 ATS 定制的简历。
- **候选人上下文 = NotebookLM RAG：** 你的简历 + 引导阶段的回答被整合进一个可查询的笔记本，因此不会重复提问，也不会把 PII 硬编码进代码。

### 语言
界面提供 **5 种语言** —— English · Español · Português (pt-BR) · Deutsch · 中文 —— 根据你的操作系统自动检测（默认英文），并可在「设置」中切换。名称「GARY」永不翻译。

### Skills（安装前已审核 —— 见 `.claude/skills/SKILLS.md`）
GSAP（动画）· ui-ux-pro-max（设计系统）· MCP Pencil（设计→代码）· NotebookLM RAG（`proyecto26/notebooklm-ai-plugin`）· 求职引擎（从 career-ops 移植）。

### 快速开始
```bash
corepack enable pnpm   # GARY 使用 pnpm（不是 npm）
pnpm install
pnpm tauri dev
```
需要 Rust ≥ 1.96 + Node ≥ 22.13 + pnpm ≥ 11（Windows：MSVC C++ Build Tools + WebView2）。构建任务清单见 `CLAUDE.md`，方法论见 `docs/operating-rules.md`。

> **平台：目前仅支持 Windows。** 安装程序以 Windows `.exe`（NSIS）形式发布。Linux/macOS 版本已在路线图中，但需要一次可移植性改造，暂不可用。

## 负责任且尊重的使用

GARY 的存在是为了帮助**你**更快找到*合适*的工作 —— **而不是**为了搞垮网站、发垃圾信息或用垃圾内容淹没任何人。它在设计上就刻意做到**克制而尊重**：

- **不对单个网站发动机器人群。** GARY 绝不会对同一个网站并发大量机器人 —— 它会**限制并发**（例如 Himalayas ≤ 2 个并发请求，并带停顿），正是为了**避免限流 / HTTP 429**，对每个平台保持温和。真正的并行是跨*不同*来源，而不是许多标签页猛击同一个网站。
- **质量优先于数量 —— 不发垃圾，不制造垃圾。** GARY 会阅读每个职位的**真实描述**并应用双向契合门槛，因此呈现的是**数量更少、更好、与你画像相符**的匹配，而不是狂发千篇一律的申请。它绝不批量投递，也不生成充数/垃圾内容。
- **最终由人来定夺。** GARY 会把申请**填到"提交"这一步就停下** —— 由*你*来审阅并点击提交。它绝不自动提交，也不解验证码。
- **尊重每个网站。** 使用一个**专用、隔离的自动化浏览器**（绝不用你的个人浏览器），尊重已关闭/过期的职位、每家公司一次申请、冷却时间，以及每个网站的反爬信号（Cloudflare、429）。如果某网站封锁自动化，GARY 会交回给你，而不是强行突破。
- **你的账号，你的责任。** 自动化已登录的招聘网站可能与其服务条款冲突；你是用**自己的**账号、按自己的判断来运行 GARY。防护措施能降低风险但无法消除 —— **请遵守每个平台的服务条款。**
- **正常地使用 AI。** GARY **不会**修改、封装、越狱或转售任何语言模型 —— 它只是把*你*选择的终端 CLI 当作一个普通的编程助手来运行，遵守你的 LLM 提供商的使用政策。

**简而言之：** 一个用来*辅助*真实个人求职的开源工具 —— 加速筛选与定制，保持低量而诚实，并把每一次提交都留给人来做。它是为了**便利**而生，而不是为了破坏流程或网站。

## 致谢

GARY 向 [`proyecto26/career-ops`](https://github.com/proyecto26/career-ops) 致谢 —— 我们正是借助这个求职自动化项目，**把其范围扩展成了一款完整的桌面应用**，也就是 GARY 今天所提供的一切。我们在这一基础之上继续构建，并把它的覆盖范围推进得更远。

## 状态

**v0.1.9** —— 按分块并行搜索、测量令牌、隐藏过期职位、配色方案、随机启动动画，以及适用于任意终端 AI 的界面语言。依据 `docs/specs/` 中的规格逐步构建。

## ⚖️ 免责声明

GARY 是根据 Apache-2.0 许可证 **"按原样"提供、不附带任何形式担保** 的自由软件（参见其 *担保免责* 与 *责任限制* 条款）。GARY 是一款**辅助**求职的工具 —— **你如何使用它、以及你通过它运行的 AI/LM 智能体，完全由你自己负责。** 对于滥用、对任何网站或你的 LLM 提供商服务条款的违反、投递结果，或因使用而产生的任何损害，作者**概不负责** —— 这**包括你在应用中选择的性能/并发级别**，该设置由你为自己的电脑和账号自行承担风险地配置。使用 GARY 即表示你对自己的行为、账号和数据承担全部责任。

## 许可证
[Apache License 2.0](LICENSE) © 2026 Julián Nicholls（[@jnichollsc](https://github.com/jnichollsc)）。开源 —— 可自由使用、修改和分享；该许可证**要求保留署名**并保护「GARY」这一名称。

---

📜 想看之前的 README？**[阅读旧版本](README.old.zh.md)**。
