# IV4N6Hub 全项目深度审计、重构蓝图与产品进化总文档

> **文档性质**：全项目单一事实来源（Single Source of Truth），供你与后续 AI Agent 直接调用、对照排错、按阶段重构与扩展新功能。  
> **审计基线**：Commit `d6bb119`（`main` 分支，已包含 PWA 独立安装、新版 AI Chat 与一句话多笔语音/文字解析）  
> **审计覆盖率**：**100%**（全部 68 个源码/配置文件、约 15,000 行代码，由 4 个专项审计 Agent 并行逐行检查 + 主控交叉核验源码）  
> **线上域名**：`https://iv4n6hub.vercel.app` ｜ **部署架构**：Next.js 14 (App Router) + Prisma 5 + Supabase PostgreSQL + Vercel Serverless + Google Gemini AI

---

## 目录

1. [总体体检评分与核心结论](#1-总体体检评分与核心结论)
2. [P0 致命漏洞清单（安全、账本一致性、XSS、配额消耗）](#2-p0-致命漏洞清单安全账本一致性xss配额消耗)
3. [P1 高影响功能、时区、多币种与日常 UX 缺陷](#3-p1-高影响功能时区多币种与日常-ux-缺陷)
4. [产品取舍与 Ponytail 瘦身决议（留什么、改什么、删什么）](#4-产品取舍与-ponytail-瘦身决议留什么改什么删什么)
5. [全项目 68 文件 / 逐函数状态登记表](#5-全项目-68-文件--逐函数状态登记表)
6. [面向未来扩展与维护的目标架构蓝图](#6-面向未来扩展与维护的目标架构蓝图)
7. [全球与马来西亚同类 App 深度调研 & 推荐新功能](#7-全球与马来西亚同类-app-深度调研--推荐新功能)
8. [分阶段执行路线图（可直接按 Phase 下达施工指令）](#8-分阶段执行路线图可直接按-phase-下达施工指令)

---

## 1. 总体体检评分与核心结论

### 1.1 健康度总评

| 评估维度 | 当前评分 | 核心诊断 |
| :--- | :---: | :--- |
| **安全与鉴权防护** | **4.5 / 10** | 存在 5 个 P0 级漏洞：`/api/finance/stats` 透传整个 `AppConfig` 密钥、`lib/auth.ts` 生产硬编码兜底密钥、`/login?from=` 开放重定向、`file-studio` 无消毒 HTML XSS、`todos/export` Header/ICS 注入。 |
| **财务账本与金额精确度** | **5.0 / 10** | 余额加减代码在 5 个接口重复实现且规则冲突；编辑交易/定时扣款/AI 对账缺少 `db.$transaction` 事务保护且吞错；`AddTransactionModal` 转账边界可凭空造钱/扣丢钱；信用卡正负余额均算负债；金额用 `Float` 而非 `Decimal`；UTC/MYT 跨月错位。 |
| **AI 引擎可靠性** | **5.5 / 10** | 一句话多笔语音/文字解析和小票对账方向非常强，但 `lib/gemini.ts` 里存在**虚构模型名**且**误封禁了所有活跃的 `gemini-2.*` 模型**；Vercel 无状态冷启动导致 `$10` 赠金统计永远归零；语音气泡闭包 bug 永远显示 `(1s)`；缺少 Vercel 4.5 MB 请求体前置校验。 |
| **正常人日常使用体验 (UX)** | **6.0 / 10** | 手机 PWA 全屏基础和 AI Chat 交互方向好，但流水页无月份筛选和分页（200 条后静默消失）、全站货币切换不同步、Ctrl+K 文本指令不刷新界面、便签/任务不能编辑、周期账单分类写死、大量中英混杂与 `window.alert/confirm`。 |
| **代码精简度 (Ponytail)** | **4.5 / 10** | 约 **6,000+ 行（近 40% 代码）**属于偏离主线、半成品或纯摆设模块（File Studio、在 Vercel 监控 Lambda 容器并狂烧额度的 PC Monitor、100% 假开关的 Modular Apps、伪造连胜天数的习惯打卡与崩溃的日程系统）。 |
| **后续扩展与维护性** | **5.5 / 10** | 根布局 `app/layout.tsx` 是 `"use client"`；缺少统一 `CurrencyContext`、统一事件总线、统一账本原子服务 `lib/ledger.ts`；3 处重复挂载 `AddTransactionModal`；导流/导航菜单和徽章函数在多个文件漂移拷贝。 |

### 1.2 一句话总结

> **IV4N6Hub 的真正王牌是「专为自己定制的 MYR 多账户账本 + 一句话语音/文字多笔记账 + 小票/银行对账单 AI 识别」**。  
> 当前最大的问题不是功能不够多，而是**外围塞了太多半成品/假功能（占 40% 代码量且带来严重安全/配额隐患）**，同时**核心财务引擎存在几处必须先修补的账本一致性与安全硬伤**。先做减法（删掉约 6,000 行杂质）+ 固化核心底座（安全、原子记账、时区/货币统一、可编辑任务便签），这个项目就会从「能跑的极客 Demo」蜕变成「每天真正顺手、十年可维护的私人财务与生活助手」。

---

## 2. P0 致命漏洞清单（安全、账本一致性、XSS、配额消耗）

> **原则**：P0 全部经过源码逐行核验，每一项都标明了精确文件、行号、根因与最小修复方案。

### 2.1 安全类 P0

| ID | 问题 | 精确位置 | 根因与实际危害 | 最小修复方案 |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **`/api/finance/stats` 泄露完整 `AppConfig` 密钥** | `app/api/finance/stats/route.ts:100,117` | 直接查询 `db.appConfig.findFirst()` 且未做 `select` 裁剪，原样返回到前端 JSON。每次打开 `/finance` 都会把明文 `geminiApiKey`、`adminPasswordHash`、`webhookSecret` 发给浏览器。 | 改为 `select: { defaultCurrency: true, theme: true }`，仅返回非敏感配置。 |
| **SEC-02** | **生产环境硬编码 Session 签名密钥回退** | `lib/auth.ts:7-16` | 当 `AUTH_SECRET` 未配置时，日志虽写 `"Generating an ephemeral runtime secret"`，实际第 13 行却返回仓库公开字符串 `"omnihub-dev-local-secret-change-in-production-2026"`，任何人可离线伪造有效 Cookie 接管全站。 | 生产环境若未设 `AUTH_SECRET` 直接 `throw new Error("AUTH_SECRET is required")`，拒绝弱兜底。 |
| **SEC-03** | **登录页 Open Redirect（开放重定向）** | `middleware.ts:46-50` + `app/login/page.tsx:10,37` | `from = searchParams.get("from")` 未校验直接传入 `router.push(from)`。访问 `/login?from=https://evil.com` 或 `//evil.com` 登录后会跳去钓鱼站。 | 严格校验 `const safeFrom = /^\/(?!\/|\\)/.test(from) ? from : "/finance"`。 |
| **SEC-04** | **密码哈希弱 + 无法防并发爆破 + 改密码免验证旧密码** | `lib/auth.ts:19-50`, `app/api/auth/login/route.ts:19-41`, `app/api/config/route.ts:86-88` | 1) 单轮 SHA-256 且把 `AUTH_SECRET` 混入哈希（换密钥会锁死自己），非恒定时间 `===` 比较；<br>2) `login` 仅靠 `setTimeout(300ms)`，Vercel 并发请求可秒破 4 位密码；<br>3) `ADMIN_PASSWORD` 环境变量走快路径，导致后台改密码后旧环境变量密码仍永久有效；<br>4) `POST /api/config` 改密码不校验旧密码、不令旧 Session 失效。 | 改用 Web Crypto `PBKDF2-SHA256`（≥310k 次迭代，16 字节随机盐，不耦合 `AUTH_SECRET`）+ 恒定时间比对；最低密码 8 位；改密码需验旧密码；增加 DB/Redis 失败次数冷却窗口；DB 已有哈希时不再被 `ADMIN_PASSWORD` 绕过。 |
| **SEC-05** | **File Studio 严重存储/反射型 XSS（含 Prompt Injection）** | `app/file-studio/page.tsx:46,102,181,202,249,298,366,415,472` + `app/api/ai/file-studio/route.ts:45-155` | 将上传的 `.html/.docx/.md` 与 Gemini 返回的未消毒 HTML 直接写入 `innerHTML` 与同源 `window.open().document.write()`；叠加 `next.config.mjs` 允许 `'unsafe-inline'`，恶意 PDF/文档可直接执行任意 JS。 | **首选：直接删除 File Studio**（见第 4 节）。若保留，必须前后端引入 DOMPurify 严格白名单消毒，且禁止 `document.write`。 |
| **SEC-06** | **Header / Filename 与 ICS/YAML 注入** | `app/api/todos/export/route.ts:16-17,50,56,71,77` + `lib/planner-utils.ts:145,286-301` | 未校验的 `?date=` 与 `?id=` 直接拼进 `Content-Disposition` 响应头、YAML Frontmatter 和 `.ics` 文本，且 ICS 字段未转义 CRLF/逗号/分号。 | 删除冗余导出模块，或严格白名单校验 `date`（`/^\d{4}-\d{2}-\d{2}$/`）并对 ICS 按 RFC 5545 转义。 |
| **SEC-07** | **仅依赖 Middleware 鉴权 + `next` 版本下限含 CVE-2025-29927 + 弱 CSP** | `package.json:19`, `middleware.ts:11,26`, `next.config.mjs:23-38` | 1) `package.json` 写 `"next": "^14.2.20"`（14.2.20–24 存在 CVE-2025-29927 middleware 绕过）；<br>2) `middleware.ts:11` 图片后缀正则未排除 `/api/` 路径，`PUBLIC_PATHS` 用 `startsWith` 存在前缀碰撞；<br>3) `next.config.mjs` 允许 `'unsafe-eval'` / `'unsafe-inline'` 且 `connect-src 'self' https:` 过宽，`X-Frame-Options: SAMEORIGIN` 与 `frame-ancestors 'none'` 冲突；<br>4) `lib/gemini.ts:284` 把 API Key 拼在 URL `?key=` 上；<br>5) `app/api/config/route.ts:42` 明文返回 `webhookSecret`。 | `package.json` 锁定 `"next": "^14.2.35"`；增加共享 `requireAuth()` 给核心 API 做纵深防御；修复 matcher 不放行 `/api/*.png`；收紧 CSP（去掉生产 `'unsafe-eval'`、`connect-src 'self'`、`X-Frame-Options: DENY`）；Google 请求改用 `x-goog-api-key` 请求头；删除 `webhookSecret`。 |

