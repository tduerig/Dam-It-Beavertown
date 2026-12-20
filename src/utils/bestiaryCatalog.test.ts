import { SPECIES_CONFIGS, WildlifeSpeciesId } from './wildlifeConfig';
import { BESTIARY_ENTRIES, getBestiaryCatalog } from './bestiaryCatalog';

describe('Bestiary Catalog Completeness & Extensibility', () => {
  it('covers playable beaver plus every WildlifeSpeciesId in SPECIES_CONFIGS', () => {
    const wildlifeIds = Object.keys(SPECIES_CONFIGS) as WildlifeSpeciesId[];
    const catalog = getBestiaryCatalog();
    const catalogIds = new Set(catalog.map((e) => e.id));

    expect(catalogIds.has('beaver')).toBe(true);
    for (const id of wildlifeIds) {
      expect(catalogIds.has(id)).toBe(true);
      expect(BESTIARY_ENTRIES[id]).toBeDefined();
    }
    expect(catalog.length).toBe(wildlifeIds.length + 1);
  });

  it('provides non-empty naturalist notes, behavior states, beaver impact, and valid studio framing for every species', () => {
    const catalog = getBestiaryCatalog();
    for (const entry of catalog) {
      expect(entry.name.trim().length).toBeGreaterThan(2);
      expect(entry.scientificName.trim().length).toBeGreaterThan(3);
      expect(entry.summary.trim().length).toBeGreaterThan(20);
      expect(entry.beaverImpact.trim().length).toBeGreaterThan(15);
      expect(entry.behaviors.length).toBeGreaterThanOrEqual(2);
      for (const b of entry.behaviors) {
        expect(b.state.trim().length).toBeGreaterThan(1);
        expect(b.description.trim().length).toBeGreaterThan(10);
      }
      expect(entry.studioResolved.zoom).toBeGreaterThan(0.5);
      expect(entry.studioResolved.zoom).toBeLessThan(3.0);
    }
  });

  it('orders species monotonically from Keystone Engineer -> Alpine -> River -> Wetland -> Estuary', () => {
    const catalog = getBestiaryCatalog();
    for (let i = 1; i < catalog.length; i++) {
      expect(catalog[i].order).toBeGreaterThan(catalog[i - 1].order);
    }
    expect(catalog[0].id).toBe('beaver');
    expect(catalog[catalog.length - 1].id).toBe('orca');
  });
});
