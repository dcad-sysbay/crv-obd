#!/usr/bin/env python3
"""Build replays/crv-2015-diesel.json from the CR-V's own recordings.

Usage:
  python3 tools/make-crv-replay.py SURVEY.json DISCOVERY.json TRIP.csv [first_rows]

- Static answers (supported PIDs, readiness, mode 06, codes, calibration IDs) come from a capability survey.
- Honda data blocks come from a discovery log.
- Live values (22 3083, RPM, coolant, boost, load, rail, speed, voltage) are rebuilt row by row from a
  drive-dashboard trip CSV, so the replay drives through real gear changes. Rows are 200 ms apart (stepMs).

Privacy: the VIN is masked after 6 characters and the gearbox serial block (22 3087) is left out,
because this file is published in a public repository.
"""
import csv, json, sys

MASKED_VIN = 'SHSRE6' + '0' * 11          # make + model code only


def frames(src, hexpayload):
    """ELM327 lines (headers on, spaces off) for one ECU, as the Vgate returns them."""
    head = '18DAF1' + src
    n = len(hexpayload) // 2
    if n <= 7:
        return [head + '%02X' % n + hexpayload]
    out = [head + '1%03X' % n + hexpayload[:12]]
    rest, seq = hexpayload[12:], 1
    while rest:
        out.append(head + '2%X' % (seq & 15) + rest[:14].ljust(14, '0'))
        rest, seq = rest[14:], seq + 1
    return out


def reply(*parts):
    lines = []
    for src, h in parts:
        lines += frames(src, h)
    return '\r'.join(lines)


def main():
    survey_p, disc_p, trip_p = sys.argv[1:4]
    rows_wanted = int(sys.argv[4]) if len(sys.argv) > 4 else 1500
    survey = json.load(open(survey_p))
    disc = json.load(open(disc_p))
    resp = {}

    # 1. Survey answers. Saved survey replies have frames joined by spaces; the adapter separates them with CR.
    for r in survey['results']:
        if 'response' not in r or r.get('redactedByUser'):
            continue
        resp.setdefault(r['command'], [r['response'].replace(' ', '\r')])
    vin_hex = MASKED_VIN.encode().hex().upper()
    resp['0902'] = [reply(('10', '490201' + vin_hex))]

    # 2. Honda blocks from discovery (serial block 3087 and full VIN deliberately excluded).
    for f in disc['found']:
        if f['id'] in ('3087', 'F18C'):
            continue
        h = f['hex']
        if f['id'] == 'F190':
            h = '11' + vin_hex + h[36:] if len(h) >= 36 else h
        resp['22' + f['id']] = [reply((f['ecu'], '62' + f['id'] + h))]
    template = bytearray.fromhex(next(f['hex'] for f in disc['found'] if f['id'] == '3083'))

    # 3. Live values rebuilt from the trip, 200 ms per row.
    rows = list(csv.DictReader(open(trip_p)))[:rows_wanted]
    last = {}
    def val(row, k, default):
        v = row.get(k, '')
        if v not in ('', None):
            last[k] = float(v)
        return last.get(k, default)
    seq = {k: [] for k in ('223083', '010C', '0105', '010B', '0104', '0123', '010D', 'ATRV')}
    for row in rows:
        spd, rpm, cool = int(val(row, 'speed', 0)), int(val(row, 'rpm', 750)), int(val(row, 'coolant', 60))
        atf, volts = int(val(row, 'atf', 40)), val(row, 'volts', 14.0)
        turb, outp = int(val(row, 'turbine', 0)), int(val(row, 'output', 0))
        boost, load, rail = val(row, 'boost_bar', 0.0), val(row, 'load', 20), val(row, 'rail_bar', 300)
        b = bytearray(template)
        b[4:6] = spd.to_bytes(2, 'big'); b[10:12] = turb.to_bytes(2, 'big'); b[12:14] = outp.to_bytes(2, 'big')
        b[14] = max(0, min(255, atf + 40)); b[15] = max(0, min(255, round(volts * 10)))
        seq['223083'].append(reply(('1E', '623083' + b.hex().upper())))
        r4 = rpm * 4
        seq['010C'].append(reply(('10', '410C%02X%02X' % (r4 >> 8, r4 & 255))))
        seq['0105'].append(reply(('10', '4105%02X' % (cool + 40)), ('1E', '4105%02X' % (cool + 40))))
        seq['010B'].append(reply(('10', '410B%02X' % max(0, min(255, round(101 + boost * 100))))))
        seq['0104'].append(reply(('10', '4104%02X' % round(load * 255 / 100)), ('1E', '4104%02X' % round(load * 255 / 100))))
        rr = round(rail * 10)
        seq['0123'].append(reply(('10', '4123%02X%02X' % (rr >> 8, rr & 255))))
        seq['010D'].append(reply(('10', '410D%02X' % spd), ('1E', '410D%02X' % spd)))
        seq['ATRV'].append('%.1fV' % volts)
    resp.update(seq)

    out = {'format': 'obd-replay/1', 'createdAt': rows[0]['t'], 'tool': 'tools/make-crv-replay.py',
           'note': 'CR-V demo: real survey, Honda blocks and a %d-second slice of the 17 Dec 2026 drive' % (len(rows) // 5),
           'profile': 'honda-crv-2015-diesel', 'stepMs': 200,
           'redacted': 'VIN masked after 6 characters; gearbox serial block 3087 removed', 'responses': resp}
    json.dump(out, open('replays/crv-2015-diesel.json', 'w'), separators=(',', ':'))
    print('wrote replays/crv-2015-diesel.json:', len(resp), 'requests,', len(rows), 'trip rows')


if __name__ == '__main__':
    main()