### 2.2 账本数据一致性与核心逻辑 P0

| ID | 问题 | 精确位置 | 根因与实际危害 | 最小修复方案 |
| :--- | :--- | :--- | :--- | :--- |
| **ACC-01** | **5 个接口各自手写非原子余额更新且 `.catch(() => {})` 吞错** | `transactions/route.ts:217-301`, `recurring/route.ts:136-183`, `stats/route.ts:14-70`, `parse/route.ts:19-45,151-152,272-349`, `reconcile/route.ts:96,392,476,545` | 1) `PUT /api/finance/transactions` 先撤回旧余额、再改交易、再扣新余额，**没有 `db.$transaction`**；若传入 `amount: "abc"` 或连点两次，余额被永久错加/错扣！切换 `TRANSFER` → `EXPENSE` 还残留旧 `toAccountId`。<br>2) `reconcile` 3 个写入分支丢弃 `toAccountId` 且**完全不更新 `TRANSFER` 余额**，`BATCH_IMPORT` 无幂等防重复点击。<br>3) `parse` 修改交易只改变 `EXPENSE↔INCOME` 时不调整余额（差 `2×金额`）。<br>4) `backup` 的 `IMPORT_BATCH_TRANSACTIONS` 和 `ocr-receipt` 的 `autoSave` 根本不更新账户余额。 | 抽出唯一原子服务 **`lib/ledger.ts`**，所有交易增/改/删/冲正/导入/定投全部包在 `db.$transaction` 内，移除吞错 `.catch(() => {})`。 |
| **ACC-02** | **HTTP `GET /api/finance/stats` 自动执行扣款存在并发双扣竞态** | `app/api/finance/stats/route.ts:14-70` | 每次加载首页就会在 `GET` 里扫描到期账单并扣款，且未对 `nextDueDate` 加乐观锁。浏览器双开标签页或 React StrictMode 双请求会**重复扣款两次**；此外 `setMonth` 会导致 1 月 31 日漂移到 3 月 3 日。 | 改为显式 `POST /api/finance/recurring/run`（或用 `updateMany({ where: { id, nextDueDate: bill.nextDueDate } })` 原子抢占 + `date-fns addMonths`），严禁在无锁 `GET` 里写账。 |
| **ACC-03** | **前端 `AddTransactionModal` 与 `TransactionsLedger` 转账边界可凭空造钱/丢钱** | `AddTransactionModal.tsx:61-82,168,427-455`, `app/transactions/page.tsx:111-149,444-521` | 1) 在支出模式选了「不选账户」再切到转账，UI 视觉显示第一个账户但 state 是 `""`，提交 `accountId: null, toAccountId: B` → **凭空给 B 加钱不扣 A**！只有 1 个账户时反向扣 A 不加 B！<br>2) 在支出模式切到收入，会带着默认 `subCategory: "Lunch"` 提交。<br>3) `TransactionsLedger` 行内编辑根本没有 `toAccountId` 输入框，且保存按钮无防重入锁。 | 转账强制校验 `accountId && toAccountId && accountId !== toAccountId`（前后端双校验）；切类型重置 `subCategory`；行内编辑支持 `toAccountId` 并加 `saving` 锁。 |
| **ACC-04** | **信用卡正负余额符号矛盾 + 归档全部账户后 `GET` 凭空造出 RM 5,420 假账户** | `app/api/finance/accounts/route.ts:59-84,214-223` | 1) `CREDIT_CARD` 无论正数还是负数全部用 `Math.abs(balance)` 算进 `totalLiabilities`：多还/退款变成 `+50` 反而算负债 RM 50，初始债填 `+500` 刷卡消费后负债反而变小！<br>2) 归档完所有账户后，下一次 `GET` 见不到活跃账户会自动重新创建 4 个 RM 5,420 假账户；硬删账户用 `SetNull` 静默破坏历史转账记录。 | 统一规则：**负数 = 欠款负债，正数 = 溢缴/资产**；去掉 `GET` 自动塞假数据逻辑（改为明确的空状态引导或显式初始化接口）；存在历史交易的账户默认仅允许归档、禁止硬删。 |
| **ACC-05** | **JSON 备份恢复静默丢弃 Budgets & Recurring 且破坏余额一致性** | `app/api/finance/backup/route.ts:99-175` + `app/transactions/page.tsx:620` | 前端提示「恢复全部账户、流水、订阅与预算」，后端第 108 行解构了 `budgets` 和 `recurring` 却**一行都没写入数据库**！且不含 `Note`/`TodoTask`、无事务、覆盖旧账户余额却保留快照后的新流水，导致账本永久对不上。 | 改为全量事务恢复（包含 budgets、recurring、notes、todos），明确区分「覆盖重建」与「合并」，并在恢复后按 `initialBalance + 流水重算` 校验余额。 |
| **ACC-06** | **所有金额列使用 IEEE 754 `Float` 而非 `Decimal` / 分** | `prisma/schema.prisma:12,42-43,59,72` | 浮点反复 `increment`/`decrement` 会产生 `0.30000000000000004` 误差，长期对账与精确匹配必然漂移。 | 将金额列迁移为 `Decimal @db.Decimal(12, 2)`（或在应用层统一按整数分 `cents` 运算再落库）。 |
| **ACC-07** | **AI `parse` 的 15 分钟隐式覆盖过于激进，误覆盖上一笔消费** | `app/api/ai/parse/route.ts:250-261,507-527` | 只要 15 分钟内发的消息包含 `"用"`、`"改"` 或 `"#"`（例如刚记完 `"午餐 15"`，3 分钟后发 `"用TNG买咖啡 12 #coffee"`），就会**直接覆盖掉刚才的午餐记录**而不是新建咖啡支出！另外 `catch` 块把所有 500 报错包装成 HTTP `200 success: true`。 | 仅当模型明确返回 `intent === "UPDATE_TRANSACTION"` 时才更新上一笔；真实服务端异常返回 `500` + `{ success: false }`。 |

### 2.3 AI 引擎、前端同步与稳定性 P0

