"""Generate or verify the reference for the FITS cube histogram ICD test."""

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from astropy.io import fits


def valid_planes(hdu):
    """Yield finite float32 pixels in each channel of the first Stokes plane."""
    shape = hdu.shape
    if len(shape) == 3 and hdu.header.get("CTYPE3", "").upper() != "STOKES":
        prefix = ()
    elif len(shape) == 4 and hdu.header.get("CTYPE4", "").upper() == "STOKES":
        prefix = (0,)
    else:
        raise ValueError("Expected a FITS cube in (channel, y, x) or (Stokes, channel, y, x) order")

    for channel in range(shape[-3]):
        pixels = np.asarray(hdu.section[prefix + (channel, slice(None), slice(None))], dtype=np.float32)
        valid = pixels[np.isfinite(pixels)]
        if valid.size:
            yield valid


def calculate(hdu):
    """Calculate automatic bounds, bin counts and sample statistics."""
    planes = [
        (plane.size, plane.min(), plane.max(), float(np.sum(plane, dtype=np.float64)))
        for plane in valid_planes(hdu)
    ]
    count = sum(size for size, _, _, _ in planes)
    if count < 2:
        raise ValueError("Expected at least two finite pixels")
    lower = min(low for _, low, _, _ in planes)
    upper = max(high for _, _, high, _ in planes)
    if lower == upper:
        raise ValueError("Expected a nonconstant cube")
    mean = math.fsum(total for _, _, _, total in planes) / count

    # CARTA represents automatic bounds and bin geometry as float32.
    height, width = hdu.shape[-2:]
    num_bins = max(math.isqrt(height * width), 2)
    bin_width = (upper - lower) / np.float32(num_bins)
    bins = np.zeros(num_bins, dtype=np.int64)
    squared_deviations = []
    for plane in valid_planes(hdu):
        # Normalize in float32. Exact interior edges enter the bin on their right,
        # and clipping includes the upper endpoint in the final bin.
        indices = ((plane - lower) / bin_width).astype(np.intp)
        np.minimum(indices, num_bins - 1, out=indices)
        bins += np.bincount(indices, minlength=num_bins)
        deviations = plane.astype(np.float64) - mean
        squared_deviations.append(float(np.sum(np.square(deviations))))

    return {
        "numBins": num_bins,
        "binWidth": float(bin_width),
        "firstBinCenter": float(np.float32(float(lower) + float(bin_width) / 2)),
        "bins": bins.tolist(),
        "mean": round(mean, 10),
        "stdDev": round(math.sqrt(math.fsum(squared_deviations) / (count - 1)), 10),
    }


def reference(image):
    with image.open("rb") as source:
        checksum = hashlib.file_digest(source, "sha256").hexdigest()
    with fits.open(image) as hdus:
        histogram = calculate(hdus[0])
    return {
        "source": {"file": image.name, "sha256": checksum, "hdu": 0, "stokes": 0, "channels": "all"},
        "histogram": histogram,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true", help="write the reference fixture")
    mode.add_argument("--check", action="store_true", help="verify the reference fixture")
    parser.add_argument("image", type=Path)
    parser.add_argument("fixture", type=Path)
    args = parser.parse_args()

    expected = reference(args.image)
    if args.write:
        args.fixture.write_text(json.dumps(expected, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        return

    actual = json.loads(args.fixture.read_text(encoding="utf-8"))
    differences = []
    for section in ("source", "histogram"):
        actual_fields = actual.get(section, {})
        for field, value in expected[section].items():
            if actual_fields.get(field) != value:
                if field == "bins" and isinstance(actual_fields.get(field), list):
                    committed = actual_fields[field]
                    first = next((i for i, pair in enumerate(zip(committed, value)) if pair[0] != pair[1]), None)
                    if first is not None:
                        differences.append(f"histogram.bins[{first}]: committed {committed[first]}, calculated {value[first]}")
                        continue
                    differences.append(f"histogram.bins length: committed {len(committed)}, calculated {len(value)}")
                else:
                    differences.append(f"{section}.{field}: committed {actual_fields.get(field)!r}, calculated {value!r}")
    if differences:
        parser.exit(1, "\n".join(differences) + "\n")


if __name__ == "__main__":
    main()
