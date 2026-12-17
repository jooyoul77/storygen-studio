#!/usr/bin/env node
// CLI: shots.bridge.json 또는 StoryGen 프로젝트 JSON → sian_to_video.py 입력 3종 + export-manifest.json
// 사용: node backend/scripts/exportSian.js <input.json> [--out <dir>] [--kit <studio_kit>]
//        [--short-maker <dir>] [--asset <name>=<path>]...
const fs = require('node:fs');
const path = require('node:path');
const { buildSianExport, writeSianExport } = require('../src/services/sianExport');

function parseArgs(argv) {
  const options = { asset: {}, input: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' || arg === '-o') options.out = argv[++i];
    else if (arg === '--kit') options.kit = argv[++i];
    else if (arg === '--short-maker') options.shortMaker = argv[++i];
    else if (arg === '--asset') {
      const pair = String(argv[++i] || '');
      const at = pair.indexOf('=');
      if (at < 1) throw new Error('--asset은 name=path 형식이어야 합니다');
      options.asset[pair.slice(0, at)] = pair.slice(at + 1);
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('-')) throw new Error('알 수 없는 옵션: ' + arg);
    else if (!options.input) options.input = arg;
    else throw new Error('입력 파일은 하나만 지정하세요');
  }
  return options;
}

function usage() {
  return [
    '사용법: node backend/scripts/exportSian.js <shots.bridge.json|project.json> [옵션]',
    '  --out <dir>            출력 폴더 (기본: SIAN_EXPORT_DIR/<slug>)',
    '  --kit <dir>            studio_kit 폴더 (SHA-256 해시로 자산 경로 해석)',
    '  --short-maker <dir>    short-maker 루트 (기본: SHORT_MAKER_DIR 또는 ../shorts-maker)',
    '  --asset name=path      자산/파일 경로 수동 매핑 (반복 가능)',
  ].join('\n');
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) { console.log(usage()); return 0; }
  if (!options.input) throw new Error('입력 파일 경로가 필요합니다\n' + usage());
  const inputPath = path.resolve(options.input);
  const doc = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const isBridge = doc && doc.schema === 'shots_bridge_v1';
  const result = buildSianExport({
    bridge: isBridge ? doc : undefined,
    project: isBridge ? undefined : doc,
    outDir: options.out,
    assetPaths: options.asset,
    shortMakerDir: options.shortMaker,
    studioKitDir: options.kit,
  });
  writeSianExport(result);
  process.stdout.write(JSON.stringify(result.manifest, null, 2) + '\n');
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write('ERROR: ' + error.message + '\n');
    process.exitCode = 2;
  }
}

module.exports = { parseArgs, main };