| ID | 问题 | 精确位置 | 根因与实际危害 | 最小修复方案 |
| :--- | :--- | :--- | :--- | :--- |
| **AI-01** | **Gemini 虚构模型名 + 误封禁所有活跃 `gemini-2.*` 模型 + 无状态内存清零** | `lib/gemini.ts:158-206,332-333,413-450` | 1) `CANDIDATE_MODELS` 写满不存在的模型 ID（`gemini-3.5-flash-lite`、`gemini-4-hydrogen` 等），同时 `isModelDeprecated()` 把所有 `gemini-2.*`（包括官方主力 `gemini-2.5-flash` / `2.5-flash-lite`）全部封禁！<br>2) `400 invalid argument` 在重试成功前就把健康模型永久拉黑。<br>3) `inMemoryUsage` 在 Vercel Serverless 每次冷启动清零，`$10` 赠金追踪形同虚设。<br>4) `generateContentWithFallback` 最多 6 轮 × 50s = 300s 级联超时且不 `clearTimeout`。 | 只屏蔽真正退役的 `gemini-1.0/1.5/gemini-pro/bison`；候选列表换回 Google 官方实测模型（`gemini-2.5-flash`、`gemini-2.5-flash-lite`、`gemini-2.5-pro` 等）；将月度 AI 用量落库（`AiUsage` 表或 `AppConfig` 字段）；限制 failover 最多 3 次并配总超时预算。 |
| **AI-02** | **语音消息时长闭包 Bug（永远显示 `1s`）+ 无 4.5 MB 上限校验** | `components/ai/AiChat.tsx:315-353,370-440` | `recorder.onstop` 捕获了初始 `recordingSec = 0`，每条语音气泡都显示 `语音消息 (1s)`；上传图片/PDF/长语音超过 ~3.2 MB 经 base64 膨胀后撞穿 Vercel 4.5 MB 限制，返回纯文本 413 导致 `res.json()` 崩溃。 | 用 `recordingSecRef` 读真实秒数；前端上传前限制文件 ≤ 3 MB（图片自动 canvas 压缩至 ≤ 1600px / 0.8 quality），并安全解析非 JSON 错误响应。 |
| **UI-01** | **全局事件错位导致 Ctrl+K 文本记账完全不刷新页面 + 全站货币切换失灵** | `components/layout/GlobalAIQuickBar.tsx:80-132`, `app/layout.tsx:21-49,96`, `app/accounts/page.tsx:37`, `app/transactions/page.tsx:33` | 1) `GlobalAIQuickBar` 依赖 `&& onActionCompleted` 才发 `iv4n6-data-updated`，但 `layout.tsx` 根本没传该 prop，导致 **Ctrl+K 文本记账永远不刷新任何页面**；`reader.onloadend` 没包 `try/catch`，报错后弹窗永久卡死在 loading；API 报错还显示 `"✅ 已执行指令！"`。<br>2) `accounts`、`transactions`、`notes`、`MobileNav` 都不监听 `iv4n6hub:refresh`。<br>3) `accounts` 和 `transactions` 页的 `setCurrency` 是死代码（永远锁死 MYR），Header 缺 `AUD/CAD`。 | 建立统一的 `AppProvider`（包含 `CurrencyContext` + 统一 `emitRefresh()` 事件 + 单例 `AddTransactionModal`），所有页面统一消费与订阅。 |
| **OPS-01** | **PC Monitor 在 Vercel 狂烧 Serverless 配额（每天 4.3万~8.6万次）** | `app/system-monitor/page.tsx:91-92,219-225` + `app/api/system/metrics/route.ts:7-23` | 默认每 2 秒（可调 1 秒）无停顿轮询 `/api/system/metrics`，页面挂着 2 天就打爆 Vercel Hobby 每月 10 万次配额；而且拿到的是随机 AWS Lambda 临时容器信息 + 数学错误的开机累计 CPU 平均值。 | **直接删除整个 PC & System Monitor 模块**。 |
| **DATA-01** | **`<!--PLANNER_META-->` 注释注入损坏任务元数据 + 并发覆盖丢失** | `lib/planner-utils.ts:38,56-104`, `app/api/todos/route.ts:138-206` | 任务或子任务里只要出现 `-->` 就会截断 HTML 注释并静默清空全部计划元数据；连点两个子任务并发 `PUT` 互相覆盖。 | 删除过重的 Planner 壳子，仅保留原表字段（若未来确实需要子任务，用正规 Prisma JSON/子表字段而非 HTML 注释拼接）。 |
| **TZ-01** | **UTC 服务器 vs 马来西亚 UTC+8 时区错位（账单跨月 + 日历偏移 8 小时）** | `lib/finance-utils.ts:18-23,35,102-130`, `app/api/finance/transactions/route.ts:65-66`, `lib/planner-utils.ts:244-301` | Vercel 运行在 UTC。大马凌晨 `00:00–07:59` 记的月初消费会被算进**上个月**（1 月 1 日算进去年）；`.ics` 日历导出写着 `Asia/Kuala_Lumpur` 却输出 UTC `Z` 时间，上午 9 点日程导入手机变成下午 5 点！ | 新增统一 `lib/date-utils.ts`，所有按日/月/年聚合和日期边界计算统一基于 `Asia/Kuala_Lumpur`（或用户配置时区）。 |

---

## 3. P1 高影响功能、时区、多币种与日常 UX 缺陷

### 3.1 后端与库层 P1
1. **待办排序字母表错位**（`app/api/todos/route.ts:26-34`）：`orderBy: [{ status: "asc" }, { priority: "desc" }]` 按字符串排成了 **`COMPLETED` 排在 `PENDING` 前面**，且优先级排成 **`MEDIUM → LOW → HIGH`**（高优先级沉底！）。
2. **多币种直接相加无汇率换算**（`accounts/route.ts`, `finance-utils.ts`, `recurring/route.ts`, `reconcile/route.ts`）：若同时有 MYR 与 USD/SGD 账户，总资产和月支出会直接把 `100 USD + 100 MYR` 算成 `200`；`RecurringBill` 表缺少 `currency` 列，自动扣款全部写死 `"MYR"`。
3. **默认货币分裂（`USD` vs `MYR`）**：`schema.prisma` 的 `Transaction`/`AppConfig`、`seed.js`、`formatCurrency`、`ocr-receipt` 默认 `"USD"`，其余接口默认 `"MYR"`。
4. **`formatCurrency` 负数格式错误**（`lib/category-meta.ts:169-186`）：负数显示成 `"RM-50.00"` 而不是 `"-RM 50.00"`，`NaN`/`undefined` 直接抛异常，`JPY`/`CNY` 都是 `"¥"` 混淆。
5. **Prisma Schema 缺关键索引 & `directUrl` & `seed.js` 冲突**：
   - `RecurringBill` 零索引，每次进首页全表扫；`Transaction` 缺 `[toAccountId]`、`[date, type]`、`[createdAt]`；`TodoTask` 缺 `[createdAt]`、`[dueDate]`；`Account` 缺 `[isArchived]`。
   - `schema.prisma` 缺少 `directUrl = env("DIRECT_URL")`，在 Supabase PgBouncer 6543 端口跑 `db push` 易失败。
   - `prisma/seed.js` 写了 7 个过期模块 Key（`/modules/*` 死链），会与运行期 `modules/route.ts` 产生 14 条重复脏数据，还会把货币改回 USD；仓库里还残留过时的 SQLite `prisma/dev.db`（86 KB）。
6. **`lib/gemini.ts` 解析器边界缺陷**：
   - `parseReceiptImageWithAI` 未传 `maxOutputTokens`（沿用 800 截断长小票）且用裸 `JSON.parse`。
   - `repairAndParseJson` 用独立计数器而非栈，修复嵌套 JSON 会拼出错误括号 `]]}}`。
   - `parseBankStatementWithAI` 的 `/Encrypt` 加密检测只看前 100 KB，漏掉超过 100 KB 的 PDF 尾部 trailer 加密标志。
   - `normalizeParsedItem` 在 AI 编造无效 `accountId` 时跳过 `accountName` 兜底匹配。
   - `fallbackHeuristicParser` 用 `includes("rm")` 会把 `"pharmacy"`/`"supermarket"` 判成 MYR，用 `(\d+...)` 把 `"1,250.50"` 解析成 `1`、把 `"7-Eleven 15"` 解析成 `7`，且 `"取消订餐退款 30"` 会误触发删除上一笔交易！
   - `reconcile/route.ts:28` 的 `areDescriptionsSimilar` 先删光空格再 `split(/\s+/)`，词级匹配实为死代码。
7. **HTTP 错误规范缺失**：`DELETE /api/finance/transactions` 找不到 ID 返回 `200 OK`；`GET /api/finance/transactions` 允许 `limit=99999999` 或 `NaN`；`GET /api/notes` 缺 `mode: "insensitive"` 且无 `take` 上限；`GET /api/modules` 漏写 `export const dynamic = "force-dynamic"` 导致 Next 14 静态缓存。

### 3.2 前端日常使用体验（"正常人的使用"）P1
1. **流水明细页（`/transactions`）200 条后静默截断 + 缺月份筛选**：没有分页/加载更多、没有按月份筛选、搜索必须按回车且无清空按钮、行内编辑无法修改转账目标账户、JSON 导出不校验 `res.ok`、CSV 导出未防公式注入（`=CMD`）。
2. **AI Chat 刷新或点「查看明细」后聊天与对账单瞬间清空**：`messages` 仅放内存 `useState`，对账到一半点链接去核对账本再回来，整张对账报告全部丢失；`ReconciliationCard` 6 处写死 `"RM "` 且 `+ 补记` 按钮没防连点（双击重复入账）；中文输入法按 Enter 会误发送（未查 `isComposing`）；单笔卡片没显示 `INCOME/TRANSFER` 徽章和目标账户。
3. **周期账单弹窗（`RecurringBillsModal`）严重残缺**：`setCategory` 从未绑定 UI，连工资、房租、Netflix 全部被写死成 `"Bills & Utilities"`；无法编辑已有周期账单、无法开关 `autoExecute`/暂停（后端已支持，前端没做）。
4. **手机 PWA 细节摩擦**：
   - `Header` 的 **Lock/登出** 按钮紧贴刷新按钮 6px 且**零二次确认**，单手刷手机极易误触被踢回登录页。
   - `GlobalAIQuickBar`（Ctrl+K）在手机端 `hidden sm:flex` 完全无法唤起。
   - `PwaSetup` 底部安装条（`bottom-20`）与 `MobileNav` 凸起的 `+` 号圆钮重叠；`main` 底部 `pb-20` 在带 Home 条的 iPhone 上会遮住页面最底部的保存按钮。
   - 多处用原生 `window.confirm` / `window.alert`，破坏独立 App 手感。
   - 账户归档后没有「查看/恢复已归档账户」入口；账户流水抽屉里转账只显示 `↔ RM 200`，看不出转入还是转出；点击看板账户卡片和最近交易行不能直接跳转/编辑。
