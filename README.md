# dsh-limt vram

> 保守、可审计、零第三方依赖的 ComfyUI 显存 / 内存守护程序。

`dsh-limt vram` 持续观察整卡显存与系统物理内存，只把**归属于 ComfyUI 的资源压力**视为可清理对象；在确认 ComfyUI 确实空闲后，优先调用它自己的原生 `POST /free` 安全卸载模型、释放缓存，并读回内存变化验证效果。它不执行 `kill`，不修剪其他进程的工作集，也不改动 PyTorch、CUDA、驱动或工作流。

> **项目阶段：v1.2.0 — 独立守护脚本 + DSH 可视化守护面板 + `/vram` 命令插件。** `python vram_guard.py` 仍可独立运行；安装到 DeepSeek Harness 后，可以从会话标题栏的「显存守护」按钮或设置页打开 VRAM Guard 面板，同时保留 `/vram status|clean|threshold|start|stop|logs`。真实显存清理的四场景实战验收仍需在具体工作负载上完成，详见[当前状态](#当前状态与边界)。

## 为什么不是简单的“超过阈值就 kill Python”

显卡显存高，不等于 ComfyUI 应该被清理：

- 可能是浏览器、桌面程序或其它推理进程占用了显存；
- 即使显存到了 90%，ComfyUI 也可能正在执行工作流，此时 `POST /free` 会破坏生成；
- API 超时或队列状态未知时贸然清理，可能反复打断同一个任务；
- 简单终止 Python、清空其它进程工作集，会影响无关程序。

因此本项目采用 **观测 → 归因 → 策略判定 → 发送前复查 → 原生释放 → 释放后验证** 的保守流程。

## 特性

- **零第三方 Python 依赖**：只需要 Python 标准库与 NVIDIA 驱动自带的 `nvidia-smi`。
- **真实遥测**：读取 GPU 已用/总显存与系统物理内存（Linux / macOS 走 `psutil` 或 `/proc` / `vm_stat`）。
- **按 PID 归因**：从 ComfyUI 监听端口找到实际进程，在 Windows 上读取 `GPUProcessMemory` 的每进程专用显存，用 `tasklist` 读取工作集内存。
- **忙时绝对保护**：`queue_running` 或 `queue_pending` 非空、API 离线、状态未知时只记录 `skip`，绝不发送清理请求。
- **归属门槛**：即使整卡显存高，ComfyUI 自己不是主要占用者时也跳过（防止把其它程序造成的压力归咎于 ComfyUI）。
- **清理前二次确认**：真正发送 `POST /free` 之前再次读取 `/queue`，若这时已有任务启动则 `CLEANUP_ABORT`。
- **冷却与降级**：清理失败、无效果、遥测失败都进入冷却，避免清理死循环。
- **清理后验证**：等待后重新读取显存与内存，输出 `CLEANUP_RESULT` 与 `freed_vram` / `freed_ram`。
- **dry-run 保证零副作用**：`--dry-run` 只采样一次并打印计划，不发送 `/free`，不启动冷却。

## 环境

- **已验证平台**：Windows + NVIDIA GPU + Python 3.12。本项目最初的实机样本来自 RTX 3060 12GB。
- **Python**：3.10+。无 `pip install -r requirements.txt` 这一步。
- **ComfyUI**：默认假设监听 `http://127.0.0.1:8188`，队列接口 `GET /queue` 与释放接口 `POST /free` 为 ComfyUI 原生接口。
- **驱动工具**：`nvidia-smi` 在 `PATH` 中。

> 其它平台存在代码路径，但当前已实机验证范围仅为 Windows / NVIDIA。贡献其它平台的验证记录非常欢迎。

## 快速开始

无需安装任何第三方依赖，直接在仓库根目录运行：

```powershell
# 只采样一次，显示会做什么；绝不发送清理请求
python vram_guard.py --dry-run

# 真实执行一轮：只有全部安全条件满足时才调用 ComfyUI 原生 /free
python vram_guard.py --once

# 持续自动守护（Ctrl+C 退出）
python vram_guard.py
```

Windows 上可以通过任务计划程序或其它进程管理器让 `python vram_guard.py` 开机运行。**先看 dry-run 日志确认归因与阈值符合预期，再启用真实持续守护。**

## 安装为 DSH 插件

在 DSH 中通过插件管理器的 `install_bundle` 安装本仓库（本地路径即可；`plugin_manager` 会维护 profile 的依赖、bundle 列表并重载）。安装后不需要构建或额外 npm 依赖。

### VRAM Guard 界面

- **右侧栏入口**：会话标题栏的「显存守护」按钮打开独立标签页，切换会话后仍可保留；也可在 DSH 设置的 Limt VRAM 守护分区打开同一面板。
- **实时仪表**：显存/内存占比、已用与总量、告警阈值、ComfyUI 忙闲、队列、PID 归因与工作集。面板每 5 秒做一次只读 dry-run 采样，不会自行清理。
- **安全控制**：启动或协作式停止独立守护；手动「安全清理一次」需在界面二次确认，后端仍会检查空闲、归属并在 POST 前复查队列。忙时或归因不足时只反馈原因。
- **阈值和日志**：在界面保存阈值并查看最近 60 行日志。守护若正在运行，保存后需停止并重新启动才应用新阈值。

面板通过 DSH 宿主同源路由 `/api/dsh-limt-vram` 调用同一个 `VramManager`，沿用宿主鉴权，不需要另开端口或把 API 密钥写进前端。关闭/卸载插件会移除界面与命令，但不会主动结束独立 Python 守护，也不会停止 ComfyUI。更完整的介绍见[中文简介](docs/DETAIL.zh.md) / [English overview](docs/DETAIL.en.md)。

### `/vram` 命令

| 命令 | 行为 |
|---|---|
| `/vram` 或 `/vram status` | 显示守护是否在运行、阈值、日志位置，并执行一次只读 `--dry-run` 采样。 |
| `/vram clean` | 执行一次真实安全检查。手动清理只放宽“压力必须超过阈值/宽限期”这两个入口条件；仍强制要求 ComfyUI 在线且 `GET /queue` 确认空闲、拥有足够的显存/内存归属，并在 `POST /free` 前二次确认。 |
| `/vram threshold` | 查看当前阈值。 |
| `/vram threshold vram 85` | 把显存阈值保存为 85%；RAM 用 `ram 80`；也可 `/vram threshold 85 80`。 |
| `/vram start` | 以 detached 方式启动守护，日志追加到 DSH 数据目录下的 `limt-vram/guard.log`。不会启动工作流。 |
| `/vram stop` | 写入协作式停止标记；守护在当前检查/等待结束时退出。不发送 OS `kill`，不触碰 ComfyUI。 |
| `/vram logs` 或 `/vram logs 80` | 查看末尾 30 行（可指定 1–200 行）。 |

默认状态目录是 `$DSH_HOME/limt-vram`（未设置 `DSH_HOME` 时为 `~/.dsh/limt-vram`）；可用 `DSH_LIMT_VRAM_HOME` 覆盖，Python 可执行文件用 `DSH_LIMT_VRAM_PYTHON` 覆盖，ComfyUI 地址可用 `DSH_LIMT_VRAM_COMFY_URL` 覆盖。

阈值保存在状态目录的 `settings.json`。修改阈值不会杀掉/重启正在运行的守护：`/vram stop` 后等它退出，再 `/vram start` 应用新阈值。

插件的界面和 slash 命令只做展示、控制与状态查询，不向 prompt 注入逻辑、不消耗模型轮次。守护是独立 Python 进程：DSH 卸载/重启插件不会主动停止它，更不会停止 ComfyUI。守护自身只调用 ComfyUI 的 `/free`，没有任何终止进程代码。

## dsh-market 收录

源码仓库：[github.com/small-limit/dsh-limt-vram](https://github.com/small-limit/dsh-limt-vram)。在向 `awesome-dsh-plugin` 提交的收录 PR 合入前，全球公开目录还搜不到本项目；本机已通过 **DSH Market 的私有目录（`policy.json` → `catalogs`）** 提前展示。收录条目、中英文简介和离线安装包位于 [`market/`](market/)：

- 市场索引：[`market/plugins.json`](market/plugins.json)，同时提供中文与英文简介、`ui` 与 `tools` 分类、版本号 `1.2.0`。
- 离线安装包：`market/tarballs/dsh-limt-vram-1.2.0.tgz`，由 `npm pack --pack-destination market/tarballs` 生成。
- 用户策略：`%USERPROFILE%\.dsh\dsh-market\policy.json` 将 `catalogs` 指向本仓库的 `market/plugins.json`；不关闭公共目录，也不改变安装白名单。

打包升级版本后，同步修改 `market/plugins.json` 的 `version` 与 `tarball` 文件名即可。要让其他用户在全球市场的默认“发现”页搜到，还需要按 dsh-market 的说明向 `awesome-dsh-plugin` 提交 PR；本地目录不会上传或公开项目。

## 配置项

所有参数都有默认值，可以直接复制使用。

| 参数 | 默认值 | 说明 |
|---|---:|---|
| `--dry-run` | 关 | 单轮预览，只打印 `DRY_RUN would POST ...`，绝不 POST。 |
| `--once` | 关 | 单轮真实执行后退出。 |
| `--comfy-url` | `http://127.0.0.1:8188` | ComfyUI 地址；只允许 `http://` 或 `https://`。 |
| `--gpu-index` | `0` | `nvidia-smi` 的 GPU 索引。 |
| `--vram-threshold` | `90` | 整卡显存使用率达到该百分比才考虑显存清理。 |
| `--ram-threshold` | `90` | 系统物理内存使用率达到该百分比才考虑内存清理。 |
| `--min-comfy-vram-mb` | `256` | ComfyUI 至少占用的专用显存才视为主要归属者。 |
| `--min-comfy-vram-share` | `10` | ComfyUI 显存需至少占**整卡总显存**的该百分比。 |
| `--min-comfy-ram-mb` | `256` | ComfyUI 至少占用的工作集内存才视为主要归属者。 |
| `--min-comfy-ram-share` | `20` | ComfyUI 内存需至少占**当前已用系统内存**的该百分比。 |
| `--idle-grace` | `2` | 最近一次看到忙碌后仍需保持空闲的秒数。 |
| `--cooldown` | `30` | 两次清理尝试之间的最短秒数。 |
| `--interval` | `2` | 循环轮询间隔秒数。 |
| `--verify-delay` | `1.5` | 清理成功后等待多久读回遥测。 |
| `--stop-file` | 无 | DSH 插件使用的协作式停止标记路径；文件出现后守护在当前周期退出。一般不手动指定。 |

示例：

```powershell
python vram_guard.py --dry-run --vram-threshold 85 --ram-threshold 85
python vram_guard.py --once --min-comfy-vram-mb 512 --cooldown 60
```

> **关于强制演示候选路径**：把阈值设得极低（例如 `--vram-threshold 1`）并减小最小归属门槛，可以让 dry-run 输出 `DRY_RUN would POST ...`。这只是在展示“假设高压时可以行动”，实际是否应该清理取决于你们的硬件、模型和工作流；真实运行时请使用经过验证的阈值。

## 它如何清理

安全清理仅调用 ComfyUI 自己的接口：

```http
POST http://127.0.0.1:8188/free
Content-Type: application/json

{"unload_models": true, "free_memory": true}
```

不会执行的操作：

- 不会 `taskkill` / `kill` ComfyUI 或任何 Python 进程；
- 不会遍历并终止占用显卡的其它程序；
- 不会调用 PowerShell 的激进工作集清空或终止所有 Python 的动作；
- 不会修改 `torch`、CUDA、驱动或已有工作流；
- 不会在 ComfyUI 报告忙碌或无法确认其空闲时发送 `/free`。

失败策略：清理请求抛错时记录 `CLEANUP_FAILED` 并武装冷却，之后继续观察；清理成功但读回未释放时记录 `CLEANUP_NO_EFFECT`，不反复轰炸 API。当前版本的降级是“告警 + 冷却”，**不会自动重启 ComfyUI**——重启属于更激进动作，留待明确的单独设计。

## 日志怎么看

日志写到标准输出，格式为 `日期 时间 等级 消息`：

| 事件 | 含义 |
|---|---|
| `START` | 启动模式、版本、阈值与轮询配置。 |
| `SAMPLE` | 一次采样：显存/内存百分比、ComfyUI 在线与队列状态、PID、归因到的专用显存与工作集。 |
| `DRY_RUN` | 假定压力下会 POST，但实际没有发送。 |
| `CLEANUP_SENT` | 真实 POST `/free` 已发送，带原因与归属细节。 |
| `CLEANUP_ACK` | ComfyUI 返回的 HTTP 确认。 |
| `CLEANUP_ABORT` | 发送前二次确认发现已不空闲，放弃清理。 |
| `CLEANUP_FAILED` | 请求失败，冷却已武装。 |
| `CLEANUP_RESULT` | 前后显存/内存与释放量。 |
| `CLEANUP_NO_EFFECT` | 清理后未见释放，可能压力来自外部归因或分配器未立即归还。 |
| `TELEMETRY_ERROR` | 遥测读取失败；单轮模式返回非零，循环模式下一轮重试。 |

## 测试

```powershell
python -m unittest discover -s tests -v
node --test tests/js/command.test.mjs tests/js/manager.test.mjs tests/js/api.test.mjs
```

当前版本有 **19 项 Python 单测 + 13 项 JS 单测**，全部零外部依赖、不调用真机 `/free`。Python 覆盖：

- 低于阈值不动作；VRAM 或 RAM 独立超阈值的归属判断；
- ComfyUI 忙碌、API 离线/超时、状态未知时绝不清理；
- 仅外部程序造成高压、或无法归因到 ComfyUI 时跳过；
- 清理后冷却、宽限期与最近忙碌后的等待；
- 真实清理路径会先二次确认队列再 POST，并读回验证释放量；
- dry-run 不调用 `free`、不写冷却状态；
- 清理失败仍武装冷却并记录日志；
- 发送前发现新任务启动则中止。
- `--stop-file` 不存在时不影响守护；停止标记出现后最多 0.25 秒内结束等待并退出。

JS 覆盖：

- `/vram` 全部子命令路由、未知子命令报错、manager 错误透传；
- 阈值校验与持久化；
- detached、无缓冲启动守护，重复 start 不产生第二个进程；
- stop 只写停止标记、不发 kill；未运行时 stop 无害；
- logs 有界尾部与参数校验。
- 看板 API 的只读 overview、操作 allowlist、参数校验、错误映射与 Node 请求体解析；
- 守护 SAMPLE 文本到仪表数值的解析，包括 `n/a` 遥测与 PID 列表。

GitHub Actions 在 Windows 上运行 Python 守护单测，见 [.github/workflows/tests.yml](.github/workflows/tests.yml)；13 项 JS 单测在本地通过 `node --test` 运行。

## 当前状态与边界

- ✅ **参考项目调研**：确认了三个参考项目中只有 ComfyUI-VRAM-Monitor 是真正的 ComfyUI 扩展；另外两个不是 ComfyUI 插件，因此没有把它们装进 ComfyUI。
- ✅ **独立守护逻辑**：`vram_guard.py` 已实现监测、PID 归因、忙时保护、原生清理、冷却、降级、日志与清理后读回验证。
- ✅ **单元测试**：19 项 Python + 13 项 JS 通过。
- ✅ **本机 dry-run**：默认阈值下成功采样；强制低阈值下成功打印 `would POST` 且没有发送请求；ComfyUI 进程保持存活。
- ⏳ **四类真实负载验证**：生成中显存飙升不打断、空闲后真实清理下降、持续 `running` 只等待、API 超时不死循环——需要在真实工作流上逐场景留存日志，尚未宣称全部通过。
- ✅ **DSH 插件界面与命令层**：已封装为 `dsh-limt-vram` 1.2.0 插件，提供侧栏/设置页 VRAM Guard 面板和 `/vram status|clean|threshold|start|stop|logs`；DSH 只做展示与控制，清理逻辑仍在独立 Python 守护中。

## 贡献

欢迎提交 Issue 与 Pull Request。请优先：

1. 附上实际运行环境（Windows 版本、GPU、驱动、ComfyUI 版本、CUDA/PyTorch 版本）与脱敏日志；
2. 为行为改动补充覆盖安全分支的单测；
3. 不要提交破坏“忙时绝不清理、不杀进程、不修改用户工作流”红线的大改动。

## 许可证

[MIT](LICENSE) © 2026 dsh-limt vram contributors
