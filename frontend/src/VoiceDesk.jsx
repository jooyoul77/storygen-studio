import React, { useState } from 'react';
import { Alert, Button, Group, Text } from '@mantine/core';
import { dubApi } from './api';

export const voiceTimeline = (board, clips) => board.map((shot, i) => ({
  line: shot.line ?? shot.description ?? '',
  speaker: shot.speaker || 'narrator',
  duration: clips[i]?.duration ?? shot.duration,
}));

export default function VoiceDesk({ config, timeline, saved, disabled, onSave, onBusy, picks, setPicks }) {
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const roles = [...new Set(timeline.filter(row => row.line.trim() && row.speaker !== 'silent')
    .map(row => row.speaker))];
  const cast = roles.filter(r => r !== 'narrator');
  const mapping = Object.fromEntries(roles.map(name => [name, Object.hasOwn(picks, name) ? picks[name] :
    name === 'narrator' ? 0 : 1 + cast.indexOf(name) % 4]));
  const current = saved && roles.every(name => saved.mapping?.[name] === mapping[name]);
  const makeVoice = async () => {
    if (disabled || working) return;
    setError('');
    setWorking(true);
    onBusy(true);
    try {
      const audio = await dubApi(timeline, mapping, config.paid);
      await onSave({ ...audio, mapping, key: JSON.stringify(timeline) });
    } catch (e) { setError(e.message); }
    finally { setWorking(false); onBusy(false); }
  };
  if (!config.available && !saved) return <Text size="sm" mb="md" c="dimmed">
    자동 녹음이 꺼져 있습니다. 완성본 재생 창에서 해설과 음악을 올릴 수 있습니다.
  </Text>;
  return <section className="voice-desk">
    <Group justify="space-between" gap="sm">
      <div>
        <Text fw={600} size="sm">역할별 녹음 · {timeline.reduce((n, row) => n + row.duration, 0)}초</Text>
        <Text size="xs" c="dimmed">
          {config.paid ? '생성할 때 대사를 MiniMax로 보내며 서비스 요금 규칙에 따라 괴금됩니다.' : 'macOS 로컬 음성을 사용합니다.'}
          각 컷에서 대사를 고칠 수 있고, 합성 후 재생 창에서 녹음을 더할 수 있습니다.
        </Text>
      </div>
      {config.available && <Button variant="default" loading={working}
        disabled={disabled || !roles.length} onClick={makeVoice}>
        {config.paid ? 'MiniMax 유료 녹음 사용' : '녹음과 자막 생성'}
      </Button>}
    </Group>
    {config.available && <Group mt="xs" gap="sm">
      {roles.map(name => <label key={name}>{name === 'narrator' ? '해설' : name}
        <select value={mapping[name]} disabled={disabled} onChange={e => setPicks({ ...picks, [name]: +e.target.value })}>
          {config.voices.map((v, i) => <option key={v} value={i}>
            {v.replace(' (Chinese (China mainland))', '').replace('Chinese (Mandarin)_', '')}
          </option>)}
        </select>
      </label>)}
    </Group>}
    {error && <Alert color="red" mt="xs">{error}</Alert>}
    {saved && <Group gap="md" mt="sm">
      <audio controls src={saved.url} aria-label="녹음 미리 들어 보기" />
      <a href={saved.url} download target="_blank" rel="noreferrer">녹음 WAV</a>
      <a href={saved.subtitleUrl} download target="_blank" rel="noreferrer">자막 SRT</a>
      {!current && <Text size="xs" c="yellow">음색이 바뀌었습니다. 다시 생성하면 현재 녹음을 대체합니다.</Text>}
    </Group>}
  </section>;
}
