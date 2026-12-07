# Designs the Royale Plinko multiplier tables (original numbers). Prints the tables and their exact RTP.
from math import comb
from fractions import Fraction as F
EDGE = {'low': {8: 5.6, 10: 8.8, 12: 11, 14: 16, 16: 20},
        'medium': {8: 14, 10: 25, 12: 38, 14: 64, 16: 125},
        'high': {8: 33, 10: 85, 12: 190, 14: 444, 16: 1000}}
POW = {'low': 2.4, 'medium': 1.75, 'high': 2.0}
TARGET = 0.98
def nice(v):
    # round to a "nice" value, in basis points
    if v >= 100: step = 5
    elif v >= 20: step = 1
    elif v >= 5: step = 0.1
    else: step = 0.01
    return int(round(round(v / step) * step * 10000))
def rtp(bp, n):
    return F(sum(comb(n, k) * bp[k] for k in range(n + 1)), 10000 * 2 ** n)
def design(risk, n):
    D = n // 2; M = EDGE[risk][n]; p = POW[risk]
    def mk(c):
        half = [c * (M / c) ** ((d / D) ** p) for d in range(D + 1)]
        return [half[abs(k - D)] for k in range(n + 1)]
    lo, hi = 0.01, 1.2
    for _ in range(100):
        c = (lo + hi) / 2
        m = mk(c); r = sum(comb(n, k) * m[k] for k in range(n + 1)) / 2 ** n
        if r > TARGET: hi = c
        else: lo = c
    bp = [nice(x) for x in mk(c)]
    bp[0] = bp[-1] = int(M * 10000)
    # nudge the center bucket(s) by 0.01x until RTP is within 97.9..98.1
    for _ in range(500):
        r = rtp(bp, n)
        if F(979, 1000) <= r <= F(981, 1000): break
        bp[D] += 100 if r < F(98, 100) else -100
    return bp
out = {}
for risk in ['low', 'medium', 'high']:
    for n in [8, 10, 12, 14, 16]:
        bp = design(risk, n)
        assert bp == bp[::-1]
        out[(risk, n)] = bp
        print(risk, n, [b / 10000 for b in bp], f'RTP {float(rtp(bp, n)) * 100:.4f}%')
import json
print(json.dumps({f'{r}:{n}': v for (r, n), v in out.items()}))
