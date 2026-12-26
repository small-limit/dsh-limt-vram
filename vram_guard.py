#!/usr/bin/env python3
"""dsh-limt vram (vram_guard.py) — zero-dependency ComfyUI VRAM/RAM guardian.

Design goals:
* Observe total GPU VRAM and system RAM with native tools only.
* Attribute VRAM/RAM to the ComfyUI listener PID instead of guessing.
* Never unload while ComfyUI reports a running or pending prompt.
* Never kill processes and never trim another process's working set.
* Only ask ComfyUI itself to unload/free memory when ComfyUI is idle and is
  itself a material owner of the resource that crossed the threshold.
* Verify the result by reading telemetry again after ``POST /free``.

The script is intentionally self-contained: it is both the standalone guardian
and the worker launched by the DSH plugin. No third-party Python package is
required.
"""

from __future__ import annotations

import argparse
import csv
import ctypes
import dataclasses
import io
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Mapping, Sequence

__version__ = "1.1.0"
__project__ = "dsh-limt vram"

MiB = 1024 * 1024
GiB = 1024 * MiB
_IS_WINDOWS = os.name == "nt"


class TelemetryError(RuntimeError):
    """A required hardware reading could not be obtained."""


class CleanupError(RuntimeError):
    """The ComfyUI native /free call failed."""


@dataclasses.dataclass(frozen=True)
class MemoryReading:
    gpu_used: int
    gpu_total: int
    ram_used: int
    ram_total: int


@dataclasses.dataclass
class ComfyStatus:
    online: bool
    busy: bool | None
    running: int = 0
    pending: int = 0
    error: str | None = None


@dataclasses.dataclass
class Snapshot:
    at: float
    memory: MemoryReading
    comfy: ComfyStatus
    comfy_pids: frozenset[int] = dataclasses.field(default_factory=frozenset)
    # None means attribution was unavailable, which is different from zero.
    comfy_gpu_bytes: int | None = None
    other_gpu_bytes: int | None = None
    comfy_ram_bytes: int | None = None

    @property
    def vram_pct(self) -> float:
        return _pct(self.memory.gpu_used, self.memory.gpu_total)

    @property
    def ram_pct(self) -> float:
        return _pct(self.memory.ram_used, self.memory.ram_total)


@dataclasses.dataclass(frozen=True)
class GuardConfig:
    comfy_url: str = "http://127.0.0.1:8188"
    gpu_index: int = 0
    vram_threshold_pct: float = 90.0
    ram_threshold_pct: float = 90.0
    # "Material owner" gates: a trivial idle ComfyUI baseline must not cause us
    # to unload it just because unrelated applications filled the GPU/RAM.
    min_comfy_vram_mb: float = 256.0
    min_comfy_gpu_share_pct: float = 10.0       # percent of total GPU VRAM
    min_comfy_ram_mb: float = 256.0
    min_comfy_ram_share_pct: float = 20.0       # percent of used system RAM
    interval_s: float = 2.0
    cooldown_s: float = 30.0
    idle_grace_s: float = 2.0
    api_timeout_s: float = 0.8
    free_timeout_s: float = 10.0
    tool_timeout_s: float = 8.0
    verify_delay_s: float = 1.5
    dry_run: bool = False


@dataclasses.dataclass(frozen=True)
class Decision:
    # none | skip | would_clean | clean
    action: str
    reasons: tuple[str, ...] = ()
    detail: str = ""


def _pct(used: int, total: int) -> float:
    return (100.0 * used / total) if total > 0 else 0.0


def _fmt_mib(value: int | None, signed: bool = False) -> str:
    if value is None:
        return "n/a"
    # Negative deltas naturally keep their minus sign; positive deltas stay plain.
    return f"{value / MiB:.0f}MiB"


def _max_cleanup_targets(memory: MemoryReading, config: GuardConfig) -> tuple[int, int]:
    """Return minimum ComfyUI bytes for VRAM and RAM to count as material."""
    min_gpu = max(
        config.min_comfy_vram_mb * MiB,
        memory.gpu_total * config.min_comfy_gpu_share_pct / 100.0,
    )
    min_ram = max(
        config.min_comfy_ram_mb * MiB,
        memory.ram_used * config.min_comfy_ram_share_pct / 100.0,
    )
    return int(min_gpu), int(min_ram)


