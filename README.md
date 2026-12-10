# 真题通 · 考公考编真题服务平台

查看近十年各省市考公考编真题 → 在线作答 → 自动批改 → 逐题解析复盘。

**当前题库：534 套真题（2016–2026 国考 + 各省省考/选调），59,069 道题行（去重后 27,146 道独立题），1,071 份材料（其中资料分析 739 组，覆盖 8,145 / 8,161 道资料分析题），36 个省市考区**（源自开源题库 GongkaoNaoku / ERRRC-xingcezhenti，已转换并导入 SQLite `packages/server/data/civil-exam.db`）。

## 许可证

本项目采用 [CC BY-NC-SA 4.0](LICENSE)（署名-非商业性使用-相同方式共享）：

- ✅ 允许自由查看、修改、研究、学习，可自用；
- ❌ 禁止任何商业用途（不得用于直接/间接获利的产品或服务）；
- 🔄 基于本项目修改后发布的衍生作品必须采用相同协议。

比 MIT 更严格：MIT 允许任何用途（含商用），本协议明确排除商用并要求衍生作品同样开源。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 语言 | TypeScript（strict） |
| 工程化 | pnpm workspace · oxlint · vitest |
| 后端 | Hono + @hono/node-server（SQLite 存储，`node:sqlite` 内置模块） |
| 打包 | rolldown（服务端 build.mjs）+ rolldown-vite（前端） |
| 前端 | React 19 + react-router |

## 目录结构

```
civil-exam-platform/
├── package.json            # 根脚本：dev / build / lint / test / import
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .oxlintrc.json          # oxlint 配置（typescript/react/reactHooks 插件）
└── packages/
    ├── shared/             # 前后端共享领域类型（纯类型包）
    ├── server/             # API 服务（端口 3106）
    │   ├── src/index.ts        # 启动入口
    │   ├── src/auth.ts         # 密码 scrypt 哈希 + 会话 Cookie 常量
    │   ├── src/routes.ts       # 路由（免登录题库 + 需登录个人端点）
    │   ├── src/store.ts        # SQLite 存储（Store 接口 + 旧 JSON 自动迁移）
    │   ├── src/db/schema.ts     # 建表语句（换库时替换方言）
    │   ├── src/db/queries.ts    # 全部 SQL 集中处（迁移 MySQL/PG 的唯一改动面）
    │   ├── src/grading.ts      # 自动批改
    │   ├── src/ai.ts           # AI 智能分析（OpenAI 兼容 LLM，默认 DeepSeek）
    │   ├── src/seed-data.ts    # 内置示例题
    │   └── src/import-cli.ts   # 题库导入 CLI
    └── web/                 # React 前端（端口 5173，代理 /api → 3106）
        └── src/pages/          # 试卷中心 / 作答 / 结果 / 题库浏览 / 我的记录
```

## 环境要求

| 工具 | 推荐版本 | 说明 |
| --- | --- | --- |
| Node.js | **>=22.12.0**（推荐 LTS 22.x/24.x） | 服务端用内置 `node:sqlite`（22.5+ 引入）；rolldown 工具链亦要求 22.12+；本机开发验证于 v24.20.0 |
| pnpm | **>=10**（本仓库以 pnpm 11.9.0 验证，lockfileVersion 9.0） | 包管理器；可用 `corepack enable` 后 `corepack prepare pnpm@11.9.0 --activate` 固定版本 |

未安装 pnpm 时：`npm i -g pnpm`，或启用 corepack 使用根 `package.json` 中的 `packageManager` 字段。

## 存储与迁移

- 当前存储：**SQLite**（`node:sqlite` 内置模块，零外部依赖），数据库文件 `packages/server/data/civil-exam.db`。
- **旧 JSON 自动迁移**：首次启动检测到 `questions.json` / `materials.json` / `attempts.json` / `favorites.json` / `progress.json` 时，一次性导入 SQLite，原文件移入 `data/legacy/`（非破坏性，确认无误后可删）。
- **迁移 MySQL / PostgreSQL 的口子**：
  1. 路由层只依赖 `Store` 接口（`store.ts`），新增 `MysqlStore` / `PgStore` 实现同接口即可，路由零改动；
  2. 全部 SQL 集中在 `src/db/queries.ts`，建表语句在 `src/db/schema.ts`，换库只改这两个文件（占位符 `?`→`$n`、UPSERT 语法、`rowid`→显式自增列，详见 queries.ts 头部清单）；
  3. JSON 列（`options_json` / `answers_json` / `details_json`）为 TEXT + `JSON.parse`，三种库通用。

