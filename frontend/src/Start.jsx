import React, { useState } from 'react';
import { Button, Group, Modal, NumberInput, Select, Skeleton, TextInput } from '@mantine/core';
import { uploadImage } from './api';
import { References, ready } from './Studio';
import { Icon, Tool, clock, durationOf, pad } from './Controls';

const example = [
  ['창가의 편지', '두 로봇이 등대에서 편지 한 통을 받는다.', 'narrator', '그날, 등대에 주소도 없는 편지가 도착했다.', 'wide', 4],
  ['네가 열어', '주황이가 파랑이에게 편지를 건넨다.', '주황이', '파랑아, 네가 열어 봐. 어쩌면 별이 보낸 편지일지도 몰라.', 'medium', 6],
  ['편지지 위의 별빛', '파랑이만 나와서 편지를 펼치자 빛나는 별이 보인다.', '파랑이', '주황이, 빨리 봐! 진짜 별이야!', 'close', 6],
  ['답장', '두 로봇이 창밖의 별을 바라본다.', 'narrator', '밤하늘도 등대지기에게 답장을 보내 주는 걸까.', 'wide', 4],
];
const lighthouse = {
  title: '등대의 편지', style: '영화 같은 수제 미니어처 모델, 오래된 황동과 에나멜, 짙은 남색 황혼, 따뜻한 조명, 9:16 세로',
  storyboard: example.map(([description, prompt, speaker, line, scale, duration], i) => ({
    shot: i + 1, description, prompt, speaker, line, scale, duration, shotStory: prompt,
    scene: '등대', mode: 'hold', imageUrl: '/lighthouse/' + pad(i + 1) + '.webp', status: 'ready',
  })),
};
const landscape = {
  title: '산과 바다 사이',
  storyboard: ['도시 올려다보기', '산등성이의 별 궤적', '새벽의 바다', '호숫가 먼 곳'].map((description, i) => ({
    shot: i + 1, description, prompt: description, shotStory: description, line: '', speaker: 'silent', scale: 'wide', imageUrl: '/images/shot' + (i + 1) + '.jpg', duration: 6,
  })),
};

export async function exampleBoard(sample) {
  const storyboard = [];
  const uploads = new Map();
  for (const shot of sample.storyboard) {
    if (!uploads.has(shot.imageUrl)) {
      const response = await fetch(shot.imageUrl);
      if (!response.ok) throw new Error('예시 이미지를 읽지 못했습니다. 새로고침한 뒤 다시 시도하세요');
      uploads.set(shot.imageUrl, await uploadImage(await response.blob()));
    }
    storyboard.push({ ...shot, ...uploads.get(shot.imageUrl), status: 'ready', mode: 'hold' });
  }
  if (sample === lighthouse) {
    const refs = [
      { name: '주황이', kind: 'character', traits: '왼쪽의 키 큰 주황색 로봇만 사용. 두 눈, 흰 구슬 안테나, 초록 목도리.' },
      { name: '파랑이', kind: 'character', traits: '청록색 네모 머리 로봇, 호박색 렌즈 하나, 둥근 구리 귀.' },
    ].map((ref, i) => {
      const { assetId, imageUrl } = storyboard[i * 2];
      return { ...ref, assetId, imageUrl };
    });
    storyboard.forEach((shot, i) => { shot.references = i === 2 ? refs.slice(1) : refs; });
  }
  return { ...sample, storyboard };
}