def decide(
    snapshot: Snapshot,
    config: GuardConfig,
    last_busy_at: float | None = None,
    last_cleanup_at: float | None = None,
) -> Decision:
    """Pure safety policy: hardware pressure + ownership + idle -> action."""
    gpu_hot = snapshot.vram_pct >= config.vram_threshold_pct
    ram_hot = snapshot.ram_pct >= config.ram_threshold_pct
    if not gpu_hot and not ram_hot:
        return Decision("none", detail="below_thresholds")

    status = snapshot.comfy
    if not status.online or status.busy is None:
        return Decision("skip", detail="comfy_api_unavailable:cannot_confirm_idle")
    if status.busy:
        return Decision("skip", detail="busy_generation:cleanup_forbidden")
    if (
        last_busy_at is not None
        and config.idle_grace_s > 0
        and snapshot.at - last_busy_at < config.idle_grace_s
    ):
        return Decision("skip", detail="idle_grace:recent_comfy_activity")

    min_gpu, min_ram = _max_cleanup_targets(snapshot.memory, config)
    eligible: list[str] = []
    blocked: list[str] = []

    if gpu_hot:
        if snapshot.comfy_gpu_bytes is None:
            blocked.append("vram_attribution_unavailable")
        elif snapshot.comfy_gpu_bytes >= min_gpu:
            eligible.append("vram")
        else:
            blocked.append("external_vram_pressure")

    if ram_hot:
        if snapshot.comfy_ram_bytes is None:
            blocked.append("ram_attribution_unavailable")
        elif snapshot.comfy_ram_bytes >= min_ram:
            eligible.append("ram")
        else:
            blocked.append("external_ram_pressure")

    if not eligible:
        return Decision("skip", detail=",".join(blocked) or "no_attributable_pressure")

    detail = "eligible=" + ",".join(eligible)
    if blocked:
        detail += ";not_owned=" + ",".join(blocked)

    if (
        last_cleanup_at is not None
        and snapshot.at - last_cleanup_at < config.cooldown_s
    ):
        return Decision("skip", reasons=tuple(eligible), detail=detail + ";cooldown")

    return Decision(
        "would_clean" if config.dry_run else "clean",
        reasons=tuple(eligible),
        detail=detail,
    )


class ComfyAPI:
    """Minimal stock-ComfyUI client. Proxies are disabled for loopback calls."""

    def __init__(
        self,
        base_url: str,
        status_timeout: float = 0.8,
        free_timeout: float = 10.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.status_timeout = status_timeout
        self.free_timeout = free_timeout
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.queue_url = self.base_url + "/queue"
        self.free_url = self.base_url + "/free"

    def status(self) -> ComfyStatus:
        request = urllib.request.Request(
            self.queue_url,
            headers={"Accept": "application/json", "User-Agent": f"vram-guard/{__version__}"},
            method="GET",
        )
        try:
            with self._opener.open(request, timeout=self.status_timeout) as response:
                raw = response.read(2 * MiB)
            data = json.loads(raw.decode("utf-8"))
            running = data.get("queue_running")
            pending = data.get("queue_pending")
            if not isinstance(running, list) or not isinstance(pending, list):
                raise ValueError("response lacks queue_running/queue_pending lists")
            return ComfyStatus(
                online=True,
                busy=bool(running or pending),
                running=len(running),
                pending=len(pending),
            )
        except Exception as exc:  # unreachable, timeout, malformed JSON, etc.
            return ComfyStatus(
                online=False,
                busy=None,
                error=f"{type(exc).__name__}: {exc}",
            )

    def free(self) -> str:
        payload = json.dumps({"unload_models": True, "free_memory": True}).encode("utf-8")
        request = urllib.request.Request(
            self.free_url,
            data=payload,
            headers={
                "Accept": "application/json",
                "Content-Type": "application/json",
                "User-Agent": f"vram-guard/{__version__}",
            },
            method="POST",
        )
        try:
            with self._opener.open(request, timeout=self.free_timeout) as response:
                code = int(response.status)
                body = response.read(2048).decode("utf-8", "replace").strip()
            if not 200 <= code < 300:
                raise CleanupError(f"HTTP {code}: {body[:200]}")
            return f"HTTP {code}" + (f" body={body[:200]}" if body else "")
        except CleanupError:
            raise
        except Exception as exc:
            raise CleanupError(f"{type(exc).__name__}: {exc}") from exc


def _run_command(command: Sequence[str], timeout: float) -> str:
    kwargs: dict[str, Any] = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "timeout": timeout,
    }
    if _IS_WINDOWS:
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        completed = subprocess.run(list(command), check=False, **kwargs)
    except FileNotFoundError as exc:
        raise TelemetryError(f"{command[0]} not found") from exc
    except subprocess.TimeoutExpired as exc:
        raise TelemetryError(f"{command[0]} timed out after {timeout:.1f}s") from exc
    except OSError as exc:
        raise TelemetryError(f"{command[0]} could not start: {exc}") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        raise TelemetryError(
            f"{command[0]} exited {completed.returncode}: {detail[:240]}"
        )
    return completed.stdout or ""


