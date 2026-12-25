/** Links to a plan: what goes in comes out, and nonsense does no harm. */
import { describe, expect, it } from 'vitest';
import { chapterIn, hashOf, planIn, type Plan } from '../src/app/link.ts';

describe('links', () => {
  const plan: Plan = { storm: '2018', scale: 1.2, dams: [[1148, 3948, 4.5, 0.85], [2036, 700, 3, 0]] };

  it('carries a storm and its dams', () => {
    expect(hashOf(plan)).toBe('#build/2018/120/1148-3948-45-85_2036-700-30-0');
    expect(planIn(hashOf(plan))).toEqual(plan);
    expect(chapterIn(hashOf(plan))).toBe('build');
    expect(planIn(hashOf({ ...plan, dams: [] }))).toBeNull();
  });

  it('ignores what it cannot read and keeps numbers in bounds', () => {
    for (const bad of ['', '#', '#build', '#build/2016', '#build/2020/100/1-1-30-0', '#build/2016/100/<b>', '#proof/2016/100/1-1-30-0', `#build/2016/100/${'1'.repeat(5000)}`]) expect(planIn(bad)).toBeNull();
    expect(planIn('#build/2016/999/1-1-99-0_5-5-30-10')).toEqual({ storm: '2016', scale: 1.4, dams: [[5, 5, 3, 0.1]], lost: 1 });
    expect(planIn(`#build/2016/100/${Array(80).fill('5-5-30-10').join('_')}`)).toMatchObject({ dams: { length: 40 }, lost: 40 });
    expect(chapterIn('#constructor')).toBeNull();
  });

  it('reads a link that was damaged on its way, and says what is missing', () => {
    expect(planIn('#build/2018/120/1148-3948-45-85).')).toEqual({ storm: '2018', scale: 1.2, dams: [[1148, 3948, 4.5, 0.85]] });
    expect(planIn('#build/2016/120/1148-3948-30-85_2036-700-3')).toEqual({ storm: '2016', scale: 1.2, dams: [[1148, 3948, 3, 0.85]], lost: 1 });
    expect(chapterIn('#proof')).toBe('proof');
  });
});
