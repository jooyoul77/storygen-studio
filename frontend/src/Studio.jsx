import React, { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, NumberInput, Select, Stack, Text, Textarea } from '@mantine/core';
import { Icon } from './Controls';
import { uploadImage, reviewApi, mixApi } from './api';

export const scaleLabels = { wide: '풀샷', medium: '미디엄샷', close: '클로즈업', detail: '익스트림 클로즈업' };
const kinds = { character: '캐릭터', scene: '배경', prop: '소품' };
export const labels = { flow: '앞뒤 프레임', cut: '독립 컷', hold: '로컬 정지', reference: '참조 생성' };
export const ready = shot => Boolean(shot?.imageUrl && !shot.imageUrl.includes('placehold.co')
  && (!shot.status || shot.status === 'ready'));

function Upload({ children, onUpload, disabled, onBusy }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const upload = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    onBusy?.(true);
    setError('');
    try { onUpload(await uploadImage(file), file.name); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); onBusy?.(false); }
  };
  return <>
    <label className="asset-upload">
      {busy ? '업로드 중…' : children}
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || disabled} onChange={upload} />
    </label>
    {error && <Text c="red" size="sm">{error}</Text>}
  </>;
}

export function References({ value, onChange, disabled, single, library, define = false, onBusy }) {
  const [kind, setKind] = useState('character');
  const available = library.filter(item => !value.some(ref => ref.assetId === item.assetId));
  const choose = event => {
    const item = available.find(ref => ref.assetId === event.target.value);
    if (item) onChange([...value, { ...item, kind: single ? 'character' : kind }]);
  };
  const edit = (i, updates) => onChange(value.map((r, j) => j === i ? { ...r, ...updates } : r));
  return <><Group gap="xs" className="reference-bar">
    <Text size="sm">참조 이미지</Text>
    {value.map((ref, i) => (
      <button type="button" className="reference-thumb" key={ref.assetId + i} title={'삭제 ' + ref.name}
        disabled={disabled} onClick={() => onChange(value.filter((_, n) => n !== i))}>
        <img src={ref.imageUrl} alt={ref.name} />{kinds[ref.kind]}<Icon name="close" size={15} />
      </button>
    ))}
    {value.length < (single ? 1 : 4) && <>
      {!single && <select aria-label="참조 종류" value={kind} onChange={e => setKind(e.target.value)} disabled={disabled}>
        {Object.entries(kinds).map(([v, label]) => <option value={v} key={v}>{label}</option>)}
      </select>}
      {available.length > 0 && <select aria-label="소재 보관함에서 추가" value="" disabled={disabled} onChange={choose} style={{ maxWidth: 160 }}>
        <option value="">소재 보관함에서 추가</option>
        {available.map(ref => <option key={ref.assetId} value={ref.assetId}>{ref.name}</option>)}
      </select>}
      <Upload onBusy={onBusy} disabled={disabled} onUpload={(asset, name) =>
        onChange([...value, { ...asset, name, kind: single ? 'character' : kind }])}><Icon name="plus" size={15} />이미지 추가</Upload>
    </>}
    <Text size="xs" c="dimmed">{single ? '캐릭터 이미지 1장' : '최대 4장, 선택 사항'}</Text>
  </Group>
  {define && value.map((ref, i) => <div className="asset-fields" key={ref.assetId + i}>
    <input aria-label={kinds[ref.kind] + ' 이름 ' + (i + 1)} placeholder="이름" disabled={disabled}
      value={ref.name || ''} maxLength={40} onChange={e => edit(i, { name: e.target.value })} />
    <input aria-label={'고정 특징 ' + (i + 1)} placeholder="고정 특징, 예: 주황색 몸체, 둥근 눈 두 개, 초록 목도리" disabled={disabled}
      value={ref.traits || ''} maxLength={180} onChange={e => edit(i, { traits: e.target.value })} />
  </div>)}</>;
}

