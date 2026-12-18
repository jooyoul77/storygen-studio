import React, { useState } from 'react';
import { Alert, Button, Group, NumberInput } from '@mantine/core';
import { Icon, Tool, clock, durationOf, pad, speakerName } from './Controls';
import { labels, scaleLabels, ready, PlanSummary } from './Studio';
import VoiceDesk from './VoiceDesk';
import Player from './Player';

function Inspector({ shot, clip, index, last, busy, config, actions }) {
  const { edit, update, play, render, review } = actions;
  const locked = shot.locked;
  const disabled = busy || locked;
  const patch = values => update(index, { ...shot, ...values });
  const label = speakerName(shot.speaker);
  return <aside className="inspector" aria-label="컷 설정">
    <div className="row">
      <h2>컷 {pad(index + 1)}</h2>
      <Tool label={locked ? '컷 잠금 해제' : '컷 잠금'} icon={locked ? 'lock' : 'unlock'} aria-pressed={!!locked}
        disabled={busy || (!locked && !ready(shot))} onClick={() => patch({ locked: !locked })}>
        {locked ? '잠김' : '잠금'}
      </Tool>
    </div>
    <div className="shot-detail" aria-live="polite">
      <h3>{shot.description || '이름 없는 컷'}</h3>
      <p className="metadata">{[shot.scene, scaleLabels[shot.scale]].filter(Boolean).join(' · ')}</p>
      {shot.shotStory !== shot.description && shot.shotStory && <p>{shot.shotStory}</p>}
    </div>
    <div className="shot-params">
      <label>편집 방식<select disabled={disabled} value={shot.mode}
        onChange={e => patch({ mode: e.target.value, cutReason: undefined })}>
        {Object.entries(labels).filter(([key]) => (key !== 'flow' || !last) &&
          (key !== 'reference' || config?.videoProvider === 'minimax' || shot.mode === key))
          .map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>
      <NumberInput size="xs" label="길이(초)" value={shot.duration} min={1} max={15} step={0.5} decimalScale={1}
        disabled={disabled} onChange={n => patch({ duration: typeof n === 'number' ? n : (Number(n) || 6) })} />
    </div>
    {shot.cutReason && <p className="metadata">{shot.cutReason}</p>}
    {clip && clip.duration !== shot.duration && <p className="metadata">모델은 {clip.duration}초로 생성합니다</p>}
    <section className="script-readout">
      <div className="row"><h4>대사</h4><span>{label}</span></div>
      <p className="shot-prompt">{shot.speaker === 'silent' ? '이 컷은 무음입니다' : (shot.line ?? shot.description) || '대사 없음'}</p>
    </section>
    {shot.references?.length > 0 && <section className="cast">
      <h4>참조 소재</h4>
      <div>{shot.references.map((ref, i) => <span key={i} title={ref.traits || ref.name}>
        <img src={ref.imageUrl} alt="" />{ref.name}
      </span>)}</div>
    </section>}
    <div className="inspector-actions">
      <Button leftSection={<Icon name="edit" />} disabled={disabled} onClick={() => edit(index)} variant="default">
        {ready(shot) ? '컷 편집' : '편집 / 이미지 업로드'}</Button>
      {clip && (clip.videoPath ? <Button leftSection={<Icon name="play" />} variant="light" disabled={busy}
        onClick={() => play(clip.videoPath)}>클립 재생</Button> :
        <Button disabled={busy || !clip.available} variant="light" onClick={() => render(index)}>
          {clip.status === 'pending' ? '이어서 생성' : clip.status === 'local' ? '정지 화면 생성' : '이 구간 생성'}
        </Button>)}
    </div>
    {clip?.videoPath && shot.mode !== 'hold' && <Group mt="xs" gap="xs">
      {config?.review && <Button variant="subtle" disabled={busy} onClick={() => review(index)}>AI 검토</Button>}
      <Button variant="subtle" disabled={disabled} onClick={() => patch({ take: (shot.take || 0) + 1 })}>다른 버전</Button>
    </Group>}
  </aside>;
}

function ShotGrid({ board, clips, onSelect, edit, disabled }) {
  return <div className="shot-grid">
    {board.map((shot, i) => <article key={i} className="studio-shot">
      <button className="grid-thumb" onClick={() => onSelect(i)}>
        {ready(shot) ? <img src={shot.imageUrl} alt={shot.description} /> : <Icon name="photo" size={30} />}
        <span className="stage-number">{pad(i + 1)}</span>
      </button>
      <div className="row">
        <span className="metadata">{labels[shot.mode]} · {clips[i]?.duration || shot.duration}초</span>
        <Tool icon={shot.locked ? 'lock' : 'edit'} label={'컷 편집 ' + (i + 1)} disabled={disabled || shot.locked} onClick={() => edit(i)} />
      </div>
      <h3>{shot.description}</h3>
      {shot.speaker !== 'silent' && <p>{speakerName(shot.speaker)} · {shot.line ?? shot.shotStory}</p>}
    </article>)}
  </div>;
}

export default function Workspace({ board, config, clips, actions, videos, busy, voice, timeline, processing, startAt, paused,
  planError, renderIndex, videoLoading, aspect = '9:16', progressJob = null, autopilotLoading = false,
  bakeLoading = false, stopLoading = false, template = 'cartoon' }) {
  const [section, setSection] = useState('shots');
  const [grid, setGrid] = useState(false);
  const [picks, setPicks] = useState(board[0].dub?.mapping || {});
  const [index, setIndex] = useState(startAt);
  const missing = board.filter(s => !ready(s)).length;
  const canRender = clips.length && !missing && !planError && clips.every(c => c.available);
  const generated = clips.filter(c => c.videoPath).length;
  const paid = clips.some(c => c.status === 'new');
  const viewShot = i => { setSection('shots'); setGrid(false); setIndex(i); };
  const shot = board[index];
  const total = durationOf(timeline);
  const tabs = [['shots', 'film', '스토리보드', board.length], ['voice', 'voice', '대사'], ['versions', 'layers', '결과물', videos.length]];

  return <main className="workspace">
    <div className="workspace-head row">
      <nav aria-label="프로젝트 작업대">
        {tabs.map(([value, icon, label, num]) => <button type="button" key={value} aria-current={value === section ? 'page' : undefined}
          onClick={() => setSection(value)}><Icon name={icon} />{label}{num > 0 && <span>{num}</span>}</button>)}
      </nav>
      <div className="workspace-actions">
        <span className="metadata"><Icon name="clock" size={16} />{clock(total)}</span>
        {section === 'shots' && grid && <Tool icon="board" onClick={() => setGrid(false)}>한 컷 보기</Tool>}
        <Button variant="light" disabled={busy || !board.length} loading={autopilotLoading}
          onClick={() => actions.autopilot?.()} leftSection={<Icon name="play" />}>자동 실행</Button>
        <select className="metadata" aria-label="굽기 렌더러" value={template} disabled={busy || bakeLoading}
          title="완제품 굽기에 쓸 렌더러(스킬)를 고릅니다"
          onChange={event => actions.setTemplate?.(event.target.value)}>
          <option value="cartoon">카툰(sian)</option>
          <option value="news">뉴스(Remotion)</option>
        </select>
        <Button variant="light" disabled={busy || !board.length} loading={bakeLoading}
          onClick={() => actions.bake?.()} leftSection={<Icon name="film" />}>완제품 굽기</Button>
        <Button className="primary" disabled={busy || !canRender} loading={videoLoading && renderIndex === undefined}
          onClick={() => actions.render()} leftSection={<Icon name="film" />}>
          {paid ? '생성 후 합성' : '완성본 합성'}
        </Button>
      </div>
    </div>
    {progressJob && <div className="progress-panel" role="status" aria-live="polite">
      <div className="progress-head">
        <strong>{progressJob.title || '작업 진행'}</strong>
        <Group gap="xs">
          <span>{progressJob.percent ?? 0}%</span>
          {progressJob.status === 'running' && (progressJob.kind === 'autopilot' || progressJob.kind === 'bake') && actions.stopJob && <Button size="compact-xs" variant="light" color="red"
            loading={stopLoading} disabled={stopLoading} onClick={() => actions.stopJob()}>중지</Button>}
        </Group>
      </div>
      <progress value={progressJob.percent ?? 0} max={100} />
      <div className="metadata">
        {progressJob.stages?.find(st => st.id === progressJob.stage)?.label || progressJob.stage || ''}
        {progressJob.message ? ' · ' + progressJob.message : ''}
        {progressJob.status === 'canceled' ? ' · 중지됨' : progressJob.status === 'error' ? ' · 오류' : progressJob.status === 'done' ? ' · 완료' : ''}
      </div>
      {progressJob.shots?.length > 0 && <div className="progress-shots">
        {progressJob.shots.map(shot => <span key={shot.index} data-status={shot.status}>
          {shot.label} {shot.status === 'completed' ? '완료' : shot.status === 'rendering' ? '진행 중' : shot.status === 'error' ? '오류' : '대기'} {shot.percent}%
        </span>)}
      </div>}
      {progressJob.error && <p className="issue">{progressJob.error}</p>}
    </div>}
    {videoLoading && !progressJob && <div className="progress-note" role="status">
      {renderIndex !== undefined ? '컷 ' + pad(renderIndex + 1) + ' 처리 중' : generated === clips.length ? '영상 합성 중…' :
        '완료 ' + generated + ' / ' + clips.length + ' 컷'}<progress value={generated} max={clips.length || 1} />
    </div>}
    {planError && <Alert color="red">{planError}</Alert>}
    {missing > 0 && <div className="missing-note row">
      <span>{processing !== null ? '컷 생성 중 ' + pad(processing + 1) : '화면 ' + missing + '장이 모자랍니다. 채우면 합성할 수 있습니다.'}</span>
      <Group gap="xs">
        <Tool onClick={() => viewShot(board.findIndex(s => !ready(s)))}>비어 있는 화면 찾기</Tool>
        {config?.imageAvailable && <Button variant="light" disabled={busy} onClick={actions.fill}>
          빈 화면 생성{config.imageProvider === 'comfyui' ? '' : '(요금 발생 가능)'}</Button>}
      </Group>
    </div>}
    {clips.some(c => !c.available) && <div className="missing-note row">
      영상 모델이 설정되지 않았습니다. 로컬 정지 화면을 사용할 수 있습니다.
      <Tool disabled={busy} onClick={actions.hold}>잠기지 않은 컷을 정지 화면으로</Tool>
    </div>}
    {paid && <PlanSummary clips={clips} />}
    {section === 'shots' && <>
      {grid ? <ShotGrid board={board} clips={clips} onSelect={viewShot} edit={actions.edit} disabled={busy} /> :
        <div className="edit-layout">
          <Player board={board} clips={clips} voice={voice} index={index} select={setIndex} disabled={busy || paused}
            processing={processing} onGrid={() => setGrid(true)} onZoom={actions.zoom} edit={() => actions.edit(index)} aspect={aspect} />
          <Inspector shot={shot} clip={clips[index]} index={index} last={index === board.length - 1}
            busy={busy} config={config} actions={actions} />
        </div>}
      {!paid && clips.length > 0 && <PlanSummary clips={clips} />}
    </>}
    {section === 'voice' && <div className="audio-layout">
      <div className="lines">
        <h2>대사와 타임라인</h2>
        {timeline.map((row, i) => <button key={i} type="button" className="line-row" disabled={busy || board[i].locked}
          onClick={() => actions.edit(i, true)}>
          {ready(board[i]) ? <img src={board[i].imageUrl} alt="" /> : <Icon name="photo" />}
          <span className="line-info">{speakerName(row.speaker)}<small>{clock(durationOf(timeline.slice(0, i)))} · {row.duration}초</small></span>
          <span className="shot-prompt">{row.speaker === 'silent' ? '대사 없음' : row.line || '대사 추가'}</span>
          <Icon name={board[i].locked ? 'lock' : 'edit'} size={16} />
        </button>)}
      </div>
      {config?.voice && <VoiceDesk config={config.voice} picks={picks} setPicks={setPicks} timeline={timeline} saved={voice}
        disabled={busy} onBusy={actions.saving} onSave={actions.dub} />}
    </div>}
    {section === 'versions' && (videos.length > 0 ? <div className="shot-grid">
      {videos.map((video, i) => <article key={video.url} className="studio-shot">
        <button type="button" className="grid-thumb" aria-label={'영상 재생 ' + (i + 1)} disabled={busy} onClick={() => actions.play(video.url)}>
          <img src={video.poster || board[0].imageUrl} alt="" /><span className="big-play"><Icon name="play" size={23} /></span>
        </button>
        <div className="row">
          <h3>{video.kind === 'bake' ? (video.skill === 'news' ? '완제품(뉴스)' : '완제품(sian)') : video.url.includes('/mix_') ? '믹스 버전' : '합성 영상'} #{i + 1}</h3>
          <a className="tool" href={video.url} target="_blank" rel="noreferrer" download><Icon name="download" />MP4</a>
        </div>
        <p className="metadata">{new Date(video.createdAt).toLocaleString()}</p>
      </article>)}
    </div> : <div className="empty-versions">
      <Icon name="film" size={36} /><h2>아직 완성본이 없습니다</h2>
      <p>{missing ? '스토리보드 화면을 채운 뒤 첫 영상을 합성하세요.' : '「완성본 합성」을 눌러 첫 영상을 만들면, 이후 녹음과 음악을 더할 수 있습니다.'}</p>
      <button type="button" className="secondary" onClick={() => setSection('shots')}>스토리보드로 돌아가기</button>
    </div>)}
  </main>;
}