5. **任务与便签页（`/notes`）不能编辑 + 假数据**：
   - 不能编辑任何已有便签或任务标题/内容；弹窗里根本没有 `dueDate` 日期选择器；「一键顺延至明日」改完日期后页面根本不按日期过滤，视觉上毫无变化。
   - 习惯打卡是写死的假数据（`5, 3, 8, 4, 6` 连胜每天重置、仅存 `localStorage`、UTC 凌晨 0–8 点写进昨天日期）。
   - `/notes` 页的录音按钮写死 `audio/webm`，iPhone Safari 直接失效。
6. **中英文混杂与样式隐患**：同一页面混用中英文（如英文 Finance Dashboard 里嵌纯中文任务卡片与中文 AI 建议）；多处引用未定义的 `animate-fadeIn` 和无效 Tailwind 类 `h-4.5`/`py-0.2`；`ExpenseCharts` 对 EUR/GBP/AUD/CAD 纵轴全显示 `$`。

---

## 4. 产品取舍与 Ponytail 瘦身决议（留什么、改什么、删什么）

站在**一个正常人每天打开手机记账、看余额、管账单、随手记待办**的真实使用场景下，逐个模块给出毫不留情的 Ponytail 裁决：

### 4.1 模块级裁决矩阵

| 模块 | 当前代码量 | 正常人真实使用频率 | 当前质量 | 最终决议 | 理由 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **财务总览 (`/finance`)** | ~1,450 行 | **极高（每天）** | 中上，有并发/时区/货币缺陷 | **✅ 保留并加强** | 核心主页。修完时区、缓存、点击下钻与本月/历史对比后体验极佳。 |
| **AI Chat & 对账 (`/ai-chat`)** | ~1,700 行 | **极高（每天）** | 核心方向极强，代码臃肿+小 bug 多 | **✅ 保留并重点打磨** | **本项目相对市面上普通记账 App 的最大护城河**（一句话多笔语音+小票+银行账单对账）。需要拆分精简、持久化最近会话、修闭包/防连点/4.5MB 限制。 |
| **交易流水 (`/transactions`)** | ~670 行 | **高（每周）** | 缺分页/月份筛选/转账编辑 | **✅ 保留并补全** | 账本查账刚需。补上月份筛选、分页、防抖搜索、完整转账编辑与真·全量备份恢复。 |
| **多账户资产 (`/accounts`)** | ~560 行 | **高（每周）** | 信用卡符号错、缺恢复归档 | **✅ 保留并修正** | MYR（Maybank/TNG/Cash/信用卡/EPF）资产全景刚需。 |
| **待办与便签 (`/notes`)** | **~3,450 行**（含 `components/planner` + `planner-utils` + 2 API） | **中（随手记）** | **过度设计 + 假习惯 + 不能编辑** | **✂️ 大幅精简（减 ~3,160 行）** | 正常人用 AI Chat 顺口说「提醒我明天交电费 / 记一下门禁密码」非常实用，但**没人会把记账 App 当 Notion/TickTick 做吃青蛙时间轴和 Obsidian 导出**。砍掉所有 Planner 戏码，做成 **~280 行极致顺手、支持编辑/置顶/截止日期/按状态排序的「Tasks & Notes」**。 |
| **系统设置 (`/settings`)** | ~390 行 | **低（低频必须）** | 缺旧密码验证、赠金数据不持久 | **✅ 保留并加固** | 集中放密码/Passkey、默认货币、Gemini Key + 真·持久化月度用量、数据备份导出入口。 |
| **File Studio (`/file-studio`)** | **~1,250 行** | **几乎为零** | **P0 XSS + 假 Word/PDF + 崩溃** | **🗑️ 彻底删除** | 与个人财务毫无关系，Word/PDF 转换是假的，且带来全站最严重的 XSS 攻击面。真要转文档用专业工具。 |
| **PC & System Monitor (`/system-monitor`)** | **~810 行** | **零** | **监控 Lambda 假数据 + 狂烧 Vercel 额度** | **🗑️ 彻底删除** | Web 网页部署在 Vercel 上天生不可能监控你的本地电脑，反而每 2 秒打一次接口消耗免费额度。 |
| **Modular Apps (`/modules`)** | **~345 行** | **零** | **100% 假开关 + 暴露开发教程** | **🗑️ 彻底删除** | 单人 5 个页面的私人 App 根本不需要插件市场，且开关从来没生效过。 |

### 4.2 顺手清理的死代码与冗余依赖（Ponytail 清单）

```text
delete:  app/file-studio/page.tsx + app/api/ai/file-studio/route.ts    (~1,251 lines) — P0 XSS + 假转换 + 偏离主线
delete:  app/system-monitor/page.tsx + app/api/system/metrics/route.ts (~808 lines)   — Lambda 假数据 + 烧 Vercel 配额
delete:  components/planner/* + lib/planner-utils.ts + api/todos/ai + api/todos/export (~2,294 lines) + 精简 app/notes/page.tsx (~870 lines)
delete:  app/modules/page.tsx + app/api/modules/route.ts               (~345 lines)   — 假开关
delete:  components/layout/AnimatedCyberBackground.tsx                 (131 lines)    — 0 处引用死文件
delete:  lib/gemini.ts::parseSmartVoiceIntent & SmartIntentResult      (85 lines)     — 0 处引用死函数
delete:  app/api/auth/check/route.ts                                   (11 lines)     — 0 处引用死接口
delete:  app/api/finance/budgets/route.ts::GET                         (10 lines)     — 0 处引用
delete:  app/api/finance/backup/route.ts::IMPORT_BATCH_TRANSACTIONS    (38 lines)     — 0 处引用且不更新余额
delete:  prisma/dev.db                                                 (86 KB)        — 过期 SQLite 残留文件
delete:  package.json 依赖 clsx, tailwind-merge                        (-2 deps)      — 0 处 import
delete:  app/globals.css (.bg-cyber-grid, .bg-radial-vignette, .glass-panel) (15 lines) — 0 处引用
delete:  AppConfig 死字段 (whatsappPhone, webhookSecret, allowedPhoneNumbers)          — WhatsApp 已移除
shrink:  3 处重复挂载 AddTransactionModal → 统一放 AppShell 单例         (~60 lines)
shrink:  合并重复的余额更新逻辑 → 唯一 lib/ledger.ts                     (~220 lines)
shrink:  合并重复的 SourceBadge / AccountIcon / NAV_ITEMS / CURRENCIES   (~140 lines)
shrink:  重构 AiChat.tsx（单笔与批量复用卡片 + 合并 Undo）               (~500 lines)
-----------------------------------------------------------------------------------------------
预计总计净削减：~6,300+ 行冗余/缺陷代码，-2 无用 npm 依赖，项目从 ~15,000 行精简至 ~8,700 行高质量核心代码！
```

### 4.3 瘦身后最舒服的 5 页导航结构

- **手机底部导航（MobileNav）**：`总览 (/finance)` · `流水 (/transactions)` · **`[+ 快捷记账/语音]`** · `AI 助手 (/ai-chat)` · `账户 (/accounts)`
- **侧边栏 / 手机抽屉（Sidebar / Header Drawer）**：
  1. 财务总览 `/finance`
  2. AI 助手 `/ai-chat`（核心入口前置到第 2 位！）
  3. 交易流水 `/transactions`
  4. 账户与资产 `/accounts`
  5. 待办与便签 `/notes`
  6. 设置与备份 `/settings`

---

## 5. 全项目 68 文件 / 逐函数状态登记表

> 状态图例：`✅ OK` ｜ `🔴 P0`（高危安全/账本/配额缺陷）｜ `🟠 P1`（功能/体验/时区缺陷）｜ `🟡 P2`（重构/去重）｜ `🗑️ CUT`（建议删除）

### 5.1 核心配置、数据库与共享库 (`lib/*`, `prisma/*`, 根目录)

