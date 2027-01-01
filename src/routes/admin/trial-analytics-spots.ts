export interface Point {
  count: number;
  x: number;
  y: number;
  fixed: boolean;
}

// Anchor each group at its busiest coordinate. Don't combine a scrolling point
// with a fixed one, or change the scale when the viewer scrolls.
export function groupTaps(points: Point[], width: number) {
  const groups: Point[] = [];
  const radius = 24;
  const grid = new Map<string, Point[]>();
  for (const point of [...points].sort((a, b) => b.count - a.count)) {
    const x = Math.floor((point.x * width) / radius);
    const y = Math.floor(point.y / radius);
    let closest: Point | undefined;
    let distance = radius;
    for (let i = x - 1; i <= x + 1; i++) {
      for (let j = y - 1; j <= y + 1; j++) {
        for (const group of grid.get(`${i},${j}`) ?? []) {
          if (group.fixed !== point.fixed) continue;
          const d = Math.hypot((group.x - point.x) * width, group.y - point.y);
          if (d < distance) {
            closest = group;
            distance = d;
          }
        }
      }
    }
    if (closest) closest.count += point.count;
    else {
      const group = { ...point };
      groups.push(group);
      const cell = `${x},${y}`;
      grid.set(cell, [...(grid.get(cell) ?? []), group]);
    }
  }
  return groups.sort((a, b) => a.count - b.count);
}
