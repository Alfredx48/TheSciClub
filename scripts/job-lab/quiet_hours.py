"""Check every UTC hour against the two Pacific delivery rules."""
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

migration = next((Path(__file__).resolve().parents[2] / "supabase/migrations").glob("20261219020000_*"))
pacific = ZoneInfo("America/Los_Angeles")
for name, per_hour, end_hour in [('push-important-reminders', 4, 21), ('waiting-emails', 1, 20)]:
    row = next(line for line in migration.read_text().splitlines() if f"('{name}'," in line)
    field = re.findall("'([^']*)'", row)[-1]
    hours = set()
    for span in field.split(','):
        bounds = list(map(int, span.split('-')))
        hours.update(range(bounds[0], bounds[-1]+1))
    for year in (2026, 2027):
        start = datetime(year, 1, 1, tzinfo=timezone.utc)
        at = start
        required = set()
        seasonal = 0
        missed = extra = 0
        while at.year == year:
            permitted = 8 <= at.astimezone(pacific).hour < end_hour
            if permitted:
                required.add(at.hour)
                if at.hour not in hours:
                    if at.hour in ((4,15) if per_hour == 4 else (3,15)):
                        seasonal += per_hour
                    else:
                        missed += per_hour
            elif at.hour in hours:
                extra += per_hour
            at += timedelta(hours=1)
        print(name, year, "missed slots", missed, "quiet-hour starts", extra,
              "seasonal slots", seasonal)
        if missed or extra or seasonal != 365 * per_hour:
            raise SystemExit("Wrong seasonal allocation")
