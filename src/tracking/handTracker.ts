import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { LM } from './handFeatures';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface TrackedHand {
  landmarks: LM[];
  /** The subject's hand according to MediaPipe. */
  label: 'Left' | 'Right';
  score: number;
}

export interface TrackingFrame {
  hands: TrackedHand[];
  /** performance.now() when the video frame was handed to the detector. */
  time: number;
  seq: number;
}

/**
 * Webcam + MediaPipe Hand Landmarker. Detection runs once per *new video frame*
 * (requestVideoFrameCallback), decoupled from the render loop, which just reads `frame`.
 */
export class HandTracker {
  readonly video: HTMLVideoElement;
  frame: TrackingFrame = { hands: [], time: 0, seq: 0 };
  inferMs = 0;
  trackFps = 0;
  delegate: 'GPU' | 'CPU' = 'GPU';
  running = false;
  aspect = 4 / 3;

  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private lastFrameTimes: number[] = [];
  private lastVideoTime = -1;
  private generation = 0;

  constructor() {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.autoplay = true;
  }

  /** Video inputs. Labels are empty until the user has granted camera permission once. */
  static async listCameras(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  }

  /** Label and deviceId of the camera currently streaming. */
  get activeCamera(): { label: string; deviceId: string } | null {
    const t = this.stream?.getVideoTracks()[0];
    return t ? { label: t.label || 'Camera', deviceId: t.getSettings().deviceId ?? '' } : null;
  }

  /** @param deviceId a specific webcam; empty = browser default. Falls back to default if it's missing. */
  async start(onStatus: (msg: string) => void, deviceId = ''): Promise<void> {
    if (this.running) return;
    onStatus('Requesting webcam…');
    const video = (id: string): MediaTrackConstraints => ({
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 60 },
      ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }),
    });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: video(deviceId), audio: false });
    } catch (e) {
      if (!deviceId) throw e;
      console.warn('Chosen camera unavailable, using default', e);
      onStatus('Chosen camera unavailable, trying default…');
      this.stream = await navigator.mediaDevices.getUserMedia({ video: video(''), audio: false });
    }
    this.video.srcObject = this.stream;
    await this.video.play();
    this.aspect = this.video.videoWidth / Math.max(1, this.video.videoHeight) || 4 / 3;

    if (!this.landmarker) {
      onStatus('Loading hand model…');
      const fileset = await FilesetResolver.forVisionTasks(`${location.origin}${import.meta.env.BASE_URL}mediapipe/wasm`);
      const opts = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO' as const,
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      try {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
        this.delegate = 'GPU';
      } catch (e) {
        console.warn('GPU delegate failed, falling back to CPU', e);
        this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
        this.delegate = 'CPU';
      }
    }
    this.running = true;
    this.lastVideoTime = -1;
    this.generation++;
    const cam = this.activeCamera;
    onStatus(`Tracking (${this.delegate}) · ${cam?.label ?? 'camera'} · ${this.video.videoWidth}×${this.video.videoHeight}`);
    this.schedule(this.generation);
  }

  stop(): void {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.frame = { hands: [], time: performance.now(), seq: this.frame.seq + 1 };
  }

  /** Each start() bumps the generation, so a loop left over from a previous camera exits. */
  private schedule(gen: number): void {
    if (!this.running || gen !== this.generation) return;
    if ('requestVideoFrameCallback' in this.video) {
      this.video.requestVideoFrameCallback(() => this.detect(gen));
    } else {
      requestAnimationFrame(() => this.detect(gen));
    }
  }

  private detect(gen: number): void {
    if (!this.running || !this.landmarker || gen !== this.generation) return;
    const v = this.video;
    if (v.readyState >= 2 && v.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = v.currentTime;
      const t0 = performance.now();
      const res = this.landmarker.detectForVideo(v, t0);
      const t1 = performance.now();
      this.inferMs = this.inferMs * 0.9 + (t1 - t0) * 0.1;
      this.frame = {
        hands: res.landmarks.map((lm, i) => ({
          landmarks: lm,
          label: (res.handedness[i]?.[0]?.categoryName as 'Left' | 'Right') ?? 'Right',
          score: res.handedness[i]?.[0]?.score ?? 0,
        })),
        time: t0,
        seq: this.frame.seq + 1,
      };
      this.lastFrameTimes.push(t1);
      while (this.lastFrameTimes.length && t1 - this.lastFrameTimes[0] > 1000) this.lastFrameTimes.shift();
      this.trackFps = this.lastFrameTimes.length;
    }
    this.schedule(gen);
  }
}