def read_gpu_memory(gpu_index: int, timeout: float) -> tuple[int, int]:
    """Return (used_bytes, total_bytes) from nvidia-smi."""
    output = _run_command(
        [
            "nvidia-smi",
            "-i",
            str(gpu_index),
            "--query-gpu=memory.used,memory.total",
            "--format=csv,noheader,nounits",
        ],
        timeout,
    )
    for line in output.splitlines():
        fields = [part.strip() for part in line.split(",")]
        if len(fields) < 2:
            continue
        try:
            used_mib = float(fields[0])
            total_mib = float(fields[1])
        except ValueError:
            continue
        if total_mib <= 0:
            continue
        return int(round(used_mib * MiB)), int(round(total_mib * MiB))
    raise TelemetryError(f"nvidia-smi returned no numeric memory row: {output[:120]!r}")


def _read_ram_windows() -> tuple[int, int]:
    from ctypes import wintypes

    class MemoryStatusEx(ctypes.Structure):
        _fields_ = [
            ("dwLength", wintypes.DWORD),
            ("dwMemoryLoad", wintypes.DWORD),
            ("ullTotalPhys", ctypes.c_ulonglong),
            ("ullAvailPhys", ctypes.c_ulonglong),
            ("ullTotalPageFile", ctypes.c_ulonglong),
            ("ullAvailPageFile", ctypes.c_ulonglong),
            ("ullTotalVirtual", ctypes.c_ulonglong),
            ("ullAvailVirtual", ctypes.c_ulonglong),
            ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
        ]

    status = MemoryStatusEx()
    status.dwLength = ctypes.sizeof(MemoryStatusEx)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise TelemetryError(f"GlobalMemoryStatusEx failed: {ctypes.get_last_error()}")
    total = int(status.ullTotalPhys)
    available = int(status.ullAvailPhys)
    return total - available, total


def read_ram_memory() -> tuple[int, int]:
    """Return (used_bytes, total_bytes) using stdlib/system facilities."""
    if _IS_WINDOWS:
        return _read_ram_windows()
    try:
        import psutil  # type: ignore[import-not-found]

        memory = psutil.virtual_memory()
        return int(memory.used), int(memory.total)
    except ImportError:
        pass
    try:
        values: dict[str, int] = {}
        with open("/proc/meminfo", "r", encoding="utf-8") as handle:
            for line in handle:
                key, _, rest = line.partition(":")
                fields = rest.split()
                if fields and fields[0].isdigit():
                    values[key] = int(fields[0]) * 1024
        total = values["MemTotal"]
        available = values.get("MemAvailable", values.get("MemFree", 0))
        return total - available, total
    except (OSError, KeyError, ValueError) as exc:
        raise TelemetryError(f"unsupported system RAM telemetry: {exc}") from exc


def _parse_listening_pids(text: str, port: int) -> set[int]:
    pids: set[int] = set()
    for line in text.splitlines():
        parts = line.split()
        if len(parts) < 5 or parts[0].upper() != "TCP":
            continue
        local, foreign, state = parts[1], parts[2], parts[3].upper()
        try:
            local_port = int(local.rsplit(":", 1)[1])
        except (IndexError, ValueError):
            continue
        if local_port != port:
            continue
        foreign_port_zero = foreign.rsplit(":", 1)[-1] == "0"
        if state != "LISTENING" and not foreign_port_zero:
            continue
        try:
            pid = int(parts[4])
        except ValueError:
            continue
        if pid > 0:
            pids.add(pid)
    return pids