| 文件 | 核心函数 / 导出 | 状态 | 关键问题摘要 |
| :--- | :--- | :---: | :--- |
| `middleware.ts` | `middleware` | 🔴 P0 | `PUBLIC_PATHS` 前缀碰撞；图片后缀 matcher 未限定非 `/api/`；与登录页配合触发 Open Redirect。 |
| `next.config.mjs` | `headers` | 🔴 P0 | CSP 含 `'unsafe-eval'`/`'unsafe-inline'` 及宽泛 `connect-src https:`；`X-Frame-Options` 与 `frame-ancestors` 冲突。 |
| `package.json` | scripts & deps | 🔴 P0 | `next: "^14.2.20"` 下限覆盖 CVE-2025-29927；`dev -H 0.0.0.0` 向局域网暴露 `admin888`；`clsx`/`tailwind-merge` 无用；`@google/generative-ai` 已官方弃用。 |
| `tsconfig.json` | compilerOptions | 🟡 P2 | `target: "es5"` 过旧，建议改 `"ES2020"`。 |
| `prisma/schema.prisma` | 8 Models | 🔴 P0 | 金额用 `Float`；缺 `directUrl`；缺 `RecurringBill`/`Account`/`TodoTask` 关键索引；默认货币 `USD`/`MYR` 混杂；残留 WhatsApp 死字段与 `PlatformModule` 死表。 |
| `prisma/seed.js` | `main` | 🟠 P1 | 与运行时模块 Key 冲突（造 14 条脏数据）；覆盖用户货币和预算；缺 PgBouncer 适配。 |
| `prisma/dev.db` | (SQLite 二进制) | 🗑️ CUT | 过期 SQLite 文件，与 `postgresql` schema 冲突。 |
| `lib/auth.ts` | `getAuthSecret`, `hashPassword`, `verifyPassword`, `createSessionToken`, `verifySessionToken` | 🔴 P0 | 生产硬编码密钥回退；单轮 SHA-256 且耦合 `AUTH_SECRET`；非恒定时间 `===`；`verifySessionToken` 先 `JSON.parse` 后验签且未用 Base64URL。 |
| `lib/db.ts` | `getNormalizedDatabaseUrl`, `db` | 🟡 P2 | 字符串拼接 `pgbouncer=true` 较脆弱，缺少 `connection_limit`。 |
| `lib/types.ts` | 域模型类型 | 🟡 P2 | 缺 `AI_STATEMENT`/`BANK_STATEMENT` 来源联合类型；含 4 个死类型。 |
| `lib/category-meta.ts` | `CATEGORY_DEFINITIONS`, `ACCOUNT_TYPE_META`, `getCategoryMeta`, `formatCurrency` | 🟠 P1 | `formatCurrency` 负数输出 `"RM-50.00"`、缺 `CAD`、`JPY`/`CNY` 冲突、缺 `NaN` 保护、默认 `USD`。 |
| `lib/finance-utils.ts` | `computeMonthlyStats`, `computeYearlyStats` | 🔴 P0 | UTC 时区导致大马凌晨跨月/跨年错位；混加多币种；未校验 `yearMonth` 会崩溃；进行中月份日均分母错误；13 次冗余遍历。 |
| `lib/planner-utils.ts` | `parsePlannerTask`, `encodePlannerDescription`, `formatObsidianDailyNote`, `generateIcsCalendar` | 🗑️ CUT | `-->` 截断清空元数据；ICS 8 小时时区偏移 + CRLF 注入 + 非法 `VEVENT STATUS`；伪造已完成习惯。建议随 Planner 一起移除。 |
| `lib/gemini.ts` | `resolveWorkingModel`, `generateContentWithFallback`, `parseTextWithAI`, `parseAudioWithAI`, `parseReceiptImageWithAI`, `parseBankStatementWithAI`, `analyzeUniversalFileWithAI`, `answerDataQueryWithAI`, `fallbackHeuristicParser`, `repairAndParseJson`, `parseSmartVoiceIntent` | 🔴 P0 | 虚构模型名 + 误封 `gemini-2.*`；API Key 放 URL Query；400 误拉黑；Serverless 内存统计清零；`repairAndParseJson` 非栈修复；`parseReceiptImageWithAI` 800 token 截断；PDF 加密漏检尾部；heuristic parser 多处误匹配；`parseSmartVoiceIntent` 为死代码；约 400 行重复代码。 |

### 5.2 后端 API 路由 (`app/api/**`)

| 路由文件 | 方法 | 状态 | 关键问题摘要 |
| :--- | :---: | :---: | :--- |
| `app/api/auth/login/route.ts` | `POST` | 🔴 P0 | 300ms 延迟无法防并发爆破；`ADMIN_PASSWORD` 绕过数据库改密；暴露 500 原始报错；重复写 Cookie 代码。 |
| `app/api/auth/logout/route.ts` | `POST` | ✅ OK | 清理 Cookie（无服务端会话吊销，单人可接受，改密码时建议轮换 token version）。 |
| `app/api/auth/check/route.ts` | `GET` | 🗑️ CUT | 0 处调用，缺 `force-dynamic` 与 `no-store`。 |
| `app/api/config/route.ts` | `GET`, `POST` | 🔴 P0 | 明文返回 `webhookSecret`；改密码免验旧密码且无参数类型校验；浪费 1 次死查询 `existing`；无记录时忽略 env Key。 |
| `app/api/ai/test-key/route.ts` | `POST` | 🟠 P1 | 调两次 `resolveWorkingModel`；未校验字符串类型；无效 Key 返 500 且计入用量统计。 |
| `app/api/finance/accounts/route.ts` | `GET/POST/PUT/DELETE` | 🔴 P0 | 信用卡正数也算负债；全归档后 `GET` 造 RM 5,420 假账户；`PUT` `Number("")` 误清零；硬删孤立转账；多币种混加。 |
| `app/api/finance/transactions/route.ts` | `GET/POST/PUT/DELETE` | 🔴 P0 | `PUT` 无 `$transaction` + 吞错 + `NaN` 永加余额 + 残留 `toAccountId`；`GET` 无界 `limit` + UTC 跨月；`POST` 允许单边/自转 `TRANSFER`；`DELETE` 未找到返 200。 |
| `app/api/finance/stats/route.ts` | `GET` | 🔴 P0 | **泄露原始 `AppConfig` 密钥**；`GET` 自动扣款竞态双扣；`setMonth` 31 号漂移；写死 `"MYR"`；UTC 时区错位。 |
| `app/api/finance/budgets/route.ts` | `GET`, `PUT` | 🟠 P1 | `GET` 为死接口；`PUT` 未防 `NaN`/`Infinity`。 |
| `app/api/finance/recurring/route.ts` | `GET/POST/PUT/DELETE` | 🔴 P0 | `EXECUTE_NOW` 无 `$transaction`、可双击重复扣款、写死 `"MYR"`；缺少 `currency` 字段；`PUT` 允许非法 `type` 导致错误扣款。 |
| `app/api/finance/backup/route.ts` | `GET`, `POST` | 🔴 P0 | `RESTORE_JSON` 静默丢弃 `budgets`/`recurring` 且破坏余额；CSV 缺公式注入防护；`IMPORT_BATCH_TRANSACTIONS` 死分支且不更新余额。 |
| `app/api/ai/parse/route.ts` | `POST` | 🔴 P0 | 非原子余额更新 + 吞错；`"用"`/`#` 15 分钟误覆盖上一笔；`EXPENSE↔INCOME` 切换漏调余额；`catch` 返 HTTP `200 success: true`。 |
| `app/api/ai/reconcile/route.ts` | `POST` | 🔴 P0 | 4 条写路径全非原子；`TRANSFER` 丢弃 `toAccountId` 且不改余额；`BATCH_IMPORT` 无幂等防重；描述词匹配死代码；写死 `RM`。 |
| `app/api/ai/ocr-receipt/route.ts` | `POST` | 🟡 P2 | 缺 `maxDuration`；`autoSave` 不更新账户；默认 `USD`；与 `reconcile` 高度重叠，建议合并。 |
| `app/api/ai/file-studio/route.ts` | `POST` | 🗑️ CUT | 未消毒 HTML XSS；3.3 MB 载荷撞墙；55s 单模型超时撑爆 60s `maxDuration`。 |
| `app/api/todos/route.ts` | `GET/POST/PUT/DELETE` | 🟠 P1 | `COMPLETED` 排在 `PENDING` 前、`HIGH` 排最后；`BATCH_SCHEDULE` N+1；`TOGGLE_SUBTASK` 无法取消完成态；无校验。 |
| `app/api/todos/ai/route.ts` | `POST` | 🗑️ CUT | 缺 `maxDuration`；非数组入参崩 500；`TRANSLATE` 死分支；随 Planner 精简移除。 |
| `app/api/todos/export/route.ts` | `GET` | 🗑️ CUT | Header/Filename 注入 + 8 小时 ICS 时区偏移 + 忽略 `?date=`；随 Planner 精简移除。 |
| `app/api/notes/route.ts` | `GET/POST/PUT/DELETE` | 🟠 P1 | Postgres 搜索区分大小写；无 `take` 上限；缺 `P2025` 404 与字段校验。 |
| `app/api/modules/route.ts` | `GET`, `PATCH` | 🗑️ CUT | 缺 `force-dynamic`（静态缓存失效）；100% 假开关。 |
| `app/api/system/metrics/route.ts` | `GET` | 🗑️ CUT | 暴露主机内核/内网前缀；开机平均 CPU 算错；Vercel 上毫无意义。 |

### 5.3 前端页面与组件 (`app/**`, `components/**`, `public/*`)

