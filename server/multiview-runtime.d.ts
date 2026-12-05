interface MultiviewSource {
  id?: string
  name: string
  url?: string
  native?: boolean
  error?: string
  pl?: string
  key?: string
  detail?: string
  number?: string
  logo?: string
}

interface MultiviewSurface {
  canvas: HTMLCanvasElement
  name: string
  reset(width: number, height: number): void
  update(index: number, frame: VideoFrame): boolean | Promise<boolean>
  present(): void
}

interface MultiviewAudioSample {
  pts: number
  data: Uint8Array
  audioobjecttype: number
  samplingfrequencyindex: number
  channelcount: number
  samplerate: number
}

interface MultiviewSegment {
  codec?: string
  startDts?: number
  skipped?: number
  audio: MultiviewAudioSample[]
  video: Array<{ pts: number; dts: number; key: boolean; data: Uint8Array; disposable: boolean }>
}

interface MultiviewDemuxWorker {
  onmessage: (event: MessageEvent<{ id: number; data: ArrayBuffer; duration: number }>) => void
  postMessage(message: { id: number; samples?: MultiviewSegment; error?: string }, buffers?: ArrayBuffer[]): void
}

interface MultiviewStatus {
  running: boolean
  audible?: number
  panes?: Array<{
    unavailable: boolean
    error: string
    attempts: number
    presented: number
    native?: { paused: boolean; time: number; retries: number }
  }>
}

interface Window {
  multiviewLiveSources: MultiviewSource[]
  multiviewDemux(data: ArrayBuffer, duration?: number): MultiviewSegment
  createMultiviewSurface(canvas: HTMLCanvasElement): MultiviewSurface
  multiviewProbe: {
    status(): MultiviewStatus
    start(mode: string, acceleration: string, count: number, sources: MultiviewSource[]): MultiviewStatus
    select(index: number): void
    stop(): void
    demux(data: ArrayBuffer): unknown
    playlist(text: string, base: string): unknown
  }
  multiviewMenu?: { show(): void }
  PalmSystem?: { platformBack?(): void; stageReady?(): void }
}

declare const muxjs: any
declare function importScripts(...urls: string[]): void
// From /assets/i18n.js, loaded first: the string in the page's language.
declare function t(key: string, english: string, vars?: { [name: string]: string | number }): string
