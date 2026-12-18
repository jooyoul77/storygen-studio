// 원클릭 완제품 굽기 검증: mock sian_to_video.py로 export→spawn→진행률→MP4 등록, 취소, 실패, 환경 오류.
// 실제 GPU·ComfyUI·네트워크 없이 임시 폴더만 사용한다.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-bake-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.SIAN_EXPORT_DIR = path.join(temp, 'exports');
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_)/.test(key)) delete process.env[key];
}
process.env.LLM_PROVIDER = 'manual';
process.env.IMAGE_PROVIDER = 'comfyui';
process.env.VIDEO_PROVIDER = 'local';
process.env.SIAN_PYTHON = process.env.SIAN_PYTHON || 'python3';

const mockShortMaker = path.join(temp, 'mock-short-maker');
fs.mkdirSync(path.join(mockShortMaker, 'scripts'), { recursive: true });
fs.writeFileSync(path.join(mockShortMaker, 'scripts', 'sian_to_video.py'), String.raw`
import argparse, json, os, sys, time
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument('--shots', required=True)
ap.add_argument('--overlays')
ap.add_argument('--visuals')
ap.add_argument('--out-dir')
ap.add_argument('--name', default='sian')
ap.add_argument('--width')
ap.add_argument('--height')
ap.add_argument('--fps')
ap.add_argument('--motion')
ap.add_argument('--max-i2v')
ap.add_argument('--json-out')
args, _unknown = ap.parse_known_args()

out = Path(args.out_dir or '.')
out.mkdir(parents=True, exist_ok=True)
shots = json.loads(Path(args.shots).read_text(encoding='utf-8'))
overlays = json.loads(Path(args.overlays).read_text(encoding='utf-8')) if args.overlays else {'overlays': []}
visuals = json.loads(Path(args.visuals).read_text(encoding='utf-8')) if args.visuals else {'shots': {}}
(out / 'mock-report.json').write_text(json.dumps({
    'shots': len(shots.get('shots', [])),
    'overlays': len(overlays.get('overlays', [])),
    'visuals': len(visuals.get('shots', {})),
    'paths_exist': all(p and Path(p).exists() for p in [args.shots, args.overlays, args.visuals]),
    'motion': args.motion,
    'width': args.width,
    'height': args.height,
    'name': args.name,
}, ensure_ascii=False), encoding='utf-8')
print('컷 %d개 · 총 35.0초 · 출력 %s' % (len(shots.get('shots', [])), out), flush=True)
sleep = float(os.environ.get('MOCK_BAKE_SLEEP', '0') or 0)
pidfile = os.environ.get('MOCK_BAKE_PIDFILE')
if pidfile:
    Path(pidfile).write_text(str(os.getpid()), encoding='utf-8')
if sleep:
    time.sleep(sleep)
if os.environ.get('MOCK_BAKE_FAIL'):
    print('mock renderer failure', file=sys.stderr, flush=True)
    sys.exit(3)
print('모션 클립 0개 완료 (Wan2.2 구간 0개)', flush=True)
print('자막·오버레이 PNG 렌더 완료', flush=True)
print('오디오 믹스 완료', flush=True)
video = out / ('%s.mp4' % args.name)
video.write_bytes(b'mock-bake-mp4:' + args.name.encode())
print('최종 mux 완료', flush=True)
partial = os.environ.get('MOCK_BAKE_PARTIAL')
if partial:
    gates = {
        'G1_plan': {'ok': True, 'shots': len(shots.get('shots', []))},
        'G2_duration': {'ok': False, 'actual': 59.93, 'expect': 65.0},
        'G3_audio': {'ok': partial != 'audio', 'codec': 'aac'},
        'G4_format': {'ok': partial != 'format', 'codec': 'h264', 'size': '1080x1920'},
        'G5_overlays': {'ok': True},
        'G6_grid': {'ok': True},
    }
    report = {'schema': 'sian_report_v1', 'name': args.name, 'project': {'duration_s': 65.0},
              'files': {'video': str(video), 'report': args.json_out}, 'gates': gates}
    if args.json_out:
        Path(args.json_out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json_out).write_text(json.dumps(report, ensure_ascii=False), encoding='utf-8')
    print('RESULT ' + json.dumps({'ok': False, 'video': str(video), 'duration': 59.93,
          'gates': {k: v.get('ok') for k, v in gates.items()}}, ensure_ascii=False), flush=True)
    sys.exit(3)
print('RESULT ' + json.dumps({'ok': True, 'video': str(video), 'duration': 35.0,
      'gates': {'G0_render': True, 'G2_duration': True}, 'i2v': 0,
      'bytes': video.stat().st_size}, ensure_ascii=False), flush=True)
`, 'utf8');
process.env.SHORT_MAKER_DIR = mockShortMaker;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/rabbit_bathroom_7.json'), 'utf8'));
const app = require('../src/app');
const dbModule = require('../src/services/db');
const progress = require('../src/services/progress');
const autopilot = require('../src/services/autopilot');
const bake = require('../src/services/bake');
const { videoDir } = require('../src/services/assets');
let server;
let api;