## 用户登录与数据隔离

- **注册/登录**：`POST /api/auth/register`、`POST /api/auth/login`（用户名 2-32 位、密码 ≥6 位）；密码 scrypt 加盐哈希（`node:crypto`），不存明文。
- **会话**：登录下发 `HttpOnly` Cookie（`cep_token`，SameSite=Lax，30 天有效）；服务端 `sessions` 表校验，退出即删。
- **免登录**：题库浏览（试卷/题目/模块/组卷）无需登录；作答、错题本、收藏夹、统计、闯关进度均需登录。
- **数据隔离**：`attempts` / `favorites` / `progress` 全部按 `user_id` 隔离，错题与收藏天然与用户绑定；题库全局共享。
- **旧库升级**：上线前无 `user_id` 的旧表自动 `ALTER` 补列，存量数据归属内部默认用户 `local`（不可登录，仅承接旧数据），迁移幂等。

## 智能组卷规则

`POST /api/papers/random`（seed + modules + count，count 钳制在 10–200）按 seed 确定性抽题，同 seed 同卷：

- **资料分析按材料整组抽**：资料分析题干只是「根据上述资料…」这类短问句，脱离材料无法作答。组卷时先剔除无 `material_id` 的资料分析裸题，再把同一份材料的题打包成一组、整组进整组出（绝不会从半组处截断，装不下的整组直接跳过），因此卷面材料永远跟着题目一起出现、不会与题目错配。
- **其他模块按单题抽**：常识/言语/数量/判断/政治理论的材料多为整卷共用长文，抽其中几题照样可作答，而材料组动辄几十题（常识最大 60 题），整组抽会让 count=10 的卷子蹦到 60 题，故仍按单题抽。
- **混合组卷的取舍**：去重后可用题池里资料分析占 6.9%（3,621 题，平均每组 11 题），实测 count=30/60/120/200 的混合卷资料分析占比 3.6%–8.1%，基本按池占比分配；但 count=10/15 这类短卷装不下一整组（60 卷实测各有 51/48 卷没有资料分析），短卷请只选「资料分析」或加大 count。
- **去重口径**：有材料的题以「材料 + 题干」为去重键（同材料的题常共用「下列说法正确的是」这类模板题干，只按题干去重会误删不同材料的题）；无材料的题不做跨卷去重（题干可能只是万能模板），仅按 id 占位。
- **错题专项组卷**（`/api/papers/random/wrong`）不做整组抽：题源是用户本人的错题，优先保证「本人错题」这一诉求，不足再从全题库随机补齐。
- **前端材料就近渲染**：答题页不再把全部材料堆在卷首，而是按题目顺序在材料变化处插卡（`withMaterials`），同材料连续题只显示一次；同一份材料在卷内再次出现时只给标题＋「同上」，不重复正文（真题卷里同材料的题并不总相邻，上海-B类等卷全局去重会让后面的题彻底看不到材料，全量重复又会让正文膨胀 3–4 倍）。裸资料分析题（原始材料确实缺失）标注「本题原始材料缺失，仅供题干练习」。
- 提交作答时若 `paperId` 以 `random-` 开头，服务端用同一 seed 与同样的 count 钳制还原试卷再批改（前端未带 modules 时无法还原成同一份卷，故前端需回传 modules）。

## 多端适配（PC / 平板 / 手机）

纯 CSS 响应式实现（`packages/web/src/styles.css` 末尾），无 JS 断点判断，缩放窗口即时生效：

- **PC（>1024px）**：宽屏网格、多列试卷卡片、顶栏导航一行排开。
- **平板（≤1024px）**：压缩留白与卡片网格降为两列，其余布局不变。
- **手机（≤640px）**：顶栏导航改为横向滑动（不换行堆叠）；试卷卡片单列；筛选控件两列自适应；答题页**底部悬浮交卷条**（单手够得着，含刘海屏安全区 `env(safe-area-inset-bottom)`）；成绩/弹窗/登录卡片接近全宽；触控目标加大（按钮、退出、主题切换）；表格横向滚动不撑破布局。
- 尊重系统"减少动态效果"偏好（`prefers-reduced-motion`）。