def _parse_gpu_process_rows(rows: Any) -> dict[int, int]:
    if isinstance(rows, Mapping):
        rows = [rows]
    result: dict[int, int] = {}
    if not isinstance(rows, list):
        return result
    for row in rows:
        if not isinstance(row, Mapping):
            continue
        match = re.search(r"pid_(\d+)_", str(row.get("name", "")), re.IGNORECASE)
        if not match:
            continue
        try:
            value = int(row.get("bytes", 0) or 0)
        except (TypeError, ValueError):
            continue
        if value > 0:
            pid = int(match.group(1))
            result[pid] = result.get(pid, 0) + value
    return result


class Collector:
    """Gather raw readings and attribute the relevant resources to ComfyUI."""

    _PS_GPU_MEMORY = (
        "$ProgressPreference='SilentlyContinue';"
        "$r=@(Get-CimInstance -ClassName "
        "Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory "
        "-ErrorAction SilentlyContinue | "
        "Where-Object { $_.DedicatedUsage -gt 0 } | "
        "ForEach-Object { [pscustomobject]@{ name=[string]$_.Name; "
        "bytes=[int64]$_.DedicatedUsage } });"
        "if($r.Count -eq 0){'[]'}else{$r | ConvertTo-Json -Compress}"
    )

    def __init__(self, api: ComfyAPI, config: GuardConfig) -> None:
        self.api = api
        self.config = config

    def read_memory(self) -> MemoryReading:
        gpu_used, gpu_total = read_gpu_memory(
            self.config.gpu_index, self.config.tool_timeout_s
        )
        ram_used, ram_total = read_ram_memory()
        return MemoryReading(gpu_used, gpu_total, ram_used, ram_total)

    def _listening_pids(self, port: int) -> set[int]:
        if _IS_WINDOWS:
            try:
                output = _run_command(
                    ["netstat.exe", "-ano", "-p", "TCP"],
                    self.config.tool_timeout_s,
                )
            except TelemetryError:
                return set()
            return _parse_listening_pids(output, port)
        try:
            import psutil  # type: ignore[import-not-found]

            return {
                int(item.pid)
                for item in psutil.net_connections(kind="tcp")
                if item.status == psutil.CONN_LISTEN
                and item.laddr
                and int(item.laddr.port) == port
                and item.pid
            }
        except Exception:
            return set()

    def _gpu_process_map(self) -> dict[int, int] | None:
        """Return dedicated GPU bytes by PID, or None if attribution failed."""
        if _IS_WINDOWS:
            powershell = shutil.which("powershell.exe") or shutil.which("pwsh")
            if not powershell:
                return None
            try:
                output = _run_command(
                    [
                        powershell,
                        "-NoLogo",
                        "-NoProfile",
                        "-NonInteractive",
                        "-Command",
                        self._PS_GPU_MEMORY,
                    ],
                    self.config.tool_timeout_s,
                )
            except TelemetryError:
                return None
            text = output.strip()
            if not text:
                return None
            try:
                return _parse_gpu_process_rows(json.loads(text))
            except (ValueError, TypeError):
                return None

        # Linux nvidia-smi normally reports numeric compute-process memory.
        try:
            output = _run_command(
                [
                    "nvidia-smi",
                    "--query-compute-apps=pid,used_gpu_memory",
                    "--format=csv,noheader,nounits",
                ],
                self.config.tool_timeout_s,
            )
        except TelemetryError:
            return None
        result: dict[int, int] = {}
        for line in output.splitlines():
            fields = [field.strip() for field in line.split(",")]
            if len(fields) < 2:
                continue
            try:
                pid = int(fields[0])
                mib = float(fields[1])
            except ValueError:
                continue
            result[pid] = result.get(pid, 0) + int(mib * MiB)
        return result

    def _process_rss(self, pid: int) -> int | None:
        """Working-set bytes for one PID, or None when unavailable."""
        if _IS_WINDOWS:
            try:
                output = _run_command(
                    [
                        "tasklist.exe",
                        "/FI",
                        f"PID eq {pid}",
                        "/FO",
                        "CSV",
                        "/NH",
                    ],
                    self.config.tool_timeout_s,
                )
            except TelemetryError:
                return None
            for row in csv.reader(io.StringIO(output)):
                if len(row) < 5 or row[1].strip() != str(pid):
                    continue
                match = re.search(r"([0-9][0-9.,\s]*)\s*KB?\s*$", row[4], re.IGNORECASE)
                if not match:
                    return None
                digits = re.sub(r"\D", "", match.group(1))
                return int(digits) * 1024 if digits else None
            return None
        try:
            with open(f"/proc/{pid}/status", "r", encoding="utf-8") as handle:
                for line in handle:
                    if line.startswith("VmRSS:"):
                        return int(line.split()[1]) * 1024
        except (OSError, ValueError, IndexError):
            return None
        return None

    def collect(self) -> Snapshot:
        memory = self.read_memory()
        status = self.api.status()
        pids: set[int] = set()
        if status.online:
            port = urllib.parse.urlparse(self.config.comfy_url).port or 8188
            pids = self._listening_pids(port)

        comfy_gpu: int | None = None
        other_gpu: int | None = None
        comfy_ram: int | None = None
        if pids:
            gpu_map = self._gpu_process_map()
            if gpu_map is not None:
                comfy_gpu = sum(gpu_map.get(pid, 0) for pid in pids)
                other_gpu = sum(
                    value for pid, value in gpu_map.items() if pid not in pids
                )
            rss_values = [self._process_rss(pid) for pid in pids]
            if rss_values and all(value is not None for value in rss_values):
                comfy_ram = sum(value for value in rss_values if value is not None)

        return Snapshot(
            at=time.monotonic(),
            memory=memory,
            comfy=status,
            comfy_pids=frozenset(pids),
            comfy_gpu_bytes=comfy_gpu,
            other_gpu_bytes=other_gpu,
            comfy_ram_bytes=comfy_ram,
        )