before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  api = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

const requestJson = async (method, route, data) => {
  const res = await fetch(api + '/api' + route, data === undefined ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitJob = async (jobId, timeoutMs = 15000) => {
  const seen = [];
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { status, body } = await requestJson('GET', '/progress/' + encodeURIComponent(jobId));
    assert.equal(status, 200);
    seen.push(body.job);
    if (body.job.status !== 'running') return { job: body.job, seen };
    await sleep(10);
  }
  throw new Error('bake job did not finish in time');
};
const waitRun = async (projectId, timeoutMs = 15000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { body } = await requestJson('GET', '/projects/' + projectId + '/bake');
    if (body.run && body.run.status !== 'running') return body.run;
    await sleep(10);
  }
  throw new Error('bake run did not finish in time');
};
const waitFile = async (file, timeoutMs = 8000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
    await sleep(10);
  }
  throw new Error('file was not written in time: ' + file);
};

async function createProject(title = '굽기 테스트') {
  const imported = await requestJson('POST', '/bridge/import', { bridge: fixture });
  assert.equal(imported.status, 200);
  const saved = await requestJson('POST', '/gallery', {
    title, storyboard: imported.body.project.storyboard,
    style: imported.body.project.style, aspect: imported.body.project.aspect, videos: [],
  });
  assert.equal(saved.status, 200);
  return saved.body.story.id;
}

test('one-click bake exports the sian bundle, runs sian_to_video.py, and registers the mp4', async () => {
  delete process.env.MOCK_BAKE_FAIL;
  delete process.env.MOCK_BAKE_SLEEP;
  progress.reset();
  bake.resetRuns();
  autopilot.resetRuns();
  const projectId = await createProject();

  const beforeRun = await requestJson('GET', '/projects/' + projectId + '/bake');
  assert.equal(beforeRun.status, 200);
  assert.equal(beforeRun.body.run, null);

  const started = await requestJson('POST', '/projects/' + projectId + '/bake', {});
  assert.equal(started.status, 202);
  assert.equal(started.body.jobId, started.body.progressJobId);
  assert.equal(started.body.status, 'running');

  const { job, seen } = await waitJob(started.body.jobId);
  assert.equal(job.kind, 'bake');
  assert.equal(job.status, 'done');
  assert.equal(job.percent, 100);
  for (const stage of ['export', 'render', 'register']) {
    assert.equal(job.stages.find(s => s.id === stage).status, 'done', stage);
  }
  assert.ok(seen.some(snapshot => snapshot.status === 'running' && snapshot.percent > 0 && snapshot.percent < 100));

  const run = await waitRun(projectId);
  assert.ok(run.log.some(line => /모션 클립|자막|오디오 믹스|최종 mux/.test(line)), 'sian log lines are kept in the run summary');
  assert.equal(run.status, 'done');
  assert.equal(run.ready, true);
  assert.match(run.video.url, /\/videos\/bake_[a-f0-9]{24}\.mp4$/);
  assert.ok(fs.existsSync(path.join(videoDir, run.video.file)));
  assert.ok(run.video.bytes > 0);
  assert.equal(run.gates.G0_render, true);

  const mockReport = JSON.parse(fs.readFileSync(path.join(run.outDir, 'render', 'mock-report.json'), 'utf8'));
  assert.equal(mockReport.shots, 7);
  assert.equal(mockReport.overlays, 7);
  assert.equal(mockReport.visuals, 7);
  assert.equal(mockReport.paths_exist, true);
  assert.equal(mockReport.width, '1080');
  assert.equal(mockReport.height, '1920');

  const fetched = await requestJson('GET', '/projects/' + projectId);
  const videos = fetched.body.story.videos;
  assert.equal(videos.length, 1);
  assert.equal(videos[0].kind, 'bake');
  assert.equal(videos[0].url, run.video.url);
  assert.equal(videos[0].file, run.video.file);
  assert.equal(videos[0].duration, 35.0);
  const served = await fetch(api + '/videos/' + videos[0].file);
  assert.equal(served.status, 200);
  const body = Buffer.from(await served.arrayBuffer());
  assert.equal(body.length, run.video.bytes);
});

