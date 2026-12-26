"""TDD tests for the standalone, zero-dependency VRAM/RAM guardian."""

from __future__ import annotations

import dataclasses
import logging
import unittest

import vram_guard as vg


MiB = 1024 * 1024
GiB = 1024 * MiB


def make_snapshot(
    *,
    at: float = 100.0,
    gpu_used: int = 11 * GiB,
    gpu_total: int = 12 * GiB,
    ram_used: int = 20 * GiB,
    ram_total: int = 32 * GiB,
    online: bool = True,
    busy: bool | None = False,
    pids: frozenset[int] = frozenset({4321}),
    comfy_gpu: int | None = 9 * GiB,
    other_gpu: int | None = 2 * GiB,
    comfy_ram: int | None = 4 * GiB,
) -> vg.Snapshot:
    return vg.Snapshot(
        at=at,
        memory=vg.MemoryReading(
            gpu_used=gpu_used,
            gpu_total=gpu_total,
            ram_used=ram_used,
            ram_total=ram_total,
        ),
        comfy=vg.ComfyStatus(
            online=online,
            busy=busy,
            running=1 if busy else 0,
            pending=0,
            error=None if online else "connection refused",
        ),
        comfy_pids=pids,
        comfy_gpu_bytes=comfy_gpu,
        other_gpu_bytes=other_gpu,
        comfy_ram_bytes=comfy_ram,
    )


class FakeCollector:
    def __init__(self, snapshot: vg.Snapshot, after_memory: vg.MemoryReading | None = None):
        self.snapshot = snapshot
        self.api: FakeAPI | None = None
        self.after_memory = after_memory or vg.MemoryReading(
            gpu_used=2 * GiB,
            gpu_total=snapshot.memory.gpu_total,
            ram_used=20 * GiB,
            ram_total=snapshot.memory.ram_total,
        )
        self.read_memory_calls = 0

    def collect(self) -> vg.Snapshot:
        if self.api is not None:
            self.snapshot.comfy = self.api.status()
        return self.snapshot

    def read_memory(self) -> vg.MemoryReading:
        self.read_memory_calls += 1
        return self.after_memory


class FakeAPI:
    def __init__(self, statuses: list[vg.ComfyStatus] | None = None, free_error: Exception | None = None):
        self.statuses = list(
            statuses
            or [vg.ComfyStatus(online=True, busy=False, running=0, pending=0)]
        )
        self.free_error = free_error
        self.status_calls = 0
        self.free_calls = 0

    def status(self) -> vg.ComfyStatus:
        index = min(self.status_calls, len(self.statuses) - 1)
        self.status_calls += 1
        return self.statuses[index]

    def free(self) -> str:
        self.free_calls += 1
        if self.free_error is not None:
            raise self.free_error
        return "HTTP 200"