## 快速开始

```bash
pnpm install          # 安装依赖
pnpm dev              # 同时启动 API(3106) 与前端(5173)
```

打开 http://localhost:5173 即可使用。首次启动会自动把内置示例题写入 SQLite（`packages/server/data/civil-exam.db`）。

其他命令：

```bash
pnpm lint             # oxlint 全仓检查
pnpm build            # 前端 rolldown-vite 构建 + 服务端 rolldown 打包
pnpm test             # vitest
pnpm start            # 生产模式运行 API（node dist/index.js）
pnpm import:data -- <data-file.json>   # 导入题库（见下文「题库数据格式与导入」）
```

> 导入命令是 `import:data` 不是 `import` —— `pnpm import` 是 pnpm 自带的内置命令（用 `package-lock.json` 生成 lockfile，且会先删掉已有的 `pnpm-lock.yaml` 再报 `ERR_PNPM_LOCKFILE_NOT_FOUND`），同名脚本永远不会被执行。

### AI 智能分析（可选）

错题本页的"✨ AI 智能分析"调用 OpenAI 兼容的大模型（默认 DeepSeek），按错题类型与内容给出薄弱点诊断、学习方向与 7 天专项训练计划。未配置时端点返回 503，前端提示设置密钥，不影响其他功能。

**推荐：`.env` 文件**（复制模板后填密钥，`pnpm dev` / `pnpm start` 自动加载；已 gitignore，不会提交）：

```bash
cp packages/server/.env.example packages/server/.env
# 编辑 packages/server/.env，填入 LLM_API_KEY=sk-xxx
```

**或：环境变量**（优先级高于 .env；Windows PowerShell 写法）：

```powershell
$env:LLM_API_KEY="sk-xxx"; pnpm dev     # PowerShell
set LLM_API_KEY=sk-xxx && pnpm dev       # cmd
LLM_API_KEY=sk-xxx pnpm dev              # bash / Git Bash
```

可选变量（写进 .env 或环境变量均可）：`LLM_BASE_URL`（默认 `https://api.deepseek.com/v1`，可换任何 OpenAI 兼容接口）、`LLM_MODEL`（默认 `deepseek-chat`，DeepSeek 推理模型可改 `deepseek-reasoner`）。

### 测试

四层测试，共 101 个用例（`pnpm test` 一键运行，vitest 按 shared/server/web 三个 project 组织）：

| 层级 | 文件 | 覆盖 |
| --- | --- | --- |
| 单元 | `packages/shared/src/__tests__/levels.test.ts` | `levelConfig` 关卡配置：职级晋升门槛、模块逐层解锁、题量与通过率随职级/关卡递增、关卡数=职级数×112 |
| 单元 | `packages/server/src/__tests__/store.test.ts` | 存储层：试卷/题库读写与过滤分页、材料关联、收藏去重、错题归集（含未作答计错）、统计口径、组卷确定性（同 seed 同卷 mulberry32）、**资料分析按材料整组抽题（裸题不进卷、材料不错配、模板题干不被误删）**、闯关解锁/晋升/非法 key |
| 单元 | `packages/server/src/__tests__/migration.test.ts` | 旧 JSON → SQLite 一次性迁移：五类数据导入、原文件移入 legacy/、二次打开不重复导入、全新目录正常建库 |
| 集成 | `packages/server/src/__tests__/routes.test.ts` | Hono 路由全端点：试卷/题库/作答判分（漏选不得分、random- 按 seed 还原）/错题/收藏/统计/闯关/组卷边界（count 钳制、空模块） |
| 组件 | `packages/web/src/__tests__/StemView.test.tsx` | 题干富文本渲染：`{{img:路径}}` 图片标记、多图交替、未闭合标记按原样显示、选项文本渲染 |
| 组件 | `packages/web/src/__tests__/PaperTakeMaterials.test.tsx` | 答题页材料卡片：同材料连续题只插一次、不同材料各自成卡、**被异组题隔开后仍插卡（上海-B类错位场景）**、再次出现只给「同上」、未知 materialId 不崩 |
| E2E | `packages/server/src/__tests__/e2e.test.ts` | 真实 TCP（node:http + fetch）：健康检查→试卷→详情→题库→组卷→作答→错题→收藏→闯关晋升→图片端点（缓存头/路径穿越拦截/404）→未知路由 404 |

