# CLAUDE.md

本文件用于帮助下一个开发者快速接手 `llm-agent-gz`。

## 项目定位

`llm-agent-gz` 是一个独立的 Token 查询项目。

目标是：

- 只保留 Token 使用统计查询功能
- 提供可独立运行的前端、后端和启动脚本
- 不读取 `config/config.json`
- 必须由用户在页面输入 API Key 后查询

这意味着它不是“多功能控制台”，而是一个 **单功能、可交付的 Token 查询项目**。

## 技术栈

- 后端：Python 3 + Flask + Flask-Cors + requests
- 前端：原生 HTML / CSS / JavaScript
- 图表：本地 `Chart.js`（`frontend/chart.umd.min.js`）
- 启动：`bash + python3 -m http.server`

## 常用命令

项目根目录下执行：

```bash
./start.sh start
./start.sh stop
./start.sh restart
```

`start.sh` 当前会在启动前检查前后端目标端口；如果端口已被占用，会直接终止对应占用进程，再继续启动新服务。

默认地址：

- 前端：`http://127.0.0.1:3410/frontend/token-usage.html`
- 后端：`http://127.0.0.1:8730`
- 健康检查：`http://127.0.0.1:8730/api/health`

## 目录与职责

```text
llm-agent-gz/
├── backend/
│   ├── app.py                    # Flask 入口，CORS，health，蓝图注册
│   ├── requirements.txt          # 后端最小依赖
│   ├── routes/
│   │   └── token_usage.py        # Token 查询接口层，负责 header 校验和错误映射
│   └── service/
│       └── token_usage_service.py # 远端请求、数据标准化、汇总与聚合
├── frontend/
│   ├── token-usage.html          # 单页 UI 结构
│   ├── chart.umd.min.js          # 本地图表库
│   ├── css/
│   │   └── app.css               # 页面样式
│   └── js/
│       └── token-usage.js        # 页面状态、查询、图表、分页、cookie key 缓存
├── logs/                         # 日志与 PID 文件
└── start.sh                      # 启停脚本
```

## 后端设计

### 1. `backend/app.py`

职责：

- 初始化 Flask
- 开启 CORS
- 暴露 `/api/health`
- 注册 `token_usage_bp`

这个文件刻意保持极简，不要把复杂业务逻辑塞进这里。

### 2. `backend/routes/token_usage.py`

职责：

- 提供 3 个业务接口：
  - `/api/token-usage/account`
  - `/api/token-usage/summary`
  - `/api/token-usage/records`
- 从请求头读取 `X-Token-Usage-Key`
- 当 key 缺失时直接返回 `400`
- 当 key 无效或过期时返回 `401`
- 其它异常返回 `500`

这里的核心原则是：

- **header 必填**
- **绝不 fallback 到本地配置**

### 3. `backend/service/token_usage_service.py`

职责：

- 请求远端 Token API：
  - `https://huawei.llm-agent.cc/api/log/token`
  - `https://huawei.llm-agent.cc/api/usage/token/`
- 标准化记录字段
- 构建汇总信息
- 构建按日/模型聚合结果

重要约束：

- `_resolve_token_key()` 只接受页面传入 key
- 不要重新引入 `config/config.json` 读取逻辑
- 若远端返回 `401`，统一抛出 `PermissionError("API Key 无效或已过期")`

## 前端设计

### 1. `frontend/token-usage.html`

这是唯一页面，结构分为：

1. 顶部状态栏
2. API Key 输入区
3. 账户额度信息
4. 使用说明条
5. 使用汇总
6. 聚合控制和信息块
7. Token 使用趋势图
8. Token 使用分析
9. 请求明细

当前页面没有导航，也没有其它业务入口。

### 2. `frontend/js/token-usage.js`

这是前端核心文件，包含：

- 页面状态管理
- 请求头构建
- 页面空态 / 错误态处理
- 聚合逻辑
- 趋势图渲染
- 分析图渲染
- 明细表格与分页
- API Key cookie 缓存

当前行为约定：

#### API Key 相关

