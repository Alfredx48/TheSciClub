-- Compare each possible slot to the old sender's Pacific eligibility.
-- Include both offset changes and up to four minutes of scheduler lateness.
with slots as (
  select t, extract(hour from t at time zone 'UTC') h,
    extract(hour from t at time zone 'America/Los_Angeles') local_h,
    extract(minute from t at time zone 'UTC') m
  from generate_series('2026-01-01 00:00Z'::timestamptz,'2027-12-31 23:55Z',interval '5 minutes') t
), checks as (
 select t, job,
   (case when job='waiting-emails' then m=20 and local_h between 8 and 19
      else m%15=0 and local_h between 8 and 20 end)::int expected,
   (case when job='waiting-emails' then m=20 and (h<=2 or h>=16)
      else m%15=0 and (h<=3 or h>=16) end)::int regular
 from slots cross join (values ('waiting-emails'), ('push-important-reminders')) j(job)
)
select job, sum(expected), count(*) filter(where regular + (private.seasonal_slot(t) is not distinct from job)::int <> expected
 or regular + (private.seasonal_slot(t+interval '4 min 59 seconds') is not distinct from job)::int <> expected)
from checks group by job;
