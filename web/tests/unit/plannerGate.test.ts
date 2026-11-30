import { describe, expect, it } from 'vitest';
import { plannerAllowed } from '../../src/lib/plannerGate';

const day = (isAdmin: boolean, eventDay = true) => ({ eventDay, currentId: 'cur', isAdmin });

describe('plannerAllowed', () => {
  it('opens every planner page off the event day', () => {
    for (const path of ['/plan', '/plan/x', '/plan/cur/edit', '/plan/x/add']) expect(plannerAllowed(path, day(false, false))).toBe(true);
  });

  it('closes the list and every view page on the event day', () => {
    for (const path of ['/plan', '/plan/', '/plan/x', '/plan/cur']) expect(plannerAllowed(path, day(true))).toBe(false);
  });

  it("leaves the Conductor the current route's editor and its sub-pages", () => {
    for (const path of ['/plan/cur/edit', '/plan/cur/add', '/plan/cur/stops/s1']) expect(plannerAllowed(path, day(true))).toBe(true);
  });

  it('closes those to the crew, and closes other routes to the Conductor', () => {
    for (const path of ['/plan/cur/edit', '/plan/cur/add', '/plan/cur/stops/s1']) expect(plannerAllowed(path, day(false))).toBe(false);
    for (const path of ['/plan/other/edit', '/plan/other/add', '/plan/cur/edit/x', '/plan/cur/stops']) expect(plannerAllowed(path, day(true))).toBe(false);
  });
});
