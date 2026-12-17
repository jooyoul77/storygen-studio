const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planBatch, runBatch, reportToProgress, pollReporter } = require('../src/services/comfyBatch');
const progress = require('../src/services/progress');

const seven = Array.from({ length: 7 }, (_, i) => ({
  index: i, description: 'shot ' + i, prompt: 'prompt ' + i,
  motion: i === 0 ? { kind: 'still' } : { kind: 'i2v', i2v_prompt: 'move ' + i },
}));

test('planner puts all images first, then i2v with maxI2v cap', () => {
  const plan = planBatch(seven);
  assert.deepEqual(plan.phases.map(p => p.id), ['images', 'i2v']);
  assert.equal(plan.phases[0].items.length, 7);
  assert.equal(plan.phases[1].items.length, 6);
  assert.equal(plan.maxI2v, null);

  const capped = planBatch(seven, { maxI2v: 1 });
  assert.equal(capped.phases[1].items.length, 1);
  assert.equal(capped.phases[1].items[0].index, 1);

  const none = planBatch(seven, { maxI2v: 0 });
  assert.equal(none.phases[1].items.length, 0);
});

test('runner completes every image before the first i2v and never exceeds concurrency 1', async () => {
  const plan = planBatch(seven, { maxI2v: 2 });
  const order = [];
  let active = 0;
  let peak = 0;
  const events = [];
  const handlers = {
    generateImage: async (shot, { index }) => {
      active++; peak = Math.max(peak, active);
      order.push('image:' + index);
      await new Promise(r => setTimeout(r, 3));
      active--;
      return { assetId: 'a' + index };
    },
    generateI2v: async (shot, { index }) => {
      active++; peak = Math.max(peak, active);
      order.push('i2v:' + index);
      await new Promise(r => setTimeout(r, 3));
      active--;
      return { clip: 'c' + index };
    },
  };
  const result = await runBatch(plan, handlers, { onProgress: e => events.push(e) });
  assert.equal(result.peakConcurrency, 1);
  const firstI2v = order.findIndex(x => x.startsWith('i2v:'));
  const lastImage = order.map(x => x.startsWith('image:')).lastIndexOf(true);
  assert.ok(lastImage < firstI2v, 'all images must finish before first i2v: ' + order.join(','));
  assert.equal(order.filter(x => x.startsWith('image:')).length, 7);
  assert.equal(order.filter(x => x.startsWith('i2v:')).length, 2);
  assert.equal(result.images.filter(r => r.status === 'completed').length, 7);
  assert.equal(result.i2v.filter(r => r.status === 'completed').length, 2);
  assert.ok(events.some(e => e.phase === 'images' && e.completed === 1 && e.percent === Math.round(100 / 7)));
  assert.ok(events.some(e => e.phase === 'images' && e.percent === 100));
  assert.ok(events.some(e => e.phase === 'i2v' && e.status === 'completed'));
});

test('i2v failure marks zoompan fallback and continues; image failure excludes its i2v job', async () => {
  const shots = seven.slice(1, 5); // four i2v shots
  const plan = planBatch(shots);
  const called = [];
  const result = await runBatch(plan, {
    generateImage: async (shot, { index }) => {
      called.push('image:' + index);
      if (index === 2) throw new Error('comfy image failed');
      return { assetId: 'a' + index };
    },
    generateI2v: async (shot, { index }) => {
      called.push('i2v:' + index);
      if (index === 1) throw new Error('CUDA out of memory');
      return { clip: 'c' + index };
    },
  });
  assert.equal(result.images.find(r => r.index === 2).status, 'failed');
  assert.equal(result.i2v.find(r => r.index === 1).status, 'fallback');
  assert.equal(result.i2v.find(r => r.index === 1).fallback, 'zoompan');
  assert.equal(result.i2v.find(r => r.index === 3).status, 'completed');
  assert.equal(result.i2v.some(r => r.index === 2 && r.status === 'completed'), false);
  assert.equal(result.i2v.find(r => r.index === 2).status, 'skipped');
  assert.equal(called.includes('i2v:2'), false);
});

test('progress reporters update stages, shots and poll attempts', () => {
  progress.reset();
  const job = progress.startJob({
    kind: 'comfy', title: 'batch',
    stages: [{ id: 'images', label: '이미지', weight: 60 }, { id: 'i2v', label: 'i2v', weight: 40 }],
    shots: [0, 1, 2, 3].map(i => ({ index: i, label: '컷 ' + (i + 1), status: 'pending', percent: 0 })),
  });
  const report = reportToProgress(job.id, progress);
  report({ phase: 'images', index: 0, completed: 1, total: 4, percent: 25, status: 'completed', shotPercent: 100 });
  let snapshot = progress.getJob(job.id);
  assert.equal(snapshot.stages.find(s => s.id === 'images').percent, 25);
  assert.equal(snapshot.shots[0].status, 'completed');
  assert.equal(snapshot.shots[0].percent, 100);
  assert.equal(snapshot.stage, 'images');

  const poll = pollReporter(job.id, 1, progress, { from: 10, to: 90 });
  poll({ attempt: 150, maxAttempts: 300 });
  snapshot = progress.getJob(job.id);
  assert.equal(snapshot.shots[1].status, 'rendering');
  assert.equal(snapshot.shots[1].percent, 50);

  report({ phase: 'images', index: 3, completed: 4, total: 4, percent: 100, status: 'completed', shotPercent: 100 });
  snapshot = progress.getJob(job.id);
  assert.equal(snapshot.stages.find(s => s.id === 'images').status, 'done');
  assert.ok(snapshot.percent >= 60);
  progress.reset();
});