function Feature({ story, sample, useTemplate, onOpen, onRemove, onPreview, busy }) {
  const [active, setActive] = useState(0);
  const shots = story.storyboard;
  const index = Math.min(active, shots.length - 1);
  const shot = shots[index];
  const playable = shots.every(ready);
  return <section className="feature" aria-label={sample ? '예시 미리보기' : '최근 프로젝트'}>
    <div className="row heading-row">
      <h2>{sample ? '예시 미리보기' : '최근 프로젝트'}</h2>
      {!sample && <Tool icon="trash" label={'프로젝트 삭제 ' + story.title} disabled={busy} onClick={() => onRemove(story)} />}
    </div>
    <div className="cover">
      {ready(shot) ? <img src={shot.imageUrl} alt={shot.description || '프로젝트 표지'} /> :
        <div className="placeholder"><Icon name="photo" size={32} />화면을 추가하세요</div>}
      <div className="cover-footer">
        {playable && <Tool icon="play" label="프로젝트 미리보기" onClick={() => onPreview(shots)}>미리보기</Tool>}
        <span>{pad(index + 1)} / {pad(shots.length)}</span>
      </div>
    </div>
    <div className="cover-strip" aria-label="미리 볼 컷 선택">
      {shots.map((s, i) => <button type="button" key={i} aria-label={'컷 미리보기 ' + (i + 1)} aria-pressed={i === index}
        onClick={() => setActive(i)}>{ready(s) ? <img src={s.imageUrl} alt="" /> : pad(i + 1)}</button>)}
    </div>
    <div className="row feature-footer">
      <div className="shrink">
        <h3 title={story.title}>{story.title}</h3>
        <div className="metadata">{shots.length}컷 · {clock(durationOf(shots))}
          {story.videos?.length ? ' · 완성본 ' + story.videos.length + '개' : ''}</div>
      </div>
      {(!sample || useTemplate) && <button type="button" className="secondary continue" disabled={busy} onClick={() => onOpen(story, index)}>
        {sample ? '예시 사용' : '이어서 편집'} <Icon name="next" size={16} /></button>}
    </div>
  </section>;
}