```bash
pnpm --filter @cep/server test   # 单独跑 server 包
```

## 题库数据格式与导入

内置数据为按真实题型结构编写的示例题（常识/言语/数量/判断/资料分析，含材料与解析）。
正式题库通过导入 JSON 替换，格式：

```json
[
  {
    "paperId": "江苏省-2022",
    "province": "江苏省",
    "year": 2022,
    "subject": "行测",
    "materials": [
      { "id": "js-2022-m1", "title": "材料一", "text": "……" }
    ],
    "questions": [
      {
        "id": "js-2022-q1",
        "module": "常识判断",
        "type": "single | multiple | judge",
        "stem": "题干……",
        "options": ["A项", "B项", "C项", "D项"],
        "answer": ["A"],
        "explanation": "解析……",
        "points": 1,
        "materialId": "js-2022-m1"
      }
    ]
  }
]
```

导入：

```bash
pnpm import:data -- data/extra-papers.json
```

说明：`id` 可省略（自动生成）；判断题 `options` 自动补为 `["正确","错误"]`；多选答案为字母数组，须完全一致才得分。

## 题库内容修正：`data/patches/*.json`

数据库（`packages/server/data/*.db`）**不进 git** —— 作答、错题本、收藏、闯关进度都和题库在同一个 SQLite 文件里，每个用户的库都不一样，提交一份上去毫无意义。

但题目本体的内容修正（补材料正文、修题目 → 材料的绑定）需要随代码下发，于是抽成补丁文件放进版本库：

```
packages/server/data/patches/
├── 001-material-analysis-bindings.json     # 文件名前缀 = 应用顺序
├── 002-verbatim-material-bindings.json     # 言语理解整段错挂 → 按原文逐段对齐
└── 003-dedupe-legacy-material-copies.json  # 收敛遗留的重复材料副本
```

### 怎么应用：没有导入命令，重启即生效

服务启动时（`createStore` → `applyDataPatches`）自动扫 `data/patches/*.json` 对齐，**幂等、只补不改**。所以**没有「导入补丁」的命令，也不需要**——要让补丁生效，就是重启服务：

```bash
pnpm dev            # 开发模式
pnpm start          # 生产模式（node dist/index.js）
```

两个坑：

- **别拿 `pnpm import:data` 喂补丁文件**。那条命令导的是题库 JSON（顶层必须是 `[{paperId, province, year, questions}]` 数组），补丁是对象，会直接报错退出——报错信息就是专门为这个误用写的：`xxx 是内容补丁（data/patches/），服务启动时会自动应用，不需要 import:data。`
- **改了补丁要手动重启**。`pnpm dev` 的 `--watch` 只盯源码模块图，`data/patches/*.json` 是用 `readFileSync` 读的、不在图里，改它不会触发重启。

怎么确认生效：启动日志**只在真有改动时才打印**，什么都没打印 = 已对齐（正常情况）。日志长什么样、备份落在哪，见本节末尾。

字段语义：

| 补丁字段 | 作用 | 安全边界 |
| --- | --- | --- |
| `materials[]` | 写入/更新材料正文 | 只处理 `tk-` 前缀（补丁自带），历史材料一行不碰 |
| `bindings[]` | `[题id, 材料id]` 补绑定 | 只写 `material_id IS NULL` 的行，**已有绑定绝不覆盖** |
| `rebindings[]` | `[题id, 材料id \| null]` 纠错覆盖 | 仅人工核对过的错配才用；值为 `null` 即**解绑**（题干自带材料）；当前值已正确则跳过 |

对你现有数据的影响：

