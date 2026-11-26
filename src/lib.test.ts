import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stickySlots, type Slot } from './lib.ts';

const MIN = 60_000;
const GRACE = 10 * MIN;

/** id → slot number, for readable assertions. */
function numbers(slots: Map<string, Slot>): Record<string, number> {
  return Object.fromEntries([...slots].map(([id, s]) => [id, s.n]));
}

test('slot-1 holder between turns gives slot 1 to the session that is working', () => {
  const slots = new Map<string, Slot>();
  stickySlots(slots, ['a', 'b'], 0, GRACE);
  assert.deepEqual(numbers(slots), { a: 1, b: 2 });
  // a ends its turn, b keeps working: b is Prometheus now, a keeps a reserved number
  stickySlots(slots, ['b'], 1 * MIN, GRACE);
  assert.equal(slots.get('b')!.n, 1);
  assert.ok(slots.has('a'), 'a keeps a reservation within grace');
  assert.notEqual(slots.get('a')!.n, 1);
});

test('a new session takes slot 1 when slot 1 is only reserved', () => {
  const slots = new Map<string, Slot>();
  stickySlots(slots, ['a'], 0, GRACE);
  stickySlots(slots, [], 1 * MIN, GRACE); // a between turns: reserved
  assert.deepEqual(numbers(slots), { a: 1 });
  stickySlots(slots, ['c'], 2 * MIN, GRACE);
  assert.equal(slots.get('c')!.n, 1);
  assert.ok(slots.has('a'));
  assert.notEqual(slots.get('a')!.n, 1);
});

test('live sessions keep their numbers across repeated calls', () => {
  const slots = new Map<string, Slot>();
  stickySlots(slots, ['a', 'b', 'c'], 0, GRACE);
  const before = numbers(slots);
  for (let i = 1; i <= 5; i++) stickySlots(slots, ['c', 'b', 'a'], i * 1000, GRACE);
  assert.deepEqual(numbers(slots), before);
  // idempotent after a hand-over too
  stickySlots(slots, ['b', 'c'], 10_000, GRACE);
  const after = numbers(slots);
  stickySlots(slots, ['b', 'c'], 10_000, GRACE);
  stickySlots(slots, ['b', 'c'], 11_000, GRACE);
  assert.deepEqual(numbers(slots), after);
  assert.equal(after.b, 1);
  assert.equal(after.c, before.c, 'a live fire is not renumbered');
});

test('a former holder resuming while another holds slot 1 comes back as a fire', () => {
  const slots = new Map<string, Slot>();
  stickySlots(slots, ['a', 'b'], 0, GRACE);
  stickySlots(slots, ['b'], 1 * MIN, GRACE); // b takes 1
  stickySlots(slots, ['a', 'b'], 2 * MIN, GRACE); // a resumes
  assert.equal(slots.get('b')!.n, 1);
  assert.equal(slots.get('a')!.n, 2);
});

test('a former holder resuming with nobody else live is slot 1 again', () => {
  const slots = new Map<string, Slot>();
  stickySlots(slots, ['a', 'b'], 0, GRACE);
  stickySlots(slots, ['b'], 1 * MIN, GRACE); // b takes 1, a reserved
  stickySlots(slots, [], 2 * MIN, GRACE); // both between turns
  stickySlots(slots, ['a'], 3 * MIN, GRACE);
  assert.equal(slots.get('a')!.n, 1);
  assert.notEqual(slots.get('b')!.n, 1);
});

test('grace expiry still frees numbers', () => {
  const slots = new Map<string, Slot>();
  stickySlots(slots, ['a', 'b'], 0, GRACE);
  stickySlots(slots, ['a'], 1 * MIN, GRACE); // b reserved at 2
  stickySlots(slots, ['a', 'c'], 2 * MIN, GRACE);
  assert.equal(slots.get('c')!.n, 3, 'a reserved number is not given away');
  stickySlots(slots, ['a', 'c'], GRACE + 1, GRACE); // b last seen at 0: expired
  assert.ok(!slots.has('b'));
  stickySlots(slots, ['a', 'c', 'd'], GRACE + 2, GRACE);
  assert.equal(slots.get('d')!.n, 2, 'the freed number is reused');
  stickySlots(slots, [], 3 * GRACE, GRACE);
  assert.equal(slots.size, 0);
});

test('graceMs = 0 (hero echoes): a finished run frees its number at once and the lowest echo steps up', () => {
  const slots = new Map<string, Slot>();
  stickySlots(slots, ['r1', 'r2', 'r3'], 0);
  assert.deepEqual(numbers(slots), { r1: 1, r2: 2, r3: 3 });
  stickySlots(slots, ['r2', 'r3'], 1000);
  assert.deepEqual(numbers(slots), { r2: 1, r3: 3 });
  stickySlots(slots, ['r2', 'r3', 'r4'], 2000);
  assert.deepEqual(numbers(slots), { r2: 1, r3: 3, r4: 2 });
  stickySlots(slots, ['r3', 'r4'], 3000);
  assert.deepEqual(numbers(slots), { r3: 3, r4: 1 }, 'the lowest remaining echo steps up; nobody else moves');
  stickySlots(slots, [], 4000);
  assert.equal(slots.size, 0);
});
