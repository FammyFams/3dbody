import { describe, expect, it } from 'vitest';
import regionData from '@/data/regions.json';
import { WHATS_NEW } from '@/data/whatsNew';

describe("what's new list", () => {
  it('has unique entries, newest first, with real dates', () => {
    expect(new Set(WHATS_NEW.map((item) => item.id)).size).toBe(WHATS_NEW.length);
    const dates = WHATS_NEW.map((item) => item.date);
    expect(dates).toEqual([...dates].sort().reverse());
    for (const date of dates) {
      expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(date);
    }
  });

  it('only opens regions that exist', () => {
    const ids = new Set(regionData.regions.map((region) => region.id));
    for (const { regionId } of WHATS_NEW) {
      if (regionId !== undefined) expect(ids).toContain(regionId);
    }
  });
});