export function ShotEditor({ shot, index, last, config, single, library, onSave, onClose, onRedraw, focusVoice }) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(shot);
  const [discard, setDiscard] = useState(false);
  const changed = JSON.stringify(shot) !== JSON.stringify(draft);
  const close = () => {
    if (busy) return;
    if (!changed) onClose();
    else setDiscard(v => !v);
  };
  useEffect(() => {
    if (!changed && !busy) return;
    const guard = e => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [changed, busy]);
  const [error, setError] = useState('');
  const change = data => setDraft(prev => ({ ...prev, ...data }));
  const [renderedPrompt, setRenderedPrompt] = useState(shot.prompt);
  const replace = asset => {
    const previous = ready(draft) ? { assetId: draft.assetId, imageUrl: draft.imageUrl, prompt: renderedPrompt } : null;
    setRenderedPrompt(asset.prompt || draft.prompt);
    change({ ...asset, demo: false, error: null, status: 'ready',
      previous: previous?.assetId !== asset.assetId ? previous : draft.previous });
  };
  const redraw = async () => {
    setBusy(true);
    setError('');
    try { replace(await onRedraw(draft)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const modes = Object.entries(labels).filter(([value]) =>
    (value !== 'flow' || !last) && (value !== 'reference' || config?.videoProvider === 'minimax'));
  return <Modal opened onClose={close} title={'컷 ' + (index + 1) + ' 편집'} size="lg" centered
    classNames={{ body: 'editor-body' }}>
    {discard ? <Stack>
      <p>이 컷에 저장하지 않은 변경이 있습니다. 버릴까요?</p>
      <Group justify="flex-end">
        <Button data-intent="danger" variant="subtle" onClick={onClose}>변경 버리기</Button>
        <Button autoFocus variant="default" onClick={() => setDiscard(false)}>계속 편집</Button>
      </Group>
    </Stack> :
    <Stack gap="sm">
      {ready(draft) && <img className="editor-frame" src={draft.imageUrl} alt="현재 화면" />}
      {error && <Alert color="red">{error}</Alert>}
      <Textarea label="컷 설명" value={draft.description || ''} disabled={busy} autosize maxRows={3}
        onChange={e => change({ description: e.target.value, shotStory: e.target.value })} />
      <Group gap="sm">
        {config?.imageAvailable && <Button size="xs" variant="light" loading={busy} disabled={!draft.prompt?.trim()} onClick={redraw}>
          {ready(draft) ? '이미지 다시 그리기' : '이미지 생성'}{config.imageProvider === 'comfyui' ? '' : '(요금 발생 가능)'}
        </Button>}
        <Upload onBusy={setBusy} disabled={busy} onUpload={replace}>업로드해서 교체</Upload>
        {draft.previous && <Button size="xs" disabled={busy} variant="subtle" onClick={() => replace(draft.previous)}>이전 버전으로</Button>}
      </Group>
      <Group grow align="flex-end">
        <Select label="편집 방식" data={modes.map(([value, label]) => ({ value, label }))} value={draft.mode}
          disabled={busy} allowDeselect={false} onChange={mode => change({ mode, cutReason: undefined })} />
        <div>
          <NumberInput label="길이(초)" value={draft.duration} min={1} max={15} step={0.5} decimalScale={1}
            disabled={busy} onChange={n => change({ duration: typeof n === 'number' ? n : (Number(n) || 6) })} />
          <Group gap={4} mt={4}>
            {[3, 4, 5, 6, 7].map(n => <Button key={n} size="compact-xs" variant={draft.duration === n ? 'filled' : 'light'}
              disabled={busy} onClick={() => change({ duration: n })}>{n}초</Button>)}
          </Group>
        </div>
      </Group>
      {draft.mode !== 'hold' && <Textarea label="동작, 카메라 움직임, 소리" value={draft.motion || ''}
        disabled={busy} onChange={e => change({ motion: e.target.value })} autosize minRows={2} maxRows={4} />}
      <Group grow align="start">
        <Select label="화면 크기" value={draft.scale || 'medium'} disabled={busy} allowDeselect={false}
          data={Object.entries(scaleLabels).map(([value, label]) => ({ value, label }))}
          onChange={scale => change({ scale })} />
        <label className="speaker-field">말하는 역할
          <input list="speaker-names" aria-label="말하는 역할" maxLength={80} placeholder="해설, 또는 캐릭터 이름 입력"
            disabled={busy} value={draft.speaker === 'silent' ? '대사 없음' : draft.speaker === 'narrator' ? '해설' : draft.speaker || ''}
            onChange={e => change({ speaker: e.target.value === '대사 없음' ? 'silent' :
              e.target.value === '해설' ? 'narrator' : e.target.value })} />
          <datalist id="speaker-names">
            <option value="해설" /><option value="대사 없음" />
            {(draft.references || []).filter(r => r.kind === 'character').map((r, i) => <option key={i} value={r.name} />)}
          </datalist>
        </label>
      </Group>
      {draft.speaker !== 'silent' && <Textarea data-autofocus={focusVoice || undefined} label="대사" value={draft.line ?? draft.description ?? ''} maxLength={120}
        disabled={busy} onChange={e => change({ line: e.target.value })} autosize />}
      <Text size="xs" c="dimmed">{{
        hold: '로컬에서 정지 화면 클립을 만듭니다. 영상 모델을 호출하지 않습니다.',
        flow: '이 컷 화면을 시작점으로 다음 컷으로 넘어갑니다. 이 컷 이미지를 바꾸면 이어지는 전환도 영향을 받습니다.',
        cut: '이 컷 이미지에서 독립적으로 동작을 만들고 바로 다음 컷으로 끊습니다.',
        reference: '이 컷 이미지와 참조 이미지로 H3를 유도하며 앞뒤 프레임을 지정하지 않습니다.',
      }[draft.mode]}</Text>
      <details className="options editor-options" open={!!error}>
        <summary><Icon name="settings" />화면 프롬프트와 참조 이미지<span>{draft.references?.length || 0}장</span><Icon name="down" size={16} /></summary>
        <div className="option-fields">
          <Textarea label="화면 프롬프트" description={config?.imageAvailable ? "프롬프트를 고쳐 다시 그리거나 원본 그림을 유지할 수 있습니다." : "이미지 모델을 설정하면 다시 그릴 수 있고, 지금은 이미지를 올릴 수 있습니다."} autosize maxRows={5}
            value={draft.prompt || ''} onChange={e => change({ prompt: e.target.value })} disabled={busy} />
          <References onBusy={setBusy} define library={library} value={draft.references || []} single={single} disabled={busy} onChange={references => change({ references, autoReference: false })} />
        </div>
      </details>
      <Group className="edit-footer" justify="flex-end">
        <Button variant="subtle" color="gray" disabled={busy} onClick={close}>취소</Button>
        <Button className="primary" disabled={busy || !draft.prompt?.trim()} onClick={() => onSave({ ...draft, speaker: draft.speaker?.trim() || 'narrator' })}>변경 저장</Button>
      </Group>
    </Stack>}
  </Modal>;
}

export function PlanSummary({ clips }) {
  const fresh = new Map(clips.filter(c => c.status === 'new').map(c => [c.key, c]));
  const seconds = [...fresh.values()].reduce((total, c) => total + c.duration, 0);
  const rate = { 'MiniMax-H3': { '2K': 0.13, '768P': 0.08 }, 'MiniMax-H3-Lite': { '768P': 0.04, '480P': 0.025 },
    'MiniMax-H3-Highspeed': { '768P': 0.06, '480P': 0.04 } };
  const sample = [...fresh.values()][0];
  const price = rate[sample?.model]?.[sample?.resolution];
  const count = state => clips.filter(c => c.status === state).length;
  return <div className="plan-summary">
    <strong>총 {clips.reduce((s, c) => s + c.duration, 0)}초</strong>
    <span>재사용 {count('completed')}구간</span><span>로컬 {count('local')}구간</span>
    {count('pending') + count('generating') > 0 && <span>이어서 {count('pending') + count('generating')}구간</span>}
    <span>새로 생성 {seconds}초{price && ' · 약 $' + (seconds * price).toFixed(2)}</span>
    {price && <small>국제 사이트 2026-12-16 영상 출력 요금 기준 추정치이며, 다른 비용은 포함되지 않습니다</small>}
  </div>;
}

export function ClipReview({ storyboard, index, clip, model, onClose }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const player = React.useRef(null);
  const run = async () => {
    setBusy(true);
    setError('');
    try { setResult(await reviewApi(storyboard, index, clip.key)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <Modal opened title={'검토 · ' + (index + 1) + '번째 컷'} onClose={onClose} size="lg" centered>
    <Stack gap="sm">
      <video controls ref={player} src={clip.videoPath} style={{ width: '100%' }} />
      {!result && <>
        <Text size="sm">시작하면 이 컷의 참조 이미지, 압축된 영상(소리 포함), 카메라 설명을 {model}에 보냅니다. 요금이 발생할 수 있으며, 결과는 검토용이라 자동으로 다시 그리지 않습니다.</Text>
        <Button onClick={run} loading={busy}>Gemini로 검토 보내기</Button>
      </>}
      {error && <Alert color="red">{error}</Alert>}
      {result?.issues.length === 0 && <Text>모델이 뚜렷한 문제를 찾지 못했습니다. 직접 한 번 더 확인하세요.</Text>}
      {result?.issues.map((item, i) => <div key={i}>
        <Button size="compact-sm" variant="light" onClick={() => { player.current.currentTime = item.second; }}>
          {item.second}초
        </Button> {item.issue}
        <Text size="sm" c="dimmed">{item.suggestion}</Text>
      </div>)}
    </Stack>
  </Modal>;
}

export function MixPanel({ url, onSave, voice }) {
  const [useVoice, setUseVoice] = useState(Boolean(voice));
  const [tracks, setTracks] = useState([{ gain: 1 }, { gain: 0.2 }]);
  const [source, setSource] = useState(0.5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = (i, data) => setTracks(prev => prev.map((t, n) => i === n ? { ...t, ...data } : t));
  const mix = async () => {
    setBusy(true);
    setError('');
    try {
      const generated = useVoice && voice;
      await onSave(await mixApi(url, generated ? tracks.slice(1) : tracks, source,
        generated ? { id: voice.id, subtitleId: voice.subtitleId, gain: tracks[0].gain } : null));
    }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <Stack px="md" pb="lg" gap="sm">
    <Text size="sm">로컬 믹스 · 음원은 영상 시작부터 재생되고 완성본 길이만큼 잘립니다. 트랙마다 MP3, WAV, 최대 32 MiB를 지원합니다.</Text>
    {voice && <label><input type="checkbox" checked={useVoice} disabled={busy}
      onChange={e => setUseVoice(e.target.checked)} /> 현재 스토리보드의 자동 녹음과 자막 사용</label>}
    {['해설', '음악', '원음'].map((label, i) => <Group key={label} gap="sm">
      <Text size="sm">{label}</Text>
      {i < 2 && !(i === 0 && useVoice) && <input type="file" accept=".mp3,.wav" aria-label={label}
        disabled={busy} onChange={e => update(i, { file: e.target.files[0] })} />}
      <input aria-label={label + ' 음량'} type="range" min={0} max={1} step={0.05}
        value={i === 2 ? source : tracks[i].gain} disabled={busy}
        onChange={e => i === 2 ? setSource(+e.target.value) : update(i, { gain: +e.target.value })} />
      <Text size="xs">{Math.round(100 * (i === 2 ? source : tracks[i].gain))}%</Text>
    </Group>)}
    {error && <Alert color="red">{error}</Alert>}
    <Button loading={busy} disabled={!useVoice && !tracks.some(t => t.file)} onClick={mix}>믹스 버전으로 따로 저장</Button>
  </Stack>;
}
