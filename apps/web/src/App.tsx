import { useRef, useState, useEffect } from 'react';
import './App.css';
import { MathText } from './components/MathText';
import { ProblemSection } from './components/problem-panel/ProblemSection';
import { ProblemImageSection } from './components/problem-panel/ProblemImageSection';
import { TeacherBoardSection } from './components/teacher-board/TeacherBoardSection';
import { useTutorSession } from './hooks/useTutorSession';
import { useStepwiseBoard } from './hooks/useStepwiseBoard';
import { validateTutorBoardPayload } from './lib/tutor-schema/validate';
import { debugLog } from './lib/debug/logger';
import { AudioPlayer } from './lib/audio/AudioPlayer';

function App() {
  const [sessionActive, setSessionActive] = useState(false);
  const [status, setStatus] = useState('Disconnected');
  const [grade, setGrade] = useState('6');
  const [levelType, setLevelType] = useState<'standard' | 'olympiad'>('standard');
  const [attempt, setAttempt] = useState('');
  const [contextImage, setContextImage] = useState<string>();

  const { board, applyUpdate } = useStepwiseBoard(null);

  const { wsRef, sendWsMessage } = useTutorSession();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const audioPlayerRef = useRef<AudioPlayer | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  const [videoEnabled, setVideoEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(true);
  const [actionStatus, setActionStatus] = useState('');
  const [visualHelpMode, setVisualHelpMode] = useState(false);
  const [inputZoneStatus, setInputZoneStatus] = useState('');
  const [isDragOverInput, setIsDragOverInput] = useState(false);

  // AI state for live indicator
  const [aiState, setAiState] = useState<'idle' | 'listening' | 'speaking' | 'thinking'>('idle');
  // Student prompt card from request_student_action tool
  const [studentPrompt, setStudentPrompt] = useState<{prompt: string; action_type: string; hint: string} | null>(null);
  // Session progress stats
  const [sessionStats, setSessionStats] = useState({ stepsCompleted: 0, hintsUsed: 0, mistakesCaught: 0 });
  // Manual problem entry
  const [manualProblem, setManualProblem] = useState('');

  const audioContextRef = useRef<AudioContext | null>(null);
  const actionStatusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputZoneStatusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startSession = async () => {
    try {
      audioPlayerRef.current = new AudioPlayer();
      audioPlayerRef.current.init();

      // Only request camera hardware if video is enabled — avoids camera light on by default
      const stream = await navigator.mediaDevices.getUserMedia({ video: videoEnabled, audio: true });
      if (videoRef.current) videoRef.current.srcObject = stream;
      streamRef.current = stream;

      const ws = new WebSocket(import.meta.env.VITE_WS_URL ?? 'ws://localhost:8000/ws/session');
      wsRef.current = ws;

      ws.onopen = async () => {
        setStatus('Connected');
        setSessionActive(true);
        setAiState('listening');
        setSessionStats({ stepsCompleted: 0, hintsUsed: 0, mistakesCaught: 0 });
        setStudentPrompt(null);
        sendWsMessage('session.start', {
          grade_level: Number(grade),
          level_type: levelType,
          student_id: 'anon-user',
          ui_version: 'v2_blackboard',
        });

        // Wire board-sync: AudioPlayer fires applyUpdate ~300ms after audio begins
        audioPlayerRef.current!.setBoardUpdateCallback((update) => {
          if (validateTutorBoardPayload(update)) {
            applyUpdate(update);
          } else {
            applyUpdate(update as any);
          }
        });

        // Setup mic capture: AudioWorkletProcessor (16 kHz PCM) → WebSocket
        try {
          const audioTrack = stream.getAudioTracks()[0];
          if (!audioTrack) {
            console.warn('No audio track found, microphone is disabled or unavailable.');
          } else {
            const audioContext = new window.AudioContext();
            audioContextRef.current = audioContext;

            try {
              await audioContext.audioWorklet.addModule('/audio-processor.js');
              const audioStream = new MediaStream([audioTrack]);
              const source = audioContext.createMediaStreamSource(audioStream);
              const workletNode = new AudioWorkletNode(audioContext, 'audio-processor', {
                processorOptions: { targetSampleRate: 16000, chunkSize: 4096 },
              });
              workletNode.port.onmessage = (e: MessageEvent) => {
                if (e.data?.type !== 'chunk') return;
                const uint8 = new Uint8Array(e.data.buffer as ArrayBuffer);
                let binary = '';
                for (let i = 0; i < uint8.length; i++) binary += String.fromCharCode(uint8[i]);
                if (ws.readyState === WebSocket.OPEN) {
                  sendWsMessage('audio.chunk', { mime: 'audio/pcm;rate=16000', data_b64: btoa(binary) });
                }
              };
              source.connect(workletNode);
            } catch (workletErr) {
              // Fallback: ScriptProcessorNode (deprecated but widely supported)
              console.warn('AudioWorklet unavailable, falling back to ScriptProcessorNode:', workletErr);
              const audioStream = new MediaStream([audioTrack]);
              const source = audioContext.createMediaStreamSource(audioStream);
              const processor = audioContext.createScriptProcessor(4096, 1, 1);
              processor.onaudioprocess = (e) => {
                const float32 = e.inputBuffer.getChannelData(0);
                const int16 = new Int16Array(float32.length);
                for (let i = 0; i < float32.length; i++) {
                  const s = Math.max(-1, Math.min(1, float32[i]));
                  int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
                }
                const uint8 = new Uint8Array(int16.buffer);
                let binary = '';
                for (let i = 0; i < uint8.length; i++) binary += String.fromCharCode(uint8[i]);
                if (ws.readyState === WebSocket.OPEN) {
                  sendWsMessage('audio.chunk', { mime: 'audio/pcm;rate=16000', data_b64: btoa(binary) });
                }
              };
              const gainNode = audioContext.createGain();
              gainNode.gain.value = 0;
              source.connect(processor);
              processor.connect(gainNode);
              gainNode.connect(audioContext.destination);
            }
          }
        } catch (err) {
          console.error('Failed to start AudioContext PCM capture:', err);
        }
        sendWsMessage(micEnabled ? 'audio.start' : 'audio.stop', {});
      };

      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'status') {
          setStatus(`Status: ${data.payload.state}${data.payload.detail ? ` (${data.payload.detail})` : ''}`);
          if (data.payload.state === 'listening') {
            setActionStatus('');
            setAiState('listening');
          }
          return;
        }

        if (data.type === 'tutor.board') {
          debugLog('parsed_schema', data.payload);
          const newSteps: string[] = data.payload.append_steps ?? [];
          if (newSteps.length > 0) {
            setSessionStats(prev => ({ ...prev, stepsCompleted: prev.stepsCompleted + newSteps.length }));
          }
          // Enqueue through AudioPlayer for ~300ms sync with spoken audio
          audioPlayerRef.current?.enqueueBoardUpdate(data.payload);
          return;
        }

        if (data.type === 'tutor.text') {
          debugLog('raw_response', data.payload.text);
          return;
        }

        if (data.type === 'tutor.audio') {
            setAiState('speaking');
            const mime = data.payload.mime || '';
            let rate = 24000;
            if (mime.includes('rate=')) {
                const match = mime.match(/rate=(\d+)/);
                if (match) rate = parseInt(match[1], 10);
            }
            audioPlayerRef.current?.addPcmData(data.payload.data_b64, rate);
            return;
        }

        if (data.type === 'tutor.audio.interrupt') {
            audioPlayerRef.current?.interrupt();
            setAiState('listening');
            return;
        }

        if (data.type === 'tutor.student_prompt') {
            setStudentPrompt({
              prompt: data.payload.prompt ?? '',
              action_type: data.payload.action_type ?? 'write_step',
              hint: data.payload.hint ?? '',
            });
            setSessionStats(prev => ({ ...prev, mistakesCaught: prev.mistakesCaught + (data.payload.action_type === 'verify_answer' ? 1 : 0) }));
            return;
        }
      };

      ws.onclose = () => {
        setStatus('Disconnected');
        setSessionActive(false);
        setAiState('idle');
      };
    } catch (err) {
      console.error(err);
      alert('Could not start camera/mic or connect to server.');
    }
  };

  const endSession = () => {
    if (actionStatusTimeoutRef.current) {
      clearTimeout(actionStatusTimeoutRef.current);
      actionStatusTimeoutRef.current = null;
    }
    if (inputZoneStatusTimeoutRef.current) {
      clearTimeout(inputZoneStatusTimeoutRef.current);
      inputZoneStatusTimeoutRef.current = null;
    }
    setActionStatus('');
    setInputZoneStatus('');
    setVisualHelpMode(false);
    setAiState('idle');
    setStudentPrompt(null);
    sendWsMessage('session.end', {});
    wsRef.current?.close();
    mediaRecorderRef.current?.stop();
    mediaRecorderRef.current = null;
    audioContextRef.current?.close();
    audioContextRef.current = null;
    audioPlayerRef.current?.interrupt();
    audioPlayerRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setSessionActive(false);
    setStatus('Disconnected');
  };

  const captureFrame = (): string | null => {
    if (!videoRef.current) return null;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth;
    canvas.height = videoRef.current.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  };

  const sendImageToTutor = (type: 'snapshot.capture_problem' | 'snapshot.check_step', imageDataUrl: string) => {
    const b64 = imageDataUrl.split(',')[1];
    if (!b64) return;
    setContextImage(imageDataUrl);
    sendWsMessage(type, { mime: 'image/jpeg', data_b64: b64 });
  };

  const handleCaptureProblem = () => {
    const imageDataUrl = captureFrame();
    if (!imageDataUrl) return;
    setAiState('thinking');
    sendImageToTutor('snapshot.capture_problem', imageDataUrl);
  };

  const handleCheckStepCapture = () => {
    if (!sessionActive) return;
    const imageDataUrl = captureFrame();
    if (!imageDataUrl) {
      setActionStatus('Capture or paste your work first so I can check it.');
      if (actionStatusTimeoutRef.current) clearTimeout(actionStatusTimeoutRef.current);
      actionStatusTimeoutRef.current = setTimeout(() => setActionStatus(''), 4000);
      return;
    }
    setActionStatus('');
    setAiState('thinking');
    setStudentPrompt(null);
    sendImageToTutor('snapshot.check_step', imageDataUrl);
  };

  const handleHint = () => {
    if (!sessionActive) return;
    setActionStatus('Preparing hint...');
    setSessionStats(prev => ({ ...prev, hintsUsed: prev.hintsUsed + 1 }));
    sendWsMessage('student_action.hint', {});
  };

  const handleLetMeTry = () => {
    if (!sessionActive) return;
    setActionStatus('Your turn!');
    sendWsMessage('student_action.let_me_try', {});
  };

  const handleShowVisual = () => {
    if (!sessionActive) return;
    setVisualHelpMode(true);
    setActionStatus('Switching to visual help...');
    sendWsMessage('student_action.show_visual', {});
  };

  const handleAttachImageClick = () => imageInputRef.current?.click();

  const fileToDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read image file'));
      reader.readAsDataURL(file);
    });

  /** Single pipeline for any image source: attach button, paste, or drop. */
  const processImageFile = async (file: File) => {
    if (!sessionActive) return;
    if (!file.type.startsWith('image/')) {
      setInputZoneStatus('Unsupported file type');
      if (inputZoneStatusTimeoutRef.current) clearTimeout(inputZoneStatusTimeoutRef.current);
      inputZoneStatusTimeoutRef.current = setTimeout(() => setInputZoneStatus(''), 3000);
      return;
    }
    try {
      const imageDataUrl = await fileToDataUrl(file);
      sendImageToTutor('snapshot.capture_problem', imageDataUrl);
      setInputZoneStatus('Image added');
      if (inputZoneStatusTimeoutRef.current) clearTimeout(inputZoneStatusTimeoutRef.current);
      inputZoneStatusTimeoutRef.current = setTimeout(() => setInputZoneStatus(''), 3000);
    } catch {
      setInputZoneStatus('Could not read image');
      if (inputZoneStatusTimeoutRef.current) clearTimeout(inputZoneStatusTimeoutRef.current);
      inputZoneStatusTimeoutRef.current = setTimeout(() => setInputZoneStatus(''), 3000);
    }
  };

  const handleImagePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processImageFile(file);
    e.target.value = '';
  };

  const handlePasteImage = async (e: React.ClipboardEvent) => {
    if (!sessionActive) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (!file) continue;
        e.preventDefault();
        e.stopPropagation();
        await processImageFile(file);
        return;
      }
    }
  };

  const handleStudentInputDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOverInput(false);
    if (!sessionActive) return;
    const files = e.dataTransfer.files;
    if (!files?.length) return;
    const file = Array.from(files).find((f) => f.type.startsWith('image/'));
    if (file) processImageFile(file);
    else {
      setInputZoneStatus('Unsupported file type');
      if (inputZoneStatusTimeoutRef.current) clearTimeout(inputZoneStatusTimeoutRef.current);
      inputZoneStatusTimeoutRef.current = setTimeout(() => setInputZoneStatus(''), 3000);
    }
  };

  const handleStudentInputDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsDragOverInput(true);
  };

  const handleStudentInputDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOverInput(false);
  };

  const handlePasteImageGlobal = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (!sessionActive) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (!file) continue;
        e.preventDefault();
        await processImageFile(file);
        return;
      }
    }
  };

  const handleCheckStep = () => {
    if (!attempt.trim()) return;
    sendWsMessage('text.user', { text: `Student says: ${attempt}` });
    setAttempt('');
  };

  const toggleVideo = async () => {
    const nextState = !videoEnabled;
    setVideoEnabled(nextState);

    if (!nextState) {
      // Stop video tracks fully — this turns off the camera indicator light
      if (streamRef.current) {
        streamRef.current.getVideoTracks().forEach(track => {
          track.stop();
          streamRef.current!.removeTrack(track);
        });
      }
      if (videoRef.current) videoRef.current.srcObject = streamRef.current;
    } else {
      // Re-request camera and add the new video track to the existing stream
      try {
        const vs = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        const vt = vs.getVideoTracks()[0];
        if (vt && streamRef.current) {
          streamRef.current.addTrack(vt);
          if (videoRef.current) videoRef.current.srcObject = streamRef.current;
        }
      } catch (err) {
        console.error('Could not start camera:', err);
        setVideoEnabled(false);
      }
    }
  };

  // Send a keep-alive ping every 25s to prevent Gemini Live bidi stream from timing out during silence
  useEffect(() => {
    if (!sessionActive) return;
    const id = setInterval(() => {
      sendWsMessage('ping', {});
    }, 25000);
    return () => clearInterval(id);
  }, [sessionActive, sendWsMessage]);

  const toggleMic = () => {
      const nextState = !micEnabled;
      setMicEnabled(nextState);
      if (streamRef.current) {
          streamRef.current.getAudioTracks().forEach(track => track.enabled = nextState);
      }
      if (sessionActive) {
          sendWsMessage(nextState ? 'audio.start' : 'audio.stop', {});
      }
  };

  return (
    <div className="app-container" onPaste={handlePasteImageGlobal}>
      <header className="header glass-panel">
        <h1 className="header-title">StepWise Tutor</h1>
        <div className="controls-row">
          <select value={grade} onChange={(e) => setGrade(e.target.value)} disabled={sessionActive} className="chat-input" style={{ width: 72, padding: 10 }} title="Grade 1–12">
            {[...Array(12)].map((_, i) => (
              <option key={i + 1} value={i + 1}>{i + 1}</option>
            ))}
          </select>
          <select value={levelType} onChange={(e) => setLevelType(e.target.value as 'standard' | 'olympiad')} disabled={sessionActive} className="chat-input" style={{ width: 120, padding: 10 }} title="Standard or Olympiad level">
            <option value="standard">Grade 1–12</option>
            <option value="olympiad">Olympiad 1–12</option>
          </select>
          {sessionActive && aiState !== 'idle' && (
            <div className={`ai-state-indicator ai-state-${aiState}`}>
              {aiState === 'speaking' && (
                <div className="waveform">
                  {[0,1,2,3,4].map(i => <div key={i} className="waveform-bar" style={{animationDelay: `${i * 0.08}s`}} />)}
                </div>
              )}
              {aiState === 'listening' && <div className="pulse-dot" />}
              {aiState === 'thinking' && <div className="thinking-spinner" />}
              <span>{aiState === 'speaking' ? 'Speaking' : aiState === 'listening' ? 'Listening' : 'Thinking…'}</span>
            </div>
          )}
          <div className={`status-badge ${status.includes('Connected') ? 'connected' : ''}`}>{status}</div>
          {sessionActive ? <button className="btn-danger" onClick={endSession}>End Session</button> : <button className="btn-primary" onClick={startSession}>Start Session</button>}
        </div>
      </header>

      <main className="main-content">
        <section className="video-section glass-panel">
          <div className="video-container">
            <div className="visual-board-label">
              {visualHelpMode ? 'Visual help · Working area' : 'Visual Learning Board'}
            </div>
            {sessionActive && videoEnabled ? (
              <video ref={videoRef} autoPlay playsInline muted className="video-element" />
            ) : contextImage ? (
              <div className="visual-board">
                <img src={contextImage} alt="Current math problem" className="visual-board-image" />
                {board?.written_steps?.length
                  ? (
                    <div className="visual-board-caption">
                      <span className="visual-board-caption-label">Current Focus:</span>{' '}
                      <MathText
                        text={board.written_steps[board.written_steps.length - 1].replace(/^step\s*\d+\s*:\s*/i, '')}
                        className="visual-board-caption-math"
                      />
                    </div>
                  )
                  : null}
              </div>
            ) : (
              <div className="visual-board-placeholder">
                Capture or attach a problem to see it here, or turn on the camera when you&apos;re ready.
              </div>
            )}
          </div>
          <div className="actions-row">
            <button className={`btn-secondary action-btn ${!videoEnabled ? 'disabled-state' : ''}`} onClick={toggleVideo}>
                {videoEnabled ? '📷 Video On' : '📷 Video Off'}
            </button>
            <button className={`btn-secondary action-btn ${!micEnabled ? 'disabled-state' : ''}`} onClick={toggleMic}>
                {micEnabled ? '🎤 Mic On' : '🔇 Mic Off'}
            </button>
            <button className="btn-secondary action-btn" onClick={handleCaptureProblem} disabled={!sessionActive}>📸 Capture Problem</button>
            <button className="btn-primary action-btn" onClick={handleCheckStepCapture} disabled={!sessionActive}>✅ Snapshot Check</button>
            <button className="btn-secondary action-btn" onClick={handleAttachImageClick} disabled={!sessionActive}>📎 Attach Image</button>
            <input ref={imageInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImagePicked} />
          </div>
          {sessionActive && aiState === 'speaking' && (
            <div className="interrupt-hint">🎙 Speak or tap mic to interrupt</div>
          )}
          {sessionActive && !board?.problem_statement && (
            <div className="problem-entry-row">
              <button
                className="btn-secondary demo-btn"
                onClick={() => sendWsMessage('text.user', { text: 'Problem: 36 × 12. Please begin tutoring.' })}
                title="Load demo problem"
              >
                Demo: 36×12
              </button>
              <input
                type="text"
                className="chat-input"
                placeholder="Or type a problem…"
                value={manualProblem}
                onChange={e => setManualProblem(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && manualProblem.trim()) {
                    sendWsMessage('text.user', { text: `Problem: ${manualProblem}. Please begin tutoring.` });
                    setManualProblem('');
                  }
                }}
              />
              <button
                className="btn-secondary demo-btn"
                onClick={() => { if (manualProblem.trim()) { sendWsMessage('text.user', { text: `Problem: ${manualProblem}. Please begin tutoring.` }); setManualProblem(''); } }}
                disabled={!manualProblem.trim()}
              >
                Set
              </button>
            </div>
          )}
        </section>

        <section className="chat-section glass-panel blackboard-section">
          <div className="chat-header blackboard-header">
            <span>🧮 Teacher Blackboard</span>
            {sessionActive && (sessionStats.stepsCompleted > 0 || sessionStats.hintsUsed > 0) && (
              <div className="session-stats">
                {sessionStats.stepsCompleted > 0 && <span>✅ {sessionStats.stepsCompleted} step{sessionStats.stepsCompleted !== 1 ? 's' : ''}</span>}
                {sessionStats.hintsUsed > 0 && <span>💡 {sessionStats.hintsUsed} hint{sessionStats.hintsUsed !== 1 ? 's' : ''}</span>}
                {sessionStats.mistakesCaught > 0 && <span>🔄 {sessionStats.mistakesCaught} corrected</span>}
                {sessionStats.stepsCompleted > 0 && (
                  <span>{'⭐'.repeat(Math.max(1, 3 - Math.floor(sessionStats.mistakesCaught / 2)))}</span>
                )}
              </div>
            )}
          </div>
          <div className="blackboard-content">
            <ProblemSection board={board} />
            <ProblemImageSection image={contextImage} />
            <TeacherBoardSection board={board} />

            {studentPrompt && (
              <div className="student-prompt-card board-block">
                <div className="board-label">
                  {studentPrompt.action_type === 'write_step' ? '✍️ Your Turn — Write It!' :
                   studentPrompt.action_type === 'verify_answer' ? '🔍 Check Your Work' :
                   studentPrompt.action_type === 'draw_diagram' ? '📐 Draw It Out' :
                   '✍️ Your Turn'}
                </div>
                <div className="student-prompt-text">{studentPrompt.prompt}</div>
                {studentPrompt.hint && <div className="student-prompt-hint">💡 {studentPrompt.hint}</div>}
                <button
                  className="btn-secondary"
                  style={{ marginTop: 10, fontSize: '0.8rem', padding: '6px 12px' }}
                  onClick={() => setStudentPrompt(null)}
                >
                  Got it
                </button>
              </div>
            )}

            <div
              className={`student-turn-section board-block student-input-zone ${isDragOverInput ? 'student-input-zone-dragover' : ''}`}
              onPasteCapture={handlePasteImage}
              onDragOver={handleStudentInputDragOver}
              onDragLeave={handleStudentInputDragLeave}
              onDrop={handleStudentInputDrop}
            >
              <div className="board-label">Student Actions</div>
              {actionStatus ? <div className="student-action-status">{actionStatus}</div> : null}
              <div className="turn-actions">
                <button
                  className="btn-primary"
                  onClick={handleCheckStepCapture}
                  disabled={!sessionActive || !!actionStatus}
                  title="Send a snapshot of your work for the tutor to check."
                >
                  ✅ Check My Step
                </button>
                <button
                  className="btn-secondary"
                  onClick={handleHint}
                  disabled={!sessionActive || !!actionStatus}
                  title="Ask for a short hint for the current step only."
                >
                  💡 Hint
                </button>
                <button
                  className="btn-secondary"
                  onClick={handleShowVisual}
                  disabled={!sessionActive || !!actionStatus}
                  title="Get a visual-friendly explanation for this step."
                >
                  📊 Show Visual
                </button>
                <button
                  className="btn-secondary"
                  onClick={handleLetMeTry}
                  disabled={!sessionActive || !!actionStatus}
                  title="Tell the tutor you want to try the current step yourself."
                >
                  ✍️ Let Me Try
                </button>
              </div>
              <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Type, paste, or drop your question or work here.
              </div>
              {(isDragOverInput || inputZoneStatus) ? (
                <div className="student-input-zone-status">
                  {isDragOverInput ? 'Drop image to analyze' : inputZoneStatus}
                </div>
              ) : null}
              {contextImage && (
                <div className="student-input-zone-preview">
                  <img src={contextImage} alt="Your work" className="student-input-zone-thumb" />
                  <span className="student-input-zone-preview-label">Current image</span>
                </div>
              )}
              <div style={{ marginTop: '0.4rem', display: 'flex', gap: '0.5rem' }}>
                <input
                  type="text"
                  className="chat-input"
                  placeholder="Type a question or answer, or paste/drop an image..."
                  value={attempt}
                  onChange={(e) => setAttempt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCheckStep();
                  }}
                  disabled={!sessionActive}
                />
                <button
                  className="btn-secondary"
                  onClick={handleCheckStep}
                  disabled={!sessionActive || !attempt.trim()}
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
