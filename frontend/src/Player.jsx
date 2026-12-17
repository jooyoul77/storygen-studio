import React, { useEffect, useRef, useState } from 'react';
import { Icon, Tool, clock, pad } from './Controls';
import { ready } from './Studio';

export default function Player({ board, clips = [], voice, index, select, preview, edit, autoPlay = false,
  disabled = false, onZoom, onGrid, processing, aspect = '9:16' }) {
  const selected = useRef(null);
  const sound = useRef(null);
  const [playing, setPlaying] = useState(autoPlay);
  const [elapsed, setElapsed] = useState(0);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const durations = board.map((s, i) => clips[i]?.duration || Number(s.duration) || 6);
  const starts = [];
  let total = 0;
  for (const seconds of durations) {
    starts.push(total);
    total += seconds;
  }
  const shot = board[index];
  const start = starts[index];
  const duration = durations[index];
  const position = start + Math.min(elapsed, duration);
  const playable = board.every(ready);
  const canPlay = playable && !disabled;
  const voiceUrl = voice?.url;
  useEffect(() => {
    const button = selected.current;
    if (!button) return;
    const strip = button.parentElement;
    const shift = button.offsetLeft - strip.scrollLeft;
    if (shift < 0 || shift + button.offsetWidth > strip.clientWidth)
      strip.scrollLeft = button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
  }, [index]);

  useEffect(() => {
    if (!canPlay) setPlaying(false);
    if (!playing || !canPlay) return;
    const player = sound.current;
    const started = performance.now();
    const offset = Math.min(elapsed, duration);
    let active = true;
    if (player) {
      player.currentTime = start + offset;
      player.play().catch(() => { if (active) setAudioError(true); });
    }
    const id = setInterval(() => {
      const value = player && !player.paused && !player.ended
        ? player.currentTime - start : offset + (performance.now() - started) / 1000;
      if (value < duration) return setElapsed(Math.max(0, value));
      setElapsed(0);
      if (index + 1 === board.length) { setPlaying(false); select(0); }
      else select(index + 1);
    }, 80);
    return () => { active = false; clearInterval(id); player?.pause(); };
    // elapsed is a clock output. Only start a new clock on transport or shot changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, index, start, duration, board.length, select, canPlay, voiceUrl]);
  const seek = i => {
    setPlaying(false);
    setElapsed(0);
    select(i);
  };
  const navigate = e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? board.length - 1 : index + (e.key === 'ArrowLeft' ? -1 : 1);
    seek(Math.min(board.length - 1, Math.max(0, n)));
    requestAnimationFrame(() => selected.current?.focus({ preventScroll: true }));
  };
  return <section className="player" aria-label="화면 미리보기">
    {voiceUrl && <audio preload="metadata" ref={sound} muted={muted} src={voiceUrl} />}
    <div className="stage" style={{ aspectRatio: aspect === '16:9' ? '16 / 9' : '9 / 16' }}>
      {ready(shot) ? <button type="button" className="stage-frame" aria-label={playing ? '화면 일시정지' : onZoom ? '현재 화면 크게 보기' : '미리보기 계속'}
        onClick={() => playing ? setPlaying(false) : onZoom ? onZoom(shot, index) : setPlaying(canPlay)}>
        <img src={shot.imageUrl} alt={shot.description} />
      </button> : <button type="button" className="empty-shot is-draft" disabled={disabled || shot.locked} onClick={edit}>
        <span><Icon name="photo" size={32} /></span>
        <strong>{processing === index ? '화면을 생성하는 중…' : '컷 화면 추가'}</strong>
        <span>{shot.error || '컷을 편집하거나 이미지를 업로드하세요'}</span>
      </button>}
      <span className="stage-number">{pad(index + 1)} / {pad(board.length)}</span>
      {playing && shot.speaker !== 'silent' && shot.line && <span className="subtitle">{shot.line}</span>}
      {onZoom && ready(shot) && <Tool className="stage-zoom" label="화면 크게 보기" icon="expand"
        onClick={() => { setPlaying(false); onZoom(shot, index); }} />}
    </div>
    <div className="transport">
      <Tool icon="left" label="이전 컷" disabled={!index} onClick={() => seek(index - 1)} />
      <Tool label={playing ? '미리보기 일시정지' : '미리보기 재생'} icon={playing ? 'pause' : 'play'} disabled={!canPlay}
        className="play-button" onClick={() => setPlaying(v => !v)} />
      <Tool icon="forward" label="다음 컷" disabled={index === board.length - 1} onClick={() => seek(index + 1)} />
      <span className="time">{clock(position)}</span>
      <input type="range" min={0} max={total} step={0.1} value={position} aria-label="미리보기 진행"
        aria-valuetext={clock(position)} style={{ '--progress': (position / total * 100) + '%' }}
        onChange={e => {
          const p = Number(e.target.value);
          const n = starts.findLastIndex(t => t <= p);
          seek(n);
          setElapsed(p - starts[n]);
        }} />
      <span className="time end">{clock(total)}</span>
      {voice && <Tool label={muted ? '음성 켜기' : '음성 끄기'} icon="voice" aria-pressed={!muted} onClick={() => setMuted(v => !v)} />}
    </div>
    {audioError && <p className="issue">음성을 재생하지 못했습니다. 음원을 확인하거나 녹음을 다시 생성하세요.</p>}
    <div className="row strip-title"><strong>컷 순서</strong>
      {onGrid && <Tool icon="grid" onClick={onGrid}>격자 보기</Tool>}
    </div>
    <div className="filmstrip" role="group" aria-label="컷 순서" onKeyDown={navigate}>
      {board.map((s, i) => <button type="button" key={i} ref={index === i ? selected : null}
        className="frame" aria-label={'컷 ' + (i + 1) + ', ' + durations[i] + '초, ' + s.description}
        aria-pressed={index === i} tabIndex={index === i ? 0 : -1} onClick={() => seek(i)}>
        {ready(s) ? <img src={s.imageUrl} alt="" /> : <Icon name="photo" size={23} />}
        {s.locked && <span className="frame-lock"><Icon name="lock" size={14} /></span>}
        <span className="frame-label"><b>{pad(i + 1)}</b><span>{durations[i]}s</span></span>
      </button>)}
    </div>
    {preview && <p>{shot.description}</p>}
  </section>;
}
