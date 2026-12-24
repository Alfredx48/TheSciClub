import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RichText } from './rich-text';

it('shows what a stranger wrote as words, with web links and approved pictures only', () => {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(
    <RichText
      text={[
        '## Rides &amp; <script>alert(1)</script>',
        '- [Route](https://example.org/a?b=1&amp;c=2)',
        '- [**Trap**](javascript:alert%281%29) and [other](data:text/html,x)',
        '',
        '![x](photo:known)',
        '![x](photo:not-approved)',
        '![x](https://example.org/x.jpg)',
      ].join('\n')}
      photos={[{ id: 'known', src: '/sent/a.jpg', width: 4, height: 3 }]}
    />,
  );
  expect(page.querySelector('script')).toBeNull();
  expect(page.querySelector('h3')?.textContent).toBe('Rides & <script>alert(1)</script>');
  expect([...page.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
    'https://example.org/a?b=1&c=2',
  ]);
  expect(page.textContent).toContain('Trap');
  expect([...page.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([
    '/sent/a.jpg',
  ]);
});