| 文件 | 核心组件 / 函数 | 状态 | 关键问题摘要 |
| :--- | :--- | :---: | :--- |
| `app/layout.tsx` | `RootLayout` | 🟡 P2 | 根布局 `"use client"` 阻断 SSR `metadata`；货币切换不广播；底部 `pb-20` 在 iPhone 安全区偏小。 |
| `app/page.tsx` | `HomePage` | ✅ OK | 干净的 `/finance` 服务端重定向。 |
| `app/globals.css` | 全局样式 | 🟡 P2 | 3 个死类；缺少被多处引用的 `animate-fadeIn`。 |
| `app/login/page.tsx` | `LoginPage`, `LoginForm` | 🔴 P0 | Open Redirect（`?from=` 未校验）；未防非 JSON 报错；提交后按钮闪回。 |
| `app/settings/page.tsx` | `SettingsPage` | 🟠 P1 | 与顶栏货币不同步；Test AI 未提示未保存；内存赠金归零无说明；改密不验旧密；缺无障碍标签。 |
| `app/finance/page.tsx` | `FinanceDashboard` | 🟠 P1 | 缺 `AbortController` 竞态；URL 前进后退不同步；AI 建议写死问「本月」且无视 API 失败；重复挂载 `AddTransactionModal`。 |
| `app/accounts/page.tsx` | `AccountsPage` | 🟠 P1 | `setCurrency` 死代码；不监听全局刷新；未渲染 `loading`；无恢复归档；转账抽屉无收支方向；`confirm()` 原生弹窗。 |
| `app/transactions/page.tsx` | `TransactionsLedger` | 🔴 P0 | 无 `editToAccountId` 会毁钱；行内保存可双击重复请求；硬截断 200 条无分页；无月份筛选；UTC 日期回退 1 天；CSV 公式注入。 |
| `app/ai-chat/page.tsx` | `AiChatPage` | 🟠 P1 | 仅首次拉取货币，不响应顶栏切换。 |
| `app/whatsapp-hub/page.tsx` | `LegacyWhatsAppHubRedirect` | ✅ OK | 5 行旧链接兼容跳转。 |
| `app/notes/page.tsx` | `NotesAndTasksPage` | 🟠 P1 | 不能编辑任务和便签；无日期筛选/选择器；录音写死 `webm` 破坏 iOS；卸载后仍上传音频；不查 `res.ok`。建议精简至 ~280 行。 |
| `app/file-studio/page.tsx` | `FileStudioPage` | 🗑️ CUT | P0 XSS + 破损 ZIP/CSV 解析 + 假 Word/PDF + 缺 Typography 插件 + Blob 泄露。 |
| `app/system-monitor/page.tsx` | `SystemMonitorPage` | 🗑️ CUT | 每 2 秒狂刷 Serverless 接口；Safari 电池矛盾显示；Edge 误判 Chrome；硬编码假指标；Tab 过滤残缺。 |
| `app/modules/page.tsx` | `ModulesPage` | 🗑️ CUT | 100% 假开关 + 生产界面暴露开发文档。 |
| `components/ai/AiChat.tsx` | `AiChat` (1,463 行) | 🔴 P0 | 语音时长闭包永远 `1s`；无聊天/对账持久化；无 4.5 MB 检查；`.csv`/`.webp` MIME 失败；`+ 补记` 双击重复入账；IME Enter 误发；过于臃肿需拆分。 |
| `components/ai/ReconciliationCard.tsx` | `ReconciliationCard` | 🟠 P1 | 6 处写死 `"RM "`；无 `Number()` 保护易崩；解决差异后顶部计数不更新；缺单条导入禁用锁。 |
| `components/finance/AddTransactionModal.tsx` | `AddTransactionModal` | 🔴 P0 | 转账空账户造钱/丢钱；收入携带 `"Lunch"` 子分类；关闭未重置 OCR 状态；OCR 缺 `onerror`/压缩/日期校验；8 个死 import。 |
| `components/finance/AccountBalanceGrid.tsx` | `AccountBalanceGrid` | 🟠 P1 | 卡片不可点击下钻；缺空状态；重复 `getAccountIcon`。 |
| `components/finance/CategoryBudgetList.tsx` | `CategoryBudgetList` | 🟠 P1 | 不支持 Enter/Escape；无报错提示；`limit=0` 显示 `0%` 却剩负数。 |
| `components/finance/DashboardTasksAndNotes.tsx` | `DashboardTasksAndNotes` | 🟠 P1 | 不监听也不发送全局刷新；非函数式 setState 丢更新；接口失败误报「已完成」；无效 Tailwind 类。 |
| `components/finance/ExpenseCharts.tsx` | `ExpenseCharts` | 🟠 P1 | EUR/GBP/AUD/CAD 纵轴全显示 `$`；组件内定义 Tooltip；柱状/面积图无空态。 |
| `components/finance/MetricCards.tsx` | `MetricCards` | ✅ OK | 整体干净；小优化：负储蓄率改玫瑰红、提示本月日均口径。 |
| `components/finance/RecentTransactions.tsx` | `RecentTransactions` | 🟠 P1 | 拷贝漂移导致对账单误标为 `"Web"`；列表不显示分类名；行不可点击。 |
| `components/finance/RecurringBillsModal.tsx` | `RecurringBillsModal` | 🔴 P0 | **无分类选择器（永远写死 `Bills & Utilities`）**；允许负数；缺编辑/暂停/自动执行开关。 |
| `components/layout/GlobalAIQuickBar.tsx` | `GlobalAIQuickBar` | 🔴 P0 | 文本命令永远不刷新任何页面；`onloadend` 异常永久卡死；错误显示成功文案；手机端完全不可达。 |
| `components/layout/Header.tsx` | `Header`, `HeaderClock` | 🟠 P1 | 缺 AUD/CAD；导航菜单与 Sidebar 漂移；手机登出无确认紧贴刷新；AI 按钮手机隐藏。 |
| `components/layout/Sidebar.tsx` | `Sidebar` | 🟡 P2 | 未 `sticky` 随长页面滚走；与 Header 重复定义导航；缺 `aria-current`。 |
| `components/layout/MobileNav.tsx` | `MobileNav` | 🟠 P1 | 不监听刷新导致任务角标过期；缺 `AbortController`。 |
| `components/layout/PwaSetup.tsx` | `PwaSetup` | 🟠 P1 | `bottom-20` 与底栏 `+` 按钮重叠；`localStorage` 缺 `try/catch`；弹窗缺 Escape 关闭。 |
| `components/layout/AnimatedCyberBackground.tsx` | Canvas 背景 | 🗑️ CUT | 100% 死文件（0 处引用）。 |
| `components/planner/*` (6 文件) | 6 个 Planner 组件 | 🗑️ CUT | 假习惯连胜、UTC 错位、状态泄漏、Frog 矛盾计数；随 Planner 精简移除。 |
| `public/manifest.json` & `public/sw.js` | PWA 清单与 SW | ✅ OK | 图标与鉴权放行已验证通过；小优化：`sw.js` 离线页移除内联 `onclick` 方便未来收紧 CSP。 |

---

## 6. 面向未来扩展与维护的目标架构蓝图

为了让 IV4N6Hub 以后**加任何新功能都只需改 2~3 个文件、绝不会再出现「改一处漏五处」的同步和账本错乱问题**，建议重构为清晰的 4 层极简架构：

```mermaid
flowchart TD
    subgraph UI["Frontend Shell (App Router)"]
        Root["app/layout.tsx (Server Component: Metadata + Initial Config)"]
        Provider["components/providers/AppProvider.tsx (CurrencyContext + RefreshBus + Global Modal)"]
        Nav["lib/nav.ts (唯一导航与货币常量)"]
        Pages["5 Core Pages: /finance · /ai-chat · /transactions · /accounts · /notes · /settings"]
        Root --> Provider --> Pages
        Nav --> Provider
    end

    subgraph API["API Route Handlers (薄胶水层: 鉴权 + 参数校验 + 调 Service)"]
        Guard["lib/api-utils.ts (requireAuth + zod/校验 + 统一 400/401/404/500)"]
        Routes["/api/finance/* · /api/ai/* · /api/todos · /api/notes · /api/config"]
        Guard --> Routes
    end

    subgraph Services["Domain Services (核心单一事实来源)"]
        Ledger["lib/ledger.ts (唯一原子记账引擎: Create/Update/Delete/Transfer/Recurring/Restore)"]
        DateUtil["lib/date-utils.ts (统一 Asia/Kuala_Lumpur 时区边界与分运算)"]
        AI["lib/gemini.ts (拆分: client.ts + prompts.ts + parsers.ts)"]
        Auth["lib/auth.ts (PBKDF2 + 强制 AUTH_SECRET + 可选 Passkey)"]
    end

    subgraph DB["Supabase PostgreSQL (Prisma)"]
        Tables["Account · Transaction (Decimal) · CategoryBudget · RecurringBill · TodoTask · Note · AppConfig · AiUsage"]
    end

    Pages --> Routes
    Routes --> Ledger & AI & Auth
    Ledger --> DateUtil --> Tables
    AI --> Tables
```

### 6.1 四大核心底座（建好后一劳永逸）

1. **唯一原子账本服务 `lib/ledger.ts`**
   - 暴露 5 个清晰方法：`createTransaction()`、`updateTransaction()`、`deleteTransaction()`、`executeRecurringDue()`、`restoreBackupSnapshot()`。
   - **硬不变量**：全站任何地方（手动记账、编辑流水、AI 语音/文本、对账单导入、小票 OCR、周期扣款）都不允许直接 `db.account.update`，**必须且只能**通过 `lib/ledger.ts` 在 `db.$transaction` 内原子更新流水与账户余额。
2. **统一前端状态与事件总线 `AppProvider.tsx` + `lib/constants.ts`**
   - 唯一 `SUPPORTED_CURRENCIES`（统一 MYR/USD/SGD/EUR/GBP/AUD/CAD/CNY 符号与格式化）。
   - 唯一 `NAV_ITEMS`（Sidebar / Header Drawer 共用，永不漂移）。
   - 唯一 `CurrencyContext` + `useAppRefresh()` Hook（任何地方记账/改币种，全部页面自动同步刷新）。
   - 唯一单例 `AddTransactionModal` 挂在 `AppProvider` 内，去掉 `/finance` 与 `/accounts` 重复挂载。