test('bake conflicts: duplicate bake and running autopilot are rejected', async () => {
  progress.reset();
  bake.resetRuns();
  autopilot.resetRuns();
  const projectId = await createProject('충돌 테스트');
  const pidfile = path.join(temp, 'conflict.pid');
  process.env.MOCK_BAKE_SLEEP = '30';
  process.env.MOCK_BAKE_PIDFILE = pidfile;
  const started = await requestJson('POST', '/projects/' + projectId + '/bake', {});
  assert.equal(started.status, 202);
  await waitFile(pidfile);

  const duplicate = await requestJson('POST', '/projects/' + projectId + '/bake', {});
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.jobId, started.body.jobId);

  const autopilotBlocked = await requestJson('POST', '/projects/' + projectId + '/autopilot', {});
  assert.equal(autopilotBlocked.status, 409);
  assert.match(autopilotBlocked.body.error, /굽기/);

  try {
    const canceled = await requestJson('POST', '/progress/' + started.body.jobId + '/cancel');
    assert.equal(canceled.status, 200);
    assert.equal(canceled.body.canceled, true);
    const run = await waitRun(projectId);
    assert.equal(run.status, 'canceled');
    assert.equal(run.error, '사용자가 중지했습니다');
  } finally {
    delete process.env.MOCK_BAKE_SLEEP;
    delete process.env.MOCK_BAKE_PIDFILE;
  }
});

test('canceling a bake kills the renderer, registers nothing, and frees the project', async () => {
  progress.reset();
  bake.resetRuns();
  autopilot.resetRuns();
  const projectId = await createProject('취소 테스트');
  const pidfile = path.join(temp, 'cancel.pid');
  try { fs.rmSync(pidfile, { force: true }); } catch { /* ignore */ }
  const bakeFilesBefore = new Set(fs.readdirSync(videoDir).filter(file => file.startsWith('bake_')));
  process.env.MOCK_BAKE_SLEEP = '30';
  process.env.MOCK_BAKE_PIDFILE = pidfile;
  try {
    const started = await requestJson('POST', '/projects/' + projectId + '/bake', {});
    assert.equal(started.status, 202);
    const pid = Number(await waitFile(pidfile));
    assert.ok(pid > 0);

    const canceled = await requestJson('POST', '/progress/' + started.body.jobId + '/cancel');
    assert.equal(canceled.status, 200);
    assert.equal(canceled.body.canceled, true);
    assert.equal(canceled.body.job.status, 'canceled');

    const run = await waitRun(projectId);
    assert.equal(run.status, 'canceled');
    assert.equal(run.video, null);
    const until = Date.now() + 5000;
    let alive = true;
    while (Date.now() < until && alive) {
      try { process.kill(pid, 0); await sleep(50); } catch { alive = false; }
    }
    assert.equal(alive, false, 'renderer process must exit after cancel');

    const fetched = await requestJson('GET', '/projects/' + projectId);
    assert.equal(fetched.body.story.videos.length, 0);
    const newBakeFiles = fs.readdirSync(videoDir).filter(file => file.startsWith('bake_') && !bakeFilesBefore.has(file));
    assert.equal(newBakeFiles.length, 0, 'canceled bake must not register a video');
    assert.equal((await requestJson('GET', '/progress/' + started.body.jobId)).body.job.status, 'canceled');
  } finally {
    delete process.env.MOCK_BAKE_SLEEP;
    delete process.env.MOCK_BAKE_PIDFILE;
  }
});

