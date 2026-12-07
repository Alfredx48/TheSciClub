import { describe, expect, it } from 'vitest';
import { placesOf, threadOf } from './prompt-thread.mjs';

const line = (value) => JSON.stringify(value);
const typed = (text, at) =>
  line({ type: 'user', origin: { kind: 'human' }, timestamp: at, message: { content: text } });
const said = (text) => line({ type: 'assistant', message: { content: [{ type: 'text', text }] } });

describe('the prompt thread of a session', () => {
  it('is every prompt typed, from the first, and nothing the session was sent by anything else', () => {
    const record = [
      typed(
        'Let organizers call off one date. People keep turning up to empty rooms.',
        '2026-12-01T10:00',
      ),
      said('Looking at how dates are kept.'),
      // A tool's result, a summary of the conversation so far, a note from the app, a helper's
      // own conversation: none of them typed.
      line({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      }),
      line({
        type: 'user',
        isCompactSummary: true,
        message: { content: 'The person asked for dates…' },
      }),
      line({
        type: 'user',
        origin: { kind: 'task-notification' },
        message: { content: 'A task ended' },
      }),
      line({ type: 'user', isSidechain: true, message: { content: 'Review these screenshots' } }),
      // Typed while Claude was still working: handed over as a note, and typed all the same.
      line({
        type: 'attachment',
        attachment: {
          type: 'queued_command',
          origin: { kind: 'human' },
          prompt: 'Only for weekly events',
          source_uuid: 'u1',
          timestamp: '2026-12-01T10:05',
        },
      }),
      line({
        type: 'attachment',
        attachment: {
          type: 'queued_command',
          origin: { kind: 'task-notification' },
          prompt: 'A helper is done',
        },
      }),
      said('Should the guests be told, or only the organizer’s list changed?'),
      typed('Tell the guests', '2026-12-01T10:20'),
      line({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: {} }] },
      }),
      line({
        type: 'user',
        timestamp: '2026-12-01T10:30',
        toolUseResult: { answers: { 'By email or in the app?': 'Both' } },
        message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] },
      }),
      'not a line of the record',
    ].join('\n');
    const thread = threadOf(record);
    expect(thread.map((turn) => `${turn.by}: ${turn.text}`)).toEqual([
      'person: Let organizers call off one date. People keep turning up to empty rooms.',
      'person: Only for weekly events',
      // Only the last thing Claude wrote before a prompt: what that prompt answers.
      'claude: Should the guests be told, or only the organizer’s list changed?',
      'person: Tell the guests',
      'person: Both',
    ]);
    expect(thread[4].asked).toBe('By email or in the app?');

    // An entry that quotes only the refinement: the check finds where it was typed, so what
    // came before it and what it lacks can be listed. A name taken out does not hide a prompt.
    const prompts = thread.filter((turn) => turn.by === 'person');
    expect(placesOf(['Tell the guests'], prompts)).toEqual([2]);
    expect(
      placesOf(
        ['Let organizers call off one date. [People] keep turning up to empty rooms.', 'Both'],
        prompts,
      ),
    ).toEqual([0, 3]);
  });
});