3. **统一 API 安全与校验工具 `lib/api-utils.ts` + `lib/date-utils.ts`**
   - `requireAuth(req)`：纵深防御，哪怕未来 middleware 配置变动也守住所有 API。
   - 严格金额校验：`assertPositiveAmount(v)`（拒绝 `NaN`/`Infinity`/`<= 0`）、`assertValidDate(s)`、`handleApiError(err)`（自动把 Prisma `P2025` 转 `404`、JSON 解析错误转 `400`、不泄露内部堆栈）。
   - 统一 MYT (`Asia/Kuala_Lumpur`) 月初/月末/今天工具函数，彻底消灭跨日/跨月偏移。
4. **未来新增任意模块的标准 4 步 SOP（零侵入扩展）**
   - Step 1：在 `prisma/schema.prisma` 新增表（金额一律 `Decimal @db.Decimal(12, 2)`，必加查询索引）。
   - Step 2：在 `lib/services/<feature>.ts` 写核心业务逻辑（若涉及资金必须调用 `lib/ledger.ts`）。
   - Step 3：在 `app/api/<feature>/route.ts` 挂 `requireAuth` + 校验 + Service（必加 `export const dynamic = "force-dynamic"`）。
   - Step 4：在 `app/<feature>/page.tsx` 写页面，并在 `lib/constants.ts` 的 `NAV_ITEMS` 加 1 行配置（如需支持语音/对话操作，在 `lib/gemini.ts` 增加 1 个 intent 即可）。

---

## 7. 全球与马来西亚同类 App 深度调研 & 推荐新功能

我们调研了对标全球顶尖个人理财与 Life-OS 产品（**Monarch Money、Copilot Money、YNAB、Actual Budget、Maybe Finance、Lunch Money、Firefly III、Wallet by BudgetBakers、Cashew、Cleo AI**）以及 **马来西亚本地理财生态（Maybank MAE、Touch 'n Go eWallet、DuitNow、KWSP EPF、ASNB、LHDN 报税）** 与 **Notion / Sunsama / TickTick** 的设计经验教训：

### 7.1 同类产品核心启示（什么让用户坚持用下去，什么让人放弃）

| 参考标杆 | 最值得抄的亮点 UX | 必须避开的坑 |
| :--- | :--- | :--- |
| **Copilot Money / Monarch Money** | 1) **极简暗黑视觉 + 净资产历史走势图**；<br>2) **自动学习商户分类规则**（改一次“Grab → Transport”，以后全自动）；<br>3) **Flex 预算**（固定账单 vs 可自由支配余额，一目了然还剩多少能花）。 | 过度依赖美国 Plaid 银行直连（马来西亚不适用，所以 **AI 语音 + 小票 + 对账单** 反而是本地最优解！）。 |
| **Cleo AI / 新一代 AI 记账** | 1) **对话卡片支持点按行内微调**：AI 记账卡片上的分类、账户、金额点一下就能直接改，不用跳去流水页；<br>2) **主动异常提醒**：不是冷冰冰的图表，而是直接告诉你「本周餐饮比平时高 35%」。 | 识别报错给冷冰冰的错误码，或无法快速撤销。 |
| **Wallet by BudgetBakers / Cashew / Lunch Money** | 1) **储蓄目标 / 存钱罐（Goals / Tabung）**；<br>2) **人情借还 / AA 垫付追踪（IOU / Split Bills）**——帮朋友垫付聚餐 RM 200，不算进你自己的真实消费，收回后自动平账！<br>3) **多币种真实汇率换算**（如马币 + 新币 + 美元实时折算净资产）。 | 功能塞太满导致首页按钮密密麻麻（TickTick/Notion 综合症）。 |
| **马来西亚本地理财刚需（MYR）** | 1) **LHDN 个人所得税减免追踪 + 7 年电子收据库**：买书/手机/宽带（Lifestyle RM 2,500）、体检/医疗/保险、运动器材（Sports RM 1,000）、EPF/Zakat，随手打一个 `#TaxRelief` 标签并存下小票图，年底报 e-Filing 直接一键导出汇总表！<br>2) **KWSP (EPF 1/2/3 户头) + ASNB + Tabung Haji** 纳入净资产账户类型。 | 忽略本地支付习惯（DuitNow QR 转账模糊、TNG/MAE 互转高频）。 |
| **PWA 单人私密 App 最佳实践** | **WebAuthn Passkey（手机 FaceID / 指纹一键解锁）**：用 `@simplewebauthn/server` + `@simplewebauthn/browser`，打开桌面 PWA 扫一下脸直接进首页，不用每 7 天手输密码！ | 在 PWA 里用 `window.alert/confirm`，破坏原生 App 质感。 |

### 7.2 推荐加入 IV4N6Hub 的高价值功能清单（按 ROI 排序）

#### Tier 1 — 立刻提升每日爽感（投入极小，回报极高）
1. **📱 FaceID / 指纹 Passkey 解锁（WebAuthn）**
   - 配合刚做好的手机桌面 PWA，把主密码留作兜底，日常点开桌面图标直接刷脸/按指纹秒进。
2. **✏️ AI Chat 卡片「点一下直接改」+ 会话持久化**
   - AI 语音/文字记账返回的卡片，直接点击「分类 / 账户 / 金额」就能就地切换修改；用 `sessionStorage` 或轻量 DB 表保存最近 30 条聊天与未完成的对账单，切页看流水再回来绝不丢失。
3. **⚖️ 「本月还能花多少 / 每日安全额度」核心 KPI（Safe-to-Spend）**
   - 正常人看看板最关心的不是储蓄率公式，而是：**`本月剩余预算 - 尚未扣款的固定账单 = 今天起每天还能安心花 RM XX`**。
4. **🏷️ 商户自动分类规则（Rules Engine，轻量版）**
   - 存一张极简 `MerchantRule` 表（关键字 → 默认分类 + 默认账户，如 `"99 Speedmart" → Shopping & Groceries + TNG`），AI 对账和手动/语音记账先跑规则，既省 Gemini token 又 100% 符合个人习惯！

#### Tier 2 — 解决真实生活痛点的超级实用功能
5. **🤝 AA 垫付 / 借还账本（IOU & Split Bills）**
   - 日常最大记账痛点：请同事/朋友先刷卡付了 RM 300 聚餐，大家转 DuitNow 还你 RM 240。支持标记「垫付/应收」与「已收回平账」，让你的月度餐饮统计保持 100% 真实！
6. **🇲🇾 LHDN 报税减免追踪 + 电子小票归档（马来西亚杀手锏）**
   - 给交易增加可选 `taxCategory`（Lifestyle / Medical / Sports / Education / Insurance / Zakat）+ 把拍照扫描的小票图片压缩存入 Supabase Storage（免费 1 GB 够存上万张压缩小票），每年报税一键导出按减免项分类的清单与小票汇总，完美满足 LHDN 7 年留证要求！
7. **🎯 存钱罐 / 目标追踪（Savings Goals，类似 Maybank Tabung）**
   - 设定目标（如「紧急备用金 RM 20,000」「日本旅游 RM 8,000」「换手机 RM 4,500」），可视化进度条与预计达成月份。
8. **📈 净资产月度历史趋势图（Net Worth Snapshot）**
   - 目前只能看“当下净资产”，看不到“过去 12 个月自己是变富了还是变穷了”。每月自动/手动拍一次各账户净资产快照（含银行、TNG、信用卡负债、EPF/ASNB/股票），画一条清晰向上的财富曲线。

#### Tier 3 — 进阶增强（按需开启）
9. **💱 多币种实时汇率折算（MYR / SGD / USD）**
   - 若经常有新币/美元消费或外币账户，缓存每日免费汇率，把外币账户与支出按基准货币折算汇总，彻底解决“100 USD + 100 MYR = 200”的问题。
10. **📅 未来 30 天现金流预测（Upcoming Bills Calendar）**
    - 把 `RecurringBill` 放进一个简单的月历/时间线，提前预警「下周 3 号房租 + 5 号车贷共需 RM 2,400，Maybank 当前余额是否够扣」。
11. **🎙️ 手机桌面快捷指令直达语音记账**
    - 在 `manifest.json` 加 `/ai-chat?mic=1` 快捷方式（长按桌面图标直接弹出录音），实现「买完东西 3 秒记完账」。

---

## 8. 分阶段执行路线图（可直接按 Phase 下达施工指令）

> 以后在任何新对话里，你只需要对我说：**「按照 `PROJECT_MASTER_AUDIT_AND_ROADMAP.md` 执行 Phase 0」**（或 Phase 1 / 2 / 3），我就会严格对照本清单逐项修改并验证。

