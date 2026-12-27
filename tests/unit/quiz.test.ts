import { describe, expect, it } from 'vitest';
import { buildStaticAtlasBundle } from '@/state/atlasData';
import {
  ALSO_SUPPLY,
  generateIdentifyQuestion,
  generateQuestionPool,
  generateQuiz,
  OPTION_COUNT,
  UNSAFE_ATTACHMENTS,
  VARIABLE_DRAINAGE,
  VARIABLE_INNERVATION,
  VARIABLE_ORIGIN,
  type QuizQuestion,
} from '@/lib/study/quiz';
import { CLINICAL_QUESTIONS } from '@/data/clinicalQuestions';
import { createRng, shuffle } from '@/lib/study/random';

const { index } = buildStaticAtlasBundle();
const allIds = index.structures.map((s) => s.id);
const regionIds = [...index.regions.regionsById.keys()];
const SEEDS = [1, 7, 42, 2026, 99991];

const EDGE_FOR_KIND: Record<string, { type: string; subjectIs: 'from' | 'to' }> = {
  innervated_by: { type: 'innervates', subjectIs: 'to' },
  innervates: { type: 'innervates', subjectIs: 'from' },
  origin: { type: 'originates_on', subjectIs: 'from' },
  insertion: { type: 'inserts_on', subjectIs: 'from' },
  branch_of: { type: 'branches_from', subjectIs: 'from' },
  continues_as: { type: 'continues_as', subjectIs: 'from' },
  drains_into: { type: 'drains_into', subjectIs: 'from' },
  supplied_by: { type: 'supplies', subjectIs: 'to' },
};

/** Independent check: does the graph contain a direct edge (any type) between a and b? */
function directlyLinked(a: string, b: string): boolean {
  return index.relationships.some((r) => (r.from === a && r.to === b) || (r.from === b && r.to === a));
}

/** Is one nerve or artery before or after the other on the same path? Sister branches are not. */
function samePath(a: string, b: string): boolean {
  const above = (start: string) => {
    const seen = new Set([start]);
    for (const queue = [start]; queue.length > 0; ) {
      const id = queue.pop()!;
      for (const r of index.relationships) {
        const parent = r.type === 'branches_from' && r.from === id ? r.to : r.type === 'continues_as' && r.to === id ? r.from : null;
        if (parent && !seen.has(parent)) queue.push(parent);
        if (parent) seen.add(parent);
      }
    }
    return seen;
  };
  return above(a).has(b) || above(b).has(a);
}

function assertClinicalSafe(q: QuizQuestion): void {
  // The subject is the answer, so the 3D view has to hide it until the student picks.
  expect(q.hideSubject, q.key).toBe(true);
  expect(q.subjectId).toBe(q.answerId);
  // The explanation is a cited fact of the answer, word for word.
  const concept = index.conceptsById.get(index.structuresById.get(q.answerId)!.conceptId)!;
  const fact = concept.description?.clinical?.find((f) => f.value === q.explanation);
  expect(fact, q.key).toBeDefined();
  expect(q.sources).toEqual(fact!.sources);
  expect(q.sources!.length).toBeGreaterThan(0);
  expect(new Set(q.options.map((o) => o.label)).size).toBe(OPTION_COUNT);
}

function assertQuestionSafe(q: QuizQuestion): void {
  expect(q.options).toHaveLength(OPTION_COUNT);
  expect(new Set(q.options.map((o) => o.structureId)).size).toBe(OPTION_COUNT);
  expect(q.options.filter((o) => q.correctIds.includes(o.structureId)).map((o) => o.structureId)).toEqual([q.answerId]);
  if (q.kind === 'clinical') return assertClinicalSafe(q);
  const subjectSide = index.structuresById.get(q.subjectId)?.side;
  for (const o of q.options) expect(index.structuresById.get(o.structureId)?.side).toBe(subjectSide);
  if (q.kind === 'identify') return;
  const spec = EDGE_FOR_KIND[q.kind];
  expect(spec).toBeDefined();
  // Every correct id is backed by an evidence edge of the right type touching the subject.
  for (const correctId of q.correctIds) {
    const backed = q.evidenceEdgeIds.some((edgeId) => {
      const r = index.relationshipsById.get(edgeId);
      if (!r || r.type !== spec!.type) return false;
      return spec!.subjectIs === 'from' ? r.from === q.subjectId && r.to === correctId : r.to === q.subjectId && r.from === correctId;
    });
    expect(backed, `${q.key}: ${correctId} unbacked`).toBe(true);
  }
  // Distractors are never linked to the subject or hierarchically related to a correct answer.
  for (const o of q.options) {
    if (o.structureId === q.answerId) continue;
    expect(directlyLinked(q.subjectId, o.structureId), `${q.key}: distractor ${o.structureId} linked to subject`).toBe(false);
    for (const c of q.correctIds) {
      expect(samePath(c, o.structureId), `${q.key}: distractor ${o.structureId} related to ${c}`).toBe(false);
    }
  }
  // The answer edge carries no qualifying note.
  const answerEdge = q.evidenceEdgeIds
    .map((id) => index.relationshipsById.get(id))
    .find((r) => r && (spec!.subjectIs === 'from' ? r.to === q.answerId : r.from === q.answerId));
  expect(answerEdge?.note ?? '').not.toMatch(/half|variab|indirect|accessory|dual/i);
}