class DecideTests(unittest.TestCase):
    def setUp(self) -> None:
        self.cfg = vg.GuardConfig()

    def test_below_thresholds_is_noop_even_if_comfy_offline(self) -> None:
        snap = make_snapshot(
            gpu_used=4 * GiB,
            ram_used=8 * GiB,
            online=False,
            busy=None,
        )
        decision = vg.decide(snap, self.cfg)
        self.assertEqual(decision.action, "none")

    def test_busy_generation_forbids_cleanup_even_above_threshold(self) -> None:
        snap = make_snapshot(busy=True)
        decision = vg.decide(snap, self.cfg)
        self.assertEqual(decision.action, "skip")
        self.assertIn("busy_generation", decision.detail)

    def test_offline_or_unknown_queue_state_is_conservative(self) -> None:
        for status in (
            vg.ComfyStatus(online=False, busy=None, running=0, pending=0, error="timeout"),
            vg.ComfyStatus(online=True, busy=None, running=0, pending=0),
        ):
            with self.subTest(status=status):
                snap = make_snapshot()
                snap.comfy = status
                decision = vg.decide(snap, self.cfg)
                self.assertEqual(decision.action, "skip")
                self.assertIn("comfy_api_unavailable", decision.detail)

    def test_idle_grace_waits_after_last_busy_tick(self) -> None:
        snap = make_snapshot(at=100.0)
        decision = vg.decide(snap, self.cfg, last_busy_at=99.0)
        self.assertEqual(decision.action, "skip")
        self.assertIn("idle_grace", decision.detail)

    def test_idle_after_grace_with_comfy_gpu_pressure_is_eligible(self) -> None:
        snap = make_snapshot(at=100.0)
        decision = vg.decide(snap, self.cfg, last_busy_at=90.0)
        self.assertEqual(decision.action, "clean")
        self.assertEqual(decision.reasons, ("vram",))

    def test_comfy_gpu_must_be_material_not_just_baseline_process(self) -> None:
        snap = make_snapshot(gpu_used=11 * GiB, comfy_gpu=500 * MiB, other_gpu=10 * GiB)
        decision = vg.decide(snap, self.cfg)
        self.assertEqual(decision.action, "skip")
        self.assertIn("external_vram_pressure", decision.detail)

    def test_unknown_gpu_attribution_never_cleans_blindly(self) -> None:
        snap = make_snapshot(comfy_gpu=None, other_gpu=None)
        decision = vg.decide(snap, self.cfg)
        self.assertEqual(decision.action, "skip")
        self.assertIn("vram_attribution_unavailable", decision.detail)

    def test_comfy_ram_pressure_alone_is_eligible_and_dry_run_plans_only(self) -> None:
        snap = make_snapshot(gpu_used=4 * GiB, ram_used=30 * GiB, comfy_ram=10 * GiB)
        cfg = dataclasses.replace(self.cfg, dry_run=True)
        decision = vg.decide(snap, cfg)
        self.assertEqual(decision.action, "would_clean")
        self.assertEqual(decision.reasons, ("ram",))

    def test_external_ram_pressure_is_not_treated_as_comfy_memory(self) -> None:
        snap = make_snapshot(gpu_used=4 * GiB, ram_used=30 * GiB, comfy_ram=512 * MiB)
        decision = vg.decide(snap, self.cfg)
        self.assertEqual(decision.action, "skip")
        self.assertIn("external_ram_pressure", decision.detail)

    def test_unknown_ram_attribution_never_cleans_blindly(self) -> None:
        snap = make_snapshot(gpu_used=4 * GiB, ram_used=30 * GiB, comfy_ram=None)
        decision = vg.decide(snap, self.cfg)
        self.assertEqual(decision.action, "skip")
        self.assertIn("ram_attribution_unavailable", decision.detail)

    def test_mixed_external_vram_and_owned_ram_cleans_for_ram_only(self) -> None:
        snap = make_snapshot(
            gpu_used=11 * GiB,
            ram_used=30 * GiB,
            comfy_gpu=500 * MiB,
            other_gpu=10 * GiB,
            comfy_ram=10 * GiB,
        )
        decision = vg.decide(snap, self.cfg)
        self.assertEqual(decision.action, "clean")
        self.assertEqual(decision.reasons, ("ram",))
        self.assertIn("external_vram_pressure", decision.detail)

    def test_cooldown_blocks_repeated_cleanup(self) -> None:
        snap = make_snapshot(at=100.0)
        decision = vg.decide(snap, self.cfg, last_cleanup_at=90.0)
        self.assertEqual(decision.action, "skip")
        self.assertIn("cooldown", decision.detail)


class GuardFlowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.cfg = vg.GuardConfig()
        self.logger = logging.getLogger("vram_guard.tests")
        self.logger.handlers.clear()
        self.logger.addHandler(logging.NullHandler())
        self.logger.propagate = False

    def test_real_cleanup_posts_free_and_reads_back_freed_memory(self) -> None:
        snap = make_snapshot()
        collector = FakeCollector(snap)
        api = FakeAPI()
        collector.api = api
        sleeps: list[float] = []
        guard = vg.Guard(
            self.cfg,
            collector,
            api,
            self.logger,
            clock=lambda: 500.0,
            sleeper=sleeps.append,
        )
        with self.assertLogs("vram_guard.tests", level="INFO") as captured:
            decision = guard.run_cycle()
        self.assertEqual(decision.action, "clean")
        self.assertEqual(api.free_calls, 1)
        self.assertEqual(api.status_calls, 2)  # sample + mandatory pre-POST recheck
        self.assertEqual(collector.read_memory_calls, 1)
        self.assertEqual(sleeps, [self.cfg.verify_delay_s])
        self.assertEqual(guard._last_cleanup_at, 500.0)
        text = "\n".join(captured.output)
        self.assertIn("CLEANUP_SENT", text)
        self.assertIn("CLEANUP_RESULT", text)
        self.assertIn("freed_vram=9216MiB", text)

    def test_dry_run_never_calls_free_or_starts_cooldown(self) -> None:
        snap = make_snapshot()
        cfg = dataclasses.replace(self.cfg, dry_run=True)
        collector = FakeCollector(snap)
        api = FakeAPI()
        collector.api = api
        guard = vg.Guard(cfg, collector, api, self.logger, clock=lambda: 500.0)
        with self.assertLogs("vram_guard.tests", level="INFO") as captured:
            decision = guard.run_cycle()
        self.assertEqual(decision.action, "would_clean")
        self.assertEqual(api.free_calls, 0)
        self.assertEqual(api.status_calls, 1)
        self.assertEqual(collector.read_memory_calls, 0)
        self.assertIsNone(guard._last_cleanup_at)
        self.assertIn("DRY_RUN", "\n".join(captured.output))

    def test_pre_post_queue_recheck_aborts_if_generation_started(self) -> None:
        snap = make_snapshot()
        api = FakeAPI(
            statuses=[
                vg.ComfyStatus(online=True, busy=False, running=0, pending=0),
                vg.ComfyStatus(online=True, busy=True, running=1, pending=0),
            ]
        )
        collector = FakeCollector(snap)
        collector.api = api
        guard = vg.Guard(self.cfg, collector, api, self.logger, clock=lambda: 500.0)
        with self.assertLogs("vram_guard.tests", level="INFO") as captured:
            guard.run_cycle()
        self.assertEqual(api.free_calls, 0)
        self.assertEqual(api.status_calls, 2)
        self.assertEqual(collector.read_memory_calls, 0)
        self.assertIn("CLEANUP_ABORT", "\n".join(captured.output))

    def test_post_failure_is_logged_and_still_arms_cooldown(self) -> None:
        snap = make_snapshot()
        collector = FakeCollector(snap)
        api = FakeAPI(free_error=RuntimeError("HTTP 500"))
        collector.api = api
        guard = vg.Guard(
            self.cfg,
            collector,
            api,
            self.logger,
            clock=lambda: 500.0,
            sleeper=lambda _: None,
        )
        with self.assertLogs("vram_guard.tests", level="INFO") as captured:
            guard.run_cycle()
        self.assertEqual(api.free_calls, 1)
        self.assertEqual(collector.read_memory_calls, 0)
        self.assertEqual(guard._last_cleanup_at, 500.0)
        self.assertIn("CLEANUP_FAILED", "\n".join(captured.output))

    def test_busy_tick_updates_last_busy_and_grace_blocks_next_idle_tick(self) -> None:
        now = [100.0]
        busy_snap = make_snapshot(at=100.0, busy=True)
        collector = FakeCollector(busy_snap)
        api = FakeAPI([vg.ComfyStatus(online=True, busy=True, running=1, pending=0)])
        collector.api = api
        guard = vg.Guard(
            self.cfg,
            collector,
            api,
            self.logger,
            clock=lambda: now[0],
            sleeper=lambda _: None,
        )
        decision = guard.run_cycle()
        self.assertEqual(guard._last_busy_at, 100.0)
        self.assertIn("busy_generation", decision.detail)
        now[0] = 101.0
        collector.snapshot = make_snapshot(at=101.0, busy=False)
        api.statuses = [vg.ComfyStatus(online=True, busy=False, running=0, pending=0)]
        api.status_calls = 0
        decision = guard.run_cycle()
        self.assertEqual(decision.action, "skip")
        self.assertIn("idle_grace", decision.detail)
        self.assertEqual(api.free_calls, 0)


class StopFileTests(unittest.TestCase):
    def test_stop_file_is_optional_and_checked_without_touching_processes(self) -> None:
        import tempfile
        from pathlib import Path

        self.assertFalse(vg.stop_requested(None))
        with tempfile.TemporaryDirectory() as tmp:
            marker = Path(tmp) / "guard.stop"
            self.assertFalse(vg.stop_requested(marker))
            marker.write_text("", encoding="utf-8")
            self.assertTrue(vg.stop_requested(marker))

    def test_stop_file_appears_during_interval_so_loop_exits_promptly(self) -> None:
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as tmp:
            marker = Path(tmp) / "guard.stop"
            slept = []
            now = [0.0]

            def sleeper(seconds: float) -> None:
                slept.append(seconds)
                now[0] += seconds
                marker.write_text("", encoding="utf-8")

            self.assertTrue(
                vg.wait_or_stop(marker, 2.0, sleeper=sleeper, clock=lambda: now[0])
            )
            self.assertLess(sum(slept), 2.0)
            self.assertTrue(all(0 < step <= 0.25 for step in slept))


if __name__ == "__main__":
    unittest.main()