export default function Start({ config, configFailed, stories, galleryLoading, busy, loading, onCreate, onOpen, onRemove,
  onPreview, onSample, library, single, presets, draft, setDraft }) {
  const [uploading, setUploading] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const [search, setSearch] = useState('');
  const update = changes => setDraft(prev => ({ ...prev, ...changes }));
  const { source, mode, count, target, style, custom, refs, planOnly, sample } = draft;
  const aspect = draft.aspect === '16:9' ? '16:9' : '9:16';
  const manual = mode === 'manual';
  const demo = mode === 'sample';
  const lines = source.split(/\r?\n/).filter(s => s.trim()).length;
  const n = manual ? lines : count;
  const validCount = n >= 2 && n <= 12;
  const selected = sample === 'landscape' ? landscape : lighthouse;
  const { sampleCount, sampleDuration } = draft;
  const customSample = demo && selected === landscape;
  const sampleValid = !customSample || (sampleCount >= 2 && sampleCount <= 12);
  const template = customSample && sampleValid ? {
    ...landscape,
    storyboard: Array.from({ length: sampleCount }, (_, i) => ({
      ...landscape.storyboard[i % landscape.storyboard.length], shot: i + 1, duration: Number(sampleDuration),
    })),
  } : selected;
  const recent = !demo && stories[0];
  const featured = recent || template;
  const error = manual && source.trim() && !validCount ? '2~12줄로 작성하세요. 한 줄이 한 컷입니다.' : '';
  const submit = event => {
    event.preventDefault();
    if (busy || uploading || !config) return;
    if (demo) return sampleValid && onSample(template);
    if (validCount && source.trim()) onCreate(n);
  };
  const fill = () => update({ source: manual ? example.map(([, beat, name, line]) =>
    beat + '｜' + (name === 'narrator' ? '해설' : name) + '｜' + line).join('\n') : '주황이와 파랑이가 등대에서 별이 보낸 편지를 받는다.', target: '' });
  const selectedStyle = presets.find(p => p.value === style);
  const modes = config?.demo ? [] : [['ai', 'AI 스토리보드']];
  modes.push(['manual', '직접 작성'], ['sample', '예시 프로젝트']);
  return <>
    <div className="launch" data-empty={!source.trim() && !demo}>
      <section className="composer">
        {recent && <button type="button" className="quick-open" disabled={busy || !config}
          onClick={() => onOpen(recent)} aria-label={'최근 프로젝트 열기 ' + recent.title}>
          {ready(recent.storyboard[0]) ? <img src={recent.storyboard[0].imageUrl} alt="" /> : <Icon name="film" />}
          <span><small>최근 프로젝트 · {recent.storyboard.length}컷</small><strong>{recent.title}</strong></span>
          <span>이어서 편집<Icon name="next" size={16} /></span>
        </button>}
        <div className="row heading-row">
          <h1>새 프로젝트</h1>
          {stories.length > 0 && <Tool icon="folder" onClick={() => setAllOpen(true)} disabled={busy || !config}>프로젝트 목록 · {stories.length}</Tool>}
        </div>
        {config ? <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <div className="segmented" role="group" aria-label="만들기 방식">
              {modes.map(([value, label]) => <button type="button" key={value} aria-pressed={mode === value}
                onClick={() => update({ mode: value, target: '' })}>{label}</button>)}
            </div>
            {demo ? <div className="examples">
              {[lighthouse, landscape].map((item, i) => <button type="button" key={item.title} aria-pressed={item === selected}
                onClick={() => update({ sample: i === 0 ? 'lighthouse' : 'landscape' })}>
                <img src={item.storyboard[0].imageUrl} alt="" />
                <span>{item.title}<small>{item === landscape ? '4장 이미지 · 반복 가능' : '4컷 · ' + clock(durationOf(item.storyboard))}</small></span>
                {item === selected && <Icon name="check" />}
              </button>)}
              {customSample && <div className="form-controls">
                <NumberInput label="컷 수" allowDecimal={false} min={2} max={12} value={sampleCount}
                  onChange={value => update({ sampleCount: value })} />
                <NumberInput label="컷 길이(초)" min={1} max={15} step={0.5} decimalScale={1} value={Number(sampleDuration)}
                  onChange={value => update({ sampleDuration: String(value === '' ? 6 : value) })} />
              </div>}
              <p>준비된 화면에서 시작해 컷, 녹음, 편집을 자유롭게 고치세요. 예시는 저장된 프로젝트를 덮어쓰지 않습니다.</p>
            </div> : <>
              <div className="compose-text">
                <div className="row field-head">
                  <label htmlFor="script">{manual ? '스토리보드 대본' : '이야기 설명'}</label>
                  {!source.trim() && <button type="button" className="text-action" onClick={fill}>예시 채우기</button>}
                  {source.trim() && <span>{manual ? lines + '컷' : source.trim().length + '자'}</span>}
                </div>
                <textarea id="script" required aria-describedby="script-help" aria-invalid={!!error} rows={6}
                  placeholder={manual ? '한 줄에 한 컷, 예:\n비가 그치고 부두의 불이 차례로 켜진다.\n소녀가 투명 우산을 피고 먼 배를 향해 손을 흔든다.' :
                    '이야기를 쓰거나 컷별로 줄을 나누면 AI가 화면 크기, 카메라 움직임, 대사를 배치합니다.'}
                  value={source} onChange={e => update({ source: e.target.value,
                    ...(manual && e.target.value.split(/\r?\n/).filter(s => s.trim()).length !== lines ? { target: '' } : {}) })} />
                <p id="script-help" className={error ? 'issue' : ''}>
                  {error || (manual ? '한 줄에 한 컷. 「화면｜역할｜대사」 형식으로 2~12컷까지 쓸 수 있습니다.' : '한 줄에 한 컷이고 줄 수와 컷 수가 같으면 사건 순서를 그대로 지킵니다.')}
                </p>
              </div>
              <div className="form-controls">
                {manual ? <div className="count-readout">컷 수<strong>{lines || '자동'}{lines ? ' 컷' : ''}</strong></div> :
                  <NumberInput label="컷 수" allowDecimal={false} min={2} max={12} value={count}
                    onChange={val => update({ count: val, target: '' })} />}
                <NumberInput label="목표 총 길이(초)" min={validCount ? n * 1 : 1} max={validCount ? n * 15 : 15}
                  step={0.5} decimalScale={1} disabled={busy || !validCount} placeholder="자동 배분"
                  value={target ? Number(target) : ''}
                  onChange={val => update({ target: val === '' || val === undefined ? '' : String(val) })} />
              </div>
              <div className="form-controls">
                <Select label="화면 비율" value={aspect} allowDeselect={false} disabled={busy}
                  data={[{ value: '9:16', label: '9:16 쇼츠 (1080×1920)' }, { value: '16:9', label: '16:9 롱폼 (1920×1080)' }]}
                  onChange={val => update({ aspect: val })} />
              </div>
              <details className="options">
                <summary><Icon name="settings" />화면 스타일과 참조 이미지
                  <span>{selectedStyle?.label}{refs.length ? ' · ' + refs.length + '장' : ''}</span><Icon name="down" size={16} /></summary>
                <div className="option-fields">
                  <Select label="화면 스타일" data={presets.map(p => ({ value: p.value, label: p.label }))} value={style}
                    allowDeselect={false} disabled={busy} onChange={val => update({ style: val })} />
                  {style === 'custom' && <TextInput label="스타일 설명" value={custom} onChange={e => update({ custom: e.target.value })} />}
                  <References define onBusy={setUploading} value={refs} onChange={v => update({ refs: v })} library={library} single={single} disabled={busy} />
                </div>
              </details>
              {!manual && config.imageAvailable && <label className="inline-check"><input type="checkbox" checked={planOnly}
                onChange={e => update({ planOnly: e.target.checked })} /> 대본 먼저 검토, 이미지는 나중에</label>}
            </>}
            <div className="submit-row">
              <span className="metadata" role="status">{loading
                ? (demo ? '예시를 불러오는 중…' : manual ? '스토리보드를 만드는 중…' : '스토리보드를 생성하는 중입니다. 페이지를 닫지 마세요…')
                : (manual ? '직접 작성 · 로컬 생성' : demo ? '내장 소재 · 키 필요 없음' : config.text)}</span>
              <Button type="submit" className="primary" size="md" loading={loading}
                disabled={busy || uploading || !sampleValid || (!demo && (!source.trim() || !validCount))} rightSection={<Icon name="next" />}>
                {demo ? '예시 스토리보드 불러오기' : manual ? '스토리보드 만들기' : planOnly || !config.imageAvailable ? '스토리보드 초안 생성' : '스토리보드와 이미지 생성(요금 발생 가능)'}
              </Button>
            </div>
          </fieldset>
        </form> : configFailed ? <div className="compose-text">
          <div className="field-head"><label htmlFor="offline-script">스토리보드 대본</label></div>
          <textarea id="offline-script" rows={6} placeholder="한 줄에 한 컷" aria-describedby="offline-help"
            value={source} onChange={e => update({ source: e.target.value, mode: 'manual', target: '' })} />
          <p id="offline-help">먼저 대본을 써 두고 다시 연결되면 스토리보드를 만들 수 있습니다. 글이 현재 페이지에만 있으니 새로고침하지 마세요.</p>
        </div> : <Skeleton h={330} />}
      </section>
      {galleryLoading ? <Skeleton h={400} /> : <Feature key={featured.id || featured.title} story={featured} sample={!featured.id} useTemplate={!demo}
        busy={busy || !config} onOpen={(story, i) => story.id ? onOpen(story, i) : onSample(story, i)} onPreview={onPreview} onRemove={onRemove} />}
    </div>
    <Modal opened={allOpen} title="프로젝트 보관함" onClose={() => setAllOpen(false)} size="lg" centered>
      <TextInput aria-label="프로젝트 검색" placeholder="프로젝트 이름으로 검색" value={search} onChange={e => setSearch(e.target.value)} mb="sm" />
      {stories.filter(s => s.title.toLowerCase().includes(search.trim().toLowerCase())).map(s =>
        <div className="project-entry" key={s.id}>
          <button type="button" className="entry-main" onClick={() => onOpen(s)} disabled={busy}>
            {ready(s.storyboard[0]) ? <img src={s.storyboard[0].imageUrl} alt="" /> : <Icon name="film" />}
            <span>{s.title}<small>{s.shotCount}컷 · {clock(durationOf(s.storyboard))} · {new Date(s.createdAt).toLocaleDateString()}</small></span>
          </button>
          <Group gap={4}>
            {s.storyboard.every(ready) && <Tool label={'미리보기 ' + s.title} icon="play" onClick={() => onPreview(s.storyboard)} />}
            <Tool icon="trash" label={'프로젝트 삭제 ' + s.title} onClick={() => onRemove(s)} disabled={busy} />
          </Group>
        </div>)}
      {!stories.some(s => s.title.toLowerCase().includes(search.trim().toLowerCase())) && <p>일치하는 프로젝트가 없습니다</p>}
    </Modal>
  </>;
}
