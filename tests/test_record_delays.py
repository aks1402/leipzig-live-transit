"""Run: python3 -I tests/test_record_delays.py"""
import importlib.util, os, sys

spec = importlib.util.spec_from_file_location('rec', os.path.join(os.path.dirname(__file__), '..', 'tools', 'record_delays.py'))
rec = importlib.util.module_from_spec(spec); spec.loader.exec_module(rec)
fails = 0

def check(name, got, want):
    global fails
    ok = got == want
    print(('ok   ' if ok else 'FAIL ') + name + ('' if ok else f': got {got}, want {want}')); fails += not ok

def seg(arr, sched='2026-12-22T17:00:00Z', mode='TRAM', rt=True):
    return {'mode': mode, 'realTime': rt, 'from': {'stopId': 'A'}, 'to': {'stopId': 'B'}, 'arrival': arr,
            'scheduledArrival': sched, 'trips': [{'tripId': 't1', 'routeShortName': '3'}]}

now = rec.ts('2026-12-22T17:00:30Z')
check('weekday 18:00 in Leipzig is the evening rush', rec.bucket(now), 'pm')
check('Saturday is weekend', rec.bucket(rec.ts('2026-12-26T17:00:00Z')), 'we')

early = rec.arrivals([seg('2026-12-22T16:58:00Z')])
check('an early forecast counts as the timetable time', list(early.values()), [('3', rec.ts('2026-12-22T17:00:00Z'))])
check('trains and timetable-only trips are left out', rec.arrivals([seg('2026-12-22T17:00:00Z', mode='RAIL'), seg('2026-12-22T17:00:00Z', rt=False)]), {})
check('arrivals 10 min away are not noted', rec.due_now(rec.arrivals([seg('2026-12-22T17:10:00Z')]), now), {})

stats = {'day': '', 'days': 0, 'cells': {}}
rec.new_day(stats, '2026-12-22')
check('one arrival learned', rec.learn(stats, rec.due_now(early, now), rec.arrivals([seg('2026-12-22T17:02:00Z')])), 1)
check('2 min later than forecast is stored for line and stretch', stats['cells'], {'3|pm': [0, 0, 0, 1, 0], '3|A>B|pm': [0, 0, 0, 1, 0]})
check('a trip missing later is skipped', rec.learn(stats, early, {}), 0)
check('same day does not count twice', (rec.new_day(stats, '2026-12-22'), stats['days'])[1], 1)

full = {'day': 'x', 'days': 8, 'cells': {'3|pm': [0, 50, 50, 0, 0], '3|A>B|pm': [0, 0, 0, 10, 0], '3|B>C|pm': [0, 5, 5, 0, 0], '4|pm': [0, 0, 5, 0, 0], '5|pm': [100, 0, 0, 0, 0]}}
check('3 in 4 on time or earlier: under half a minute', rec.lateness([0, 75, 25, 0, 0]), 30)
check('half on time, half 1 min late: 1 min', rec.lateness([0, 50, 50, 0, 0]), 60)
check('very late lines are capped at 3 min', rec.lateness([0, 0, 0, 0, 9]), 180)
check('stretch is blended with its line, near-equal ones and rarely seen lines are dropped, never negative',
      rec.model(full)['lag'], {'3|pm': 60, '3|A>B|pm': 120, '5|pm': 0})
check('no predictions in the first week', rec.model({**full, 'days': 7})['lag'], {})
print('PASS' if not fails else 'FAIL %d' % fails); sys.exit(1 if fails else 0)