describe('random', () => {
  it('is deterministic and shuffle is a permutation', () => {
    const a = createRng(5);
    const b = createRng(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    const items = [1, 2, 3, 4, 5, 6];
    expect(shuffle(items, createRng(3)).sort()).toEqual(items);
  });
});

describe('quiz generation on the real atlas', () => {
  it('every question in every pool is safe (all seeds, whole atlas)', () => {
    let total = 0;
    for (const seed of SEEDS) {
      const pool = generateQuestionPool(index, { subjectIds: allIds, seed });
      total += pool.length;
      pool.forEach(assertQuestionSafe);
    }
    expect(total).toBeGreaterThan(100);
  });

  it('covers every question kind', () => {
    const kinds = new Set(generateQuestionPool(index, { subjectIds: allIds, seed: 1 }).map((q) => q.kind));
    for (const kind of Object.keys(EDGE_FOR_KIND)) expect(kinds, kind).toContain(kind);
  });

  it('every clinical question has its fact, real options and no give-away', () => {
    expect(new Set(CLINICAL_QUESTIONS.map((c) => c.answer)).size).toBe(CLINICAL_QUESTIONS.length);
    const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{5,}/g) ?? []);
    const common = new Set(['nerve', 'artery', 'branch', 'superior', 'inferior', 'anterior', 'posterior', 'bones', 'lymph', 'nodes', 'gland', 'gyrus', 'vertebra', 'carpal', 'metacarpal', 'common', 'femoral']);
    for (const item of CLINICAL_QUESTIONS) {
      const concept = index.conceptsById.get(item.answer);
      expect(concept, item.answer).toBeDefined();
      const matches = concept!.description?.clinical?.filter((f) => f.value.startsWith(item.fact)) ?? [];
      expect(matches, `${item.answer}: "${item.fact}"`).toHaveLength(1);
      expect(new Set([item.answer, ...item.wrong]).size).toBe(OPTION_COUNT);
      for (const id of item.wrong) expect(index.structures.some((s) => s.conceptId === id), id).toBe(true);
      const prompt = words(item.prompt);
      const shared = [...words(concept!.name.value)].filter((w) => prompt.has(w) && !common.has(w));
      expect(shared, `${item.answer}: the prompt names the answer`).toEqual([]);
    }
    const pool = generateQuestionPool(index, { subjectIds: allIds, seed: 1, kinds: ['clinical'] });
    expect(pool).toHaveLength(CLINICAL_QUESTIONS.length);
  });

  it('never offers a parent or a branch of the answer in a clinical question', () => {
    for (const q of generateQuestionPool(index, { subjectIds: allIds, seed: 1, kinds: ['clinical'] })) {
      for (const o of q.options) {
        if (o.structureId === q.answerId) continue;
        expect(samePath(q.answerId, o.structureId), `${q.key}: ${o.structureId}`).toBe(false);
      }
    }
  });

  it('builds safe 10-question quizzes for every region', () => {
    for (const regionId of regionIds) {
      const members = [...index.regions.getExpandedMembers(regionId)];
      for (const seed of SEEDS) {
        const quiz = generateQuiz(index, { subjectIds: members.length ? members : allIds, seed, count: 10 });
        quiz.forEach(assertQuestionSafe);
        expect(new Set(quiz.map((q) => q.key)).size).toBe(quiz.length);
      }
    }
  });

  it('is deterministic for a seed and varies across seeds', () => {
    const a = generateQuiz(index, { subjectIds: allIds, seed: 11 });
    const b = generateQuiz(index, { subjectIds: allIds, seed: 11 });
    const c = generateQuiz(index, { subjectIds: allIds, seed: 12 });
    expect(a).toEqual(b);
    expect(a.map((q) => q.key)).not.toEqual(c.map((q) => q.key));
    expect(a).toHaveLength(10);
  });

  it('never asks about split innervation without its qualifier (FDP)', () => {
    const pool = generateQuestionPool(index, { subjectIds: ['flexor_digitorum_profundus_right'], seed: 1 });
    expect(pool.find((q) => q.kind === 'innervated_by')).toBeUndefined();
  });

  it('keeps the parent nerve out of the wrong answers (extensor digitorum ← posterior interosseous nerve)', () => {
    for (const seed of SEEDS) {
      const q = generateQuestionPool(index, { subjectIds: ['extensor_digitorum_right'], seed }).find((x) => x.kind === 'innervated_by');
      expect(q?.answerId).toBe('posterior_interosseous_nerve_right');
      const ids = q?.options.map((o) => o.structureId) ?? [];
      expect(ids).not.toContain('radial_nerve_right');
      expect(ids).not.toContain('deep_branch_of_radial_nerve_right');
    }
  });

  it('never marks a disputed or indirect attachment as a wrong answer', () => {
    for (const [muscle, bones] of Object.entries(UNSAFE_ATTACHMENTS)) {
      expect(index.conceptsById.get(muscle)?.description.kind, muscle).toBe('muscle');
      for (const bone of bones) expect(index.conceptsById.get(bone)?.description.kind, bone).toBe('bone');
    }
    const concept = (id: string) => index.structuresById.get(id)!.conceptId;
    let asked = 0;
    for (const seed of SEEDS) {
      for (const q of generateQuestionPool(index, { subjectIds: allIds, seed, kinds: ['origin', 'insertion'] })) {
        const unsafe = UNSAFE_ATTACHMENTS[concept(q.subjectId)];
        if (!unsafe) continue;
        asked += 1;
        for (const option of q.options) {
          if (!q.correctIds.includes(option.structureId)) expect(unsafe, q.key).not.toContain(concept(option.structureId));
        }
      }
    }
    expect(asked).toBeGreaterThan(0);
  });

  it('never marks a vein further along the route, or a known variant ending, as a wrong answer', () => {
    for (const [vein, endings] of Object.entries(VARIABLE_DRAINAGE)) {
      for (const id of [vein, ...endings]) expect(index.conceptsById.get(id)?.description.kind, id).toBe('vein');
    }
    const next = (id: string) => index.relationships.filter((r) => r.type === 'drains_into' && r.from === id).map((r) => r.to);
    let asked = 0;
    for (const seed of SEEDS) {
      for (const q of generateQuestionPool(index, { subjectIds: allIds, seed, kinds: ['drains_into'] })) {
        asked += 1;
        const route = new Set<string>();
        for (const queue = next(q.subjectId); queue.length > 0; ) {
          const id = queue.pop()!;
          if (!route.has(id)) queue.push(...next(id));
          route.add(id);
        }
        const variable = VARIABLE_DRAINAGE[index.structuresById.get(q.subjectId)!.conceptId] ?? [];
        for (const { structureId } of q.options) {
          if (q.correctIds.includes(structureId)) continue;
          expect(route.has(structureId), `${q.key} offers ${structureId}`).toBe(false);
          expect(variable, q.key).not.toContain(index.structuresById.get(structureId)!.conceptId);
        }
      }
    }
    expect(asked).toBeGreaterThan(0);
  });

  it('offers only vessels and nerves that others join or leave, and no known variant origin of an artery', () => {
    for (const [artery, origins] of Object.entries(VARIABLE_ORIGIN)) {
      for (const id of [artery, ...origins]) expect(index.conceptsById.get(id)?.description.kind, id).toBe('artery');
    }
    const joined = new Set(index.relationships.filter((r) => ['branches_from', 'continues_as', 'drains_into'].includes(r.type)).map((r) => r.to));
    let asked = 0;
    for (const seed of SEEDS) {
      for (const q of generateQuestionPool(index, { subjectIds: allIds, seed, kinds: ['branch_of', 'continues_as', 'drains_into'] })) {
        asked += 1;
        const variable = VARIABLE_ORIGIN[index.structuresById.get(q.subjectId)!.conceptId] ?? [];
        for (const { structureId } of q.options) {
          expect(joined.has(structureId), `${q.key} offers ${structureId}`).toBe(true);
          if (!q.correctIds.includes(structureId)) expect(variable, q.key).not.toContain(index.structuresById.get(structureId)!.conceptId);
        }
      }
    }
    expect(asked).toBeGreaterThan(0);
  });

  it('still asks about the arm nerves that the brachial plexus joins together', () => {
    const asked = new Set(generateQuestionPool(index, { subjectIds: allIds, seed: 1, kinds: ['innervated_by'] }).map((q) => q.subjectId));
    for (const muscle of ['extensor_digitorum_right', 'serratus_anterior_right', 'latissimus_dorsi_left', 'supraspinatus_right']) expect(asked, muscle).toContain(muscle);
  });

  it('never offers a nerve that supplies the muscle in some people as a wrong answer', () => {
    const concept = (id: string) => index.structuresById.get(id)!.conceptId;
    for (const [muscle, nerves] of Object.entries(VARIABLE_INNERVATION)) {
      expect(index.conceptsById.get(muscle)?.description.kind, muscle).toBe('muscle');
      for (const nerve of nerves) expect(index.conceptsById.get(nerve)?.description.kind, nerve).toBe('nerve');
    }
    for (const seed of SEEDS) {
      for (const q of generateQuestionPool(index, { subjectIds: allIds, seed, kinds: ['innervated_by', 'innervates'] })) {
        for (const { structureId } of q.options) {
          if (q.correctIds.includes(structureId)) continue;
          const [muscle, nerve] = q.kind === 'innervated_by' ? [q.subjectId, structureId] : [structureId, q.subjectId];
          expect(VARIABLE_INNERVATION[concept(muscle)] ?? [], q.key).not.toContain(concept(nerve));
        }
      }
    }
  });

  it('asks for the artery of an organ only when its other arteries are listed, and never offers those as wrong', () => {
    for (const seed of SEEDS) {
      for (const q of generateQuestionPool(index, { subjectIds: allIds, seed, kinds: ['supplied_by'] })) {
        const others = ALSO_SUPPLY[index.structuresById.get(q.subjectId)!.conceptId];
        expect(others, q.key).toBeDefined();
        for (const o of q.options) if (o.structureId !== q.answerId) expect(others, q.key).not.toContain(index.structuresById.get(o.structureId)!.conceptId);
      }
    }
  });

  it('offers arteries from the same part of the body as the organ', () => {
    for (const seed of SEEDS) {
      for (const q of generateQuestionPool(index, { subjectIds: allIds, seed, kinds: ['supplied_by'] })) {
        const parts = ['head', 'neck', 'thorax', 'abdomen', 'pelvis'].filter((id) => index.regions.isStructureInRegion(q.subjectId, id));
        for (const o of q.options) if (o.structureId !== q.answerId) {
          expect(parts.some((id) => index.regions.isStructureInRegion(o.structureId, id)), `${q.key}: ${o.label}`).toBe(true);
        }
      }
    }
  });

  it('pronator teres is innervated by the median nerve', () => {
    const q = generateQuestionPool(index, { subjectIds: ['pronator_teres_right'], seed: 3 }).find((x) => x.kind === 'innervated_by');
    expect(q?.answerId).toBe('median_nerve_right');
    expect(q?.prompt).toBe('Which nerve innervates Pronator teres (right)?');
  });
});