class Guard:
    """Stateful coordinator around the pure policy in :func:`decide`."""

    def __init__(
        self,
        config: GuardConfig,
        collector: Any,
        api: Any,
        logger: logging.Logger,
        clock: Callable[[], float] = time.monotonic,
        sleeper: Callable[[float], None] = time.sleep,
    ) -> None:
        self.config = config
        self.collector = collector
        self.api = api
        self.logger = logger
        self.clock = clock
        self.sleeper = sleeper
        self._last_busy_at: float | None = None
        self._last_cleanup_at: float | None = None

    def _log_snapshot(self, snapshot: Snapshot) -> None:
        memory = snapshot.memory
        status = snapshot.comfy
        if status.online:
            queue = "busy" if status.busy else "idle"
        else:
            queue = "unreachable"
        self.logger.info(
            "SAMPLE vram=%s/%s (%.1f%%) ram=%s/%s (%.1f%%) "
            "comfy=%s running=%d pending=%d pids=%s comfy_vram=%s "
            "other_gpu=%s comfy_rss=%s",
            _fmt_mib(memory.gpu_used),
            _fmt_mib(memory.gpu_total),
            snapshot.vram_pct,
            _fmt_mib(memory.ram_used),
            _fmt_mib(memory.ram_total),
            snapshot.ram_pct,
            queue,
            status.running,
            status.pending,
            ",".join(str(pid) for pid in sorted(snapshot.comfy_pids)) or "none",
            _fmt_mib(snapshot.comfy_gpu_bytes),
            _fmt_mib(snapshot.other_gpu_bytes),
            _fmt_mib(snapshot.comfy_ram_bytes),
        )
        if not status.online and status.error:
            self.logger.debug("COMFY_API_DETAIL %s", status.error)

    def run_cycle(self) -> Decision:
        snapshot = self.collector.collect()
        self._log_snapshot(snapshot)
        if snapshot.comfy.online and snapshot.comfy.busy:
            self._last_busy_at = snapshot.at

        decision = decide(
            snapshot,
            self.config,
            last_busy_at=self._last_busy_at,
            last_cleanup_at=self._last_cleanup_at,
        )
        if decision.action == "none":
            self.logger.debug("GUARD_OK below thresholds")
        elif decision.action == "skip":
            self.logger.warning(
                "GUARD_ALERT action=skip detail=%s vram=%.1f%% ram=%.1f%%",
                decision.detail,
                snapshot.vram_pct,
                snapshot.ram_pct,
            )
        elif decision.action == "would_clean":
            self.logger.warning(
                "DRY_RUN would POST %s with unload_models=true,free_memory=true "
                "reasons=%s detail=%s (no request sent)",
                self.config.comfy_url.rstrip("/") + "/free",
                ",".join(decision.reasons),
                decision.detail,
            )
        elif decision.action == "clean":
            self._cleanup(decision, snapshot)
        return decision

    def _cleanup(self, decision: Decision, snapshot: Snapshot) -> None:
        # Mandatory race guard: a prompt may have arrived after the sample.
        try:
            preflight = self.api.status()
        except Exception as exc:
            preflight = ComfyStatus(
                online=False,
                busy=None,
                error=f"{type(exc).__name__}: {exc}",
            )
        if not preflight.online or preflight.busy is not False:
            if preflight.online and preflight.busy:
                self._last_busy_at = self.clock()
            self.logger.warning(
                "CLEANUP_ABORT comfy_not_confirmed_idle online=%s busy=%s error=%s",
                preflight.online,
                preflight.busy,
                preflight.error or "none",
            )
            return

        self._last_cleanup_at = self.clock()
        self.logger.warning(
            "CLEANUP_SENT endpoint=POST %s payload={\"unload_models\":true,"
            "\"free_memory\":true} reasons=%s detail=%s",
            self.config.comfy_url.rstrip("/") + "/free",
            ",".join(decision.reasons),
            decision.detail,
        )
        try:
            acknowledgement = self.api.free()
        except Exception as exc:
            self.logger.error(
                "CLEANUP_FAILED reason=%s cooldown_armed=true", exc
            )
            return
        self.logger.info("CLEANUP_ACK %s", acknowledgement)

        if self.config.verify_delay_s > 0:
            self.sleeper(self.config.verify_delay_s)
        try:
            after = self.collector.read_memory()
        except Exception as exc:
            self.logger.error("CLEANUP_VERIFY_FAILED reason=%s", exc)
            return

        before = snapshot.memory
        freed_gpu = before.gpu_used - after.gpu_used
        freed_ram = before.ram_used - after.ram_used
        self.logger.info(
            "CLEANUP_RESULT vram=%s->%s freed_vram=%s ram=%s->%s freed_ram=%s",
            _fmt_mib(before.gpu_used),
            _fmt_mib(after.gpu_used),
            _fmt_mib(freed_gpu, signed=True),
            _fmt_mib(before.ram_used),
            _fmt_mib(after.ram_used),
            _fmt_mib(freed_ram, signed=True),
        )
        if freed_gpu <= 0 and freed_ram <= 0:
            self.logger.warning(
                "CLEANUP_NO_EFFECT pressure may be external model reload or "
                "allocator not returning memory immediately; cooldown active"
            )