test('a duration-only gate failure (exit 3) still registers the finished mp4 with a warning', async () => {
  progress.reset();
  bake.resetRuns();
  autopilot.resetRuns();
  const projectId = await createProject('길이 경고 테스트');
  process.env.MOCK_BAKE_PARTIAL = 'duration';
  try {
    const started = await requestJson('POST', '/projects/' + projectId + '/bake', {});
    assert.equal(started.status, 202);
    const { job } = await waitJob(started.body.jobId);
    assert.equal(job.status, 'done', job.error || '');
    assert.equal(job.percent, 100);
    const run = await waitRun(projectId);
    assert.equal(run.status, 'done', run.error || '');
    assert.equal(run.ready, true);
    assert.equal(run.gates.G2_duration.ok, false);
    assert.ok(run.warnings.some(line => line.includes('59.93') && line.includes('65')), JSON.stringify(run.warnings));
    assert.match(run.warnings.join(' '), /G2_duration/);
    const fetched = await requestJson('GET', '/projects/' + projectId);
    assert.equal(fetched.body.story.videos.length, 1);
    assert.equal(fetched.body.story.videos[0].kind, 'bake');
    assert.equal(fetched.body.story.videos[0].skill, 'cartoon');
    assert.ok(fs.existsSync(path.join(videoDir, fetched.body.story.videos[0].file)));
  } finally {
    delete process.env.MOCK_BAKE_PARTIAL;
  }
});

test('a report with a broken audio or format gate is not registered', async () => {
  progress.reset();
  bake.resetRuns();
  autopilot.resetRuns();
  const projectId = await createProject('오디오 불량 테스트');
  process.env.MOCK_BAKE_PARTIAL = 'audio';
  try {
    const started = await requestJson('POST', '/projects/' + projectId + '/bake', {});
    assert.equal(started.status, 202);
    const { job } = await waitJob(started.body.jobId);
    assert.equal(job.status, 'error');
    assert.match(job.error, /G3_audio/);
    const run = await waitRun(projectId);
    assert.equal(run.status, 'error');
    assert.match(run.error, /G3_audio/);
    const fetched = await requestJson('GET', '/projects/' + projectId);
    assert.equal(fetched.body.story.videos.length, 0);
  } finally {
    delete process.env.MOCK_BAKE_PARTIAL;
  }
});

test('renderer failure reports the exit code and registers nothing', async () => {
  progress.reset();
  bake.resetRuns();
  autopilot.resetRuns();
  const projectId = await createProject('실패 테스트');
  process.env.MOCK_BAKE_FAIL = '1';
  const started = await requestJson('POST', '/projects/' + projectId + '/bake', {});
  assert.equal(started.status, 202);
  const { job } = await waitJob(started.body.jobId);
  assert.equal(job.status, 'error');
  assert.ok(job.percent < 100);
  assert.match(job.error, /종료 코드 3/);
  const run = await waitRun(projectId);
  assert.equal(run.status, 'error');
  assert.match(run.error, /종료 코드 3/);
  assert.match(run.error, /mock renderer failure/);
  delete process.env.MOCK_BAKE_FAIL;
  const fetched = await requestJson('GET', '/projects/' + projectId);
  assert.equal(fetched.body.story.videos.length, 0);
});

test('missing or broken SHORT_MAKER_DIR returns a Korean 400 and unknown projects 404', async () => {
  const unknown = await requestJson('POST', '/projects/does-not-exist/bake', {});
  assert.equal(unknown.status, 404);

  const projectId = await createProject('환경 오류');
  const saved = process.env.SHORT_MAKER_DIR;
  delete process.env.SHORT_MAKER_DIR;
  const missingEnv = await requestJson('POST', '/projects/' + projectId + '/bake', {});
  assert.equal(missingEnv.status, 400);
  assert.match(missingEnv.body.error, /SHORT_MAKER_DIR/);

  const emptyDir = path.join(temp, 'empty-short-maker');
  fs.mkdirSync(emptyDir, { recursive: true });
  process.env.SHORT_MAKER_DIR = emptyDir;
  const missingScript = await requestJson('POST', '/projects/' + projectId + '/bake', {});
  assert.equal(missingScript.status, 400);
  assert.match(missingScript.body.error, /sian_to_video\.py/);

  process.env.SHORT_MAKER_DIR = saved;
  assert.equal(bake.checkShortMaker().root, path.resolve(saved));

  const outside = await requestJson('POST', '/projects/' + projectId + '/bake', { outDir: path.join(temp, '..') });
  assert.equal(outside.status, 400);
  assert.match(outside.body.error, /SIAN_EXPORT_DIR/);
});
