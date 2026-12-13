"""Compare fixture values while allowing platform rounding in selected calculations."""

import math


def first_difference(committed, calculated, rounded_fields=(), path=()):
    """Return the first differing JSON path and value, or None for a match."""
    location = "".join(f"[{part}]" if isinstance(part, int) else f".{part}" for part in path).lstrip(".")
    location = location or "fixture"

    if isinstance(committed, dict) and isinstance(calculated, dict):
        different_keys = committed.keys() ^ calculated.keys()
        if different_keys:
            key = min(different_keys)
            detail = "unexpected field" if key in committed else "missing field"
            return f"{location}.{key}: {detail}"
        for key, value in calculated.items():
            difference = first_difference(committed[key], value, rounded_fields, (*path, key))
            if difference:
                return difference
        return None

    if isinstance(committed, list) and isinstance(calculated, list):
        if len(committed) != len(calculated):
            return f"{location}: committed length {len(committed)}, calculated length {len(calculated)}"
        for index, (actual, expected) in enumerate(zip(committed, calculated, strict=True)):
            difference = first_difference(actual, expected, rounded_fields, (*path, index))
            if difference:
                return difference
        return None

    if type(calculated) is float and type(committed) in (int, float):
        if any(field in rounded_fields for field in path):
            if math.isclose(committed, calculated, rel_tol=1e-14, abs_tol=2e-12):
                return None
        elif committed == calculated:
            return None
    elif type(committed) is type(calculated) and committed == calculated:
        return None

    return f"{location}: committed {committed!r}, calculated {calculated!r}"
