"""Completion-based search deadlines shared by one application's instances."""

from typing import Any, Dict, Iterable, Optional, Set


class SearchCadence:
    """Keep interval decisions independent of wall-clock changes and search results."""

    def __init__(self) -> None:
        self.intervals: Dict[str, int] = {}
        self.enabled: Dict[str, bool] = {}
        self.deadlines: Dict[str, float] = {}
        self.completed_at: Dict[str, float] = {}

    def configure(
        self, intervals: Dict[str, int], enabled: Dict[str, bool], now: float, *, common_cycle: bool = False
    ) -> None:
        for lane, configured_interval in intervals.items():
            # Legacy files can contain zero sleep. New overrides are validated
            # separately; never turn a blocked legacy round into a busy loop.
            interval = max(1, int(configured_interval))
            was_enabled = self.enabled.get(lane, False)
            interval_changed = interval != self.intervals.get(lane)
            self.intervals[lane] = interval
            self.enabled[lane] = bool(enabled.get(lane, False))
            if not self.enabled[lane]:
                self.deadlines.pop(lane, None)
            elif not was_enabled or lane not in self.deadlines:
                self.deadlines[lane] = now
            elif interval_changed and lane in self.completed_at:
                self.deadlines[lane] = self.completed_at[lane] + interval

        if common_cycle and "maintenance" in self.deadlines:
            for lane in ("missing", "upgrade"):
                if self.enabled.get(lane, False):
                    self.deadlines[lane] = self.deadlines["maintenance"]
                    if "maintenance" in self.completed_at:
                        self.completed_at[lane] = self.completed_at["maintenance"]

    def due(self, now: float) -> Set[str]:
        return {lane for lane, deadline in self.deadlines.items() if deadline <= now}

    def complete(self, lanes: Iterable[str], now: float) -> None:
        """Consume one attempted batch, including empty, failed or blocked work."""
        for lane in lanes:
            if self.enabled.get(lane, False):
                self.completed_at[lane] = now
                self.deadlines[lane] = now + self.intervals[lane]

    def force_due(self, now: float) -> None:
        for lane in self.deadlines:
            self.deadlines[lane] = now
            self.completed_at.pop(lane, None)

    def next_delay(self, now: float) -> float:
        return max(0.0, min(self.deadlines.values()) - now) if self.deadlines else 60.0

    def operation_status(
        self,
        now: float,
        wall_now: float,
        *,
        state: str = "waiting",
        running_lanes: Optional[Iterable[str]] = None,
        reason: Optional[str] = None,
    ) -> Dict[str, Dict[str, Any]]:
        running = set(running_lanes or ())
        operations = {}
        for lane in ("missing", "upgrade"):
            operation = {"state": "disabled", "next_cycle_at": None, "interval_seconds": self.intervals.get(lane)}
            if self.enabled.get(lane, False):
                operation["state"] = "running" if lane in running else state
                if operation["state"] in {"waiting", "retrying"} and lane in self.deadlines:
                    operation["next_cycle_at"] = wall_now + max(0.0, self.deadlines[lane] - now)
                if reason:
                    operation["reason"] = reason
            operations[lane] = operation
        return operations
