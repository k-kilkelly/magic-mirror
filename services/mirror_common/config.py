"""Tiny config helpers. Configs are TOML files (Python's built-in tomllib reads them)."""

from __future__ import annotations

import dataclasses
import logging
import tomllib
from pathlib import Path
from typing import Any, TypeVar

T = TypeVar("T")


def load_toml(path: str | Path) -> dict[str, Any]:
    with open(path, "rb") as f:
        return tomllib.load(f)


def build_dataclass(cls: type[T], values: dict[str, Any] | None) -> T:
    """Create a dataclass from a config section, rejecting misspelled keys."""
    values = values or {}
    known = {f.name for f in dataclasses.fields(cls)}  # type: ignore[arg-type]
    unknown = set(values) - known
    if unknown:
        raise ValueError(f"Unknown {cls.__name__} setting(s): {', '.join(sorted(unknown))}")
    return cls(**values)


def setup_logging(level: str = "INFO") -> None:
    logging.basicConfig(level=level.upper(),
                        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
                        datefmt="%H:%M:%S")