- **不会覆盖你已有的任何绑定**（`bindings` 只填空）；`rebindings` 是显式纠错：001 里 74 条把早先错挂的 `M…` 材料改挂到正确材料，002 里 1283 条重挂 + 4447 条**解绑**（言语理解的整段文章曾被整卷共用一个材料，导致第 6 题起看到的是文章 A、问的却是题干自带材料 B），003 里 22 条把仍挂在旧材料副本上的题收敛到同文 `tk-` 材料。
- **只在真要写库时才备份**：一次 `VACUUM INTO` 出完整副本 `civil-exam.db.bak-patch-<时间戳>`（已 gitignore）。已是目标态时**零写入、零备份**——实测本机库启动耗时 ~110ms。
- **题库还没导入也不报错**：补丁里指向的题在本库找不到就**逐条跳过**（有 `unmatched` 计数，日志会提示），命中多少补多少；等你 `pnpm import:data` 完重启，剩下的自动补上。
- **重新导入某卷后能自愈**：`pnpm import:data`（不带 `--merge`）会删掉该卷题目重建，绑定随之丢失；下次启动的廉价比对发现漂移会自动补回，不需要你手动做什么。

```bash
# 无漂移（正常情况）：什么都不打印
# 有漂移：
[data-patch] 补丁 001-material-analysis-bindings | 材料 717 | 新增绑定 7999 | 纠正绑定 74
[data-patch] 写库前已备份: .../civil-exam.db.bak-patch-1796880986422
```

**新增一份补丁**：改完本机库后跑 `node scripts/export-data-patch.mjs --out packages/server/data/patches/004-xxx.json`（`--base <旧库>` 可对比旧库，自动分成 `bindings` / `rebindings`），把生成的 JSON 提交即可。补丁只放**内容**，不放用户数据。要**解绑**（题错了、题干自带材料）时，把该题的 `rebindings` 值写成 `null`。

设置 `CEP_NO_DB_BACKUP=1` 可跳过备份（CI/测试用）。

## 换机器同步数据（题库 + 账号 + 作答记录）

**先说清一件事**：题库（59,069 题 / 534 卷）**从来不在 git 里**。新 clone 跑起来看到的 30 道题是内置示例题（`packages/server/src/seed-data.ts`），不是你的题库丢了，是这个仓库从一开始就只发代码、不发数据。`data/patches/*.json` 只修正内容（材料正文、绑定），**它补不了题**——实测空库跑补丁是 `unmatched: 8073`、零写入。

所以要同步到另一台电脑，**搬的是那个 SQLite 文件**。别直接复制 `civil-exam.db`：库跑在 WAL 模式，运行中复制会拷到半截的 `.db` + `.wal`，轻则丢最近写入，重则整库损坏。用快照脚本：

```bash
# 旧机器：打快照（SQLite 自己事务性写出，不带 -wal/-shm）
pnpm snapshot:db --out D:\sync\cep.db --gzip      # 130MB → 32.5MB，方便网盘/U 盘

# 新机器：先 git pull（拿 code + images + patches），再还原
pnpm install
pnpm snapshot:db --restore D:\sync\cep.db         # 会自动把现有库改名备份，并清掉 -wal/-shm
pnpm dev
```

参数是 `--out <路径>` / `--restore <路径>`，**不要写成 `-- out <路径>`**：pnpm 会把 `--` 原样传给脚本，脚本便认不出 `--out`，于是静默把快照写到默认位置 `packages/server/data/civil-exam.db.bak-snapshot-<时间戳>`（看着成功，其实没写到你想放的地方）。不装 pnpm 也可以直接 `node scripts/snapshot-db.mjs --out ...`。

`restore` 直接吃 `--gzip` 出来的 `.gz`（自己解压到临时文件），`--out` 时原文件保留、`.gz` 是额外产物，两个都能拿去还原。校验顺序是先验快照、后动现有库：快照不是有效 SQLite 或 `integrity_check` 不过就直接报错退出，**现有库一个字节都不会动**（也不会留下半截的 `.bak-restore-*`）；验过了才把旧库改名成 `civil-exam.db.bak-restore-<时间戳>` 保留、写入新库、清掉残留的 `-wal`/`-shm`。

**要搬什么、不用搬什么**：

| 内容 | 走哪条路 | 大小 |
| --- | --- | --- |
| 题库 + 账号 + 作答 + 收藏 + 闯关进度 | `snapshot:db` 快照（同一个 SQLite 文件，全在里面） | 130MB / 32.5MB gzip |
| 题目里的图片 | **已在 git**（`packages/server/data/images/`，39,692 个文件） | `git pull` 自带 87MB |
| 材料正文与题→材料绑定修正 | **已在 git**（`data/patches/*.json`） | `git pull` 自带 1.6MB |

