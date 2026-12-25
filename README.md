# dsh-limt vram

> 保守、可审计、零第三方依赖的 ComfyUI 显存 / 内存守护程序。

`dsh-limt vram` 持续观察整卡显存与系统物理内存，只把**归属于 ComfyUI 的资源压力**视为可清理对象；在确认 ComfyUI 确实空闲后，优先调用它自己的原生 `POST /free` 安全卸载模型、释放缓存，并读回内存变化验证效果。它不执行 `kill`，不修剪其他进程的工作集，也不改动 PyTorch、CUDA、驱动或工作流。

> **项目阶段：v1.0.0 — 独立守护脚本。** 当前版本可以用 `python vram_guard.py` 直接运行；用于 DeepSeek Harness 的 DSH 插件命令层（`/vram ...`）尚未实现。真实显存清理的四场景实战验收仍需在具体工作负载上完成，详见[当前状态](#当前状态与边界)。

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

> 其它平台存在代码路径，但 v1.0.0 的实机验证范围仅为 Windows / NVIDIA。贡献其它平台的验证记录非常欢迎。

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

失败策略：清理请求抛错时记录 `CLEANUP_FAILED` 并武装冷却，之后继续观察；清理成功但读回未释放时记录 `CLEANUP_NO_EFFECT`，不反复轰炸 API。v1.0.0 的降级是“告警 + 冷却”，**不会自动重启 ComfyUI**——重启属于更激进动作，留待明确的单独设计。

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
```

当前版本有 **17 项单测**，全部零外部依赖、不调用真机 `/free`，覆盖：

- 低于阈值不动作；VRAM 或 RAM 独立超阈值的归属判断；
- ComfyUI 忙碌、API 离线/超时、状态未知时绝不清理；
- 仅外部程序造成高压、或无法归因到 ComfyUI 时跳过；
- 清理后冷却、宽限期与最近忙碌后的等待；
- 真实清理路径会先二次确认队列再 POST，并读回验证释放量；
- dry-run 不调用 `free`、不写冷却状态；
- 清理失败仍武装冷却并记录日志；
- 发送前发现新任务启动则中止。

GitHub Actions 在 Windows 上运行同一套测试，见 [.github/workflows/tests.yml](.github/workflows/tests.yml)。

## 当前状态与边界

- ✅ **参考项目调研**：确认了三个参考项目中只有 ComfyUI-VRAM-Monitor 是真正的 ComfyUI 扩展；另外两个不是 ComfyUI 插件，因此没有把它们装进 ComfyUI。
- ✅ **独立守护逻辑**：`vram_guard.py` 已实现监测、PID 归因、忙时保护、原生清理、冷却、降级、日志与清理后读回验证。
- ✅ **单元测试**：17 项通过。
- ✅ **本机 dry-run**：默认阈值下成功采样；强制低阈值下成功打印 `would POST` 且没有发送请求；ComfyUI 进程保持存活。
- ⏳ **四类真实负载验证**：生成中显存飙升不打断、空闲后真实清理下降、持续 `running` 只等待、API 超时不死循环——需要在真实工作流上逐场景留存日志，尚未宣称全部通过。
- ⏳ **DSH 插件命令层**：后续再封装为 DSH 插件，提供 `/vram status|clean|threshold|start|stop|logs` 等命令；DSH 只做命令与状态展示，清理逻辑仍在本脚本/服务中，DSH 重启不影响 ComfyUI。

## 贡献

欢迎提交 Issue 与 Pull Request。请优先：

1. 附上实际运行环境（Windows 版本、GPU、驱动、ComfyUI 版本、CUDA/PyTorch 版本）与脱敏日志；
2. 为行为改动补充覆盖安全分支的单测；
3. 不要提交破坏“忙时绝不清理、不杀进程、不修改用户工作流”红线的大改动。

## 许可证

[MIT](LICENSE) © 2026 dsh-limt vram contributors

