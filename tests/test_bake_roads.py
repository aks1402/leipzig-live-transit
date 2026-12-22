"""Run: python3 -I tests/test_bake_roads.py"""
import importlib.util, math, os, sys

spec = importlib.util.spec_from_file_location('bake', os.path.join(os.path.dirname(__file__), '..', 'tools', 'bake_roads.py'))
bake = importlib.util.module_from_spec(spec); spec.loader.exec_module(bake)

LAT, M_LON = 51.34, 1 / (111320 * math.cos(math.radians(51.34)))
east = lambda m, off=0: (LAT + off / 111320, 12.37 + m * M_LON)
fails = 0

def check(name, ok):
    global fails
    print(('ok   ' if ok else 'FAIL ') + name); fails += not ok

# one 1 km road edge (just two OSM nodes) with a track 1.5 m beside it along its whole length
road = [east(0), east(1000)]
track = [east(m, 1.5) for m in range(0, 1001, 100)]
runs = bake.in_road_runs([track], [road])
covered = sum(math.hypot((r[-1][1] - r[0][1]) / M_LON, 0) for r in runs)
check('track beside a long two-node road counts in-road along the whole road (got %d m)' % covered, covered > 950)
check('track 20 m away is not in-road', bake.in_road_runs([[east(m, 20) for m in range(0, 1001, 100)]], [road]) == [])
print('PASS' if not fails else 'FAIL %d' % fails); sys.exit(1 if fails else 0)