实测整条链路：打快照 → 还原进空数据目录 → 起服务，卷数 534、题目 59,069、「资料分析」组卷 10 题 / 2 材料 / 裸题 0，`tk-` 内容引用的 1,980 张图片全部命中本地 `data/images`。

> ⚠️ 快照里有 `users.password_hash` 与 `sessions.token`。走自己的 U 盘/私有网盘没问题，**别传公开仓库**。

## 题库管理（按年份批量启停）

题库是全局共享的，所以按年份批量启用/停用题目只开放给管理员：

- **管理员名单**：环境变量 `CEP_ADMIN_USERS`（逗号分隔用户名，默认只有 `admin`）。改完要重启服务；等角色管理有需求再升级成 `users.is_admin` 列。
- **新机器上怎么拿到这个菜单**：题库和账号都在 `data/*.db` 里、不进 git，所以新 clone 起来的库是空的 —— **里面没有 `admin` 用户，注册时把用户名填成 `admin`**，登录后菜单就会出现。你如果不想用 `admin` 这个名字，就把它自己的用户名加进 `CEP_ADMIN_USERS` 再重启。
- **菜单没出现，按这个顺序查**（顶栏那一项只看 `/api/auth/me` 返回的 `admin` 字段）：
  1. 浏览器打开 `http://localhost:5173/api/auth/me`（走 vite 代理、带 Cookie），看 `"admin"` 是 `true` 还是 `false`。`false` = 你当前登录的用户名不在名单里，跟前端无关。
  2. 是 `true` 但顶栏还是没有：你跑的前端是旧的（只重启了 API、没重启 5173，或访问的是旧构建产物）—— 重启 `pnpm dev` 后刷新。
  3. 直接访问 `/admin`：显示「需要管理员权限」也是权限问题（同上）；显示「页面不存在」说明前端根本没更新到含该路由的版本。
- **页面**：管理员登录后顶栏出现「题库管理」（`/admin`），列出每个年份的总题数/已启用数，可按年份**整年启用或整年停用**。停用有二次确认（影响所有用户），启用则直接生效。
- **停用的含义**：题还在库里（`questions.active = 0`），但**不出现在**试卷列表、试卷详情、题库检索、智能组卷的题池里——即对做题的人"消失"，随时可再启用回来。
- **迁移**：旧库启动时自动 `ALTER TABLE questions ADD COLUMN active INTEGER NOT NULL DEFAULT 1`，存量题目一律视为启用，行为与升级前一致。
- **接口**：`GET /api/admin/years` 拿年份统计，`POST /api/admin/years/active`（body `{year, active}`）改状态；非名单用户 403。

## API 一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/papers` | 试卷列表（支持 province/year/keyword/page/pageSize 过滤与分页） |
| GET | `/api/papers/:id` | 试卷详情（含全部题目与材料） |
| GET | `/api/images/*` | 题目图片静态服务（题干中的 `{{img:路径}}` 标记由前端渲染） |
| GET | `/api/questions` | 题库检索（province/year/module/type/keyword/page/pageSize） |
| GET | `/api/modules` | 省市、模块、题型聚合 |
| POST | `/api/attempts` | 提交作答并自动批改 |
| GET | `/api/attempts` | 作答记录 |
| POST | `/api/ai/wrong-analysis` | AI 智能分析错题（薄弱点诊断 + 学习方向 + 专项训练计划，需登录） |
| GET | `/api/admin/years` | 年份题量统计（管理员） |
| POST | `/api/admin/years/active` | 按年份批量启用/停用题目（管理员，body `{year, active}`） |

## 开源协议

本项目采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)（署名-非商业性使用-相同方式共享 4.0 国际）协议发布，详见 [LICENSE](LICENSE)。

**版权归属：© 2026 zuwenyin**（作者/权利人，使用或再分发时须保留此署名）

- ✅ 允许：自行使用、修改、研究、学习、再分发（须署名）
- ❌ 禁止：任何以商业牟利为目的的使用与分发
- 🔄 修改后的衍生作品必须以相同协议（CC BY-NC-SA 4.0 或后续版本）发布
- ⚠️ 本协议比 MIT 等宽松协议严格：商业用途需另行获得作者书面授权
