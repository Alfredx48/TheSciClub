// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { newEmailCode, tagLinks } from './email-clicks.ts';

const SITE = 'https://thesciclub.com';
const CODE = 'abc123abc123';

describe('tagLinks', () => {
  it('adds the code to the club links in the HTML, not to what the reader sees', () => {
    const { html } = tagLinks(
      {
        html: [
          `<a href="${SITE}/e/1?invite=t&amp;rsvp=going">${SITE}/e/1</a>`,
          `<a href="${SITE}">Open</a>`,
          `<a href="${SITE}/chat#latest">Chat</a>`,
          `<a href="https://example.org/x">Elsewhere</a>`,
        ].join('\n'),
      },
      SITE,
      CODE,
    );
    expect(html).toBe(
      [
        `<a href="${SITE}/e/1?invite=t&amp;rsvp=going&amp;ref=${CODE}">${SITE}/e/1</a>`,
        `<a href="${SITE}?ref=${CODE}">Open</a>`,
        `<a href="${SITE}/chat?ref=${CODE}#latest">Chat</a>`,
        `<a href="https://example.org/x">Elsewhere</a>`,
      ].join('\n'),
    );
  });

  it('tags every club address in the text, leaving a full stop outside', () => {
    const { text } = tagLinks(
      { text: `Open it: ${SITE}/join?invite=t.\nOr ${SITE}/me` },
      SITE,
      CODE,
    );
    expect(text).toBe(`Open it: ${SITE}/join?invite=t&ref=${CODE}.\nOr ${SITE}/me?ref=${CODE}`);
  });

  it('leaves the stop, settings and sign-in links, and a link that already has a ref', () => {
    const email = {
      text: `${SITE}/stop/x ${SITE}/me?tab=settings ${SITE}/auth/callback ${SITE}/p/1?ref=000000000000`,
      html: `<a href="${SITE}/stop/x">Stop</a><a href="${SITE}/me?tab=settings">Settings</a>`,
    };
    expect(tagLinks(email, SITE, CODE)).toEqual(email);
  });

  it('makes a code the app reads as a ref', () => {
    expect(newEmailCode()).toMatch(/^[0-9a-f]{12}$/);
  });
});
