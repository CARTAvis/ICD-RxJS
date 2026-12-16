"""Compare fixture values while allowing platform rounding in selected calculations."""

import json
import math
import re


def fixture_json(data):
    """Keep numeric rows together and wrap long profiles and histogram counts."""
    def compact(match):
        values = match.group(2).split(",")
        rows = [", ".join(v.strip() for v in values[i:i + 32]) for i in range(0, len(values), 32)]
        indent = match.group(1)
        if len(rows) == 1:
            return "[" + rows[0] + "]"
        return "[\n" + indent + (",\n" + indent).join(rows) + "\n" + indent[:-2] + "]"

    pretty = json.dumps(data, indent=2, allow_nan=False)
    return re.sub(r"\[\n( +)([-+0-9.eEnul,\s]+)\]", compact, pretty) + "\n"


def first_difference(committed, calculated, rounded_fields=(), path=(), tolerance=None):
    """Return the first differing path or None. Optional (relative, absolute)
    tolerances apply only to rounded_fields.
    """
    location = "".join(f"[{part}]" if isinstance(part, int) else f".{part}" for part in path).lstrip(".")
    location = location or "fixture"

    if isinstance(committed, dict) and isinstance(calculated, dict):
        different_keys = committed.keys() ^ calculated.keys()
        if different_keys:
            key = min(different_keys)
            detail = "unexpected field" if key in committed else "missing field"
            return f"{location}.{key}: {detail}"
        for key, value in calculated.items():
            difference = first_difference(committed[key], value, rounded_fields, (*path, key), tolerance)
            if difference:
                return difference
        return None

    if isinstance(committed, list) and isinstance(calculated, list):
        if len(committed) != len(calculated):
            return f"{location}: committed length {len(committed)}, calculated length {len(calculated)}"
        for index, (actual, expected) in enumerate(zip(committed, calculated, strict=True)):
            difference = first_difference(actual, expected, rounded_fields, (*path, index), tolerance)
            if difference:
                return difference
        return None

    if type(calculated) is float and type(committed) in (int, float):
        if any(field in rounded_fields for field in path):
            # Sky separation combines two WCS transforms and scales degrees to arcseconds;
            # unrounded statistics ("stats", "profiles", "histograms") use a 1e-15 floor instead
            # of 2e-12 so small positive sums stay governed by rel_tol = 1e-14.
            if "offsetsArcsec" in path:
                absolute = 1e-10
            elif any(field in path for field in ("stats", "profiles", "histograms")):
                absolute = 1e-15
            else:
                absolute = 2e-12
            relative, absolute = tolerance or (1e-14, absolute)
            if math.isclose(committed, calculated, rel_tol=relative, abs_tol=absolute):
                return None
        elif committed == calculated:
            return None
    elif type(committed) is type(calculated) and committed == calculated:
        return None

    return f"{location}: committed {committed!r}, calculated {calculated!r}"
