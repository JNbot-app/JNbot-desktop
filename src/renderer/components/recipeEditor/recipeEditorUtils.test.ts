import {
  RECIPE_DOCUMENT_VERSION,
  literal,
  type RecipeDefinitionV3,
  type RecipeDocumentV3,
  type RecipeStep,
} from '../../../common/recipeV3';
import {
  appendScope,
  canInsertLibraryItem,
  canInsertStep,
  findContainingList,
  findStep,
  mutableListAtPath,
  mutateStep,
  renewStepIds,
  stepOutputScope,
  targetsEqual,
} from './recipeEditorUtils';

const sampleRecipe = (): RecipeDefinitionV3 => ({
  id: 'r-onrun',
  name: 'On Run',
  role: 'onRun',
  enabled: true,
  steps: [
    {
      id: 'if-1',
      kind: 'if',
      match: 'all',
      conditions: [],
      then: [{ id: 'stop-then', kind: 'stop' }],
      otherwise: [
        {
          id: 'par-1',
          kind: 'parallel',
          branches: [
            { id: 'br-a', name: 'A', steps: [{ id: 'rem-nested', kind: 'remember', name: 'x', value: literal(1) }] },
            { id: 'br-b', name: 'B', steps: [] },
          ],
        },
      ],
    },
  ],
});

const sampleDoc = (): RecipeDocumentV3 => ({
  kind: 'recipe',
  version: RECIPE_DOCUMENT_VERSION,
  recipes: [
    sampleRecipe(),
    {
      id: 'r-call',
      name: 'Helper',
      role: 'callable',
      enabled: true,
      outputs: [{ id: 'res', name: 'Result', type: 'string', defaultValue: literal('') }],
      steps: [],
    },
    {
      id: 'r-event',
      name: 'On Chat',
      role: 'event',
      enabled: true,
      trigger: { kind: 'botEvent', eventId: 'chat', mode: 'every', concurrency: 'queue' },
      steps: [],
    },
  ],
});

describe('recipeEditorUtils', () => {
  it('resolves nested lists via mutableListAtPath and rejects invalid slots or branch ids', () => {
    const recipe = sampleRecipe();
    const branchList = mutableListAtPath(recipe, [
      { stepId: 'if-1', slot: 'otherwise' },
      { stepId: 'par-1', slot: 'branch', branchId: 'br-a' },
    ]);
    expect(branchList?.map((s) => s.id)).toEqual(['rem-nested']);

    // Wrong slot for step kind -> undefined
    expect(mutableListAtPath(recipe, [{ stepId: 'if-1', slot: 'steps' }])).toBeUndefined();
    // Missing branch id -> undefined
    expect(
      mutableListAtPath(recipe, [
        { stepId: 'if-1', slot: 'otherwise' },
        { stepId: 'par-1', slot: 'branch', branchId: 'nope' },
      ]),
    ).toBeUndefined();
  });

  it('finds, mutates, and locates containing lists for deeply nested steps', () => {
    const recipe = sampleRecipe();
    expect(findStep(recipe.steps, 'rem-nested')?.kind).toBe('remember');
    expect(findStep(recipe.steps, 'missing')).toBeUndefined();

    const list = findContainingList(recipe.steps, 'rem-nested');
    expect(list?.map((s) => s.id)).toEqual(['rem-nested']);

    const mutated = mutateStep(recipe.steps, 'rem-nested', (s) => {
      if (s.kind === 'remember') s.name = 'updated';
    });
    expect(mutated).toBe(true);
    expect((findStep(recipe.steps, 'rem-nested') as any).name).toBe('updated');
    expect(mutateStep(recipe.steps, 'missing', () => {})).toBe(false);
  });

  it('renewStepIds deep-clones and assigns fresh ids to every nested step and parallel branch', () => {
    const original = sampleRecipe().steps[0];
    const renewed = renewStepIds(original);

    expect(renewed.id).not.toBe(original.id);
    expect(renewed.kind).toBe('if');
    if (renewed.kind === 'if' && original.kind === 'if') {
      expect(renewed.then[0].id).not.toBe(original.then[0].id);
      const origPar = original.otherwise[0];
      const newPar = renewed.otherwise[0];
      if (origPar.kind === 'parallel' && newPar.kind === 'parallel') {
        expect(newPar.id).not.toBe(origPar.id);
        expect(newPar.branches[0].id).not.toBe(origPar.branches[0].id);
        expect(newPar.branches[0].steps[0].id).not.toBe(origPar.branches[0].steps[0].id);
      }
    }
  });

  it('only allows return steps in callable and event recipes, never onRun or unknown recipes', () => {
    const doc = sampleDoc();
    const retStep: RecipeStep = { id: 'ret', kind: 'return' };

    expect(canInsertLibraryItem(doc, { recipeId: 'r-onrun', path: [], index: 0 }, 'logic', 'return')).toBe(false);
    expect(canInsertLibraryItem(doc, { recipeId: 'r-call', path: [], index: 0 }, 'logic', 'return')).toBe(true);
    expect(canInsertLibraryItem(doc, { recipeId: 'r-event', path: [], index: 0 }, 'logic', 'return')).toBe(true);
    expect(canInsertLibraryItem(doc, { recipeId: 'missing', path: [], index: 0 }, 'logic', 'stop')).toBe(false);

    expect(canInsertStep(doc, { recipeId: 'r-onrun', path: [], index: 0 }, retStep)).toBe(false);
    expect(canInsertStep(doc, { recipeId: 'r-call', path: [], index: 0 }, retStep)).toBe(true);
  });

  it('builds stepOutputScope for remember, callRecipe, and waitForEvent, and deduplicates in appendScope', () => {
    const doc = sampleDoc();
    const remScope = stepOutputScope(
      { id: 's-rem', kind: 'remember', name: 'Score', value: literal(0) },
      doc,
    );
    expect(remScope).toEqual([
      {
        key: 's-rem:value',
        label: 'Score',
        group: 'variables',
        value: { kind: 'reference', source: 'saved', sourceId: 's-rem', outputId: 'value' },
      },
    ]);

    const callScope = stepOutputScope(
      { id: 's-call', kind: 'callRecipe', recipeId: 'r-call', inputs: {} },
      doc,
    );
    expect(callScope[0]).toMatchObject({
      key: 's-call:res',
      group: 'variables',
      value: { kind: 'reference', source: 'step', sourceId: 's-call', outputId: 'res' },
    });

    const waitScope = stepOutputScope(
      { id: 's-wait', kind: 'waitForEvent', eventId: 'chat' },
      doc,
    );
    expect(waitScope.length).toBeGreaterThan(0);
    expect(waitScope.every((s) => s.group === 'event')).toBe(true);

    const combined = appendScope(remScope, [...remScope, ...callScope]);
    expect(combined.map((s) => s.key)).toEqual(['s-rem:value', 's-call:res']);
  });

  it('compares InsertTargets accurately across nested paths', () => {
    const a = { recipeId: 'r1', index: 1, path: [{ stepId: 'if-1', slot: 'then' as const }] };
    const b = { recipeId: 'r1', index: 1, path: [{ stepId: 'if-1', slot: 'then' as const }] };
    const c = { recipeId: 'r1', index: 1, path: [{ stepId: 'if-1', slot: 'otherwise' as const }] };
    expect(targetsEqual(a, b)).toBe(true);
    expect(targetsEqual(a, c)).toBe(false);
  });
});