def _positive(value: str) -> float:
    number = float(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be > 0")
    return number


def _nonnegative(value: str) -> float:
    number = float(value)
    if number < 0:
        raise argparse.ArgumentTypeError("must be >= 0")
    return number


def _percentage(value: str) -> float:
    number = float(value)
    if not 0 < number <= 100:
        raise argparse.ArgumentTypeError("must be in (0, 100]")
    return number


def stop_requested(stop_file: str | os.PathLike[str] | None) -> bool:
    """Return True when the launcher has placed its cooperative stop marker."""
    return bool(stop_file) and os.path.isfile(stop_file)


def wait_or_stop(
    stop_file: str | os.PathLike[str] | None,
    duration_s: float,
    *,
    sleeper: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> bool:
    """Wait for one interval in short slices, noticing a stop request promptly."""
    deadline = clock() + max(0.0, duration_s)
    while True:
        if stop_requested(stop_file):
            return True
        remaining = deadline - clock()
        if remaining <= 0:
            return False
        sleeper(min(0.25, remaining))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "dsh-limt vram — safe zero-dependency ComfyUI VRAM/RAM guard. "
            "Without --dry-run the guard runs continuously and may call "
            "ComfyUI's native POST /free only when ComfyUI is idle and owns a "
            "material share of the pressure."
        ),
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"{__project__} {__version__} ({'%(prog)s'})",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="one snapshot; print proposed cleanup; never POST /free",
    )
    parser.add_argument("--once", action="store_true", help="run one real cycle and exit")
    parser.add_argument("--comfy-url", default="http://127.0.0.1:8188")
    parser.add_argument("--gpu-index", type=int, default=0)
    parser.add_argument("--vram-threshold", type=_percentage, default=90.0)
    parser.add_argument("--ram-threshold", type=_percentage, default=90.0)
    parser.add_argument("--interval", type=_positive, default=2.0)
    parser.add_argument("--cooldown", type=_nonnegative, default=30.0)
    parser.add_argument("--idle-grace", type=_nonnegative, default=2.0)
    parser.add_argument("--verify-delay", type=_nonnegative, default=1.5)
    parser.add_argument(
        "--stop-file",
        default=None,
        help="optional cooperative shutdown marker used by the DSH plugin",
    )
    parser.add_argument("--min-comfy-vram-mb", type=_nonnegative, default=256.0)
    parser.add_argument("--min-comfy-vram-share", type=_percentage, default=10.0)
    parser.add_argument("--min-comfy-ram-mb", type=_nonnegative, default=256.0)
    parser.add_argument("--min-comfy-ram-share", type=_percentage, default=20.0)
    return parser