### Phase 0：安全止血 & 账本核心修复（最高优先级，必须最先做）
- [x] **SEC-01**：修复 `app/api/finance/stats/route.ts` 仅返回 `defaultCurrency`/`theme`，彻底切断密钥泄露。
- [x] **SEC-02 & SEC-04**：加固 `lib/auth.ts`（生产强制 `AUTH_SECRET`、升级 `PBKDF2-SHA256` 310k 次迭代 + 恒定时间比对、Base64URL 先验签后 parse）、加固 `login/route.ts`（IP 限流冷却、DB 哈希优先并自动升级旧 SHA-256）、`config/route.ts` 改密需验旧密且密码 ≥ 8 位。
- [x] **SEC-03**：修复 `app/login/page.tsx` `?from=` 开放重定向。
- [x] **SEC-07**：`package.json` 锁定 `"next": "^14.2.35"`；收紧 `middleware.ts` matcher（封堵 `/api/*.png` 绕过）与 `next.config.mjs` CSP（生产去 `unsafe-eval`、`connect-src 'self'`、`X-Frame-Options: DENY`）；为全部 API 增加 `requireAuth()` 纵深防御；`lib/gemini.ts` 改用 `x-goog-api-key` 请求头。
- [x] **ACC-01 ~ ACC-07**：建立原子记账服务 **`lib/ledger.ts`**（全链路 `db.$transaction` + `Decimal` 序列化适配），统一修复 `transactions PUT`、`recurring EXECUTE_NOW`、`stats` 定时扣款乐观锁竞态、`reconcile` 转账与 10 分钟幂等防重、`parse` 移除 15 分钟 `"用"`/`#` 误覆盖与真实 500 状态码、`accounts` 信用卡负=负债/正=资产与禁止 `GET` 造 RM 5,420 假账户、`backup` 全量事务恢复（含 budgets/recurring/notes/todos）与 CSV 公式防注入。
- [x] **AI-01 & TZ-01**：修复 `lib/gemini.ts` 模型白名单（解封 `gemini-2.5-*`、清理虚构模型名、修复 400 误拉黑与 LIFO 栈 `repairAndParseJson`、修复 PDF 尾部 `/Encrypt` 检测与 heuristic 解析、接入 PostgreSQL `AiUsage` 持久化月度用量）；建立 **`lib/date-utils.ts`** 统一 `Asia/Kuala_Lumpur` 时区。

### Phase 1：Ponytail 大瘦身（净删 ~5,000+ 行，提速降风险）
- [x] 删除 **File Studio**（`app/file-studio/page.tsx` + `app/api/ai/file-studio/route.ts`，同步消除最严重 XSS）。
- [x] 删除 **PC & System Monitor**（`app/system-monitor/page.tsx` + `app/api/system/metrics/route.ts`，止住 Vercel 配额消耗）。
- [x] 删除 **Modular Apps**（`app/modules/page.tsx` + `app/api/modules/route.ts`）。
- [x] 砍掉 **Planner 过度设计**（`components/planner/*`、`lib/planner-utils.ts`、`api/todos/ai`、`api/todos/export`），重写精简版 **`/notes`（Tasks & Notes，~290 行）**，补齐**编辑任务/便签、截止日期选择器、正确按状态与优先级排序**。
- [x] 删除所有死文件/死接口/死依赖（`AnimatedCyberBackground.tsx`、`api/auth/check`、`parseSmartVoiceIntent`、`prisma/dev.db`、`clsx`、`tailwind-merge`、死 CSS、死 WhatsApp 字段），重写干净的非破坏性 `prisma/seed.js`。

### Phase 2：底座架构重构 & 正常人日常体验打磨
- [x] **Prisma Schema 升级（已同步推送 Supabase 并核验全部现网数据 100% 完整）**：金额列全部升级为 `Decimal @db.Decimal(12, 2)`（配 `lib/ledger.ts` 统一数值序列化），新增 PgBouncer 安全推送脚本 `scripts/prisma-push.mjs`（自动切换 5432 Session Pooler，不破坏 Vercel 无 `DIRECT_URL` 构建），补齐 8 个查询索引，`RecurringBill` 补 `currency`，新增 `AiUsage` 持久化月度用量表，清理死表 `PlatformModule` 与死 WhatsApp 列。
- [x] **前端全局架构统一**：拆分 Server `app/layout.tsx` + Client `AppProvider` & `AppShell`（唯一 `CurrencyContext`、唯一 `iv4n6hub:refresh` 总线、唯一单例 `AddTransactionModal`、唯一 `lib/constants.ts` `NAV_ITEMS`/`SUPPORTED_CURRENCIES`、唯一 `SharedBadges.tsx` `SourceBadge`/`AccountIcon`）。
- [x] **修复全站高感知 UX（并补充 `scripts/verify-core.mjs` 核心自检）**：
  - `AiChat.tsx` & `ReconciliationCard.tsx`：修语音 `(1s)` 闭包、加 `sessionStorage` 会话持久化、修 6 处 `RM` 写死与 3 MB/大图自动压缩、修 `+ 补记` 防双击锁、修中文 IME Enter、保留失败澄清上下文、补齐转账/收入单笔卡片展示。
  - `AddTransactionModal.tsx`：修转账空账户造钱/丢钱、收入子分类重置、关闭清空 OCR 状态、3 MB 与读图异常处理。
  - `RecurringBillsModal.tsx`：修复原有读错 JSON 字段导致列表空白的隐藏 Bug、补齐分类选择器、暂停/恢复与自动执行开关、内联删除确认。
  - `TransactionsLedger`：修复 JSON 导出读错字段导出 `"undefined"` 的隐藏 Bug、补齐**月份筛选、分页加载更多、防抖搜索、转账目标账户编辑、保存防连点、内联删除确认**。
  - `AccountsPage`：补齐加载骨架、转账进出方向标识、**查看与恢复已归档账户**、内联归档确认。
  - `Header` / `MobileNav` / `PwaSetup` / `GlobalAIQuickBar` / `ExpenseCharts` / `CategoryBudgetList`：修 Ctrl+K 文本刷新与手机端入口、登出加二次点击确认、修 iPhone 底部安全区与安装条遮挡、统一货币符号与图表坐标轴。

### Phase 3：高 ROI 产品进化（把 IV4N6Hub 做到比付费 App 更顺手）
- [x] **FaceID / 指纹 Passkey 一键解锁**：接入 `@simplewebauthn/server` + `@simplewebauthn/browser`、`PasskeyCredential` 表、无状态 HMAC 挑战 Cookie（5 分钟单次有效），支持 `/settings` 绑定/管理设备与 `/login` 一键生物识别解锁。
- [x] **AI 卡片行内点击微调 + 快捷方式直达语音录音 (`/ai-chat?mic=1`)**：单笔与批量 `MULTI` 交易卡片均支持点击「微调」直接修改金额、分类、说明与账户；`manifest.json` 新增 `Quick Voice Log` 桌面长按快捷方式。
- [x] **本月安全可支配额度（Safe-to-Spend）+ 12 个月净资产历史趋势曲线**：基于实时余额、预算/收入上限与当月待扣周期账单计算每日安全可支配额度；基于当前净资产与历史流水倒推 12 个月净资产曲线并挂载于 `/finance`。
- [x] **商户自动分类规则（Merchant Rules）+ AA 垫付/借还追踪（IOU）**：新增 `MerchantRule` 与 `IouRecord` 表，AI 记账/小票/对账单自动命中商户规则；`/accounts` 新增「IOU & Split Bills」分页，支持应收/应付统计与平账一键入账。
- [x] **存钱罐目标（Savings Goals）+ 马来西亚 LHDN 报税减免追踪**：新增 `SavingsGoal` 表（`/accounts`「Savings Goals」分页支持目标进度条与快捷加减）与 `Transaction.taxCategory`（支持 YA 年度法定额度进度条、筛选与一键导出 LHDN 报税 CSV）。
- [x] **多币种汇率自动折算**：新增 `lib/fx.ts`（12 小时服务端缓存实时汇率 + 离线基准兜底），在 `/api/finance/accounts` 与 `/api/finance/stats` 自动按主币种折算多币种净资产与收支汇总。

### Phase 4：AI 原生深度联动 & 现金流预测打磨
- [x] **AI 语音/文字原生支持 IOU、存钱罐与 LHDN 报税自动打标**：`lib/gemini.ts` 与 `/api/ai/parse` 支持单句或多笔混说 AA 垫付（`IOU`）、存钱罐存入（`GOAL_CONTRIBUTE`）及 8 大 LHDN 减免项自动打标，并在 `AiChat.tsx` 展示对应卡片与删除/微调操作。
- [x] **「改一次记一辈子」1-Tap 商户自学习**：`AiChat.tsx` 与 `app/transactions/page.tsx` 行内编辑面板均新增「记住此商户规则」勾选框，保存时同步写入 `MerchantRule`。
- [x] **未来 30 天账单现金流预测与余额不足预警**：`/api/finance/stats` 按账户累计比对未来 30 天待扣账单与当前余额，在 `/finance` 通过 `UpcomingBillsStrip` 展示倒计时、差额预警与一键 `Pay` 扣款。
- [x] **细节体验打磨**：`public/sw.js` 离线页移除内联 `onclick` 保持 CSP 洁净；首页 `RecentTransactions` 支持 LHDN 标签显示并点击直达 `/transactions?q=...` 筛选编辑。
- [x] **全量数据闭环 & 零成本智能脉搏**：`backup/route.ts` 升级 v2.3 完整导出并原子恢复 `merchantRules`、`savingsGoals`、`iouRecords`；`DATA_QUERY` 注入实时 IOU/存钱罐/LHDN/固定账单快照且支持语音撤销 IOU；`/finance` 新增零 Token 消耗的环比异动与超预算提醒条 `SmartInsightsBar`。

---

*本文档由 IV4N6Hub 全量多 Agent 代码审计与产品调研生成，后续每次完成任意 Phase 后建议同步勾选进度条并更新基线 Commit。*
