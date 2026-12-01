/** The administrators' email (20261201140000): Monday's numbers, and any alerts. */

export interface WeekCounts {
  accounts: number;
  members: number;
  active: number;
  posts: number;
  rsvps: number;
  checkIns: number;
  surveyAnswers: number;
}

export interface Due {
  digest: boolean;
  weekOf: string;
  last: WeekCounts;
  before: WeekCounts;
  alerts: { kind: string; text: string }[];
  recipients: string[];
}

const ROWS: [keyof WeekCounts, string][] = [
  ['active', 'Active members'],
  ['accounts', 'New accounts'],
  ['members', 'New members'],
  ['posts', 'Questions, replies and messages'],
  ['rsvps', 'RSVPs'],
  ['checkIns', 'Check-ins'],
  ['surveyAnswers', 'Survey answers'],
];

/** "↑ 3", "↓ 2" or "same", on the week before. */
export function change(now: number, before: number): string {
  if (now === before) return 'same';
  return `${now > before ? '↑' : '↓'} ${Math.abs(now - before)}`;
}

function weekLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
  });
}

/** Null when there is nothing to send today. */
export function digestEmail(due: Due): { subject: string; text: string } | null {
  if (!due.digest && due.alerts.length === 0) return null;
  const lines: string[] = [];
  if (due.alerts.length) {
    lines.push('Needs a look:', ...due.alerts.map((a) => `- ${a.text}`), '');
  }
  if (due.digest) {
    lines.push(`The week of ${weekLabel(due.weekOf)}, against the week before:`, '');
    for (const [key, label] of ROWS) {
      lines.push(`${label}: ${due.last[key]} (${change(due.last[key], due.before[key])})`);
    }
    lines.push('');
  }
  lines.push(
    'More in Admin → Stats. To stop these emails, turn them off at the bottom of Stats → Overview.',
  );
  const subject = due.digest
    ? `The club last week: ${due.last.active} active members (${change(due.last.active, due.before.active)})`
    : `The club needs a look: ${due.alerts[0]?.text ?? ''}`;
  return {
    subject: subject.length > 140 ? `${subject.slice(0, 137)}…` : subject,
    text: lines.join('\n'),
  };
}