describe('identify questions', () => {
  it('asks to name a bound structure with same-side, same-system distractors', () => {
    const forearm = [...index.regions.getExpandedMembers('forearm_left')];
    for (const seed of SEEDS) {
      const q = generateIdentifyQuestion(index, forearm, seed);
      expect(q).not.toBeNull();
      assertQuestionSafe(q!);
      expect(index.structuresById.get(q!.subjectId)?.geometry).toBe('bound');
    }
  });

  it('never offers a muscle whose nerve is unknown as a wrong answer', () => {
    const innervated = new Set(index.relationships.filter((r) => r.type === 'innervates').map((r) => r.to));
    expect(innervated.has('opponens_digiti_minimi_muscle_of_foot_right')).toBe(false);
    for (const seed of SEEDS) {
      for (const q of generateQuestionPool(index, { subjectIds: allIds, seed, kinds: ['innervates'] })) {
        for (const o of q.options) expect(innervated.has(o.structureId), `${q.key}: ${o.label}`).toBe(true);
      }
    }
  });

  it('takes wrong answers from the same limb as the question', () => {
    const limbs = (id: string) =>
      index.regions.getRegionsForStructure(id).filter((r) => index.regions.getAncestors(r).length === 0);
    for (const seed of SEEDS) {
      const questions = [
        // The wrong answers of clinical questions are chosen by hand, so they are not checked here.
        ...generateQuestionPool(index, { subjectIds: allIds, seed }).filter((q) => q.kind !== 'clinical'),
        ...Array.from({ length: 40 }, (_, i) => generateIdentifyQuestion(index, allIds, seed + i)).filter((q) => q !== null),
      ];
      for (const q of questions) {
        const home = [...limbs(q.subjectId), ...limbs(q.answerId)];
        for (const o of q.options) {
          if (o.structureId === q.answerId) continue;
          expect(limbs(o.structureId).some((r) => home.includes(r)), `${q.key}: ${o.label}`).toBe(true);
        }
      }
    }
  });
});
