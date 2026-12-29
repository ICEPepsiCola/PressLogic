# Nota

最小可用版本：说一段话或输入一段文字，由 AI Agent 自己决定调用工具，整理出摘要、提醒和日程，并帮用户把事情办了。

## 如何运行

1. 安装 Docker，并复制环境变量、填入自己的模型 Key（仓库不提供 Key）

```bash
cp .env.example .env
```

2. 在仓库根目录启动三个服务：页面、接口、数据库

```bash
docker compose up --build
```

浏览器打开 [http://127.0.0.1:3780](http://127.0.0.1:3780)。用邮箱或手机号登录，验证码固定为 `123456`。

本机开发也可以：

```bash
pnpm install
pnpm --filter nota-backend dev
pnpm --filter nota-frontend dev
pnpm --filter nota-frontend lint
pnpm --filter nota-frontend typecheck
pnpm --filter nota-frontend test
```

前端开发服务器在 [http://127.0.0.1:5173](http://127.0.0.1:5173)，会把 `/api` 代理到本机 `3780`。

### Wokwi 仿真设备

仿真板没有麦克风，松开按钮后会上传一句固定中文。先保证上面的 Docker 已经在跑。

```bash
cd firmware
pio run
```

编译成功后回到仓库根目录，用已安装的 Wokwi 插件启动仿真（命令面板里的 **Wokwi: Start Simulator**）。串口会打印序列号 `NOTA-WOKWI-0001` 和 6 位配对码。

网页登录后，在「仿真设备」里填入配对码并绑定。回到仿真窗口，按住绿色按钮再松开。LED 亮起表示正在上传。松开后一次提交五条不同日程：约张总吃饭、项目会、聚餐、签合同、看牙医。网页待确认里会出现这五条。

仿真里的设备访问本机接口走 `http://host.wokwi.internal:3780`。

3. 验证（先保证数据库容器在跑）

```bash
pnpm test
pnpm run prove:quota
pnpm run eval
```

`pnpm test` 会先跑前端用例，再跑后端用例。后端测试、额度证明和效果评估都走真实模型，需要 `.env` 里已有可用的 Key。

## 目录结构

```
frontend/                 页面（Vite + React + TypeScript，oxlint）
  src/api.ts              请求封装
  src/App.tsx             登录态、任务跟踪、轮询
  src/components/         登录、采集、待确认、结果、清单、设备、到点弹窗
  tests/                  时间展示、阶段进度、请求封装
backend/                  接口（Node ESM）
  src/index.js            启动入口
  src/app.js              express 组装
  src/config.js           配置，全部可用环境变量覆盖
  src/core/               不依赖业务的基础件
  src/infra/              数据库、迁移、模型接口
  src/domain/             业务规则
  src/agent/              Agent 循环与工具
  src/http/               路由与中间件
  tests/                  接口与领域测试
  scripts/                额度证明、效果评估
  eval/                   评估用例
firmware/                 Wokwi 仿真固件
docs/                     方案与说明
docker/                   镜像与 nginx
submission/               提交材料
  PartA_答题纸.md         Part A 作答
  Recording 2026-12-29 at 14-13-37.mp4  演示录像
```

后端按依赖方向分层，上层可以依赖下层，反过来不行：`core/` → `infra/` → `domain/` → `agent/` → `http/`。

处理一条录音的调用路径：

```
POST /api/process ──▶ reserveQuota（预扣 + 入队，同一个写事务）──▶ 202 { jobId }
                                    │
                        JobQueue.claimNextJob（FOR UPDATE SKIP LOCKED，不会被领两次）
                                    │
            transcribe ──▶ agent      每段独立重试，失败只重跑失败那段
                                    │
            成功 → chargeQuota        失败 → refundQuota + 死信
                                    │
GET /api/jobs/:id/stream（SSE，断了降级到 GET /api/jobs/:id 轮询）
                                    │
            Agent 产出的日程/提醒为 pending
                                    │
POST /api/jobs/:id/confirm-all ──▶ 确认后才真正生效
```

## 架构与关键取舍

**工具是核心抽象。** 模型不能直接写库，只能通过工具改变世界；加能力就是加一个工具文件，
schema、校验、落库、建索引都在里面。

**时间换算交给代码。** 模型只抄"下周三下午""提前一天"，换算由 `core/datetime.js` 做并保留原话——
日期算术恰恰是模型最不擅长的。

**额度用账本不用计数器。** 唯一键 `(user_id, idempotency_key)`，入队预扣、成功落账、失败退回，
重试改的还是同一行，一条录音在账本里永远只有一行。

**上传即返回。** 处理耗时几秒到几分钟，同步等必然超时，所以只回 jobId，
进度走 SSE（断了降级轮询），阶段独立重试，耗尽进死信。

**写操作先落待确认。** 日程和提醒是 pending，确认后才生效——Agent 错得最贵的就是这类动作。

**内容归属于人不归属于设备。** 设备会转卖，两者只用"绑定期"表达。

**检索自建倒排索引。** 官方 PostgreSQL 镜像没有中文分词，用中文 bigram 建索引按命中词数排序，
召回里没有写死的关键词。

## 这一版明确没做

- **短信和邮件通道**：登录支持邮箱或手机号，演示环境验证码固定为 `123456`，没有接真实发送。
- **服务端 ASR**：转写目前发生在客户端，`transcribe` 阶段已经是独立的可重试单元，接第三方 ASR 时不用改数据模型。
- **独立 worker 进程**：队列的 worker 和 API 同进程（`queue.start()` 在 `backend/src/index.js` 里），
  队列本身就是 jobs 表。要拆成独立进程，把这一行搬到另一个入口即可。
- **真正的外部日历与推送**：确认后目前只是把状态置为 `confirmed`，没有接 Google Calendar / APNs。
  确认这一步就是以后挂真实副作用的位置。页面上的到点提醒会弹窗，但不会发系统推送。
- **向量检索**：上千条规模下 bigram 倒排够用，上万条需要加向量召回和 rerank。
- **离线队列、App、固件 OTA**：属于加分项。硬件这边只做了 Wokwi 仿真闭环：绑定、按键上传、网页出结果。真机麦克风和 BLE 配网没有做。
