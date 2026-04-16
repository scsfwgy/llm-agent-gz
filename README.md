# llm-agent-gz

一个独立的 Token 查询项目，提供完整的前端页面、Flask 后端和启动脚本。

它只保留 **Token 使用统计查询** 这一项能力，包含完整的前端页面、Flask 后端和启动脚本；**不依赖 `config/config.json`**，也不会读取本地默认 key，必须由用户在页面输入 API Key 后查询。

## 功能概览

- 页面输入 API Key 后查询 Token 使用数据
- 展示账户额度信息：总额度、已使用、剩余额度、使用占比
- 展示使用汇总：总配额消耗、总请求数、Prompt / Completion Tokens
- 展示 Token 使用趋势图，支持按时间聚合：
  - 默认
  - 1 小时
  - 4 小时
  - 6 小时
  - 1 天
  - 1 周
  - 1 月
- 展示 Token 使用分析图（模型占比 + 价格详情）
- 展示请求明细和分页
- 浏览器端缓存多个 API Key，并支持：
  - 脱敏展示
  - 点击已缓存 key 直接加载
- 提供 `start / stop / restart` 启动脚本

## 目录结构

```text
llm-agent-gz/
├── backend/
│   ├── app.py
│   ├── requirements.txt
│   ├── routes/
│   │   └── token_usage.py
│   └── service/
│       └── token_usage_service.py
├── frontend/
│   ├── token-usage.html
│   ├── chart.umd.min.js
│   ├── css/
│   │   └── app.css
│   └── js/
│       └── token-usage.js
├── logs/
└── start.sh
```

## 环境要求

- Python 3
- macOS / Linux / 其它可运行 `bash + python3` 的环境
- 可访问远端 Token API

## 快速开始

在项目目录下执行：

```bash
cd llm-agent-gz
./start.sh start
```

脚本会自动完成以下动作：

1. 创建或复用 `backend/.venv`
2. 安装 `backend/requirements.txt`
3. 检测前后端端口是否被占用，若被占用则直接终止占用进程
4. 启动 Flask 后端
5. 启动静态前端服务
6. 输出日志文件位置和访问地址

默认访问地址：

- 前端页面：`http://127.0.0.1:3410/frontend/token-usage.html`
- 后端健康检查：`http://127.0.0.1:8730/api/health`

停止服务：

```bash
./start.sh stop
```

重启服务：

```bash
./start.sh restart
```

## 使用方法

1. 打开页面：`http://127.0.0.1:3410/frontend/token-usage.html`
2. 在顶部输入 API Key
3. 点击“查询”
4. 查看账户额度、汇总、趋势图、分析图和请求明细
5. 查询成功后，当前 API Key 会缓存到浏览器 cookie 中
6. 下次打开页面时，可直接点击缓存的 key 重新查询

## 接口说明

后端只提供 3 个业务接口和 1 个健康检查接口：

- `GET /api/health`
- `GET /api/token-usage/account`
- `GET /api/token-usage/summary`
- `GET /api/token-usage/records`

业务接口都要求请求头携带：

```text
X-Token-Usage-Key: <your-api-key>
```

错误语义：

- 未传 API Key：`400`
- API Key 无效或过期：`401`
- 其它异常：`500`

## 日志与运行文件

运行时文件位于：

- 后端日志：`logs/llm-agent-gz-backend.log`
- 前端日志：`logs/llm-agent-gz-frontend.log`
- 后端 PID：`logs/llm-agent-gz-backend.pid`
- 前端 PID：`logs/llm-agent-gz-frontend.pid`

## 重要说明

### 1. 本项目不读取本地配置文件

本项目已经移除了 `config/config.json` 依赖。

也就是说：

- 没有默认 token key
- 没有“恢复默认”逻辑
- 所有查询都只基于页面当前输入的 API Key

### 2. 页面中的两类数据含义不同

- **账户额度信息**：来自账户整体额度信息
- **使用汇总 / 趋势图 / 分析图 / 请求明细**：只基于当前拉取到的请求样本，并非账户全部请求

### 3. 默认建议使用内置端口组合

当前前端脚本按默认约定将：

- 前端端口 `3410`
- 映射到后端端口 `8730`

因此最稳妥的使用方式是直接执行：

```bash
./start.sh start
```

如果你要修改前端端口，请同步检查 `frontend/js/token-usage.js` 中的 `API_BASE` 逻辑，否则前端请求地址可能不正确。

## 二次开发建议

如果你准备继续扩展这个项目，建议优先查看：

- `backend/routes/token_usage.py`：接口入口、错误码和 header 校验
- `backend/service/token_usage_service.py`：远端请求、标准化、汇总逻辑
- `frontend/js/token-usage.js`：页面状态、图表渲染、分页、cookie key 缓存
- `start.sh`：启动流程、日志、PID 管理

如果你需要把这个项目单独提供给其他人使用，通常只需要保留整个 `llm-agent-gz/` 目录并让对方执行：

```bash
./start.sh start
```
