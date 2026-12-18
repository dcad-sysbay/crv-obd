#!/usr/bin/env python3
"""Learn a manual gearbox's ratios (km/h per 1000 rpm, gears 1-6) from one or more drive-dashboard trip CSVs.

Usage:
  python3 tools/learn-gear-ratios.py mini-trip-2026-....csv [more trip CSVs ...]

Reads the speed and rpm columns, keeps only steady readings (moving at 12 km/h or more, 1100 rpm or more, and the
same ratio as the reading before within 3 %, which leaves out clutch-in, gear changes and coasting), counts them in
2 % wide bins and finds one peak per gear. This is the same method as learnGearRatios() in core/parsers.js, which
the dashboard uses while driving.

Paste the printed line into GEAR_RATIOS in the vehicle profile (e.g. profiles/mini-f55-2021-b38-petrol.js).
Fewer than six values means some gears were not driven steadily for long enough: record another trip.
"""
import csv, math, sys

BIN_MIN, BIN_STEP, BIN_COUNT = 4.0, 1.02, 140


def bin_of(r):
    if not r > 0:
        return -1
    i = round(math.log(r / BIN_MIN) / math.log(BIN_STEP))
    return i if 0 <= i < BIN_COUNT else -1


def steady(prev, cur):
    if prev is None or cur is None:
        return False
    if min(prev[0], cur[0]) < 12 or min(prev[1], cur[1]) < 1100:
        return False
    a, b = prev[0] * 1000 / prev[1], cur[0] * 1000 / cur[1]
    return abs(b - a) / a < 0.03


def learn(hist, gears=6, min_count=30):
    c = [hist.get(i, 0) for i in range(BIN_COUNT)]
    win = lambda i: sum(c[k] for k in range(i - 2, i + 3) if 0 <= k < BIN_COUNT)
    peaks = [(i, win(i)) for i in range(BIN_COUNT)
             if win(i) >= min_count and win(i) >= win(i - 1) and win(i) > win(i + 1)]
    peaks.sort(key=lambda p: -p[1])
    kept = []
    for i, w in peaks:
        if len(kept) < gears and all(abs(q - i) >= 4 for q in kept):
            kept.append(i)
    out = []
    for i in kept:
        n = s = 0.0
        for k in range(i - 2, i + 3):
            if 0 <= k < BIN_COUNT and c[k]:
                n += c[k]
                s += c[k] * math.log(BIN_MIN * BIN_STEP ** k)
        out.append(round(math.exp(s / n), 2))
    return sorted(out)


def main(paths):
    hist, used, rows = {}, 0, 0
    for path in paths:
        prev = None
        with open(path, newline='') as f:
            for row in csv.DictReader(f):
                rows += 1
                try:
                    cur = (float(row['speed']), float(row['rpm']))
                except (KeyError, TypeError, ValueError):
                    prev = None
                    continue
                if steady(prev, cur):
                    b = bin_of(cur[0] * 1000 / cur[1])
                    if b >= 0:
                        hist[b] = hist.get(b, 0) + 1
                        used += 1
                prev = cur
    ratios = learn(hist)
    print(f'{rows} rows read, {used} steady readings, {len(ratios)} of 6 gears found')
    print('const GEAR_RATIOS = [' + ', '.join(f'{r:g}' for r in ratios) + '];')
    if len(ratios) < 6:
        print('Not all six gears found yet: record another trip with steady driving in each gear.')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1:])