- 页面首次打开时不自动查询
- 用户必须手动输入 API Key 才会请求后端
- 查询成功后会把 key 写入 cookie
- 最多缓存多个 key，并支持脱敏展示与点击直接加载

#### 空态相关

- 初始空态统一显示 `暂无数据`
- 不允许出现“读取配置默认 key 失败”之类文案
- 因为本项目已经没有默认 key 概念

#### 信息语义相关

- **账户额度信息** 是账户级数据
- **使用汇总 / 趋势图 / 分析图 / 请求明细** 只是当前拉取到的请求样本
- 这层语义不要混淆

#### 图表相关

- 趋势图：左轴 token，右轴人民币金额
- 分析图：实心图，不是空心 doughnut 视觉
- 聚合维度由 `aggregationSelect` 控制

### 3. `frontend/css/app.css`

样式文件只服务当前页面。

重点样式区域：

- `.token-key-panel*`：输入区和 key 历史
- `.token-account-*`：账户信息卡片
- `.info-chip-group`：统计区间 / 模型数 / 缓存 Tokens / 桶数
- `.token-analysis-*`：分析图与右侧详情
- `.transfer-*`：明细表格和分页

如果改了 HTML 结构，记得同步修改 JS 查询的 DOM id / class。

## 数据流

完整链路如下：

1. 用户在页面输入 API Key
2. 前端把 key 放入 `X-Token-Usage-Key`
3. 后端 route 层校验 header
4. service 层请求远端接口
5. service 层标准化记录并生成 summary / records
6. 前端渲染账户信息、汇总、趋势图、分析图、明细
7. 查询成功后将 key 写入 cookie 历史

## 重要注意事项

### 1. 不要恢复“默认 key / 配置文件 key”模式

这是本项目最重要的边界之一。

不要做这些事：

- 不要重新读取 `config/config.json`
- 不要新增默认 key fallback
- 不要新增“恢复默认”按钮
- 不要让页面首次自动查询默认 key

### 2. 页面选择器修改后要同步 JS

`token-usage.js` 直接依赖多个固定 id，例如：

- `tokenKeyInput`
- `tokenKeySubmitBtn`
- `aggregationSelect`
- `dateRangeChip`
- `recordsTableWrap`

如果改了 HTML id，却没改 JS，会直接导致页面失效。

### 3. 自定义端口时要注意前端请求地址逻辑

`frontend/js/token-usage.js` 当前使用固定约定：

- 页面运行在 `3410` 时，请求后端 `8730`
- 否则默认使用当前页面端口作为 API 端口

所以：

- 默认启动方式 `./start.sh start` 是最稳妥的
- 如果你修改前端端口，可能还需要同步修改 `API_BASE` 逻辑

这一点是后续开发时最容易踩坑的地方之一。

### 4. 错误码约定不要随意改

当前接口语义：

- 缺少 API Key：`400`
- 无效 / 过期 API Key：`401`
- 其它异常：`500`

前端已经按这个语义做了状态处理。

## 开发建议

如果下一个开发者要继续迭代，建议优先按下面顺序阅读：

1. `README.md`：先了解项目如何运行和使用
2. `start.sh`：了解整体启动方式
3. `backend/routes/token_usage.py`：了解接口边界
4. `backend/service/token_usage_service.py`：了解数据来源和聚合逻辑
5. `frontend/token-usage.html`：了解页面结构
6. `frontend/js/token-usage.js`：了解前端交互主链路
7. `frontend/css/app.css`：了解样式层次

## 修改后建议验证

至少检查以下内容：

1. `./start.sh start` 能正常启动
2. `GET /api/health` 正常返回
3. 页面首次打开时不自动请求默认 key
4. 未输入 key 时页面显示 `暂无数据`
5. 输入有效 key 后，账户 / 汇总 / 图表 / 明细都正常渲染
6. 无效 key 返回 `401` 且页面能显示错误信息
7. 已缓存 key 可点击直接加载
8. 信息块仍保持“标签和值在同一个块里”的展示方式

## 沟通偏好

- 与用户交流时优先使用中文
- 代码注释保持英文即可
