import { predict, trainGbdt, type Dataset } from '../../src/main/src/workers/brain/gbdt';

/** Deterministic PRNG (mulberry32) so tests never flake on feature subsampling. */
function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Brain GBDT', () => {
  it('learns a separable binary classification boundary and assigns gain to the informative feature', async () => {
    const rng = makeRng(1);
    const makeData = (n: number): Dataset => {
      const x: number[][] = [];
      const y: number[] = [];
      for (let i = 0; i < n; i++) {
        const signal = rng() * 10;
        const noise = rng() * 10;
        x.push([signal, noise, 42]); // col 2 is constant and must be skipped
        y.push(signal > 5 ? 1 : 0);
      }
      return { x, y };
    };

    const train = makeData(200);
    const valid = makeData(80);
    const res = await trainGbdt(train, valid, 3, 'binary', 2, {
      rounds: 25,
      maxDepth: 3,
      minLeaf: 5,
      featureFraction: 1,
      balance: 0,
    });

    expect(res.accuracy).toBeGreaterThan(0.9);
    expect(res.gain[0]).toBeGreaterThan(res.gain[1] * 5);
    expect(res.gain[2]).toBe(0);

    const [pLow] = predict(res.model, [1, 5, 42]);
    const [pHigh] = predict(res.model, [9, 5, 42]);
    expect(pLow).toBeLessThan(0.2);
    expect(pHigh).toBeGreaterThan(0.8);
  });

  it('recalibrates base log-odds on imbalanced binary data so mean predicted probability matches empirical frequency', async () => {
    const rng = makeRng(7);
    const x: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 300; i++) {
      const rare = i < 30; // 10% positive rate
      const f0 = rare ? 8 + rng() : rng() * 6;
      x.push([f0]);
      y.push(rare ? 1 : 0);
    }
    const data: Dataset = { x, y };
    const res = await trainGbdt(data, data, 1, 'binary', 2, {
      rounds: 20,
      maxDepth: 2,
      minLeaf: 5,
      featureFraction: 1,
      balance: 1,
    });

    const meanPred =
      x.reduce((sum, row) => sum + predict(res.model, row)[0], 0) / x.length;
    expect(meanPred).toBeCloseTo(0.1, 1);
  });

  it('trains multiclass models whose predicted probabilities sum to 1 and separate 3 classes', async () => {
    const rng = makeRng(13);
    const makeData = (n: number): Dataset => {
      const x: number[][] = [];
      const y: number[] = [];
      for (let i = 0; i < n; i++) {
        const cls = i % 3;
        const center = cls * 10;
        x.push([center + rng() * 2, rng()]);
        y.push(cls);
      }
      return { x, y };
    };

    const res = await trainGbdt(makeData(180), makeData(60), 2, 'multiclass', 3, {
      rounds: 25,
      maxDepth: 3,
      minLeaf: 5,
      featureFraction: 1,
      balance: 0,
    });

    expect(res.accuracy).toBeGreaterThan(0.95);
    for (let cls = 0; cls < 3; cls++) {
      const probs = predict(res.model, [cls * 10 + 1, 0.5]);
      expect(probs).toHaveLength(3);
      expect(probs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      const predicted = probs.indexOf(Math.max(...probs));
      expect(predicted).toBe(cls);
    }
  });

  it('trains regression models and reduces MSE on a piecewise function', async () => {
    const rng = makeRng(21);
    const makeData = (n: number): Dataset => {
      const x: number[][] = [];
      const y: number[] = [];
      for (let i = 0; i < n; i++) {
        const v = rng() * 10;
        x.push([v]);
        y.push(v < 5 ? -3 : 7);
      }
      return { x, y };
    };

    const res = await trainGbdt(makeData(160), makeData(60), 1, 'regression', 1, {
      rounds: 35,
      learningRate: 0.2,
      maxDepth: 2,
      minLeaf: 5,
      featureFraction: 1,
    });

    expect(res.accuracy).toBeUndefined();
    expect(res.validLoss).toBeLessThan(1);
    expect(predict(res.model, [1])[0]).toBeCloseTo(-3, 0);
    expect(predict(res.model, [9])[0]).toBeCloseTo(7, 0);
  });

  it('learns default NaN split direction and handles all-NaN features without producing NaN predictions', async () => {
    const x: number[][] = [];
    const y: number[] = [];
    // Low values (< 5) -> class 0; high values (> 5) AND NaNs -> class 1
    for (let i = 0; i < 60; i++) {
      x.push([i * 0.05, Number.NaN]);
      y.push(0);
    }
    for (let i = 0; i < 60; i++) {
      x.push([10 + i * 0.05, Number.NaN]);
      y.push(1);
    }
    for (let i = 0; i < 40; i++) {
      x.push([Number.NaN, Number.NaN]);
      y.push(1);
    }
    const data: Dataset = { x, y };
    const res = await trainGbdt(data, data, 2, 'binary', 2, {
      rounds: 20,
      maxDepth: 2,
      minLeaf: 5,
      featureFraction: 1,
      balance: 0,
    });

    const [pNan] = predict(res.model, [Number.NaN, Number.NaN]);
    const [pLow] = predict(res.model, [1, Number.NaN]);
    expect(Number.isFinite(pNan)).toBe(true);
    expect(pNan).toBeGreaterThan(0.8);
    expect(pLow).toBeLessThan(0.2);
    expect(res.gain[1]).toBe(0);
  });

  it('stops early when validation loss stops improving', async () => {
    // Purely constant features: no splits can improve loss after round 1
    const data: Dataset = {
      x: Array.from({ length: 40 }, () => [1, 1]),
      y: Array.from({ length: 40 }, (_, i) => i % 2),
    };
    const res = await trainGbdt(data, data, 2, 'binary', 2, {
      rounds: 50,
      earlyStop: 3,
      featureFraction: 1,
      balance: 0,
    });

    expect(res.rounds).toBeLessThan(10);
    expect(res.model.trees.length).toBe(res.rounds);
  });
});
