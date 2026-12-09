# 真题通 · 考公考编真题服务平台

查看近十年各省市考公考编真题 → 在线作答 → 自动批改 → 逐题解析复盘。

**当前题库：515 套真题（2008–2026 国考 + 各省省考/选调），58,885 道题行（去重后 27.5k 道独立题），346 份资料分析材料，覆盖 36 个省市考区**（源自开源题库 GongkaoNaoku / ERRRC-xingcezhenti，已转换并导入 SQLite `packages/server/data/civil-exam.db`）。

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
```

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

四层测试，共 86 个用例（`pnpm test` 一键运行，vitest 按 shared/server/web 三个 project 组织）：

| 层级 | 文件 | 覆盖 |
| --- | --- | --- |
| 单元 | `packages/shared/src/__tests__/levels.test.ts` | `levelConfig` 关卡配置：职级晋升门槛、模块逐层解锁、题量与通过率随职级/关卡递增、关卡数=职级数×112 |
| 单元 | `packages/server/src/__tests__/store.test.ts` | 存储层：试卷/题库读写与过滤分页、材料关联、收藏去重、错题归集（含未作答计错）、统计口径、组卷确定性（同 seed 同卷 mulberry32）、闯关解锁/晋升/非法 key |
| 单元 | `packages/server/src/__tests__/migration.test.ts` | 旧 JSON → SQLite 一次性迁移：五类数据导入、原文件移入 legacy/、二次打开不重复导入、全新目录正常建库 |
| 集成 | `packages/server/src/__tests__/routes.test.ts` | Hono 路由全端点：试卷/题库/作答判分（漏选不得分、random- 按 seed 还原）/错题/收藏/统计/闯关/组卷边界（count 钳制、空模块） |
| 组件 | `packages/web/src/__tests__/StemView.test.tsx` | 题干富文本渲染：`{{img:路径}}` 图片标记、多图交替、未闭合标记按原样显示、选项文本渲染 |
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
pnpm import -- data/extra-papers.json
```

说明：`id` 可省略（自动生成）；判断题 `options` 自动补为 `["正确","错误"]`；多选答案为字母数组，须完全一致才得分。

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

## 开源协议

本项目采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)（署名-非商业性使用-相同方式共享 4.0 国际）协议发布，详见 [LICENSE](LICENSE)。

**版权归属：© 2026 zuwenyin**（作者/权利人，使用或再分发时须保留此署名）

- ✅ 允许：自行使用、修改、研究、学习、再分发（须署名）
- ❌ 禁止：任何以商业牟利为目的的使用与分发
- 🔄 修改后的衍生作品必须以相同协议（CC BY-NC-SA 4.0 或后续版本）发布
- ⚠️ 本协议比 MIT 等宽松协议严格：商业用途需另行获得作者书面授权
