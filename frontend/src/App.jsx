import React, { useEffect, useState } from 'react';
import { generateStoryboardApi, generateVideoApi, listGalleryApi, saveGalleryApi, deleteGalleryApi,
  regenerateShotImageApi, loadConfig, previewApi, getProgressApi, importBridgeApi, exportBridgeApi,
  exportSianApi, startAutopilotApi, getProjectApi, bakeProjectApi, cancelProgressApi } from './api';
import { ShotEditor, ClipReview, MixPanel, ready } from './Studio';
import { exportProject, importProject, isValidDuration } from './project';
import { voiceTimeline } from './VoiceDesk';
import VideoLogs from './VideoLogs';
import { Alert, Button, Group, Modal, Select, Stack, TextInput, Textarea } from '@mantine/core';
import { Icon, Tool, imageName } from './Controls';
import Start, { exampleBoard } from './Start';
import Workspace from './Workspace';
import Player from './Player';

const initialDraft = {
  mode: 'manual', source: '', count: 6, sampleCount: 4, sampleDuration: '6', target: '', style: 'filmic', custom: '', refs: [], planOnly: true, sample: 'lighthouse', aspect: '9:16',
};
const stylePresets = [
    { value: 'cyberpunk', label: '사이버펑크·네온', text: 'Cinematic neon-noir, teal-magenta palette, volumetric rain and fog, soft bloom, anamorphic lens, shallow depth of field, film grain' },
    { value: 'filmic', label: '시네마틱 실사', text: 'Filmic realism, natural lighting, soft bokeh, 35mm lens, muted colors, subtle grain' },
    { value: 'watercolor', label: '수채화', text: 'Watercolor illustration, soft edges, pastel palette, paper texture, gentle gradients' },
    { value: 'anime', label: '애니메이션풍', text: 'Anime cinematic style, vibrant colors, clean lines, dramatic lighting, expressive characters' },
    { value: 'noir', label: '흑백 필름 누아르', text: 'Black and white film noir, high contrast, strong shadows, rim lighting, grainy texture' },
    { value: 'ghibli', label: '지브리풍', text: 'Studio Ghibli style, hand-painted backgrounds, soft lighting, whimsical atmosphere, lush nature, dreamy clouds' },
    { value: 'oilpainting', label: '유화풍', text: 'Classical oil painting style, rich textures, dramatic chiaroscuro lighting, Renaissance composition, visible brushstrokes' },
    { value: 'pixar', label: '픽사 3D', text: 'Pixar 3D animation style, vibrant saturated colors, soft global illumination, expressive characters, detailed textures' },
    { value: 'inkwash', label: '수묵화', text: 'Chinese ink wash painting, minimalist composition, flowing brushstrokes, misty mountains, traditional aesthetics, monochrome with subtle color accents' },
    { value: 'scifi', label: 'SF 미래', text: 'Futuristic sci-fi, sleek metallic surfaces, holographic displays, blue and orange color scheme, epic scale, lens flares' },
    { value: 'fantasy', label: '판타지 마법', text: 'Epic fantasy style, magical glowing elements, dramatic lighting, mythical creatures, rich jewel tones, cinematic composition' },
    { value: 'retro', label: '레트로', text: 'Vintage retro aesthetic, warm sepia tones, film grain, light leaks, 1970s color palette, nostalgic mood' },
    { value: 'comic', label: '미국 코믹스풍', text: 'American comic book style, bold outlines, halftone dots, dynamic action poses, vibrant primary colors, dramatic shadows' },
    { value: 'minimalist', label: '미니멀리즘', text: 'Minimalist design, clean geometric shapes, limited color palette, negative space, modern aesthetics, subtle gradients' },
    { value: 'steampunk', label: '스팀펑크', text: 'Steampunk aesthetic, brass and copper machinery, Victorian architecture, gears and clockwork, warm amber lighting, industrial fog' },
    { value: 'custom', label: '직접 입력', text: '' },
  ];


