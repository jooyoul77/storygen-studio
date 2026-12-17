import React, { useEffect, useState } from 'react';
import {
  listVideoLogsApi,
  deleteVideoLogApi,
  clearVideoLogsApi,
  listStoryboardLogsApi,
  deleteStoryboardLogApi,
  clearStoryboardLogsApi,
} from './api';
import {
  Container,
  Title,
  Text,
  Button,
  Group,
  Stack,
  Card,
  Badge,
  Modal,
  ScrollArea,
  Table,
  Image,
  Code,
  Accordion,
  Alert,
  Loader,
  Tabs,
} from '@mantine/core';

const statusColors = {
  partial: 'orange',
  started: 'blue',
  generating: 'yellow',
  stitching: 'orange',
  completed: 'green',
  error: 'red',
};

const statusLabels = {
  partial: '부분 완료',
  started: '시작됨',
  generating: '생성 중',
  stitching: '합성 중',
  completed: '완료',
  error: '오류',
};

function VideoLogs({ onBack }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedLog, setSelectedLog] = useState(null);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('video'); // video | storyboard

  const fetchLogs = async () => {
    setLoading(true);
    setSelectedLog(null);
    setError(null);
    try {
      const data = activeTab === 'video' ? await listVideoLogsApi() : await listStoryboardLogsApi();
      setLogs(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const handleDelete = async (id) => {
    try {
      if (activeTab === 'video') {
        await deleteVideoLogApi(id);
      } else {
        await deleteStoryboardLogApi(id);
      }
      setLogs(logs.filter((l) => l.id !== id));
      if (selectedLog?.id === id) setSelectedLog(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleClearAll = async () => {
    if (!window.confirm('모든 로그를 비울까요?')) return;
    try {
      if (activeTab === 'video') {
        await clearVideoLogsApi();
      } else {
        await clearStoryboardLogsApi();
      }
      setLogs([]);
      setSelectedLog(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const formatDuration = (ms) => {
    if (!ms) return '-';
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    if (minutes > 0) {
      return `${minutes}분 ${seconds % 60}초`;
    }
    return `${seconds}초`;
  };

  const isVideo = activeTab === 'video';

  const exportLog = (log) => {
    const exportData =
      activeTab === 'video'
        ? {
            id: log.id,
            createdAt: log.createdAt,
            status: log.status,
            duration: log.duration,
            durationFormatted: formatDuration(log.duration),
            errorMessage: log.errorMessage || null,
            finalVideoUrl: log.finalVideoUrl || null,
            storyboard: log.storyboard?.map((shot) => ({
              shot: shot.shot,
              description: shot.description,
              prompt: shot.prompt,
              shotStory: shot.shotStory || null,
              duration: shot.duration,
              heroSubject: shot.heroSubject || null,
            })) || [],
            transitionPlans: log.transitionPlans?.map((plan) => ({
              index: plan.index,
              fromShot: plan.shotA?.shot,
              toShot: plan.shotB?.shot || 'END',
              prompt: plan.prompt,
              duration: plan.duration,
              isClosing: plan.isClosing || false,
            })) || [],
            clipResults: log.clipResults?.map((clip) => ({
              index: clip.index,
              duration: clip.duration,
              prompt: clip.prompt,
              videoPath: clip.videoPath,
            })) || [],
          }
        : {
            id: log.id,
            createdAt: log.createdAt,
            status: log.status,
            duration: log.duration,
            durationFormatted: formatDuration(log.duration),
            errorMessage: log.errorMessage || null,
            sentence: log.sentence,
            style: log.style,
            requestedShots: log.requestedShots,
            generatedShots: log.generatedShots,
            model: log.model,
            storyboard: log.storyboard?.map((shot) => ({
              shot: shot.shot,
              description: shot.description,
              prompt: shot.prompt,
              shotStory: shot.shotStory || null,
              duration: shot.duration,
              heroSubject: shot.heroSubject || null,
              imageUrl: shot.imageUrl || null,
            })) || [],
          };

    const jsonStr = JSON.stringify(exportData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTab}_log_${log.id}_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const exportAllLogs = () => {
    const exportData =
      activeTab === 'video'
        ? logs.map((log) => ({
            id: log.id,
            createdAt: log.createdAt,
            status: log.status,
            duration: log.duration,
            durationFormatted: formatDuration(log.duration),
            errorMessage: log.errorMessage || null,
            finalVideoUrl: log.finalVideoUrl || null,
            storyboard: log.storyboard?.map((shot) => ({
              shot: shot.shot,
              description: shot.description,
              prompt: shot.prompt,
              shotStory: shot.shotStory || null,
              duration: shot.duration,
              heroSubject: shot.heroSubject || null,
            })) || [],
            transitionPlans: log.transitionPlans?.map((plan) => ({
              index: plan.index,
              fromShot: plan.shotA?.shot,
              toShot: plan.shotB?.shot || 'END',
              prompt: plan.prompt,
              duration: plan.duration,
              isClosing: plan.isClosing || false,
            })) || [],
            clipResults: log.clipResults?.map((clip) => ({
              index: clip.index,
              duration: clip.duration,
              prompt: clip.prompt,
              videoPath: clip.videoPath,
            })) || [],
          }))
        : logs.map((log) => ({
            id: log.id,
            createdAt: log.createdAt,
            status: log.status,
            duration: log.duration,
            durationFormatted: formatDuration(log.duration),
            errorMessage: log.errorMessage || null,
            sentence: log.sentence,
            style: log.style,
            requestedShots: log.requestedShots,
            generatedShots: log.generatedShots,
            model: log.model,
            storyboard: log.storyboard?.map((shot) => ({
              shot: shot.shot,
              description: shot.description,
              prompt: shot.prompt,
              shotStory: shot.shotStory || null,
              duration: shot.duration,
              heroSubject: shot.heroSubject || null,
              imageUrl: shot.imageUrl || null,
            })) || [],
          }));

    const jsonStr = JSON.stringify(exportData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTab}_logs_all_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <Container size="xl" py="md">
      <Group justify="space-between" mb="lg" align="flex-start">
        <Stack gap={4}>
          <Title order={2} className="logs-title">{activeTab === 'video' ? '영상 생성 로그' : '스토리보드 생성 로그'}</Title>
          <Tabs value={activeTab} onChange={setActiveTab} className="logs-tabs">
            <Tabs.List>
              <Tabs.Tab value="video">영상 로그</Tabs.Tab>
              <Tabs.Tab value="storyboard">스토리보드 로그</Tabs.Tab>
            </Tabs.List>
          </Tabs>
        </Stack>
        <Group>
          <Button variant="subtle" onClick={onBack} className="logs-action">홈으로</Button>
          <Button variant="light" onClick={fetchLogs} className="logs-action">새로고침</Button>
          <Button variant="light" onClick={exportAllLogs} disabled={logs.length === 0} className="logs-action">
            전체 내보내기
          </Button>
          <Button variant="light" data-intent="danger" onClick={handleClearAll} disabled={logs.length === 0} className="logs-action">
            로그 비우기
          </Button>
        </Group>
      </Group>

      {error && (
        <Alert color="red" mb="md" onClose={() => setError(null)} withCloseButton>
          {error}
        </Alert>
      )}

      {loading ? (
        <Group justify="center" py="xl">
          <Loader size="lg" />
        </Group>
      ) : logs.length === 0 ? (
        <Card withBorder padding="xl" radius="md">
          <Text ta="center" c="dimmed" className="logs-empty-text">기록된 로그가 없습니다</Text>
        </Card>
      ) : (
        <Stack gap="md">
          {logs.map((log) => (
            <Card key={log.id} padding="md" radius="md" className="log-card">
              <Group justify="space-between" mb="sm">
                <Group>
                  <Badge color={statusColors[log.status] || 'gray'} size="lg">
                    {statusLabels[log.status] || log.status}
                  </Badge>
                  <Text size="sm" c="dimmed">{log.id}</Text>
                </Group>
                <Group>
                  <Text size="sm" c="dimmed">
                    {new Date(log.createdAt).toLocaleString()}
                  </Text>
                  <Text size="sm" c="dimmed">
                    걸린 시간: {formatDuration(log.duration)}
                  </Text>
                </Group>
              </Group>

              <Group mb="sm">
                <Text size="sm">컷 수: {log.storyboard?.length || 0}</Text>
                {isVideo ? (
                  <Text size="sm">전환 구간: {log.transitionPlans?.length || 0}</Text>
                ) : (
                  <Text size="sm">요청한 컷: {log.requestedShots || '-'}</Text>
                )}
                {isVideo && log.finalVideoUrl && (
                  <a href={log.finalVideoUrl} target="_blank" rel="noopener noreferrer">
                    <Badge color="gray">영상 보기</Badge>
                  </a>
                )}
              </Group>

              {!isVideo && log.sentence && (
                <Text size="sm" c="dimmed" lineClamp={2}>
                  이야기: {log.sentence}
                </Text>
              )}

              {log.errorMessage && (
                <Alert color="red" mb="sm" variant="light">
                  {log.errorMessage}
                </Alert>
              )}

              <Group>
                <Button size="xs" variant="light" onClick={() => setSelectedLog(log)}>
                  자세히 보기
                </Button>
                <Button size="xs" variant="light" onClick={() => exportLog(log)}>
                  내보내기
                </Button>
                <Button size="xs" variant="light" data-intent="danger" onClick={() => handleDelete(log.id)}>
                  삭제
                </Button>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <Modal
        opened={!!selectedLog}
        onClose={() => setSelectedLog(null)}
        title={`로그 상세 - ${selectedLog?.id}`}
        size="xl"
        radius="lg"
      >
        {selectedLog && (
          <ScrollArea h={600}>
            <Stack gap="md">
              <Group justify="space-between">
                <Group>
                  <Badge color={statusColors[selectedLog.status] || 'gray'} size="lg">
                    {statusLabels[selectedLog.status] || selectedLog.status}
                  </Badge>
                  <Text size="sm">{new Date(selectedLog.createdAt).toLocaleString()}</Text>
                  <Text size="sm">걸린 시간: {formatDuration(selectedLog.duration)}</Text>
                </Group>
                <Button size="xs" variant="light" onClick={() => exportLog(selectedLog)}>
                  이 로그 내보내기
                </Button>
              </Group>

              {selectedLog.errorMessage && (
                <Alert color="red" variant="light">
                  <Text fw={500}>오류 메시지:</Text>
                  {selectedLog.errorMessage}
                </Alert>
              )}

              {!isVideo && (
                <Card padding="sm">
                  <Text fw={500} mb="xs">스토리보드 작업 정보</Text>
                  {selectedLog.sentence && <Text size="sm">이야기: {selectedLog.sentence}</Text>}
                  {selectedLog.style && <Text size="sm">스타일: {selectedLog.style}</Text>}
                  <Text size="sm">요청한 컷: {selectedLog.requestedShots || '-'}</Text>
                  <Text size="sm">실제 생성: {selectedLog.generatedShots ?? selectedLog.storyboard?.length ?? 0}</Text>
                </Card>
              )}

              {isVideo && selectedLog.finalVideoUrl && (
                <Card padding="sm">
                  <Text fw={500} mb="xs">생성된 영상:</Text>
                  <video controls width="100%" src={selectedLog.finalVideoUrl} style={{ maxHeight: 300 }} />
                </Card>
              )}

              <Accordion variant="separated">
                <Accordion.Item value="storyboard">
                  <Accordion.Control>
                    <Text fw={500}>입력한 스토리보드 ({selectedLog.storyboard?.length || 0}장)</Text>
                  </Accordion.Control>
                  <Accordion.Panel>
                    <Stack gap="sm">
                      {selectedLog.storyboard?.map((shot, idx) => (
                        <Card key={idx} padding="sm">
                          <Group align="flex-start">
                            {shot.imageUrl && (
                              <Image
                                src={shot.imageUrl}
                                alt={`컷 ${shot.shot}`}
                                width={120}
                                height={80}
                                radius="sm"
                                fit="cover"
                              />
                            )}
                            <Stack gap={4} style={{ flex: 1 }}>
                              <Badge size="sm">컷 {shot.shot}</Badge>
                              <Text size="sm" fw={500}>{shot.description}</Text>
                              <Text size="xs" c="dimmed" lineClamp={2}>{shot.prompt}</Text>
                              {shot.shotStory && (
                                <Text size="xs" c="blue">{shot.shotStory}</Text>
                              )}
                            </Stack>
                          </Group>
                        </Card>
                      ))}
                    </Stack>
                  </Accordion.Panel>
                </Accordion.Item>

                {isVideo && (
                  <Accordion.Item value="transitions">
                    <Accordion.Control>
                      <Text fw={500}>전환 계획 ({selectedLog.transitionPlans?.length || 0}개)</Text>
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Stack gap="sm">
                        {selectedLog.transitionPlans?.map((plan, idx) => (
                          <Card key={idx} padding="sm">
                            <Group mb="xs">
                              <Badge>전환 {plan.index + 1}</Badge>
                              <Text size="sm">
                                컷 {plan.shotA?.shot} → 컷 {plan.shotB?.shot}
                              </Text>
                              <Badge color="orange">{plan.duration}초</Badge>
                            </Group>
                            <Text size="sm" fw={500}>프롬프트:</Text>
                            <Code block style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
                              {plan.prompt}
                            </Code>
                          </Card>
                        ))}
                      </Stack>
                    </Accordion.Panel>
                  </Accordion.Item>
                )}

                {isVideo && (
                  <Accordion.Item value="clips">
                    <Accordion.Control>
                      <Text fw={500}>생성된 클립 ({selectedLog.clipResults?.length || 0}개)</Text>
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Table>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th>순번</Table.Th>
                            <Table.Th>길이</Table.Th>
                            <Table.Th>영상 경로</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {selectedLog.clipResults?.map((clip, idx) => (
                            <Table.Tr key={idx}>
                              <Table.Td>{clip.index}</Table.Td>
                              <Table.Td>{clip.duration}초</Table.Td>
                              <Table.Td>
                                <Code style={{ fontSize: 11 }}>{clip.videoPath}</Code>
                              </Table.Td>
                            </Table.Tr>
                          ))}
                        </Table.Tbody>
                      </Table>
                    </Accordion.Panel>
                  </Accordion.Item>
                )}
              </Accordion>
            </Stack>
          </ScrollArea>
        )}
      </Modal>
    </Container>
  );
}

export default VideoLogs;