def config_from_args(args: argparse.Namespace) -> GuardConfig:
    return GuardConfig(
        comfy_url=args.comfy_url.rstrip("/"),
        gpu_index=args.gpu_index,
        vram_threshold_pct=args.vram_threshold,
        ram_threshold_pct=args.ram_threshold,
        min_comfy_vram_mb=args.min_comfy_vram_mb,
        min_comfy_gpu_share_pct=args.min_comfy_vram_share,
        min_comfy_ram_mb=args.min_comfy_ram_mb,
        min_comfy_ram_share_pct=args.min_comfy_ram_share,
        interval_s=args.interval,
        cooldown_s=args.cooldown,
        idle_grace_s=args.idle_grace,
        verify_delay_s=args.verify_delay,
        dry_run=args.dry_run,
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not args.comfy_url.startswith(("http://", "https://")):
        parser.error("--comfy-url must start with http:// or https://")
    if args.gpu_index < 0:
        parser.error("--gpu-index must be >= 0")
    config = config_from_args(args)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
        stream=sys.stdout,
    )
    logger = logging.getLogger("vram_guard")
    one_shot = config.dry_run or args.once
    logger.info(
        "START version=%s mode=%s url=%s gpu_index=%d "
        "thresholds_vram=%.1f%% thresholds_ram=%.1f%% interval=%.1fs "
        "cooldown=%.1fs idle_grace=%.1fs",
        __version__,
        "dry-run-once" if config.dry_run else ("real-once" if args.once else "real-loop"),
        config.comfy_url,
        config.gpu_index,
        config.vram_threshold_pct,
        config.ram_threshold_pct,
        config.interval_s,
        config.cooldown_s,
        config.idle_grace_s,
    )

    api = ComfyAPI(config.comfy_url, config.api_timeout_s, config.free_timeout_s)
    collector = Collector(api, config)
    guard = Guard(config, collector, api, logger)

    while True:
        if stop_requested(args.stop_file):
            logger.info("STOPPED cooperative stop marker")
            return 0
        try:
            guard.run_cycle()
        except TelemetryError as exc:
            logger.error("TELEMETRY_ERROR %s", exc)
            if one_shot:
                return 2
        except KeyboardInterrupt:
            logger.info("STOPPED by KeyboardInterrupt")
            return 0
        if one_shot:
            return 0
        try:
            if wait_or_stop(args.stop_file, config.interval_s):
                logger.info("STOPPED cooperative stop marker")
                return 0
        except KeyboardInterrupt:
            logger.info("STOPPED by KeyboardInterrupt")
            return 0


if __name__ == "__main__":
    raise SystemExit(main())
