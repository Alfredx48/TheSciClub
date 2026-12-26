// @vitest-environment node
import { expect, it } from 'vitest';
import { familyOf, inOrder, othersNear } from './order';

const model = (maker: string, name: string, price = '', more = {}) => ({
  maker,
  name,
  price,
  pictures: [{}],
  ...more,
});

const LIST = [
  model('exotek', 'Exotek Exoquad V2', '$26,500'),
  model('bowhead', 'Bowhead Corp Ranger 4WD'),
  model('top-end', 'Top End Force RX', '$9,499'),
  model('top-end', 'Top End E-Force 3', '$12,699'),
  model('top-end', 'Top End Sports Pro Tennis', '$8,000'),
  model('top-end', 'Top End Force 3', '$6,499'),
  model('bowhead', 'Bowhead Corp Ranger 2WD', '$18,999'),
  model('bowhead', 'Bowhead Reach', 'From $17,999', { gone: true }),
  model('bowhead', 'Bowhead Ranger', '$9,000', { gone: true }),
  model('aqua', 'Aqua One', '$1', { pictures: undefined }),
];

it('keeps versions of one model together, in lists and on their own pages', () => {
  expect(inOrder(LIST).map(({ name }) => name)).toEqual([
    'Bowhead Corp Ranger 2WD',
    'Bowhead Corp Ranger 4WD',
    'Bowhead Ranger',
    'Exotek Exoquad V2',
    'Top End Force 3',
    'Top End Force RX',
    'Top End E-Force 3',
    'Top End Sports Pro Tennis',
    'Aqua One',
    'Bowhead Reach',
  ]);
  const [, four] = LIST;
  if (four) expect(othersNear(four, LIST)[0]?.name).toBe('Bowhead Corp Ranger 2WD');
  expect(familyOf(model('mountain-trike-company', 'Mountain Trike for Kids'))).toBe('');
  expect(familyOf(model('lasher', 'Lasher ARCe'))).toBe('arc');
});