function App() {
  const [draft, setDraft] = useState(initialDraft);
  const [title, setTitle] = useState('');
  const [style, setStyle] = useState('');
  const [settings, setSettings] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [startAt, setStartAt] = useState(0);
  const [focusVoice, setFocusVoice] = useState(false);
  const [previewBoard, setPreviewBoard] = useState(null);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [connect, setConnect] = useState(0);
  const [configFailed, setConfigFailed] = useState(false);
  const [galleryFailed, setGalleryFailed] = useState(false);
  const [storyboard, setStoryboard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videos, setVideos] = useState([]);
  const [fullscreenVideo, setFullscreenVideo] = useState(null);
  const [currentStoryId, setCurrentStoryId] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);
  const [error, setError] = useState(null);
  const [savedStories, setSavedStories] = useState([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [config, setConfig] = useState(null);
  const [references, setReferences] = useState([]);
  const [clips, setClips] = useState([]);
  const [editing, setEditing] = useState(null);
  const [reviewIndex, setReviewIndex] = useState(null);
  const [renderIndex, setRenderIndex] = useState(null);
  const [planError, setPlanError] = useState('');
  const [saving, setSaving] = useState(false);
  const [processing, setProcessing] = useState(null);
  const [aspect, setAspect] = useState('9:16');
  const [template, setTemplate] = useState('cartoon');
  const [newsMeta, setNewsMeta] = useState(null);
  const [projectMeta, setProjectMeta] = useState({});
  const [progressJob, setProgressJob] = useState(null);
  const [autopilotLoading, setAutopilotLoading] = useState(false);
  const [bakeLoading, setBakeLoading] = useState(false);
  const [stopLoading, setStopLoading] = useState(false);
  const [sianExport, setSianExport] = useState(null);
  const timeline = storyboard ? voiceTimeline(storyboard, clips) : [];
  const voice = storyboard?.[0]?.dub?.key === JSON.stringify(timeline) ? storyboard[0].dub : undefined;
  const matchesVideo = clips.length > 0 && videos.some(v => v.url === fullscreenVideo &&
    JSON.stringify(v.clipKeys) === JSON.stringify(clips.map(c => c.key)));
  const busy = loading || videoLoading || saving || autopilotLoading || bakeLoading;
  const single = config?.imageProvider === 'minimax' && !/^MiniMax-H3-Image/i.test(config.image);
  const complete = storyboard?.every(ready);
  const library = React.useMemo(() => {
    const assets = new Map();
    for (const shot of [...(storyboard || []), ...savedStories.flatMap(s => s.storyboard)]) {
      for (const ref of shot.references || []) if (ref.assetId) assets.set(ref.assetId, ref);
      if (shot.assetId && !assets.has(shot.assetId)) {
        const { assetId, imageUrl, description } = shot;
        assets.set(assetId, { assetId, imageUrl, name: description || '저장된 컷' });
      }
    }
    return [...assets.values()];
  }, [storyboard, savedStories]);
  const installBoard = board => {
    setStoryboard(board);
    setClips([]);
    setPlanError('');
  };
  useEffect(() => {
    let active = true;
    setGalleryLoading(true);
    setError(null);
    loadConfig().then(data => {
      if (!active) return;
      setConfig(data);
      setConfigFailed(false);
      setDraft(prev => {
        if (data.demo && prev.mode === 'ai') return { ...prev, mode: 'manual' };
        if (connect > 0 && (prev.source.trim() || prev.mode === 'sample')) return prev;
        return { ...prev, mode: data.demo ? 'manual' : 'ai' };
      });
    }).catch(() => { if (active) setConfigFailed(true); });
    listGalleryApi().then(stories => {
      if (!active) return;
      setGalleryFailed(false);
      setSavedStories(stories);
    }).catch(() => { if (active) setGalleryFailed(true); })
      .finally(() => { if (active) setGalleryLoading(false); });
    return () => { active = false; };
  }, [connect]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!dirty && !busy && (storyboard || !draft.source.trim())) return;
    const protect = e => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty, busy, storyboard, draft.source]);

  const editingBoard = Boolean(storyboard);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (editingBoard) document.getElementById('project-title')?.focus({ preventScroll: true });
  }, [editingBoard]);

  useEffect(() => {
    if (!complete) return;
    let active = true;
    const refresh = () => previewApi(storyboard, aspect)
      .then(items => { if (active) { setClips(items); setPlanError(''); } })
      .catch(err => { if (active) setPlanError(err.message); });
    refresh();
    const timer = videoLoading && setInterval(refresh, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [storyboard, videoLoading, complete, aspect]);

  useEffect(() => {
    if (!progressJob?.id || progressJob.status !== 'running') return;
    let active = true;
    const tick = () => getProgressApi(progressJob.id)
      .then(job => { if (active) setProgressJob(prev => (prev?.id === job.id ? job : prev)); })
      .catch(() => {});
    tick();
    const timer = setInterval(tick, 1500);
    return () => { active = false; clearInterval(timer); };
  }, [progressJob?.id, progressJob?.status]);

  useEffect(() => {
    const activeRun = autopilotLoading || bakeLoading;
    if (!activeRun || !progressJob?.id || progressJob.status === 'running') return;
    let active = true;
    const label = bakeLoading ? '완제품 굽기' : '자동 실행';
    const refresh = async () => {
      try {
        if (currentStoryId) {
          const story = await getProjectApi(currentStoryId);
          if (active && story?.storyboard) {
            installBoard(story.storyboard.map((shot, index) => ({ ...shot, shot: index + 1 })));
            setVideos(story.videos || []);
            setDirty(false);
          }
        }
        if (!active) return;
        if (progressJob.status === 'canceled') setNotice('작업을 중지했습니다');
        else if (progressJob.status === 'error') setNotice(label + ' 중 오류가 있습니다');
        else setNotice(bakeLoading ? '완제품 굽기가 끝났습니다. 결과물 탭에서 재생하세요' : '자동 실행이 끝났습니다');
      } catch (err) { if (active) setError(err.message); }
      finally { if (active) { setAutopilotLoading(false); setBakeLoading(false); } }
    };
    refresh();
    return () => { active = false; };
  }, [autopilotLoading, bakeLoading, progressJob?.id, progressJob?.status, currentStoryId]);

  const returnTarget = React.useRef(null);
  useEffect(() => {
    if (editing !== null || busy || !returnTarget.current) return;
    const frame = requestAnimationFrame(() => {
      returnTarget.current?.focus({ preventScroll: true });
      returnTarget.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [editing, busy]);

  const resetHome = () => {
    setDraft(prev => prev.mode === 'sample' ? { ...prev, mode: config?.demo ? 'manual' : 'ai' } : prev);
    setLeaving(false);
    setDirty(false);
    setReferences([]);
    setTitle('');
    installBoard(null);
    setVideos([]);
    setAspect('9:16');
    setProjectMeta({});
    setProgressJob(null);
    setAutopilotLoading(false);
    setBakeLoading(false);
    setStopLoading(false);
    setSianExport(null);
    setError(null);
    setNotice('');
    setCurrentStoryId(null);
  };

  const home = () => {
    if (busy) return;
    if (dirty) setLeaving(true);
    else resetHome();
  };

  const open = (project, initial = 0) => {
    setStartAt(initial);
    const book = project.storyboard.map((shot, index) => ({
      ...shot, mode: shot.mode || (index < project.storyboard.length - 1 ? 'flow' : 'cut'),
      duration: isValidDuration(Number(shot.duration)) ? Number(shot.duration) : 6,
    }));
    const meta = {};
    for (const key of ['slug', 'brand', 'style_lock', 'character_lock', 'fps']) {
      if (project[key] !== undefined) meta[key] = project[key];
    }
    setNotice('');
    setTitle(project.title);
    setStyle(project.style || '');
    setAspect(project.aspect === '16:9' ? '16:9' : '9:16');
    setTemplate(project.template === 'news' ? 'news' : 'cartoon');
    setNewsMeta(project.news && typeof project.news === 'object' ? project.news : null);
    setProjectMeta(meta);
    setProgressJob(null);
    setCurrentStoryId(project.id || null);
    setDirty(!project.id);
    setVideos(project.videos || []);
    setReferences(book.flatMap(shot => shot.references || []));
    setError(null);
    installBoard(book);
  };

  const handleSubmit = async count => {
    if (busy || !config) return;
    setLoading(true);
    setError(null);
    try {
      const script = draft.source.trim();
      const visualStyle = draft.style === 'custom' ? draft.custom : stylePresets.find(p => p.value === draft.style)?.text;
      const board = await generateStoryboardApi(script, count, visualStyle, draft.refs, draft.planOnly || !config.imageAvailable,
        draft.target ? Number(draft.target) : undefined, draft.mode === 'manual', draft.aspect || '9:16');
      const name = script.split(/[|｜\n]/)[0].trim().replace(/[。！.]$/, '').slice(0, 40);
      open({ title: name || '이름 없는 프로젝트', style: visualStyle, storyboard: board, aspect: draft.aspect || '9:16' });
      setReferences(draft.refs);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };

  const startSample = async (sample, initial = 0) => {
    if (busy) return;
    setLoading(true);
    try { open(await exampleBoard(sample), initial); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };

  const persist = async (board = storyboard, nextVideos = videos, id = currentStoryId) => {
    const saved = await saveGalleryApi({
      id: id || undefined, title,
      createdAt: savedStories.find(s => s.id === id)?.createdAt || new Date().toISOString(),
      shotCount: board.length, storyboard: board, style, videos: nextVideos, aspect,
      template, news: newsMeta,
    });
    setSavedStories(prev => [saved, ...prev.filter(s => s.id !== saved.id)]);
    setCurrentStoryId(saved.id);
    setDirty(false);
    return saved.id;
  };

  const handleSaveStory = async (leave = false) => {
    if (!storyboard || busy) return;
    setSaving(true);
    setError(null);
    try {
      await persist();
      if (leave) resetHome();
      else setNotice('프로젝트를 저장했습니다');
    }
    catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const handleGenerateVideo = async index => {
    if (!complete || !clips.length || busy) return;
    setVideoLoading(true);
    setRenderIndex(index);
    setError(null);
    try {
      const id = await persist();
      const result = await generateVideoApi(storyboard, index, clips.map(c => c.key), aspect);
      if (result.progressJobId) {
        setProgressJob(prev => {
          if (prev?.id === result.progressJobId) return prev;
          return { id: result.progressJobId, kind: 'video', title: '영상 렌더', status: 'running', percent: 0, stages: [], shots: [] };
        });
      }
      setClips(result.clips);
      if (result.videoUrl && !videos.some(v => v.url === result.videoUrl)) {
        const updated = [...videos, { url: result.videoUrl, clipKeys: result.clips.map(c => c.key), poster: storyboard[0].imageUrl, createdAt: new Date().toISOString() }];
        setDirty(true);
        setVideos(updated);
        await persist(storyboard, updated, id);
      }
      setFullscreenVideo(result.videoUrl || result.clips[index].videoPath);
    } catch (err) {
      setError(err.message);
    } finally {
      setVideoLoading(false);
      setRenderIndex(null);
    }
  };

  const saveChanges = async updated => {
    setDirty(true);
    installBoard(updated);
    setEditing(null);
    setError(null);
    if (currentStoryId) {
      setSaving(true);
      try { await persist(updated); }
      catch (err) { setError(err.message); }
      finally { setSaving(false); }
    }
  };

  const updateShot = (index, shot) => saveChanges(storyboard.map((prev, i) => i === index ? shot : prev));

  const redraw = (shot, index = editing) => regenerateShotImageApi({
    shot, style, heroSubject: storyboard[0]?.heroSubject || '',
    previousStyleHint: storyboard[index - 1]?.mode === 'flow' ? storyboard[index - 1].prompt : '',
  });

  const fillMissing = async () => {
    if (busy) return;
    setSaving(true);
    setError(null);
    const board = storyboard.slice();
    const useFirst = config?.imageProvider !== 'comfyui' && !references.length;
    try {
      for (const [i, shot] of board.entries()) {
        if (shot.locked || ready(shot)) continue;
        setProcessing(i);
        const refs = useFirst && shot.autoReference && !shot.references?.length && i && board[0].assetId
          ? [{ kind: 'character', name: '첫 컷 인물', assetId: board[0].assetId, imageUrl: board[0].imageUrl }]
          : shot.references;
        const frame = { ...shot, references: refs };
        try {
          const asset = await redraw(frame, i);
          board[i] = { ...frame, ...asset, status: 'ready', error: null, demo: false };
        } catch (e) {
          board[i] = { ...frame, status: 'failed', error: e.message };
        }
        setDirty(true);
        installBoard(board.slice());
      }
      if (currentStoryId) await persist(board);
    } catch (e) { setError(e.message); }
    finally { setSaving(false); setProcessing(null); }
  };

  const openProject = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || busy) return;
    setSaving(true);
    try { open(await importProject(file)); }
    catch (err) { setError(err instanceof SyntaxError ? '프로젝트 파일을 읽지 못했습니다. 올바른 StoryGen JSON 파일을 선택하세요.' : err.message); }
    finally { setSaving(false); }
  };

  const downloadProject = async () => {
    setSaving(true);
    setError(null);
    try {
      await exportProject(title, style, storyboard, { aspect, ...projectMeta });
      setNotice('스토리보드·소재·대사를 내보냈습니다. 영상은 따로 내려받으세요');
    }
    catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const downloadBridge = async () => {
    setSaving(true);
    setError(null);
    try {
      const { bridge } = await exportBridgeApi({ title, style, storyboard, aspect, ...projectMeta });
      const blob = new Blob([JSON.stringify(bridge, null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = (bridge.project.slug || 'shots.bridge') + '.bridge.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      setNotice('브리지 계약(shots.bridge.json)을 내보냈습니다');
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const downloadSianExport = async () => {
    if (!storyboard || busy) return;
    setSaving(true);
    setError(null);
    try {
      const id = await persist();
      const result = await exportSianApi({ project: { id, title, style, storyboard, aspect, ...projectMeta } });
      setSianExport(result);
      setNotice('완제품 영상 내보내기 파일을 만들었습니다');
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const startAutopilot = async () => {
    if (!storyboard || busy) return;
    setAutopilotLoading(true);
    setError(null);
    try {
      const id = await persist();
      const result = await startAutopilotApi(id, {});
      setProgressJob({ id: result.jobId, kind: 'autopilot', title: '자동 실행', status: 'running', percent: 0, stages: [], shots: [] });
      setNotice('자동 실행을 시작했습니다');
    } catch (err) {
      setError(err.message);
      setAutopilotLoading(false);
    }
  };

  const startBake = async () => {
    if (!storyboard || busy) return;
    setBakeLoading(true);
    setError(null);
    try {
      const id = await persist();
      const result = await bakeProjectApi(id, { template });
      setProgressJob({ id: result.jobId, kind: 'bake', title: template === 'news' ? '완제품 굽기 (뉴스)' : '완제품 굽기', status: 'running', percent: 0, stages: [], shots: [] });
      setNotice('완제품 굽기를 시작했습니다');
    } catch (err) {
      setError(err.message);
      setBakeLoading(false);
    }
  };

  const stopJob = async () => {
    if (!progressJob?.id || progressJob.status !== 'running' || stopLoading) return;
    setStopLoading(true);
    setError(null);
    try {
      const result = await cancelProgressApi(progressJob.id);
      if (result.job) setProgressJob(result.job);
      setNotice(result.canceled ? '작업을 중지했습니다' : '이미 끝난 작업입니다');
    } catch (err) { setError(err.message); }
    finally { setStopLoading(false); }
  };

  const openBridgeFile = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || busy) return;
    setSaving(true);
    setError(null);
    try {
      const bridge = JSON.parse(await file.text());
      const { project, assets } = await importBridgeApi(bridge);
      const board = project.storyboard.map((shot, i) => {
        const assetId = shot.still?.assetId || shot.assetId;
        const imageUrl = assetId ? assets?.[assetId] : undefined;
        return { ...shot, shot: i + 1, assetId: imageUrl ? assetId : undefined, imageUrl, status: imageUrl ? 'ready' : 'draft' };
      });
      open({ ...project, storyboard: board });
      setNotice('브리지 계약을 가져왔습니다');
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const deleteStory = async () => {
    setSaving(true);
    try {
      setSavedStories(await deleteGalleryApi(removing.id));
      setNotice('프로젝트를 삭제했습니다');
    } catch (err) { setError(err.message); }
    finally { setSaving(false); setRemoving(null); }
  };

  const actions = {
    edit: (i, voice = false) => {
      returnTarget.current = document.activeElement;
      setFocusVoice(voice);
      setEditing(i);
    },
    play: setFullscreenVideo, update: updateShot, render: handleGenerateVideo,
    review: setReviewIndex, saving: setSaving, fill: fillMissing,
    zoom: (shot, index) => setPreviewImage({ url: shot.imageUrl, name: imageName(shot, index), alt: shot.description }),
    hold: () => saveChanges(storyboard.map(s => s.locked ? s : { ...s, mode: 'hold', cutReason: undefined })),
    dub: dub => updateShot(0, { ...storyboard[0], dub }),
    autopilot: startAutopilot,
    bake: startBake,
    setTemplate: next => setTemplate(next === 'news' ? 'news' : 'cartoon'),
    stopJob,
  };

  const saveRef = React.useRef();
  saveRef.current = handleSaveStory;
  useEffect(() => {
    if (!editingBoard) return;
    const key = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!document.querySelector('[role=dialog]')) saveRef.current();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editingBoard]);

  return <div className="app-shell">
    <header className="topbar">
      <div className="top-inner row">
        {storyboard ? <div className="title-group">
          <Tool icon="back" label="프로젝트 홈으로" disabled={busy} onClick={home} />
          <button type="button" id="project-title" disabled={busy} title="프로젝트 이름·스타일·비율 편집"
            onClick={() => setSettings({ title, style, aspect })}><span>{title}</span><Icon name="edit" size={15} /></button>
          <span className="save-state" role="status">{saving ? '처리 중…' : dirty ? '저장 안 됨' : '저장됨'}</span>
        </div> : <div className="brand"><img src="/storygen.svg" alt="" />StoryGen <em>Atelier</em></div>}
        <div className="header-actions">
          {storyboard ? <>
            <Tool icon="save" disabled={busy} label="저장" onClick={() => handleSaveStory()}>저장{dirty && <i className="dirty-dot" aria-hidden="true" />}</Tool>
            <Tool icon="download" disabled={busy} label="프로젝트 내보내기" onClick={downloadProject}><span>내보내기</span></Tool>
            <Tool icon="download" disabled={busy} label="브리지 내보내기" onClick={downloadBridge}><span>브리지</span></Tool>
            <Tool icon="download" disabled={busy} label="완제품 영상 내보내기" onClick={downloadSianExport}><span>완제품 영상 내보내기</span></Tool>
          </> : <>
            <label className="tool asset-upload"><Icon name="up" />프로젝트 가져오기
              <input type="file" accept=".json" aria-label="프로젝트 가져오기" onChange={openProject} disabled={busy || !config} />
            </label>
            <label className="tool asset-upload"><Icon name="up" />브리지 가져오기
              <input type="file" accept=".json" aria-label="브리지 가져오기" onChange={openBridgeFile} disabled={busy || !config} />
            </label>
          </>}
          <Tool icon="history" label="생성 로그" onClick={() => setShowLogs(true)}><span>생성 로그</span></Tool>
        </div>
      </div>
    </header>
    <div className="body-wrap">
      {notice && <div role="status" className="notice"><Icon name="check" />{notice}</div>}
      {!storyboard && (configFailed || galleryFailed) && <Alert color="red" role="alert" mb="md">
        {configFailed ? '작업대에 연결하지 못했습니다. 백엔드 서비스를 확인하세요.' : '프로젝트 목록을 읽지 못했습니다. 연결을 확인하세요.'}
        <Button variant="subtle" size="compact-sm" disabled={busy || galleryLoading} onClick={() => setConnect(n => n + 1)}>다시 연결</Button>
      </Alert>}
      {error && <Alert color="red" role="alert" withCloseButton closeButtonLabel="알림 닫기" onClose={() => setError(null)} mb="md">
        {error === 'Failed to fetch' || error === 'Load failed' ? '연결이 끊겼습니다. 백엔드 서비스를 확인한 뒤 다시 시도하세요.' : error}
      </Alert>}
      {storyboard ? <Workspace board={storyboard} startAt={startAt}
        paused={!!(settings || fullscreenVideo || showLogs || editing !== null || leaving || previewImage || reviewIndex !== null)} timeline={timeline} voice={voice} config={config} clips={clips}
        videos={videos} processing={processing} busy={busy} actions={actions} planError={planError}
        renderIndex={renderIndex} videoLoading={videoLoading} aspect={aspect} progressJob={progressJob} autopilotLoading={autopilotLoading}
        bakeLoading={bakeLoading} stopLoading={stopLoading} template={template} /> :
        <main><Start config={config} configFailed={configFailed} stories={savedStories} galleryLoading={galleryLoading} busy={busy} loading={loading}
          onCreate={handleSubmit} onOpen={open} onRemove={setRemoving} onSample={startSample}
          onPreview={shots => { setPreviewIndex(0); setPreviewBoard(shots); }}
          library={library} single={single} presets={stylePresets} draft={draft} setDraft={setDraft} /></main>}
    </div>
    {editing !== null && <ShotEditor focusVoice={focusVoice} shot={storyboard[editing]} index={editing} last={editing === storyboard.length - 1}
      config={config} single={single} library={library} onSave={shot => updateShot(editing, shot)}
      onClose={() => setEditing(null)} onRedraw={redraw} />}
    {reviewIndex !== null && clips[reviewIndex] && <ClipReview storyboard={storyboard} index={reviewIndex}
      clip={clips[reviewIndex]} model={config.review} onClose={() => setReviewIndex(null)} />}
    <Modal opened={!!previewBoard} title="스틸 미리보기" size="xl" centered onClose={() => setPreviewBoard(null)}>
      {previewBoard && <Player board={previewBoard} select={setPreviewIndex} index={previewIndex} autoPlay preview aspect={aspect} />}
    </Modal>
    <Modal opened={!!settings} onClose={() => setSettings(null)} title="프로젝트 설정" centered>
      {settings && <form onSubmit={e => {
        e.preventDefault();
        if (!settings.title.trim()) return;
        if (title !== settings.title.trim() || style !== settings.style || aspect !== settings.aspect) setDirty(true);
        setTitle(settings.title.trim());
        setStyle(settings.style);
        setAspect(settings.aspect === '16:9' ? '16:9' : '9:16');
        setSettings(null);
      }}>
        <Stack>
          <TextInput label="프로젝트 이름" data-autofocus value={settings.title} required
            onChange={e => setSettings({ ...settings, title: e.target.value })} />
          <Select label="화면 비율" value={settings.aspect} allowDeselect={false}
            data={[{ value: '9:16', label: '9:16 쇼츠 (1080×1920)' }, { value: '16:9', label: '16:9 롱폼 (1920×1080)' }]}
            onChange={value => setSettings({ ...settings, aspect: value })} />
          <Textarea label="화면 스타일" description="다음 이미지 생성이나 다시 그리기에 적용됩니다." value={settings.style}
            onChange={e => setSettings({ ...settings, style: e.target.value })} autosize minRows={2} maxRows={6} />
          <Button type="submit" className="primary" disabled={!settings.title.trim()}>적용</Button>
        </Stack>
      </form>}
    </Modal>
    <Modal opened={leaving} centered onClose={() => setLeaving(false)} title="저장하고 나갈까요?">
      <p>「{title}」에 저장하지 않은 변경이 있습니다.</p>
      <Group mt="lg" justify="flex-end">
        <Button variant="subtle" data-intent="danger" onClick={resetHome}>변경 버리기</Button>
        <Button variant="default" data-autofocus onClick={() => setLeaving(false)}>취소</Button>
        <Button className="primary" onClick={() => { setLeaving(false); handleSaveStory(true); }}>저장하고 나가기</Button>
      </Group>
    </Modal>
    <Modal opened={!!removing} centered onClose={() => setRemoving(null)} title="프로젝트를 삭제할까요?">
      <p>프로젝트 보관함에서 「{removing?.title}」 프로젝트를 삭제합니다. 되돌릴 수 없으며, 이미 내보낸 파일은 영향을 받지 않습니다.</p>
      <Group mt="lg" justify="flex-end">
        <Button data-autofocus variant="default" disabled={busy} onClick={() => setRemoving(null)}>취소</Button>
        <Button data-intent="danger" loading={saving} onClick={deleteStory}>삭제하기</Button>
      </Group>
    </Modal>
      <Modal
        opened={showLogs}
        onClose={() => setShowLogs(false)}
        fullScreen
        radius={0}
        transitionProps={{ transition: 'fade', duration: 200 }}
      >
        <VideoLogs onBack={() => setShowLogs(false)} />
      </Modal>

      <Modal
        opened={!!fullscreenVideo} title="영상 미리보기"
        onClose={() => setFullscreenVideo(null)}
        size="xl"
        radius="lg"
        centered
        padding="md"
        withCloseButton
        classNames={{ body: 'video-modal-body' }}
      >
        {fullscreenVideo && <Stack gap="sm">
          <video src={fullscreenVideo} controls autoPlay style={{ width: '100%', maxHeight: '60vh' }} />
          <Group justify="space-between" px="md" pb="md">
            <a href={fullscreenVideo} target="_blank" rel="noreferrer" download>MP4 열기 / 내려받기</a>
          </Group>
          {fullscreenVideo.includes('/full_story_') && <MixPanel key={fullscreenVideo} voice={matchesVideo ? voice : undefined} url={fullscreenVideo} onSave={async mix => {
            const updated = [...videos, { url: mix.url, poster: videos.find(v => v.url === fullscreenVideo)?.poster, createdAt: new Date().toISOString() }];
            await persist(storyboard, updated);
            setVideos(updated);
            setFullscreenVideo(mix.url);
          }} />}
        </Stack>}
      </Modal>

    <Modal opened={!!sianExport} onClose={() => setSianExport(null)} title="완제품 영상 내보내기 준비 완료" size="lg" centered>
      {sianExport && <Stack gap="sm">
        <div>
          <strong>출력 폴더</strong>
          <p className="metadata" style={{ wordBreak: 'break-all' }}>{sianExport.manifest?.outDir}</p>
        </div>
        <div>
          <strong>파일</strong>
          <ul className="metadata" style={{ margin: 0, paddingLeft: 18 }}>
            {Object.entries(sianExport.manifest?.files || {}).map(([key, file]) =>
              <li key={key} style={{ wordBreak: 'break-all' }}>{key}: {file}</li>)}
          </ul>
        </div>
        {sianExport.manifest?.unresolved?.length > 0 && <Alert color="yellow">
          확인이 필요한 자산: {sianExport.manifest.unresolved.join(', ')}
        </Alert>}
        <div>
          <strong>실행 명령</strong>
          <Textarea readOnly value={sianExport.manifest?.command?.shell || ''} autosize minRows={3} />
        </div>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => {
            navigator.clipboard?.writeText(sianExport.manifest?.command?.shell || '');
            setNotice('명령을 복사했습니다');
          }}>명령 복사</Button>
          <Button className="primary" onClick={() => setSianExport(null)}>닫기</Button>
        </Group>
      </Stack>}
    </Modal>

    <Modal opened={!!previewImage} onClose={() => setPreviewImage(null)} size="85vw"
      title="화면 보기" centered>
      {previewImage && <>
        <img className="large-image" src={previewImage.url} alt={previewImage.alt} />
        <a className="tool" href={previewImage.url} target="_blank" rel="noreferrer" download={previewImage.name}>
          <Icon name="download" /> 이미지 열기 / 내려받기
        </a>
      </>}
    </Modal>
  </div>;
}

export default App;
